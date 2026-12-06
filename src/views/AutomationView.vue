<script setup>
/**
 * One automation's page (§2.8): the prompt above the log, because the prompt *is*
 * the design.
 *
 * Two columns — what it does and what it did. The prompt is the turn's first
 * message and is edited in place; every run row below it is a line
 * `<ws>/runs/<runId>.jsonl` already holds. Nothing on this page is invented; the
 * next firings are derived from the trigger, the runs come from the runs store,
 * the deliveries from the record.
 *
 * `Pause` is not a disable (§F5a): the trigger, the saved next firing and the whole
 * history survive it, and `Resume` restores the cadence instead of recomputing one
 * from the click. An archived record (from a file written before delete existed)
 * keeps its row and turns the bar's primary verb into `Restore`; the way out is
 * `Delete…`, behind the confirmation that names what goes and what stays.
 *
 * The prompt is edited here, in the app's own Markdown editor — Editor and Source
 * over the one string the turn is started with — and saved through
 * `automations.update`. It is not a read-only `<pre>`.
 *
 * ponytail: `Edit` and `Duplicate` from the drawing are **not here**. Editing a
 * stored trigger is its own dialog (the create form is one branch of a two-branch
 * component), and a header with two buttons that do nothing is a header that lies
 * about what exists. Their addresses are the row menu and this head when the write
 * path behind them lands.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DeliveryLog from '@/components/automation/DeliveryLog.vue'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import ModelInput from '@/components/ModelInput.vue'
import PickMenu from '@/components/PickMenu.vue'
import ScheduleEditor from '@/components/automation/ScheduleEditor.vue'
import AutomationDeleteDialog from '@/components/automation/AutomationDeleteDialog.vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import AutomationRunDialog from '@/components/automation/AutomationRunDialog.vue'
import ArtifactDialog from '@/components/ArtifactDialog.vue'
import ArtifactIcon from '@/components/ArtifactIcon.vue'
import AutomationToast from '@/components/automation/AutomationToast.vue'
import PixelBackdrop from '@/components/PixelBackdrop.vue'
import GoalBackdrop from '@/components/goal/GoalBackdrop.vue'
import WebhookSection from '@/components/automation/WebhookSection.vue'
import EntityMark from '@/components/EntityMark.vue'
import { ARTIFACT_RULE, artifactsInRun } from '@/lib/runlog'
import { artifacts, loadArtifacts } from '@/stores/artifacts'
import { cancelRun, loadRuns, readRun, runs, startRun } from '@/stores/runs'
import {
  automationById,
  entityChoices,
  firingsOf,
  loadAutomations,
  setAutomationStatus,
  stampRun,
  updateAutomation,
} from '@/stores/automations'
import { colorById, markFor } from '@/composables/entityMark'
import { loadFleet, machineChoices } from '@/stores/fleet'
import { harnesses, loadModels } from '@/stores/harnesses'
import { hub, openArtifactPreview, toast } from '@/stores/hub'
import {
  CATCH_UP_WINDOWS,
  clockOf,
  DEFAULT_TIME,
  duration,
  gap,
  monthDayOf,
  outputWord,
  previewSentence,
  stampOf,
  WEBHOOK_EVENTS,
  WEEKDAYS,
} from '@/lib/schedule'

const route = useRoute()
const router = useRouter()
const workspace = computed(() => String(route.params.workspace || ''))
const id = computed(() => String(route.params.id || ''))
const record = computed(() => automationById(id.value))

const failure = ref('')
const starting = ref(false)
const editing = ref(false)
const saving = ref(false)
const edit = ref({
  name: '',
  entity: '',
  model: '',
  output: 'run_only',
  catchUp: true,
  catchUpWindow: 24,
  machine: 'local',
  time: DEFAULT_TIME,
  days: [],
  events: [],
})
const toastFor = ref(null)
const stopping = ref(false)
const openedRun = ref('')
/* `Delete…` is the page's, and the dialog names what goes before anything does */
const deleteOpen = ref(false)
/* The prompt is the design, so it is edited in the app's own editor, not read as
   a `<pre>`. `promptDraft` is seeded from the record whenever the page lands on
   a different automation; `promptDirty` is the only thing the save bar reads. */
const promptDraft = ref('')
const savingPrompt = ref(false)

const status = computed(() => (record.value?.blocked ? 'blocked' : record.value?.status || ''))
const statusWord = computed(
  () => ({ active: 'Active', paused: 'Paused', blocked: 'Blocked', archived: 'Archived' })[status.value] || '',
)
const readOnly = computed(() => record.value?.status === 'archived')
const webhook = computed(() => record.value?.trigger?.kind === 'webhook')
const firings = computed(() => (readOnly.value || record.value?.blocked ? [] : firingsOf(record.value, 3)))
const prompt = computed(() => String(record.value?.prompt || ''))
const chars = computed(() => new Intl.NumberFormat('en-GB').format(promptDraft.value.length))
const promptDirty = computed(() => promptDraft.value !== prompt.value)
const promptRows = computed(() => Math.min(24, Math.max(10, promptDraft.value.split('\n').length + 2)))

watch(
  () => record.value?.id,
  () => {
    promptDraft.value = prompt.value
  },
  { immediate: true },
)

async function savePrompt() {
  if (!record.value || readOnly.value || savingPrompt.value || !promptDirty.value) return
  savingPrompt.value = true
  failure.value = ''
  try {
    await updateAutomation(id.value, { prompt: promptDraft.value }, workspace.value)
    toast('Prompt saved')
  } catch (problem) {
    failure.value = problem?.message || 'The prompt was not saved.'
  } finally {
    savingPrompt.value = false
  }
}

const resetPrompt = () => (promptDraft.value = prompt.value)

/** This automation's own turns: same entity, same prompt. The log is the record. */
const history = computed(() => {
  const entity = record.value?.entity
  if (!entity) return []
  return runs.history
    .filter((run) => run.entity === entity && (!run.prompt || run.prompt === prompt.value))
    .slice(0, 8)
})

/* The hero wears the hue of the entity it runs as — the same colour its voxel mark
   is, so the two faces on this page agree. */
const heroColor = computed(() => {
  const entity = record.value?.entity
  if (!entity) return 'var(--accent)'
  const mark = markFor(workspace.value, entity, hub.agents.find((entry) => entry.name === entity)?.mark || null)
  return colorById(mark.color, mark.custom).hex
})
const scheduleSentence = computed(() => previewSentence(record.value?.trigger))
const scheduleNext = computed(() => firings.value[0] || '')
/** The one word on the schedule row. `Blocked` is not `Off`: the schedule is on
    and the machine it names is not answering, which is a different repair. */
const scheduleChip = computed(() =>
  record.value?.blocked
    ? { word: 'Blocked', status: 'blocked' }
    : readOnly.value || record.value?.status === 'paused'
      ? { word: 'Off', status: record.value?.status }
      : { word: 'On', status: 'active' },
)
const scheduleMeta = computed(() => {
  if (record.value?.blocked) return `${record.value.machine || 'a machine'} is not answering`
  if (scheduleNext.value) return `next ${stampOf(scheduleNext.value)}`
  return readOnly.value ? 'archived' : record.value?.status === 'paused' ? 'paused — the time is kept' : 'nothing scheduled'
})

/* The catch-up row reads the record's two fields and writes them one at a time;
   `Save edit` is still the one place the whole record lands. */
const catchUpOn = computed(() => record.value?.catchUp !== false)
const catchUpWindow = computed(() => {
  const hours = Number(record.value?.catchUpWindow)
  return CATCH_UP_WINDOWS.includes(hours) ? hours : 24
})
const catchUpLine = computed(() => {
  if (!catchUpOn.value) return 'a missed firing stays missed · the next one runs on the clock'
  if (!catchUpWindow.value) return 'caught up once when the machine is free'
  return `caught up once when the machine is free · only if under ${catchUpWindow.value} h old`
})

/** One field, the same verb `saveEdit` calls: a second store verb would drift. */
async function setCatchUp(patch) {
  failure.value = ''
  try {
    await updateAutomation(id.value, patch, workspace.value)
  } catch (problem) {
    failure.value = problem?.message || 'Those changes were not saved.'
  }
}

/** `''` is "this machine" on the record and `local` is how the fleet names it. */
const machineOptions = computed(() =>
  (machineChoices.value || []).map((entry) => ({
    id: entry.remote ? entry.id : 'local',
    label: entry.label,
    meta: entry.meta,
  })),
)

function startEdit() {
  const current = record.value
  if (!current) return
  const trigger = current.trigger || {}
  const weekly = trigger.days?.kind === 'weekly'
  edit.value = {
    name: current.name,
    entity: current.entity,
    model: current.model || '',
    output: current.output,
    catchUp: current.catchUp !== false,
    catchUpWindow: current.catchUpWindow ?? 24,
    machine: current.machine || 'local',
    time: trigger.time?.kind === 'at' ? trigger.time.time : DEFAULT_TIME,
    days: weekly ? [...trigger.days.daysOfWeek] : WEEKDAYS.map((day) => day.n),
    events: [...(trigger.events || [])],
  }
  editing.value = true
  loadModels(hub.agents.find((entry) => entry.name === current.entity)?.harness || '').catch(() => {})
}

const cancelEdit = () => (editing.value = false)

/** One write for the whole record: the page's edit never half-lands. */
async function saveEdit() {
  if (!record.value) return
  saving.value = true
  failure.value = ''
  try {
    const schedule = {
      kind: 'schedule',
      time: { kind: 'at', time: edit.value.time },
      days:
        edit.value.days.length === 7
          ? { kind: 'every' }
          : { kind: 'weekly', daysOfWeek: [...edit.value.days] },
      tz: record.value.trigger?.tz || '',
    }
    await updateAutomation(
      id.value,
      {
        name: edit.value.name,
        entity: edit.value.entity,
        model: edit.value.model,
        output: edit.value.output,
        catchUp: edit.value.catchUp,
        catchUpWindow: Number(edit.value.catchUpWindow),
        machine: edit.value.machine === 'local' ? '' : edit.value.machine,
        trigger:
          record.value.trigger?.kind === 'webhook'
            ? { ...record.value.trigger, events: [...edit.value.events] }
            : schedule,
      },
      workspace.value,
    )
    editing.value = false
  } catch (problem) {
    failure.value = problem?.message || 'Those changes were not saved.'
  } finally {
    saving.value = false
  }
}

function toggleEvent(event) {
  edit.value.events = edit.value.events.includes(event)
    ? edit.value.events.filter((entry) => entry !== event)
    : [...edit.value.events, event]
}

async function setStatus(next) {
  failure.value = ''
  try {
    await setAutomationStatus(id.value, next, workspace.value)
  } catch (problem) {
    failure.value = problem?.message || 'That was not saved.'
  }
}

/** The store answered with the whole list, so `record` is already gone; the page
    only has to leave the address of the thing it was showing. */
function onDeleted(record) {
  toast(`Deleted ${record?.name || 'the automation'}`)
  router.push({ name: 'automations', params: { workspace: workspace.value } })
}

async function runNow() {
  if (!record.value || record.value.blocked || readOnly.value) return
  starting.value = true
  failure.value = ''
  try {
    const answer = await startRun({
      name: record.value.entity,
      prompt: prompt.value,
      model: record.value.model || '',
      note: record.value.output === 'artifact' ? ARTIFACT_RULE : '',
    })
    if (answer?.runId) {
      toastFor.value = answer.runId
      await stampRun(id.value, answer.runId, workspace.value)
    }
    loadRuns(workspace.value).catch(() => {})
    loadArtifacts(workspace.value).catch(() => {})
  } catch (problem) {
    failure.value = problem?.message || 'The run could not start.'
  } finally {
    starting.value = false
  }
}

async function stop() {
  if (!toastFor.value) return
  stopping.value = true
  try {
    await cancelRun(toastFor.value)
    toast(`Stopped ${record.value?.name || 'the run'}`)
  } catch (problem) {
    toast(problem?.message || 'The run could not be stopped.')
  } finally {
    stopping.value = false
    toastFor.value = null
  }
}

/** per run id: the artifacts the shelf says that run wrote (see `src/lib/runlog.js`) */
const wroteByRun = computed(() => {
  const map = new Map()
  for (const run of history.value) map.set(run.id, artifactsInRun(run, artifacts.items))
  return map
})

const openArtifact = (item) => openArtifactPreview(item.id)

const modelChoices = computed(() => {
  const harness = hub.agents.find((entry) => entry.name === (editing.value ? edit.value.entity : record.value?.entity))?.harness
  return harnesses.models[harness]?.models || []
})

onMounted(() => {
  loadFleet().catch(() => {})
  loadArtifacts(workspace.value).catch(() => {})
  if (!runs.loaded || runs.workspace !== workspace.value) loadRuns(workspace.value).catch(() => {})
  if (!automationById(id.value)) loadAutomations(workspace.value)
})
</script>

<template>
  <div class="view detail-view automations-stage automations-page automation-view">
    <GoalBackdrop variant="sky" />
    <div class="entp-bar">
      <button
        class="back"
        type="button"
        aria-label="Back to automations"
        @click="router.push({ name: 'automations', params: { workspace } })"
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
          <path d="M9.8 3.6L5.4 8l4.4 4.4" />
        </svg>
      </button>
      <span class="ttl">{{ record?.name || 'Automation' }}</span>
      <span v-if="record" class="tag" :data-st="status">{{ statusWord }}</span>
      <div class="grow-r">
        <button
          v-if="!record?.blocked && !readOnly"
          class="btn btn-sm"
          type="button"
          @click="setStatus(record.status === 'paused' ? 'active' : 'paused')"
        >
          {{ record?.status === 'paused' ? 'Resume' : 'Pause' }}
        </button>
        <button
          v-if="record?.blocked"
          class="btn btn-sm btn-primary"
          type="button"
          @click="router.push({ name: 'machines', params: { workspace } })"
        >
          Bind a machine
        </button>
        <button
          v-else-if="readOnly"
          class="btn btn-sm btn-primary"
          type="button"
          @click="setStatus('active')"
        >
          Restore
        </button>
        <button
          v-else
          class="btn btn-sm btn-primary"
          type="button"
          :disabled="starting"
          :title="record?.blocked ? 'Bind a machine first — a blocked automation has nowhere to run.' : undefined"
          @click="runNow"
        >
          {{ starting ? 'Starting…' : 'Run now' }}
        </button>
      </div>
    </div>

    <div class="dwrap">
      <div v-if="!record" class="blank">
        <h3>That automation is not here</h3>
        <p>
          It may have been written in another workspace, or the file was edited outside the app.
          <router-link class="lnk" :to="{ name: 'automations', params: { workspace } }">Back to the list</router-link>
        </p>
      </div>

      <template v-else>
        <div v-if="failure" class="errbar" role="status">
          <div>
            <b>That was not saved</b>
            <p>{{ failure }}</p>
          </div>
        </div>

        <!-- The entity page's hero, in an automation's words: the face, the name, the
             promise and the facts on one band, with the pixel field sweeping behind
             it. Same component, same dark band, same `--hero` hue as the entity's own
             mark — so the page a row opens looks like the page its entity opens. -->
        <section class="entp-hero automation-hero" :style="{ '--hero': heroColor }">
          <PixelBackdrop variant="hero" :color="heroColor" :count="16" />
          <div class="entp-hero-inner">
            <header class="entp-idhead">
              <span class="automation-face" aria-hidden="true"><AutomationIcon :icon="record.icon" /></span>
              <div class="entp-title">
                <p class="eyebrow">Automation · {{ record.trigger?.kind === 'webhook' ? 'on a webhook' : 'on a clock' }}</p>
                <h1>{{ record.name }}</h1>
                <p class="entp-desc">{{ scheduleSentence }}</p>
                <div class="entp-chips">
                  <span class="state" :data-s="record.blocked ? 'fail' : record.status === 'active' ? 'ok' : 'sleep'">
                    <i aria-hidden="true"></i>{{ statusWord }}
                  </span>
                  <span class="entp-chip">{{ outputWord(record.output) }}</span>
                  <span class="entp-chip"><EntityMark mini :entity="record.entity" :workspace="workspace" />{{ record.entity }}</span>
                  <span class="entp-chip">run by {{ record.createdBy || 'a member' }}</span>
                  <span class="entp-chip">created {{ monthDayOf(record.createdAt) }}</span>
                </div>
              </div>
            </header>
          </div>
        </section>

        <div class="dgrid">
          <div class="dcol">
            <section class="panel">
              <div class="panel-h">
                <span class="t">Prompt</span>
                <span class="sm">{{ chars }} chars · {{ readOnly ? 'archived' : 'sent verbatim' }}</span>
              </div>
              <div class="panel-b prompt-b">
                <MarkdownEditor
                  v-model="promptDraft"
                  :rows="promptRows"
                  :disabled="readOnly || savingPrompt"
                  placeholder="Write the turn this automation starts…"
                />
                <div class="entp-savebar">
                  <span v-if="readOnly" class="entp-saved">Archived — restore it to edit.</span>
                  <span v-else-if="promptDirty" class="entp-dirty"><i></i> Unsaved changes</span>
                  <span v-else class="entp-saved">Markdown — the whole prompt, sent verbatim.</span>
                  <span v-if="!readOnly" class="r">
                    <button
                      v-if="promptDirty"
                      class="btn btn-sm"
                      type="button"
                      :disabled="savingPrompt"
                      @click="resetPrompt"
                    >
                      Reset
                    </button>
                    <button
                      class="btn btn-ink btn-sm"
                      type="button"
                      :disabled="savingPrompt || !promptDirty"
                      @click="savePrompt"
                    >
                      {{ savingPrompt ? 'Saving…' : 'Save prompt' }}
                    </button>
                  </span>
                </div>
              </div>
            </section>

            <section class="panel">
              <div class="panel-h">
                <span class="t">Triggers</span>
                <span class="sm">{{ webhook ? 1 : 2 }}</span>
              </div>
              <div class="panel-b">
                <div v-if="!webhook" class="trgrow">
                  <span class="mk2" aria-hidden="true">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3">
                      <circle cx="8" cy="8" r="5.6" />
                      <path d="M8 4.9V8l2.2 1.6" />
                    </svg>
                  </span>
                  <span class="b">
                    <b>{{ scheduleSentence }}</b>
                    <span>{{ record.trigger?.tz || 'this machine' }} · {{ scheduleMeta }}</span>
                  </span>
                  <span class="r">
                    <span class="tag" :data-st="scheduleChip.status">{{ scheduleChip.word }}</span>
                  </span>
                </div>

                <!-- The second trigger: what happens to a firing this machine
                     was not awake for. No button here starts one — that is the
                     automation's own job (`sweepCatchUp`). -->
                <div v-if="!webhook" class="trgrow">
                  <span class="mk2" aria-hidden="true">
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3">
                      <path d="M4.2 7a3.8 3.8 0 0 1 7.6 0v3l1.1 1.1H3.1L4.2 10V7z" />
                      <path d="M6.7 12.9a1.5 1.5 0 0 0 2.6 0" />
                    </svg>
                  </span>
                  <span class="b">
                    <b>If a firing is missed</b>
                    <span>{{ catchUpLine }}</span>
                  </span>
                  <span class="r">
                    <span class="cx-seg" role="group" aria-label="If a firing is missed">
                      <button
                        type="button"
                        :disabled="readOnly"
                        :aria-pressed="catchUpOn ? 'true' : 'false'"
                        @click="setCatchUp({ catchUp: true })"
                      >
                        Catch up
                      </button>
                      <button
                        type="button"
                        :disabled="readOnly"
                        :aria-pressed="catchUpOn ? 'false' : 'true'"
                        @click="setCatchUp({ catchUp: false })"
                      >
                        Skip
                      </button>
                    </span>
                    <select
                      class="win-sel"
                      aria-label="Catch-up window"
                      :disabled="readOnly"
                      :value="catchUpWindow"
                      @change="setCatchUp({ catchUpWindow: Number($event.target.value) })"
                    >
                      <option :value="6">6 h</option>
                      <option :value="24">24 h</option>
                      <option :value="72">72 h</option>
                      <option :value="0">any time</option>
                    </select>
                  </span>
                </div>

                <template v-else>
                  <div class="trgrow">
                    <span class="mk2" aria-hidden="true">
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3">
                        <path d="M6.2 4.4L3 7.6l3.2 3.2M9.8 4.4L13 7.6l-3.2 3.2" />
                      </svg>
                    </span>
                    <span class="b">
                      <b>Webhook · {{ (record.trigger?.events || []).length }} events</b>
                      <span>{{ (record.trigger?.events || []).join(' · ') }}</span>
                    </span>
                  </div>
                  <!-- The URL block is a sibling, not a child of `.b`: `.trgrow .b span`
                       is a two-line cell rule, and a hint nested inside it inherits
                       `display: block` and the mono micro voice. -->
                  <WebhookSection
                    compact
                    :automation="record"
                    :events="record.trigger?.events || []"
                    :workspace="workspace"
                  />
                </template>
              </div>
            </section>

            <section class="panel">
              <div class="panel-h">
                <span class="t">Runs</span>
                <span class="sm">last {{ history.length }} · from the run log</span>
              </div>
              <div class="panel-b">
                <div class="runs">
                  <div class="run-h">
                    <span>Started</span><span>Result</span><span>Wrote</span><span>Took</span>
                  </div>
                  <div v-if="!history.length" class="runs-empty">
                    Nothing has run yet. `Run now` starts one, and a schedule starts one when it fires.
                  </div>
                  <!-- A row that opens a dialog is a button, so it cannot *contain* the
                       artifact's button. The opener is a stretched layer under the row
                       and the artifact is a real control above it: two targets, no
                       nesting. -->
                  <div v-for="run in history" :key="run.id" class="run-r">
                    <button
                      class="run-open"
                      type="button"
                      :aria-label="`Open the run started ${stampOf(run.startedAt)}`"
                      @click="openedRun = run.id"
                    ></button>
                    <span>
                      {{ run.startedAt ? stampOf(run.startedAt) : '—' }}
                      <em
                        v-if="run.id === record.lastRun?.runId && record.lastRun?.caughtUpFrom"
                        class="caught-up"
                      >caught up {{ clockOf(record.lastRun.caughtUpFrom) }}</em>
                    </span>
                    <span class="why">
                      <span class="state" :data-s="run.status === 'ok' ? 'ok' : run.status === 'running' ? 'live' : 'fail'">
                        <i aria-hidden="true"></i>{{ run.status === 'canceled' ? 'stopped' : run.status }}
                      </span>
                      <template v-if="run.error"> · {{ run.error }}</template>
                    </span>
                    <span class="run-wrote-cell">
                      <template v-if="wroteByRun.get(run.id)?.length">
                        <button
                          class="run-art"
                          type="button"
                          :title="`Open ${wroteByRun.get(run.id)[0].name}`"
                          :aria-label="`Open the artifact ${wroteByRun.get(run.id)[0].name}`"
                          @click.stop="openArtifact(wroteByRun.get(run.id)[0])"
                        >
                          <ArtifactIcon :kind="wroteByRun.get(run.id)[0].kind" :ext="wroteByRun.get(run.id)[0].ext" />
                          <span>{{ wroteByRun.get(run.id)[0].name }}</span>
                        </button>
                        <em v-if="wroteByRun.get(run.id).length > 1">+{{ wroteByRun.get(run.id).length - 1 }}</em>
                      </template>
                      <template v-else>—</template>
                    </span>
                    <span>{{ run.ms === null || run.ms === undefined ? '—' : duration(run.ms) }}</span>
                  </div>
                </div>
              </div>
            </section>
          </div>

          <div class="dcol">
            <section class="panel">
              <div class="panel-h">
                <span class="t">Properties</span>
                <button v-if="!editing && !readOnly" class="lnk" type="button" @click="startEdit">Edit</button>
                <span v-else-if="editing" class="sm">editing · one save</span>
              </div>
              <div v-if="editing" class="panel-b pedit">
                <p class="pf">
                  <label for="auto-edit-name">Name</label>
                  <input id="auto-edit-name" v-model="edit.name" class="acct-input" type="text" maxlength="96" />
                </p>
                <div class="pf">
                  <span>Entity</span>
                  <PickMenu v-model="edit.entity" class="field-select" head="Entity" icons="entity" :options="entityChoices" />
                </div>
                <div class="pf">
                  <span>Model</span>
                  <ModelInput v-model="edit.model" :options="modelChoices" label="Model" />
                  <!-- the override is the one field of the turn an automation owns; the
                       harness and its instructions stay the entity's -->
                  <span class="pf-h">Empty means the entity's own model.</span>
                </div>
                <div class="pf">
                  <span>Output</span>
                  <div class="seg" role="group" aria-label="Output">
                    <button type="button" :aria-pressed="edit.output === 'run_only' ? 'true' : 'false'" @click="edit.output = 'run_only'">Run only</button>
                    <button type="button" :aria-pressed="edit.output === 'artifact' ? 'true' : 'false'" @click="edit.output = 'artifact'">Write an artifact</button>
                  </div>
                </div>
                <div class="pf">
                  <span>If a firing is missed</span>
                  <div class="seg" role="group" aria-label="If a firing is missed">
                    <button type="button" :aria-pressed="edit.catchUp ? 'true' : 'false'" @click="edit.catchUp = true">Catch up</button>
                    <button type="button" :aria-pressed="edit.catchUp ? 'false' : 'true'" @click="edit.catchUp = false">Skip</button>
                  </div>
                  <p class="under-card">
                    Only if the firing is under
                    <select v-model.number="edit.catchUpWindow" class="win-sel" aria-label="Catch-up window">
                      <option :value="6">6 h</option>
                      <option :value="24">24 h</option>
                      <option :value="72">72 h</option>
                      <option :value="0">any time</option>
                    </select>
                    old — older ones stay in Missed.
                  </p>
                </div>
                <div class="pf">
                  <span>Machine</span>
                  <PickMenu v-model="edit.machine" class="field-select" head="Machine" icons="machine" :options="machineOptions" />
                  <span class="pf-h">This machine, or an ssh host from your fleet.</span>
                </div>
                <div class="pf">
                  <span>Trigger</span>
                  <template v-if="record.trigger?.kind === 'webhook'">
                    <div class="events" role="group" aria-label="Webhook events">
                      <button
                        v-for="event in WEBHOOK_EVENTS"
                        :key="event"
                        class="ev"
                        type="button"
                        :aria-pressed="edit.events.includes(event) ? 'true' : 'false'"
                        @click="toggleEvent(event)"
                      >
                        <span v-if="edit.events.includes(event)" aria-hidden="true">✓</span>{{ event }}
                      </button>
                    </div>
                  </template>
                  <template v-else>
                    <ScheduleEditor
                      :model-value="{ time: edit.time, days: edit.days }"
                      @update:model-value="edit.time = $event.time; edit.days = $event.days"
                    />
                  </template>
                </div>
                <p v-if="failure" class="pf-err">{{ failure }}</p>
                <div class="pf-foot">
                  <button class="btn btn-sm" type="button" :disabled="saving" @click="cancelEdit">Cancel</button>
                  <button class="btn btn-sm btn-primary" type="button" :disabled="saving" @click="saveEdit">
                    {{ saving ? 'Saving…' : 'Save' }}
                  </button>
                </div>
              </div>
              <div v-else class="panel-b">
                <dl class="props">
                  <div class="prop"><dt>Status</dt><dd><span class="tag" :data-st="status">{{ statusWord }}</span></dd></div>
                  <div class="prop">
                    <dt>Entity</dt>
                    <dd>
                      <span class="c-agent">
                        <span class="ent">
                          <EntityMark animate :entity="record.entity" :workspace="workspace" />
                          <span class="ent-nm">{{ record.entity }}</span>
                        </span>
                      </span>
                    </dd>
                  </div>
                  <div class="prop"><dt>Model</dt><dd class="mono">{{ record.model || 'the entity\'s own' }}</dd></div>
                  <div class="prop"><dt>Machine</dt><dd class="mono">{{ record.machine || 'this machine' }}</dd></div>
                  <div class="prop"><dt>Output</dt><dd>{{ outputWord(record.output) }}</dd></div>
                  <div class="prop">
                    <dt>Last run</dt>
                    <dd class="mono">
                      {{ record.lastRun ? `${clockOf(record.lastRun.at)} · ${duration(record.lastRun.ms)}` : 'never ran' }}
                    </dd>
                  </div>
                  <div class="prop">
                    <dt>Created by</dt>
                    <dd>{{ record.createdBy || 'a member' }} <span class="mono">{{ monthDayOf(record.createdAt) }}</span></dd>
                  </div>
                </dl>
              </div>
            </section>

            <section v-if="webhook" class="panel">
              <div class="panel-h">
                <span class="t">Deliveries</span>
                <span class="sm">last 5 · kept 7 days</span>
              </div>
              <div class="panel-b">
                <DeliveryLog :deliveries="record.deliveries || []" />
              </div>
            </section>

            <section class="panel">
              <div class="panel-h">
                <span class="t">Next firings</span>
                <span class="sm">{{ webhook ? 'on an event' : 'computed' }}</span>
              </div>
              <div class="panel-b">
                <div v-if="webhook" class="trgrow">
                  <span class="b">
                    <b>No clock</b>
                    <span>a webhook starts it — {{ (record.trigger?.events || []).join(', ') || 'no event ticked' }}</span>
                  </span>
                </div>
                <div v-else-if="!firings.length" class="trgrow">
                  <span class="b">
                    <b>—</b>
                    <span>{{ readOnly ? 'archived' : record.blocked ? 'needs a machine' : 'paused' }}</span>
                  </span>
                </div>
                <div v-for="when in firings" :key="when" class="trgrow">
                  <span class="b">
                    <b>{{ stampOf(when) }}</b>
                    <span>{{ gap(new Date(), when) }}</span>
                  </span>
                </div>
              </div>
            </section>

            <section class="panel">
              <div class="panel-h"><span class="t">Danger</span></div>
              <div class="panel-b">
                <div class="danger-row">
                  <button v-if="readOnly" class="btn btn-sm" type="button" @click="setStatus('active')">Restore</button>
                  <button class="btn btn-sm btn-danger" type="button" @click="deleteOpen = true">Delete…</button>
                </div>
                <p class="ctx-note">
                  Deleting removes the saved turn and its webhook token for good. The runs it already started stay
                  in the entity's history.
                </p>
              </div>
            </section>
          </div>
        </div>
      </template>
    </div>

    <AutomationRunDialog
      v-if="openedRun"
      :run-id="openedRun"
      :automation="record"
      :workspace="workspace"
      @open-artifact="openArtifact"
      @close="openedRun = ''"
    />

    <AutomationDeleteDialog
      :open="deleteOpen"
      :automation="record"
      :workspace="workspace"
      @close="deleteOpen = false"
      @deleted="onDeleted"
    />

    <!-- The artifact page as a dialog over the run it was written by: a run's
         `Wrote` cell is a quick look, not a navigation. Same surface a chat or a
         goal opens for its files. -->
    <ArtifactDialog />

    <AutomationToast
      v-if="toastFor"
      :run-id="toastFor"
      :busy="stopping"
      @stop="stop"
      @close="toastFor = null"
    />
  </div>
</template>
