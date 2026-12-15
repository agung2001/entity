<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import ModelInput from '@/components/ModelInput.vue'
import PickMenu from '@/components/PickMenu.vue'
import UiIcon from '@/components/UiIcon.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { markFor, moodGlyph } from '@/composables/entityMark'
import { call } from '@/composables/localBridge'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { agentById, createThread, hub } from '@/stores/hub'
import { projects } from '@/stores/projects'
import { harnesses, loadHarnesses, loadModels, modelHints, pickableHarnesses } from '@/stores/harnesses'
import { fleet, loadFleet, machineChoices } from '@/stores/fleet'
import { scanMachine } from '@/stores/workspaces'

/**
 * A thread is pinned to four choices, so they are asked once, up front: which
 * entity, which machine, which harness, and which model. The old "New thread"
 * button silently reused the last thread's context, which made a mistake hard
 * to see until the first answer arrived.
 */
const props = defineProps({
  open: { type: Boolean, default: false },
  defaults: { type: Object, default: () => ({}) },
  /* A thread started from a goal arrives with its first turn already written:
     the dialog shows it, the person can edit it, and ChatView sends it once the
     thread is open. Empty means the ordinary "pick four things" dialog. */
  message: { type: String, default: '' },
})
const emit = defineEmits(['close', 'created'])

const form = reactive({ entity: '', project: '', machine: 'local', harness: 'claude', model: '', dir: '', message: '' })
const startKey = shortcutLabel('start-thread')
/* One digit per field: the dialog is four choices and a button, and reaching for
   the mouse to make any of them is the slow part. All four come from the
   catalog, so the hint on the label and the handler below cannot drift. */
const pickKeys = {
  entity: shortcutLabel('pick-entity'),
  machine: shortcutLabel('pick-machine'),
  harness: shortcutLabel('pick-harness'),
  model: shortcutLabel('pick-model'),
}
/* The team tab's own verb, and the key that flips the strip. */
const tabKey = shortcutLabel('new-thread-tab')
const teamKeys = { add: shortcutLabel('add-member') }
const entityPick = ref(null)
const machinePick = ref(null)
const harnessPick = ref(null)
const modelField = ref(null)
/* The dialog is now fully keyboard-driven: it opens on the first picker, each
   picker takes arrows and Enter, and the combo below files the thread without
   reaching for the mouse. */
const body = ref(null)
const error = ref('')
const busy = ref(false)
const resetting = ref(false)
/* The folder is a power feature: hidden behind a toggle so the common case is
   still four fields and a button. */
const dirOpen = ref(false)
/* A remote host's harness list comes from its last scan. Selecting an unscanned
   host starts that scan once, so the harness field cannot keep showing a local
   binary that is not installed there. */
const scans = reactive({})

/* Single is today's dialog. Team is a thread whose leader may dispatch: it asks
   the same four pins, so only the roster below them is extra.

   The dialog asks **who**, never **what**: a team thread is created empty and the
   person says what it is for in the thread's own composer, which is the box the
   leader's answers appear under — with attachments, the whole width, and no
   second copy of the first message to fall out of sync with it. The first
   message written there is the planning turn either way: what decides that is
   `plan` on disk, not which surface typed it. */
const tab = ref('single')
const team = reactive({ members: [] })

/* A judge on the workers' own harness and model is allowed: an entity's role and
   instructions are most of what it does, so `designer` judging `designer`'s work
   is worth running. What it is not is an independent check — a prompt changes
   what a model does, not what it misses — so the pane says so before the thread
   exists instead of refusing the roster. */
const sharedModel = computed(() =>
  team.members
    .filter((member) => member.name && member.role !== 'worker')
    .filter((member) => {
      const workers = team.members.filter((entry) => entry.name && entry.role === 'worker')
      return (
        workers.length > 0 &&
        workers.every(
          (worker) => worker.harness === member.harness && worker.model === member.model,
        )
      )
    })
    .map((member) => member.name),
)
const MAX_MEMBERS = 4

/* Escape is ignored while a provider call is in flight; the footer's Cancel is
   disabled for the same reason. */
useDialogDismiss({
  active: () => props.open,
  close: () => emit('close'),
  guard: () => busy.value,
})

const machines = computed(() => machineChoices.value)
const machineOptions = computed(() =>
  machines.value.map((item) => ({ id: item.id, label: item.label, meta: item.meta })),
)
const agent = computed(() => agentById(form.entity))
const machine = computed(() => machines.value.find((item) => item.id === form.machine) || null)
const remote = computed(() => Boolean(machine.value?.remote))
const remoteFacts = computed(() => (remote.value ? machine.value?.facts || null : null))
const remoteHarness = computed(
  () => remoteFacts.value?.harnesses?.find((entry) => entry.id === form.harness) || null,
)
const scan = computed(() => scans[form.machine] || null)
const scanning = computed(() => scan.value?.state === 'busy')
const modelData = computed(() =>
  remoteHarness.value
    ? { models: remoteHarness.value.models || [], default: remoteHarness.value.default || '' }
    : harnesses.models[form.harness] || null,
)
/* Only what the harness itself reports; there is no built-in list to merge. */
const modelOptions = computed(() => [...new Set(modelData.value?.models || [])])
const modelLoading = computed(() => Boolean(modelData.value?.loading))
const modelHintsByModel = computed(() => modelHints(form.harness))
const entityOptions = computed(() =>
  hub.agents.map((item) => ({
    id: item.id,
    label: item.name,
    meta: item.harnessLabel,
    glyph: moodGlyph(markFor(hub.workspace, item.id, item.mark).mood),
  })),
)
/* A thread under a project reads its brief, context and memory on every turn.
   '' is an ordinary workspace thread, and stays the default. */
const projectOptions = computed(() => [
  { id: '', label: 'No project', meta: 'workspace thread' },
  ...projects.items
    .filter((project) => project.status !== 'archived')
    .map((project) => ({
      id: project.name,
      label: `${project.emoji || '📁'} ${project.name}`,
      meta: project.status === 'active' ? 'project' : project.status,
    })),
])
const harnessOptions = computed(() => {
  if (!remote.value) {
    return pickableHarnesses.value.map((item) => ({
      id: item.id,
      label: item.label,
      meta: item.installed ? 'installed' : 'not found',
    }))
  }
  return (remoteFacts.value?.harnesses || []).map((entry) => ({
    id: entry.id,
    label: entry.label || entry.id,
    meta: 'installed on host',
  }))
})

/* The list is the main process's, so it can arrive after this dialog opens.
   Until it does, the thread keeps whatever its entity asked for; a name this
   machine no longer knows settles on the first harness it does have. */
watch(
  () => pickableHarnesses.value,
  (items) => {
    if (!items.length || items.some((item) => item.id === form.harness)) return
    form.harness = items[0].id
  },
  { immediate: true, deep: true },
)
const entityDefaultHarness = computed(() => agent.value?.harness || '')
/* A model default only belongs to the entity's own harness; once the harness
   is overridden, the model is the harness's choice until the user types one. */
const modelDefault = computed(() =>
  remote.value
    ? remoteHarness.value?.default || ''
    : form.harness === agent.value?.harness
      ? agent.value?.model || ''
      : '',
)
const harnessOverridden = computed(
  () => Boolean(agent.value) && form.harness !== entityDefaultHarness.value,
)
const modelOverridden = computed(
  () => Boolean(agent.value) && form.model !== modelDefault.value,
)

function useEntityHarness() {
  if (!agent.value) return
  form.harness = agent.value.harness || form.harness
  form.model = agent.value.model || ''
  loadModels(form.harness).catch(() => {})
}

function useEntityModel() {
  if (remote.value) {
    form.model = remoteHarness.value?.default || ''
    return
  }
  if (!agent.value) return
  form.model = form.harness === agent.value.harness ? agent.value.model || '' : ''
}

/* The entity list is the main process's and can land after this dialog opens.
   A dialog that opened first would sit on a placeholder — and with no entity,
   no default model either — so the first agent settles the field once it is
   known. A person who already picked one is left alone. */
watch(
  () => hub.agents,
  (agents) => {
    if (!props.open || form.entity || !agents?.length) return
    form.entity = agents[0].id
  },
  { deep: true },
)

function reset() {
  const defaults = props.defaults || {}
  const last = hub.chat.last || {}
  resetting.value = true
  /* A remembered entity can belong to another workspace — the rail keeps the
     last thread's context across a switch — so it is only this dialog's default
     when this workspace still has it. Otherwise the first entity is. */
  const known = (id) => Boolean(id && agentById(id))
  form.entity = [defaults.entity, last.entity].find(known) || hub.agents[0]?.id || ''
  form.project = projects.items.some((project) => project.name === defaults.project)
    ? defaults.project
    : ''
  const wantedMachine = defaults.machine || last.machine || machines.value[0]?.id || 'local'
  form.machine = machines.value.some((entry) => entry.id === wantedMachine)
    ? wantedMachine
    : machines.value[0]?.id || 'local'
  /* The entity owns the run defaults. A new thread starts from those, not from
     whichever harness the previous conversation happened to use; the picker and
     model field below are the explicit per-thread override. */
  const chosen = agentById(form.entity)
  form.harness = chosen?.harness || pickableHarnesses.value[0]?.id || ''
  form.model = chosen?.model || ''
  form.dir = ''
  form.message = props.message || ''
  dirOpen.value = false
  tab.value = 'single'
  team.members = []
  error.value = ''
  loadHarnesses().catch(() => {})
  settleMachine()
  if (!remote.value) loadModels(form.harness).catch(() => {})
  nextTick(() => {
    resetting.value = false
    if (props.open) body.value?.querySelector('.pickbtn:not([disabled])')?.focus()
  })
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      for (const id of Object.keys(scans)) delete scans[id]
      if (!fleet.loaded) loadFleet()
      reset()
    }
  },
)

/* changing the entity suggests its own harness, but the user can still override */
watch(
  () => form.entity,
  () => {
    if (resetting.value) return
    const chosen = agent.value
    if (!chosen) return
    form.harness = chosen.harness || form.harness
    form.model = chosen.model || ''
    if (!remote.value) loadModels(form.harness).catch(() => {})
  },
)

/* The base directory belongs to this machine: a far host cannot read it. */
watch(remote, (isRemote) => {
  if (isRemote) {
    form.dir = ''
    dirOpen.value = false
  }
})

async function scanHost(id) {
  if (!id || id === 'local') return
  if (scans[id]?.state === 'busy') return
  scans[id] = { state: 'busy', error: '' }
  try {
    await scanMachine(id)
    scans[id] = { state: 'ok', error: '' }
  } catch (problem) {
    scans[id] = {
      state: 'error',
      error: problem?.message || `Could not read the harnesses on ${id}.`,
    }
  }
}

async function pickDirectory() {
  if (busy.value || remote.value) return
  try {
    const picked = await call('dialog.chooseDirectory', {
      title: 'Choose a base directory for this thread',
    })
    if (!picked?.canceled && picked?.directory) form.dir = picked.directory
  } catch (problem) {
    error.value = problem?.message || 'The folder picker is not available here.'
  }
}

function settleMachine() {
  if (remote.value) {
    const available = remoteFacts.value?.harnesses || []
    if (!available.length) {
      /* No snapshot yet: clear the local harness rather than claiming it runs
         there, then read the host once. */
      form.harness = ''
      form.model = ''
      if (!scans[form.machine]) scanHost(form.machine)
      return
    }
    const preferred = form.harness || entityDefaultHarness.value
    const chosen =
      available.find((entry) => entry.id === preferred) ||
      available.find((entry) => entry.id === entityDefaultHarness.value) ||
      available[0]
    form.harness = chosen.id
    form.model = chosen.default || ''
    return
  }
  /* a harness that is off is not offerable, so it cannot be the settled pick */
  const installed = pickableHarnesses.value.filter((entry) => entry.installed)
  if (!installed.length) return
  if (!installed.some((entry) => entry.id === form.harness)) {
    form.harness = installed.some((entry) => entry.id === entityDefaultHarness.value)
      ? entityDefaultHarness.value
      : installed[0].id
  }
  form.model = form.harness === entityDefaultHarness.value ? agent.value?.model || '' : ''
}

watch(() => form.machine, settleMachine)
watch(remoteFacts, settleMachine)

watch(
  () => form.harness,
  () => {
    if (resetting.value) return
    /* An entity model belongs to a harness on this machine; a remote harness
       uses its own default. */
    if (remote.value) {
      form.model = remoteHarness.value?.default || ''
      return
    }
    const chosen = agent.value
    form.model = chosen && chosen.harness === form.harness ? chosen.model || '' : ''
    loadModels(form.harness).catch(() => {})
  },
)

/**
 * The `start-thread` combo files the thread with the picks made — the same key
 * that confirms a message, used for the one dialog whose whole point is "start".
 *
 * The listener is window-level because focus moves between the pickers, the
 * model field and the folder input; the composer's own send handler lives on
 * its textarea, so nothing behind this dialog can fire.
 */
function onKey(event) {
  if (!props.open || busy.value) return
  if (matchesShortcut('start-thread', event)) {
    event.preventDefault()
    submit()
    return
  }
  if (matchesShortcut('new-thread-tab', event)) {
    event.preventDefault()
    tab.value = tab.value === 'single' ? 'team' : 'single'
    return
  }
  if (tab.value === 'team') {
    if (matchesShortcut('add-member', event)) {
      event.preventDefault()
      addMember()
      return
    }
  }
  const pickers = [
    ['pick-entity', entityPick],
    ['pick-machine', machinePick],
    ['pick-harness', harnessPick],
    ['pick-model', modelField],
  ]
  for (const [id, target] of pickers) {
    if (!matchesShortcut(id, event)) continue
    /* a disabled field is the machine refusing the choice, not a key to eat */
    event.preventDefault()
    target.value?.toggle()
    return
  }
}

onMounted(() => window.addEventListener('keydown', onKey, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true))

function addMember() {
  if (team.members.length >= MAX_MEMBERS) return
  /* The roster picks for you, the way the leader row does: the next entity that
     is not on the team yet, with its own harness and model. */
  const taken = new Set([form.entity, ...team.members.map((member) => member.name)])
  const next = hub.agents.find((item) => !taken.has(item.id)) || null
  team.members.push({
    name: next?.id || '',
    role: 'worker',
    harness: next?.harness || form.harness,
    model: next?.model || '',
  })
}

function removeMember(index) {
  team.members.splice(index, 1)
}

/* A member's entity brings its own harness and model, exactly like the leader's;
   the row stays editable for this team's override. */
function pickMember(index, name) {
  const member = team.members[index]
  if (!member) return
  const chosen = agentById(name)
  member.name = name
  member.harness = chosen?.harness || member.harness
  member.model = chosen?.model || ''
}

/**
 * The team pane's rules, refused with the store's own sentences so the dialog
 * and `team-store` cannot disagree about what a team is.
 */
function teamRoster() {
  const members = team.members.filter((member) => member.name).map((member) => ({ ...member }))
  const refuse = (why) => {
    error.value = why
    return null
  }
  if (!members.length) return refuse('A team needs at least one member.')
  if (members.length === 1 && members[0].name === form.entity) {
    return refuse('A team of one is a single thread.')
  }
  if (remote.value) return refuse('A team thread runs on this machine.')
  return { leader: form.entity, members }
}

async function submit() {
  if (busy.value) return
  error.value = ''
  if (!form.entity) {
    error.value = tab.value === 'team' ? 'Pick a leader first.' : 'Pick an entity first.'
    return
  }
  if (!machine.value) {
    error.value = 'Pick a machine for this chat.'
    return
  }
  const roster = tab.value === 'team' ? teamRoster() : null
  if (tab.value === 'team' && !roster) return
  busy.value = true
  try {
    const thread = await createThread({
      entity: form.entity,
      project: form.project,
      machine: form.machine,
      harness: form.harness,
      model: form.model.trim(),
      dir: form.dir.trim(),
      /* The first message travels with the create: the store writes it to the
         thread and starts the turn, so the question is never lost between a
         dialog and a page. Only the Single tab ever carries one — a team thread
         opens empty so its first turn is written in the box its answer lands
         under (and a message prefilled from a goal can never ride into a team
         the person flipped to). */
      message: tab.value === 'single' ? form.message.trim() : '',
      ...(roster ? { team: roster } : {}),
    })
    emit('created', thread)
    emit('close')
  } catch (problem) {
    error.value = problem?.message || 'The thread could not be started.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="scrim" :data-open="open ? '1' : '0'" @click="busy || emit('close')"></div>
  <div
    class="modal modal-narrow newthread-modal"
    :data-open="open ? '1' : '0'"
    role="dialog"
    aria-modal="true"
    aria-label="New thread"
  >
    <div class="mo-head">
      <h2>New thread</h2>
      <p>Pin the entity, machine, harness and model this conversation belongs to.</p>
      <button class="x mo-x" aria-label="Close" @click="emit('close')">
        <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5">
          <path d="M2 2l8 8M10 2l-8 8" />
        </svg>
      </button>
    </div>

    <div class="tabs" role="tablist" aria-label="Single or team">
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'single' ? 'true' : 'false'"
        :disabled="busy"
        @click="tab = 'single'"
      >
        Single
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'team' ? 'true' : 'false'"
        :disabled="busy"
        @click="tab = 'team'"
      >
        Team
      </button>
      <span class="nt-tab-hint"><kbd>{{ tabKey }}</kbd> switch</span>
    </div>

    <form ref="body" class="mo-body thread-body newthread-body" @submit.prevent="submit">
      <div class="fld">
        <span class="lbl">{{ tab === 'team' ? 'Leader' : 'Entity' }} <kbd v-if="!busy" class="fld-key">{{ pickKeys.entity }}</kbd></span>
        <PickMenu
          ref="entityPick"
          class="field-select"
          head="Entity"
          icons="entity"
          :options="entityOptions"
          :model-value="form.entity"
          :disabled="busy"
          @update:model-value="form.entity = $event"
        />
      </div>

      <div class="fld">
        <span class="lbl">Project <em class="opt">optional</em></span>
        <PickMenu
          class="field-select"
          head="Project"
          :options="projectOptions"
          :model-value="form.project"
          :disabled="busy"
          @update:model-value="form.project = $event"
        />
        <p v-if="form.project" class="mnote">
          This thread reads {{ form.project }}'s brief, context and memory on every turn.
        </p>
      </div>

      <div class="fld">
        <span class="lbl">Machine <kbd v-if="!busy" class="fld-key">{{ pickKeys.machine }}</kbd></span>
        <PickMenu
          ref="machinePick"
          class="field-select"
          head="Machine"
          icons="machine"
          :options="machineOptions"
          :model-value="form.machine"
          :disabled="busy"
          @update:model-value="form.machine = $event"
        />
        <p v-if="remote" class="mnote">
          Runs over ssh on {{ form.machine }}. The workspace is staged there for the turn.
        </p>
      </div>

      <div class="fld">
        <span class="lbl">Harness <kbd v-if="!busy" class="fld-key">{{ pickKeys.harness }}</kbd></span>
        <PickMenu
          ref="harnessPick"
          class="field-select"
          head="Harness"
          icons="harness"
          :options="harnessOptions"
          :model-value="form.harness"
          :disabled="busy || (remote && !harnessOptions.length)"
          @update:model-value="form.harness = $event"
        />
        <p v-if="remote && scanning" class="mnote">Reading this machine's harnesses… first scan can take a few seconds.</p>
        <p v-else-if="remote && scan?.state === 'error'" class="mnote">
          {{ scan.error }}
          <button type="button" :disabled="busy" @click="scanHost(form.machine)">Try again</button>
        </p>
        <p v-else-if="remote && !harnessOptions.length" class="mnote">
          No harness answered on this machine.
        </p>
        <p
          v-if="form.harness"
          class="mnote thread-inherit"
          :data-override="harnessOverridden ? '1' : '0'"
        >
          <template v-if="remote">
            Available on {{ form.machine }}. Change it only for this thread.
          </template>
          <template v-else-if="harnessOverridden">
            Thread override. {{ agent?.name }} uses <b>{{ agent?.harnessLabel }}</b>.
            <button type="button" :disabled="busy" @click="useEntityHarness">Use default</button>
          </template>
          <template v-else-if="agent">
            From {{ agent.name }}. Change it only for this thread.
          </template>
        </p>
      </div>

      <div class="fld">
        <span class="lbl">Model <kbd v-if="!busy" class="fld-key">{{ pickKeys.model }}</kbd></span>
        <ModelInput
          ref="modelField"
          :model-value="form.model"
          :options="modelOptions"
          :hints="modelHintsByModel"
          :loading="modelLoading"
          :disabled="busy"
          label="Model"
          :placeholder="modelData?.default || 'harness default'"
          @update:model-value="form.model = $event"
        />
        <p class="mnote thread-inherit" :data-override="modelOverridden ? '1' : '0'">
          <template v-if="modelOverridden">
            Thread override.
            <template v-if="remote">
              This machine defaults to <b>{{ modelDefault || 'the harness default' }}</b>.
            </template>
            <template v-else>
              {{ agent?.name }} uses <b>{{ modelDefault || 'the harness default' }}</b>.
            </template>
            <button type="button" :disabled="busy" @click="useEntityModel">Use default</button>
          </template>
          <template v-else-if="modelDefault">
            <template v-if="remote">From this machine: <code class="mono">{{ modelDefault }}</code>.</template>
            <template v-else>From {{ agent?.name }}: <code class="mono">{{ modelDefault }}</code>.</template>
          </template>
          <template v-else-if="modelData?.detected">
            <template v-if="remote">No model reported by this host;</template>
            <template v-else>No entity model;</template>
            {{ form.harness }} will choose<template v-if="modelData.default">&nbsp;·&nbsp;<code class="mono">{{ modelData.default }}</code></template>.
          </template>
          <template v-else>
            <template v-if="remote">No model reported by this host; blank uses the harness default.</template>
            <template v-else>No entity model; blank uses the harness default.</template>
          </template>
        </p>
      </div>

      <button
        v-if="!remote && !dirOpen && tab === 'single'"
        type="button"
        class="dir-toggle"
        :disabled="busy"
        @click="dirOpen = true"
      >
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
          <path d="M1.8 4.2h4l1.4 1.6h7v6.6H1.8z" />
          <path d="M1.8 5.8v-2h4" />
          <path d="M8 8.4v3.2M6.4 10h3.2" />
        </svg>
        Start from a folder
        <em class="opt">optional</em>
      </button>

      <div v-if="dirOpen && !remote && tab === 'single'" class="fld">
        <div class="dir-head">
          <span class="lbl">Base directory</span>
          <button type="button" class="dir-hide" :disabled="busy" @click="dirOpen = false; form.dir = ''">
            Hide
          </button>
        </div>
        <div class="dirpick">
          <input
            v-model="form.dir"
            type="text"
            class="acct-input"
            spellcheck="false"
            autocomplete="off"
            placeholder="/Users/you/project"
            aria-label="Base directory"
            :disabled="busy || remote"
            @keydown.enter.prevent
          />
          <button
            class="btn dirpick-browse"
            type="button"
            :disabled="busy || remote"
            @click="pickDirectory"
          >
            Browse…
          </button>
          <button
            v-if="form.dir"
            class="dirpick-clear"
            type="button"
            :disabled="busy"
            aria-label="Clear base directory"
            @click="form.dir = ''"
          >
            ×
          </button>
        </div>
        <p class="mnote">
          <template v-if="remote">
            Only this machine can read a base directory; this thread runs on {{ form.machine }}.
          </template>
          <template v-else>
            Start in a project folder: skills under <code class="mono">.claude/</code>,
            <code class="mono">.agents/</code> appear in <code class="mono">/</code>, and
            <code class="mono">@file:</code> paths resolve from here.
          </template>
        </p>
      </div>

      <template v-if="tab === 'team'">
        <div class="fld">
          <span class="lbl">Members <em class="opt">{{ team.members.length }}/{{ MAX_MEMBERS }}</em></span>
          <div class="nteam" role="group" aria-label="Team members">
            <div v-if="team.members.length" class="nteam-head" aria-hidden="true">
              <span>Entity</span>
              <span>Role</span>
              <span>Harness</span>
              <span>Model</span>
              <span></span>
            </div>
            <div v-for="(member, index) in team.members" :key="index" class="nteam-row">
              <PickMenu
                class="field-select nteam-who"
                head="Entity"
                icons="entity"
                :options="entityOptions"
                :model-value="member.name"
                :disabled="busy"
                @update:model-value="pickMember(index, $event)"
              />
              <select
                v-model="member.role"
                class="nteam-role"
                :aria-label="`Role for ${member.name || 'this member'}`"
                :disabled="busy"
              >
                <option value="worker">worker</option>
                <option value="evaluator">evaluator</option>
                <option value="both">both</option>
              </select>
              <PickMenu
                class="field-select nteam-harness"
                head="Harness"
                icons="harness"
                :options="harnessOptions"
                :model-value="member.harness"
                :disabled="busy"
                @update:model-value="member.harness = $event"
              />
              <ModelInput
                class="nteam-model"
                :model-value="member.model"
                :options="modelOptions"
                :loading="modelLoading"
                :disabled="busy"
                label="Model"
                placeholder="harness default"
                @update:model-value="member.model = $event"
              />
              <button
                type="button"
                class="ibtn nteam-x"
                :title="`Remove ${member.name || 'this member'}`"
                :aria-label="`Remove ${member.name || 'this member'}`"
                :disabled="busy"
                @click="removeMember(index)"
              >
                <UiIcon name="trash" :size="13" />
              </button>
            </div>
            <button
              v-if="team.members.length < MAX_MEMBERS"
              type="button"
              class="nteam-add"
              :disabled="busy"
              @click="addMember"
            >
              + Add member<kbd class="nteam-kbd">{{ teamKeys.add }}</kbd>
            </button>
          </div>
          <p v-if="sharedModel.length" class="note">
            <b>
              {{ sharedModel.join(' and ') }}
              {{ sharedModel.length > 1 ? 'judge' : 'judges' }} on the workers' own model.
            </b>
            A different role still reads the work differently, but it misses what they miss: the
            verdict will be a second reading, not an independent one — and it will say so.
          </p>
          <p class="mnote">
            A teammate gets one job per dispatch, headless: it cannot ask a question back.
          </p>
          <p class="mnote">
            The thread opens empty. Say what the team should do in its composer and the leader
            writes a plan — nothing runs until you approve it.
          </p>
        </div>
      </template>

      <div v-if="tab === 'single' && (message || form.message)" class="fld nt-first">
        <span class="lbl">First message <em class="opt">sent when the thread starts</em></span>
        <textarea
          v-model="form.message"
          class="acct-input nt-first-input"
          rows="4"
          spellcheck="true"
          aria-label="First message"
          :disabled="busy"
        ></textarea>
      </div>

      <p v-if="error" class="acct-error" role="alert">{{ error }}</p>

      <div class="mo-foot newthread-foot">
        <button class="btn" type="button" :disabled="busy" @click="emit('close')">Cancel</button>
        <button class="btn btn-ink" type="submit" :disabled="busy || !hub.agents.length || !form.harness">
          {{ busy ? 'Starting…' : 'Start thread' }}
          <kbd v-if="!busy" class="btn-kbd">{{ startKey }}</kbd>
        </button>
      </div>
    </form>
  </div>
</template>

