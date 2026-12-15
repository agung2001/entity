<script setup>
/**
 * An automation's form — one dialog, two branches (§2.3), and **one surface for
 * both verbs**: the page's properties panel opens this on a record, the list opens
 * it empty, and the fields cannot drift into two ideas of an automation.
 *
 * The five fields are the whole object: a name, the entity the turn runs as, the
 * prompt that turn is sent, a reason to start it, and where the answer goes. The
 * reason is the only interesting one, and it is two dials plus a generated
 * sentence — never a cron field.
 *
 * `Esc`, the scrim and `.mo-x` all call the same `close()`, through the one
 * dismiss stack (`useDialogDismiss`); the picker inside pushes its own entry, so
 * one `Esc` closes the menu and the next closes the dialog. A create is not live:
 * nothing exists until the foot's verb, which is what the foot says. An edit is a
 * patch of the same fields, and the foot names the one thing it writes.
 *
 * The entity field is the app's own picker (`PickMenu` with `icons="entity"`), not
 * a second one written here: an entity is a face everywhere, and a native select
 * or a bespoke menu would be a second identity for the same row.
 */
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import EmojiDrawer from '@/components/EmojiDrawer.vue'
import PickMenu from '@/components/PickMenu.vue'
import SlashComposer from '@/components/SlashComposer.vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import ScheduleEditor from '@/components/automation/ScheduleEditor.vue'
import WebhookSection from '@/components/automation/WebhookSection.vue'
import ModelInput from '@/components/ModelInput.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { SAMPLES, samplePrefill } from '@/lib/automationSamples'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import {
  canFire,
  CATCH_UP_WINDOWS,
  DEFAULT_TIME,
  NAME_MAX,
  pastOnce,
  scheduleTrigger as triggerOfDials,
  timeZoneName,
  WEEKDAYS,
} from '@/lib/schedule'
import { automations, entityChoices, loadMessageDestinations, loadPostAccounts } from '@/stores/automations'
import { autoMessageSentence, autoSentence } from '@/lib/outbox'
import { loadFleet, machineChoices } from '@/stores/fleet'
import { loadModels, harnesses } from '@/stores/harnesses'
import { hub } from '@/stores/hub'

const props = defineProps({
  workspace: { type: String, default: '' },
  /** a starting point from the empty state — prefill, never create */
  template: { type: Object, default: null },
  /** the record this form edits; `null` and the dialog creates one */
  automation: { type: Object, default: null },
  /** names already in use: the rotate confirmation asks a person to type one */
  taken: { type: Array, default: () => [] },
  /** the write, owned by the page so it can close this surface first (§F3). A
      function prop rather than an event: the dialog has to *await* it to know
      whether the form was refused, and `emit` returns nothing. */
  create: { type: Function, required: true },
  /** the same shape, for the record this dialog was opened on */
  update: { type: Function, default: null },
})
const emit = defineEmits(['close', 'created', 'saved'])

const editing = computed(() => Boolean(props?.automation))
/* The one record that seeds the form: a sample, or the automation being edited. A
   sample fills the five fields; the entity is the one it leaves alone, because a
   sample names a job and this workspace names who runs it. */
const seed = props?.automation || props?.template
const allDays = WEEKDAYS.map((day) => day.n)
const seedDays = seed?.trigger?.days?.kind === 'weekly' ? [...seed.trigger.days.daysOfWeek] : allDays

/* No silent default (ENTITY-100). The roster is sorted by name, so `entities[0]`
   is whichever entity sorts first — not an answer anybody gave, and a field that
   already reads filled is a field nobody checks before `Create`. The one default
   left is the one that is not a choice: a workspace with a single entity. */
const onlyEntity = () => ((hub.agents || []).length === 1 ? String(hub.agents[0]?.name || '') : '')

const form = reactive({
  name: seed?.name || '',
  entity: seed?.entity || onlyEntity(),
  prompt: seed?.prompt || '',
  output: seed?.output || 'run_only',
  catchUp: seed?.catchUp !== false,
  catchUpWindow: seed?.catchUpWindow ?? 24,
  icon: seed?.icon || '📝',
  model: seed?.model || '',
  machine: seed?.machine || 'local',
  kind: seed?.trigger?.kind === 'webhook' ? 'webhook' : 'schedule',
  schedule: {
    time: seed?.trigger?.time?.kind === 'at' ? seed.trigger.time.time : DEFAULT_TIME,
    days: seedDays,
    /* Repeat: every week, or once on a date (ENTITY-106) */
    once: seed?.trigger?.days?.kind === 'once',
    date: seed?.trigger?.days?.kind === 'once' ? seed.trigger.days.date : '',
  },
  events: seed?.trigger?.events?.length ? [...seed.trigger.events] : ['pull_request.opened'],
  /* Post to Threads (ENTITY-107): the account it posts as, and whether a person
     reviews each draft first. Review is the default; auto is a choice made here. */
  post: { account: seed?.post?.account || '', mode: seed?.post?.mode === 'auto' ? 'auto' : 'review' },
  /* Send a message (Discord/Telegram): destination + review first by default.
     "Send automatically" is an explicit opt-in, never the default. */
  message: {
    connector: seed?.message?.connector || 'discord',
    destination: seed?.message?.destination || '',
    mode: seed?.message?.mode === 'auto' ? 'auto' : 'review',
  },
  /* Who it is for (ENTITY-108): just me, or the workspace. A new record starts
     personal, so nothing changes for anybody who never picks; a sample that is a
     team's job (the KPI check) starts as the workspace's. */
  scope: seed?.scope === 'shared' ? 'shared' : 'personal',
  /* A KPI check sample carries example targets; they are written with the record
     on Create and edited afterwards in the KPI targets panel. */
  kpis: !props?.automation && Array.isArray(seed?.kpis) ? seed.kpis.map((kpi) => ({ ...kpi })) : [],
})

/* The four consequences of *The workspace*, stated as facts before the click:
   where it fires, where its output lands, what members can do, what the runs
   panel shares. The first one depends on this workspace having a shared server. */
const sharedFacts = computed(() => [
  {
    k: 'Fires on',
    v: automations.sharedServer?.here
      ? 'this shared server — one run per firing'
      : automations.sharedServer?.connected
        ? 'the shared server — never a member’s laptop'
        : 'the shared server — none yet, so it will not fire',
  },
  { k: 'Output', v: 'the shared shelf, artifacts/automations/<name>/' },
  { k: 'Members', v: 'read and Run now; you and admins edit; the token stays yours' },
  { k: 'Runs panel', v: 'a summary per run, never the transcript' },
])

const errors = reactive({ name: '', entity: '', prompt: '', time: '' })
const failure = ref('')
const busy = ref(false)
const touched = ref(false)
const nameEl = ref(null)
const comboEl = ref(null)
const sheet = ref(null)
const iconOpen = ref(false)
const samplesOpen = ref(false)
const iconDrawer = ref(null)
const iconButton = ref(null)

const name = computed(() => form.name.trim())
/* `0` is any time, so it is a word and not `0 h`. The four values come from the
   one list the derivation reads, in the order a person reads them. */
const windows = CATCH_UP_WINDOWS.filter(Boolean).concat(0)
const windowWords = computed(() => (Number(form.catchUpWindow) === 0 ? 'any time' : `${form.catchUpWindow} h`))
const duplicate = computed(
  () =>
    Boolean(name.value) &&
    props.taken.some((entry) => String(entry).toLowerCase() === name.value.toLowerCase()),
)
const scheduleTrigger = computed(() =>
  triggerOfDials(
    form.schedule,
    /* an edit keeps the zone the record was made in: opening it from a laptop in
       another zone must not move its 07:00 (ENTITY-94) */
    editing.value ? props.automation?.trigger?.tz || timeZoneName() : timeZoneName(),
  ),
)
/* A once-trigger whose day and time are behind now is refused at Save — but only
   when this save changes them: a done record keeps its past date through a
   rename, which is what being done means. The store refuses the same way. */
const sameOnce = computed(() => {
  const was = seed?.trigger
  const now = scheduleTrigger.value
  return (
    editing.value &&
    was?.days?.kind === 'once' &&
    was.days.date === now.days.date &&
    was.time?.time === now.time.time
  )
})
const pastWords = computed(() =>
  form.kind === 'schedule' && !sameOnce.value ? pastOnce(scheduleTrigger.value) : '',
)
const trigger = computed(() =>
  form.kind === 'webhook'
    ? { kind: 'webhook', events: [...form.events] }
    : scheduleTrigger.value,
)

/* The connected Threads accounts, read when the Output first becomes a post: which
   can publish is the main process's answer (token, sign-in, the workspace's tier),
   and an account that cannot is drawn with its reason but cannot be picked. */
const postAccounts = ref(null)
const postAccountsError = ref('')
watch(
  () => form.output,
  async (output) => {
    if (output !== 'post' || postAccounts.value) return
    try {
      postAccounts.value = (await loadPostAccounts(props.workspace))?.accounts || []
      postAccountsError.value = ''
    } catch (problem) {
      postAccounts.value = []
      postAccountsError.value = problem?.message || 'The Threads accounts could not be read.'
    }
    /* one account that can post is not a choice; anything else is the person's */
    const usable = postAccounts.value.filter((row) => row.canPost)
    if (!form.post.account && usable.length === 1) form.post.account = usable[0].account
  },
  { immediate: true },
)
const postReady = computed(
  () =>
    form.output !== 'post' ||
    Boolean(postAccounts.value?.some((row) => row.account === form.post.account && row.canPost)) ||
    /* an edit keeps the account it saved while the list is still being read */
    (editing.value && postAccounts.value === null && form.post.account === seed?.post?.account),
)

/* The Discord/Telegram destinations, read when the Output first becomes a
   message. A destination that is gone/blocked is drawn with its reason and is not
   selectable; no destination still lets Save reach the main process, whose refusal
   names the fix. */
const messageChoices = ref(null)
const messageChoicesError = ref('')
watch(
  () => form.output,
  async (output) => {
    if (output !== 'message' || messageChoices.value) return
    try {
      messageChoices.value = await loadMessageDestinations(props.workspace)
      messageChoicesError.value = ''
    } catch (problem) {
      messageChoices.value = { connectors: [], destinations: [] }
      messageChoicesError.value = problem?.message || 'The message destinations could not be read.'
    }
    const list = messageChoices.value?.connectors || []
    const current = list.find((entry) => entry.connector === form.message.connector) || list[0]
    if (current) form.message.connector = current.connector
    const usable = (messageChoices.value?.destinations || []).filter(
      (row) => row.connector === form.message.connector && row.selectable,
    )
    if (!form.message.destination && usable.length === 1) form.message.destination = usable[0].id
  },
  { immediate: true },
)
const messageConnector = computed(() => {
  const list = messageChoices.value?.connectors || []
  return list.find((entry) => entry.connector === form.message.connector) || { connector: form.message.connector, label: form.message.connector === 'telegram' ? 'Telegram' : 'Discord', destinations: [] }
})
const messageDestinations = computed(() => messageConnector.value?.destinations || [])
const pickedMessageDestination = computed(
  () => messageDestinations.value.find((row) => row.id === form.message.destination) || null,
)
const messageReady = computed(() => {
  if (form.output !== 'message') return true
  /* Let Save reach the main process when nothing is picked: its refusal names the
     exact fix ("add one on the Discord or Telegram connector page"). */
  if (!form.message.destination) return true
  if (!messageChoices.value) return editing.value && seed?.message?.destination === form.message.destination
  return Boolean(pickedMessageDestination.value?.selectable)
})

const nameOk = computed(() => Boolean(name.value) && name.value.length <= NAME_MAX && !duplicate.value)
const complete = computed(
  () =>
    nameOk.value &&
    Boolean(form.entity) &&
    Boolean(form.prompt.trim()) &&
    postReady.value &&
    messageReady.value &&
    (form.kind === 'webhook' || canFire(scheduleTrigger.value)),
)

/* The goal's own options, field for field — one list, shared with the page's edit. */
const entities = entityChoices
/* A record's own field is `''` for "this machine"; the picker names it `local`,
   which is how the fleet does (`src/stores/fleet.js`), and the write maps it back. */
const machines = computed(() =>
  machineChoices.value.map((entry) => ({ id: entry.remote ? entry.id : 'local', label: entry.label, meta: entry.meta })),
)
/* the machine field's list is the fleet's; a create that never opened it still
   reads the one entry the dialog can name without a probe */
loadFleet().catch(() => {})
const harness = computed(
  () => hub.agents.find((entry) => entry.name === form.entity)?.harness || '',
)
const modelChoices = computed(() => harnesses.models[harness.value]?.models || [])
/* The suggestion list is a hint, not a whitelist: the harness keeps changing its
   models, and an edit must open with the one the record already carries. */
watch(harness, (id) => loadModels(id).catch(() => {}), { immediate: true })

/* The roster can land after the dialog opens; the single-entity default fills in
   then, and only while nobody has picked anything. */
watch(
  () => (hub.agents || []).length,
  () => {
    if (!form.entity) form.entity = onlyEntity()
  },
)

/** One key per field, from the catalog — the goal page's contract, kept here. */
const keys = {
  name: shortcutLabel('automation-name'),
  entity: shortcutLabel('automation-entity'),
  prompt: shortcutLabel('automation-prompt'),
  time: shortcutLabel('automation-time'),
  days: shortcutLabel('automation-days'),
  output: shortcutLabel('automation-output'),
  create: shortcutLabel('automation-create'),
}

/** A sample fills the form; the entity is the one field it leaves alone, because a
    sample names a job and this workspace names who runs it. */
function applySample(picked) {
  const sample = samplePrefill(picked)
  form.name = sample.name
  form.prompt = sample.prompt
  form.output = sample.output
  form.icon = sample.icon
  form.scope = sample.scope === 'shared' ? 'shared' : 'personal'
  form.kpis = Array.isArray(sample.kpis) ? sample.kpis.map((kpi) => ({ ...kpi })) : []
  if (sample.post) form.post.mode = sample.post.mode === 'auto' ? 'auto' : 'review'
  form.kind = sample.trigger.kind === 'webhook' ? 'webhook' : 'schedule'
  if (sample.trigger.kind === 'webhook') {
    form.events = [...sample.trigger.events]
  } else {
    form.schedule.time = sample.trigger.time.time
    form.schedule.once = sample.trigger.days.kind === 'once'
    form.schedule.date = form.schedule.once ? sample.trigger.days.date : ''
    form.schedule.days =
      sample.trigger.days.kind === 'weekly' ? [...sample.trigger.days.daysOfWeek] : WEEKDAYS.map((day) => day.n)
  }
  samplesOpen.value = false
  nextTick(() => nameEl.value?.focus())
  if (touched.value) validate()
}

/** The composer offers *this* entity's skills and its mentions, so it needs the
    row, not a name. An entity still unpicked gets `{}` and an empty `/` menu. */
const agent = computed(() => hub.agents.find((entry) => entry.name === form.entity) || {})

function validate() {
  errors.name = !name.value
    ? 'Give it a name — it is what the rotate confirmation asks a person to type.'
    : duplicate.value
      ? `An automation called “${name.value}” already exists. Two of them would make that check meaningless.`
      : name.value.length > NAME_MAX
        ? `A name is ${NAME_MAX} characters at most.`
        : ''
  errors.entity = form.entity ? '' : 'Pick the entity this turn runs as.'
  errors.prompt = form.prompt.trim() ? '' : 'Write the prompt — it is the whole turn.'
  errors.time =
    form.kind === 'webhook'
      ? ''
      : !canFire(scheduleTrigger.value)
        ? form.schedule.once
          ? 'Pick the date it fires on.'
          : 'Pick a time it can fire at.'
        : pastWords.value
  return !errors.name && !errors.entity && !errors.prompt && !errors.time
}

function firstInvalid() {
  if (errors.name) return nameEl.value
  if (errors.entity) return comboEl.value?.querySelector('.pickbtn')
  if (errors.prompt) return document.querySelector('.automation-dialog .slash-input')
  if (errors.time) {
    return (
      (form.schedule.once && document.querySelector('.automation-dialog .sched input[type="date"]')) ||
      document.querySelector('.automation-dialog .time input')
    )
  }
  return null
}

/** A dirty form is still one `Esc` — nothing is written, and the foot says so in
    words rather than leaving the member to guess. */
/** `blur` does not bubble, so the composer's own edits are where a touched form
    re-checks: a gap you have just filled stops shouting before you submit. */
function onPrompt(value) {
  form.prompt = value
  if (touched.value) validate()
}

const dirty = computed(() => {
  if (editing.value) {
    const now = trigger.value
    return (
      name.value !== seed.name ||
      form.entity !== seed.entity ||
      form.prompt !== seed.prompt ||
      form.output !== seed.output ||
      form.post.account !== (seed.post?.account || '') ||
      form.post.mode !== (seed.post?.mode || 'review') ||
      form.message.connector !== (seed.message?.connector || 'discord') ||
      form.message.destination !== (seed.message?.destination || '') ||
      form.message.mode !== (seed.message?.mode || 'review') ||
      form.scope !== (seed.scope === 'shared' ? 'shared' : 'personal') ||
      form.icon !== seed.icon ||
      form.model !== (seed.model || '') ||
      form.machine !== (seed.machine || 'local') ||
      form.catchUp !== (seed.catchUp !== false) ||
      Number(form.catchUpWindow) !== (Number(seed.catchUpWindow) || 24) ||
      now.kind !== seed.trigger?.kind ||
      (now.kind === 'schedule' &&
        (now.time.time !== seed.trigger?.time?.time ||
          JSON.stringify(now.days) !== JSON.stringify(seed.trigger?.days || {})))
    )
  }
  if (!seed) return Boolean(name.value || form.entity || form.prompt.trim() || form.scope === 'shared')
  return (
    name.value !== seed.name ||
    form.entity !== seed.entity ||
    form.prompt !== seed.prompt ||
    form.schedule.time !== (seed.trigger?.time?.time || DEFAULT_TIME)
  )
})
const why = computed(() =>
  editing.value
    ? dirty.value
      ? 'Esc closes and nothing is kept · Save writes these fields'
      : 'Esc closes · nothing changed yet'
    : dirty.value
      ? 'Esc closes and nothing is kept · Create writes it'
      : 'Esc cancels · nothing exists until Create',
)

async function submit() {
  touched.value = true
  failure.value = ''
  if (!validate()) {
    nextTick(() => firstInvalid()?.focus())
    return
  }
  busy.value = true
  try {
    /* One payload, both verbs: a create carries every field, an edit is the same
       fields through `automations.update`. `machine` stays out of the create — that
       door has never written one — and an edit sends '' for this machine. */
    const payload = {
      name: name.value,
      entity: form.entity,
      prompt: form.prompt,
      output: form.output,
      scope: form.scope,
      /* kept when the Output moves away, so switching back restores the account */
      ...(form.post.account ? { post: { account: form.post.account, mode: form.post.mode } } : {}),
      ...(form.output === 'message' || form.message.destination
        ? { message: { connector: form.message.connector, destination: form.message.destination, mode: form.message.mode } }
        : {}),
      catchUp: form.catchUp,
      catchUpWindow: Number(form.catchUpWindow),
      icon: form.icon,
      model: form.model,
      trigger: trigger.value,
    }
    /* the parent owns the write, so it can close this surface before the row
       settles into its sorted position (§F3) */
    if (editing.value) {
      const answer = await props.update?.({
        ...payload,
        machine: form.machine === 'local' ? '' : form.machine,
      })
      const saved = (answer?.automations || []).find((row) => row.id === seed.id) || null
      emit('saved', saved)
    } else {
      const answer = await props.create({
        ...payload,
        /* a KPI check sample's example targets ride the create; afterwards the
           KPI targets panel is where they change */
        ...(form.output === 'kpi' && form.kpis.length ? { kpis: form.kpis } : {}),
        createdBy: hub.session?.name || '',
      })
      const created = (answer?.automations || []).find((row) => row.name === name.value) || null
      emit('created', created)
    }
  } catch (problem) {
    /* A refused write keeps the dialog open and puts the message where the form
       is, never in the foot: the foot is a promise, not a place to report. */
    failure.value =
      problem?.message || (editing.value ? 'Those changes were not saved.' : 'The automation was not written.')
  } finally {
    busy.value = false
  }
}

const close = () => {
  if (!busy.value) emit('close')
}

/**
 * The focus trap. `Tab` wraps inside the sheet instead of walking out into the page
 * behind it: twenty controls and a scrim is exactly the case where a stray `Tab`
 * lands on a button nobody can see. The ends are enough — the browser keeps the
 * order in between, and the picker's own menu is a separate surface on top.
 */
/** A digit per field, so a form of five sections is walkable without the mouse.
    The same catalog the labels render, so a key and its hint cannot drift. */
function onFieldKey(event) {
  if (matchesShortcut('automation-create', event)) {
    event.preventDefault()
    event.stopPropagation()
    if (complete.value && !busy.value && !editing.value) submit()
    return
  }
  const target =
    (matchesShortcut('automation-name', event) && nameEl.value) ||
    (matchesShortcut('automation-entity', event) && comboEl.value?.querySelector('.pickbtn')) ||
    (matchesShortcut('automation-prompt', event) && sheet.value?.querySelector('.slash-input')) ||
    (matchesShortcut('automation-time', event) && form.kind === 'schedule' && sheet.value?.querySelector('.time input')) ||
    (matchesShortcut('automation-days', event) &&
      form.kind === 'schedule' &&
      sheet.value?.querySelector('.sched .day, .sched input[type="date"]')) ||
    (matchesShortcut('automation-output', event) && sheet.value?.querySelector('.radio[aria-checked="true"]')) ||
    null
  if (!target) return
  event.preventDefault()
  event.stopPropagation()
  target.focus?.()
}

function onTab(event) {
  if (event.key !== 'Tab' || !sheet.value) return
  const items = [...sheet.value.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )].filter((el) => el.offsetParent !== null)
  if (!items.length) return
  const first = items[0]
  const last = items[items.length - 1]
  if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  }
}

useDialogDismiss({ active: () => true, close, guard: () => busy.value })

/* The emoji drawer is its own surface: one Esc closes the drawer, the next closes
   the dialog — the same order the entity picker keeps. */
useDialogDismiss({
  active: () => iconOpen.value,
  close: () => {
    iconOpen.value = false
    iconButton.value?.focus?.()
  },
})

function toggleIcons() {
  iconOpen.value = !iconOpen.value
  if (iconOpen.value) nextTick(() => iconDrawer.value?.focus?.())
}

function chooseIcon(item) {
  form.icon = item?.glyph || form.icon
  iconOpen.value = false
}

/** A record written before the emoji picker holds a `NavIcon` key; the tile still
    knows how to draw it, and the button says what it is. */
const iconLabel = computed(() => (form.icon === 'news' ? 'Icon' : `Icon ${form.icon}`))

onMounted(() =>
  nextTick(() => {
    if (seed?.name) comboEl.value?.querySelector('.pickbtn')?.focus()
    else nameEl.value?.focus()
  }),
)
</script>

<template>
  <Teleport to="body">
    <div class="scrim scrim-dialog" data-open="1" @click="close" />
    <div
      ref="sheet"
      class="modal automation-dialog"
      data-open="1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="automation-t"
      @keydown="onTab"
      @keydown.capture="onFieldKey"
    >
      <header class="mo-head">
        <h2 id="automation-t">{{ editing ? 'Edit automation' : 'New automation' }}</h2>
        <p>{{ editing ? 'One save writes every field on this sheet.' : 'A saved turn with a reason to start it.' }}</p>
        <button class="x mo-x" type="button" aria-label="Close" @click="close">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </header>

      <div class="mo-body">
        <!-- A bar, not a sentence with a link glued to the end: the door to the six
             starting points is a control with its own row, so the subtitle stays one
             clean line and the affordance is where a person looks for one. -->
        <!-- The samples are the empty form's starting points; a record already has
             every field, so the bar would be a second thing to read on an edit. -->
        <div v-if="!editing" class="samples-bar">
          <button
            class="btn btn-sm"
            type="button"
            :aria-expanded="samplesOpen ? 'true' : 'false'"
            aria-controls="automation-samples"
            @click="samplesOpen = !samplesOpen"
          >
            {{ samplesOpen ? 'Hide the samples' : 'Load from a sample' }}
          </button>
          <span class="samples-bar-h">
            {{ SAMPLES.length }} saved turns — work items, a Threads post, a run once, a team KPI check among them. Pick one and edit every word before it exists.
          </span>
        </div>

        <div v-if="samplesOpen" id="automation-samples" class="samples-panel">
          <p class="samples-h">
            {{ SAMPLES.length }} starting points <span>· each is a prompt somebody already writes by hand</span>
          </p>
          <button
            v-for="(sample, index) in SAMPLES"
            :key="sample.name"
            class="sample"
            type="button"
            @click="applySample(sample)"
          >
            <span class="sample-mk">{{ String(index + 1).padStart(2, '0') }}</span>
            <span class="sample-b">
              <b>{{ sample.name }}</b>
              <span>{{ sample.summary }}</span>
              <span class="uses">{{ sample.uses }}</span>
            </span>
            <span class="sample-go">Use</span>
          </button>
        </div>

        <div v-if="failure" class="errbar" role="status">
          <div>
            <b>{{ editing ? 'Those changes were not saved' : 'The automation was not written' }}</b>
            <p>{{ failure }}</p>
          </div>
        </div>

        <div class="fld">
          <div class="fld-head">
            <label for="automation-name">Name <b>*</b> <kbd class="fld-key">{{ keys.name }}</kbd></label>
            <!-- One emoji, chosen from the app's own drawer. It replaces a strip of
                 five fixed glyphs: the automation's icon is a face you recognise,
                 and the library behind it is the one the entity page already opens. -->
            <button
              ref="iconButton"
              class="iconpick-b"
              type="button"
              :aria-expanded="iconOpen ? 'true' : 'false'"
              aria-controls="automation-icon"
              :aria-label="iconLabel"
              :title="'Row icon — the emoji drawer'"
              @click="toggleIcons"
            >
              <AutomationIcon :icon="form.icon" />
            </button>
          </div>
          <input
            id="automation-name"
            ref="nameEl"
            v-model="form.name"
            class="acct-input"
            type="text"
            autocomplete="off"
            :maxlength="NAME_MAX"
            :aria-invalid="touched && errors.name ? 'true' : undefined"
            @blur="touched && validate()"
          />
          <span v-if="touched && errors.name" class="err">{{ errors.name }}</span>
          <span v-else class="hint">
            The row's first line. Changes freely; the runs it already made keep their ids.
          </span>

          <!-- The drawer expands **in the flow**, under its field, the way the entity
               page's does. A popover here would sit exactly on the Name input — two
               rounded fields a pixel apart read as two inputs, which is what it looked
               like before. -->
          <div v-if="iconOpen" id="automation-icon" class="iconpick-panel">
            <p class="iconpick-h">
              Row icon <span>· the emoji the list, the month and the agenda draw</span>
            </p>
            <EmojiDrawer
              ref="iconDrawer"
              label="Automation icon"
              :model-value="form.icon"
              @pick="chooseIcon"
            />
          </div>
        </div>

        <div ref="comboEl" class="fld">
          <label>Entity <b>*</b> <kbd class="fld-key">{{ keys.entity }}</kbd></label>
          <!-- `field-select` is the app's searchable select (the goal's "Planned by"):
               the same component, the same border, the same full width. -->
          <PickMenu
            v-model="form.entity"
            class="field-select"
            head="Entity"
            icons="entity"
            :options="entities"
            :invalid="touched && Boolean(errors.entity)"
          />
          <span v-if="touched && errors.entity" class="err">{{ errors.entity }}</span>
          <span v-else class="hint">
            The turn runs in this entity's own directory, with its own instructions.
          </span>
        </div>

        <!-- The two fields the properties panel used to keep to itself. An override
             is the one part of the turn an automation owns; the harness and its
             instructions stay the entity's, so empty is the honest default. -->
        <div class="fld">
          <label>Model</label>
          <ModelInput v-model="form.model" :options="modelChoices" label="Model" />
          <span class="hint">Empty means the entity's own model.</span>
        </div>

        <div v-if="editing" class="fld">
          <label>Machine</label>
          <PickMenu v-model="form.machine" class="field-select" head="Machine" icons="machine" :options="machines" />
          <span class="hint">This machine, or an ssh host from your fleet.</span>
        </div>

        <div class="fld">
          <label for="automation-prompt">Prompt <b>*</b> <kbd class="fld-key">{{ keys.prompt }}</kbd></label>
          <!-- The thread composer, not a textarea: `/` inserts this entity's skill and
               `@` a mention, and both survive into the run — `runner.start` resolves
               them before a run id is spent. The box is the host's job (§DESIGN). -->
          <div class="cm cm-composer" :data-state="touched && errors.prompt ? 'error' : undefined">
            <SlashComposer
              id="automation-prompt"
              :agent="agent"
              :draft="form.prompt"
              :show-send="false"
              :show-attach="false"
              :show-enhance="false"
              machine="local"
              base-dir=""
              label="Automation prompt — / for a skill, @ to mention"
              placeholder="What this turn should do, in order — / skills · @ mentions"
              @update:draft="onPrompt"
            />
            <div class="cm-acts">
              <span class="cm-hint" :class="{ danger: touched && errors.prompt }">
                {{
                  touched && errors.prompt
                    ? errors.prompt
                    : 'Sent as the turn’s first message — / skills and @ mentions become tokens in it.'
                }}
              </span>
            </div>
          </div>
        </div>

        <div class="fld">
          <label>
            Starts on <b>*</b>
            <kbd v-if="form.kind === 'schedule'" class="fld-key">{{ keys.time }}</kbd>
            <kbd v-if="form.kind === 'schedule'" class="fld-key">{{ keys.days }}</kbd>
          </label>
          <div class="kinds" role="group" aria-label="Trigger kind">
            <button class="kind" type="button" :aria-pressed="form.kind === 'schedule' ? 'true' : 'false'" @click="form.kind = 'schedule'">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
                <circle cx="8" cy="8" r="5.6" />
                <path d="M8 4.9V8l2.2 1.6" />
              </svg>
              A schedule
            </button>
            <button class="kind" type="button" :aria-pressed="form.kind === 'webhook' ? 'true' : 'false'" @click="form.kind = 'webhook'">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
                <path d="M6.2 4.4L3 7.6l3.2 3.2M9.8 4.4L13 7.6l-3.2 3.2" />
              </svg>
              A webhook
            </button>
          </div>

          <ScheduleEditor v-if="form.kind === 'schedule'" v-model="form.schedule" :tz="scheduleTrigger.tz" />
          <WebhookSection
            v-else
            v-model:events="form.events"
            :automation="null"
            :workspace="workspace"
          />
          <span v-if="touched && errors.time" class="err">{{ errors.time }}</span>
        </div>

        <div class="fld">
          <label>Who it is for</label>
          <div class="radios" role="radiogroup" aria-label="Who it is for">
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.scope === 'personal' ? 'true' : 'false'"
              @click="form.scope = 'personal'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Just me</b>
                <span>It lives and fires on this machine; its output lands on your own shelf.</span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.scope === 'shared' ? 'true' : 'false'"
              @click="form.scope = 'shared'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>The workspace</b>
                <span>One record the whole team sees, fired once for the team by the shared server.</span>
              </span>
            </button>
          </div>
          <ul v-if="form.scope === 'shared'" class="confirm-list">
            <li v-for="fact in sharedFacts" :key="fact.k">
              <b>{{ fact.k }}</b>
              <span>{{ fact.v }}</span>
            </li>
          </ul>
        </div>

        <div class="fld">
          <label>Output <kbd class="fld-key">{{ keys.output }}</kbd></label>
          <div class="radios" role="radiogroup" aria-label="Output">
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.output === 'run_only' ? 'true' : 'false'"
              @click="form.output = 'run_only'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Run only</b>
                <span>The run row lands in the entity's history and nowhere else.</span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.output === 'artifact' ? 'true' : 'false'"
              @click="form.output = 'artifact'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Write an artifact</b>
                <span>The prompt says where. The page is written as HTML — the shelf reads Markdown as source.</span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.output === 'items' ? 'true' : 'false'"
              @click="form.output = 'items'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Write a report with work items</b>
                <span>
                  The same HTML page, with a work-items block Entity adds to the instructions — never to your prompt.
                  A run that names its items gets a Dispatch button.
                </span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.output === 'post' ? 'true' : 'false'"
              @click="form.output = 'post'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Post to Threads</b>
                <span>
                  The run writes the post (or a short chain) into its page; Entity checks every part and publishes it —
                  the model never does.
                </span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.output === 'message' ? 'true' : 'false'"
              @click="form.output = 'message'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Send a message</b>
                <span>
                  The run writes the message for a Discord channel or Telegram chat; Entity checks every part and
                  sends it only from the Outbox — or on its own when you tick Send automatically.
                </span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.output === 'kpi' ? 'true' : 'false'"
              @click="form.output = 'kpi'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>KPI check</b>
                <span>
                  The run measures each KPI target and writes a report with a metrics block; Entity reads it and draws
                  on track, off track or no value. The targets are set in Properties.
                </span>
              </span>
            </button>
          </div>
        </div>

        <!-- Post to Threads: the account, then who presses Publish. An account that
             cannot publish is drawn with its reason and is not pickable. -->
        <div v-if="form.output === 'post'" class="fld">
          <label>Post as</label>
          <p v-if="postAccounts === null" class="under-card">Reading the Threads accounts on this machine…</p>
          <p v-else-if="postAccountsError" class="under-card">{{ postAccountsError }}</p>
          <p v-else-if="!postAccounts.length" class="under-card">
            No Threads account on this machine yet — add one on the Threads connector page, then come back.
          </p>
          <div v-else class="radios" role="radiogroup" aria-label="Post as">
            <button
              v-for="row in postAccounts"
              :key="row.account"
              class="radio"
              type="button"
              role="radio"
              :disabled="!row.canPost"
              :aria-checked="form.post.account === row.account ? 'true' : 'false'"
              @click="form.post.account = row.account"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>@{{ row.account }}</b>
                <span>{{ row.canPost ? 'Can post — threads_content_publish' : `Cannot post: ${row.why}` }}</span>
              </span>
            </button>
          </div>
        </div>
        <div v-if="form.output === 'post'" class="fld">
          <label>Before it posts</label>
          <div class="radios" role="radiogroup" aria-label="Before it posts">
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.post.mode === 'review' ? 'true' : 'false'"
              @click="form.post.mode = 'review'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Review first</b>
                <span>Each draft waits in the Outbox on this automation's page. Publish is a button.</span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.post.mode === 'auto' ? 'true' : 'false'"
              @click="form.post.mode = 'auto'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Publish automatically</b>
                <span>Entity posts right after a run that finishes ok, through the same publish.</span>
              </span>
            </button>
          </div>
          <div v-if="form.post.mode === 'auto'" class="cx-said">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
              <path d="M8 2.2l5.6 10H2.4z" />
              <path d="M8 6.6v2.6M8 10.9v.1" />
            </svg>
            <p><b>No review.</b> {{ autoSentence(form.post.account) }}</p>
          </div>
        </div>

        <!-- Send a message: connector, destination and who presses Send. A blocked
             destination is drawn with its reason and cannot be selected. -->
        <div v-if="form.output === 'message'" class="fld">
          <label>Send to</label>
          <p v-if="messageChoices === null" class="under-card">Reading the Discord and Telegram destinations…</p>
          <p v-else-if="messageChoicesError" class="under-card">{{ messageChoicesError }}</p>
          <template v-else>
            <div class="radios" role="radiogroup" aria-label="Message connector">
              <button
                v-for="entry in messageChoices.connectors || []"
                :key="entry.connector"
                class="radio"
                type="button"
                role="radio"
                :aria-checked="form.message.connector === entry.connector ? 'true' : 'false'"
                @click="form.message.connector = entry.connector; form.message.destination = ''"
              >
                <span class="dot" aria-hidden="true"></span>
                <span class="tx">
                  <b>{{ entry.label }}</b>
                  <span>
                    {{ entry.connector === 'discord'
                      ? 'One webhook per channel'
                      : entry.credential?.configured ? `Bot token ${entry.credential.hint}` : 'Needs a bot token on the connector page' }}
                  </span>
                </span>
              </button>
            </div>
            <p v-if="!messageDestinations.length" class="under-card">
              No {{ messageConnector.label }} destination yet — add one on the {{ messageConnector.label }} connector page,
              then come back. Save stays refused until a destination is picked.
            </p>
            <div v-else class="radios" role="radiogroup" aria-label="Message destination">
              <button
                v-for="row in messageDestinations"
                :key="row.id"
                class="radio"
                type="button"
                role="radio"
                :disabled="!row.selectable"
                :aria-checked="form.message.destination === row.id ? 'true' : 'false'"
                @click="form.message.destination = row.id"
              >
                <span class="dot" aria-hidden="true"></span>
                <span class="tx">
                  <b>{{ row.name }}</b>
                  <span>{{ row.selectable ? row.word : `${row.word} — cannot be selected` }}</span>
                </span>
              </button>
            </div>
          </template>
        </div>
        <div v-if="form.output === 'message'" class="fld">
          <label>Before it sends</label>
          <label class="check-line">
            <input
              type="checkbox"
              :checked="form.message.mode === 'auto'"
              @change="form.message.mode = $event.target.checked ? 'auto' : 'review'"
            />
            <span><b>Send automatically</b> — off by default. Each draft waits in the Outbox; tick this only to send right after a run that finishes ok.</span>
          </label>
          <div v-if="form.message.mode === 'auto'" class="cx-said">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
              <path d="M8 2.2l5.6 10H2.4z" />
              <path d="M8 6.6v2.6M8 10.9v.1" />
            </svg>
            <p><b>No review.</b> {{ autoMessageSentence(pickedMessageDestination?.name || 'the destination above', form.message.connector) }}</p>
          </div>
        </div>

        <div class="fld">
          <label>If a firing is missed</label>
          <div class="radios" role="radiogroup" aria-label="If a firing is missed">
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.catchUp ? 'true' : 'false'"
              @click="form.catchUp = true"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Catch up</b>
                <span>Runs the most recent missed firing once, as soon as the machine is free.</span>
              </span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.catchUp ? 'false' : 'true'"
              @click="form.catchUp = false"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Skip</b>
                <span>A missed firing stays missed. The next one runs on the clock.</span>
              </span>
            </button>
          </div>
          <p class="under-card">
            Only if the firing is under
            <select v-model.number="form.catchUpWindow" class="win-sel" aria-label="Catch-up window">
              <option v-for="hours in windows" :key="hours" :value="hours">
                {{ hours === 0 ? 'any time' : `${hours} h` }}
              </option>
            </select>
            old — older ones stay in Missed.
          </p>
          <div class="cx-said">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
              <circle cx="8" cy="8" r="5.6" />
              <path d="M8 4.9V8l2.2 1.6" />
            </svg>
            <p>
              <b>A missed firing</b> runs once, when the machine is free —
              {{ form.catchUpWindow ? `skipped if older than ${windowWords}.` : 'however old it is.' }}
            </p>
          </div>
        </div>
      </div>

      <footer class="mo-foot">
        <span class="why">{{ why }}</span>
        <button class="btn" type="button" :disabled="busy" @click="close">Cancel</button>
        <button
          class="btn btn-primary"
          type="button"
          :disabled="!complete || busy"
          :title="editing ? 'Save' : `Create (${keys.create})`"
          @click="submit"
        >
          <template v-if="editing">{{ busy ? 'Saving…' : 'Save' }}</template>
          <template v-else>{{ busy ? 'Creating…' : 'Create' }} <kbd class="btn-kbd">{{ keys.create }}</kbd></template>
        </button>
      </footer>
    </div>
  </Teleport>
</template>
