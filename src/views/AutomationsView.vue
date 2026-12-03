<script setup>
/**
 * Automations — the destination's landing page (§2.1).
 *
 * A list you scan, not a gallery: one row per automation with its entity, its
 * trigger, its status and its last run, sorted blocked first, then paused, then
 * active by the soonest firing, then archived. The question one row answers is
 * "is it still running, and when next?" — opening a page must not be the price of
 * asking it.
 *
 * The dialog is the page's, not the row's: `Run now`, `Pause` and `Archive` all
 * answer here, and the composer is one component with two branches.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AutomationDialog from '@/components/automation/AutomationDialog.vue'
import AutomationRow from '@/components/automation/AutomationRow.vue'
import NavIcon from '@/components/NavIcon.vue'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { outputWord, whenText } from '@/lib/schedule'
import {
  automate,
  automations,
  loadAutomations,
  setAutomationStatus,
  stampRun,
  statusCounts,
} from '@/stores/automations'
import { loadEntities } from '@/stores/entities'
import { startRun } from '@/stores/runs'
import { loadFleet } from '@/stores/fleet'
import { toast } from '@/stores/hub'
import { plural } from '@/lib/transfer'

const route = useRoute()
const router = useRouter()
const workspace = computed(() => String(route.params.workspace || ''))

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'paused', label: 'Paused' },
  { id: 'blocked', label: 'Blocked' },
]
const filter = ref('all')
const dialog = ref(false)
const template = ref(null)
const fresh = ref('')

/* Six starting points, each a prompt somebody already writes by hand. `Use`
   pre-fills the dialog and creates nothing: the form still has to be submitted,
   which is what keeps a template a starting point rather than a side effect. The
   entity is the one field a template cannot know — it names a job, not an entity
   in this workspace. */
const TEMPLATES = [
  {
    name: 'Morning brief',
    entity: '',
    icon: 'news',
    output: 'artifact',
    summary: 'Read the connectors that changed overnight and write the two-minute version.',
    prompt:
      '1. Read every connector that changed since the last run.\n2. Write a two-minute brief: what moved, what broke, what needs a decision today.\n3. Save it as artifacts/briefs/<date>.md and link the three source rows underneath.\n4. If nothing moved, write one line saying so — do not pad it.',
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '07:00' },
      days: { kind: 'weekly', daysOfWeek: [1, 2, 3, 4, 5] },
    },
  },
  {
    name: 'Pull request triage',
    entity: '',
    icon: 'agent',
    output: 'run_only',
    summary: 'When a pull request opens, read the diff, label it, and say who should review it.',
    prompt:
      '1. Read the diff of the pull request named in the payload.\n2. Label it from what changed, not from the title.\n3. Name the person who last touched the files it changes.\n4. Answer in one comment; do not approve and do not request changes.',
    trigger: { kind: 'webhook', events: ['pull_request.opened'] },
  },
  {
    name: 'Release notes draft',
    entity: '',
    icon: 'artifact',
    output: 'artifact',
    summary: "Collect everything merged since the last tag and write the notes in the changelog's voice.",
    prompt:
      "1. Collect everything merged since the last tag.\n2. Write the notes in the changelog's voice: what changed for a person first, then what changed under it.\n3. Save them as artifacts/releases/<tag>.md.\n4. Leave the version number to a person — that is the decision this run does not make.",
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '16:30' },
      days: { kind: 'weekly', daysOfWeek: [5] },
    },
  },
  {
    name: 'Stale entity sweep',
    entity: '',
    icon: 'grid',
    output: 'run_only',
    summary: 'Find entities nobody has opened in 30 days and list them, with what each one was for.',
    prompt:
      '1. Find the entities nobody has opened in 30 days.\n2. List each one with what it was for, in its own words.\n3. Do not edit, merge or delete anything — the list is the whole output.',
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '18:00' },
      days: { kind: 'every' },
    },
  },
  {
    name: 'Connector health report',
    entity: '',
    icon: 'mcp',
    output: 'artifact',
    summary: 'Probe every connector and write the one that is failing, with the error it returns.',
    prompt:
      '1. Probe every connector that is installed in this workspace.\n2. Write the one that is failing, with the error it returns and the row that shows it.\n3. If every one answers, write one line saying so.\n4. Save it as artifacts/health/<date>.md.',
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '06:00' },
      days: { kind: 'every' },
    },
  },
  {
    name: 'Weekly ops digest',
    entity: '',
    icon: 'artifact',
    output: 'run_only',
    summary: "Summarise the week's runs, what failed, and how much each harness cost.",
    prompt:
      "1. Read this week's runs.\n2. Summarise what ran, what failed and how much each harness cost.\n3. Name the one automation whose failures would matter next week.\n4. Keep it under a screen.",
    trigger: {
      kind: 'schedule',
      time: { kind: 'at', time: '09:00' },
      days: { kind: 'weekly', daysOfWeek: [1] },
    },
  },
].map((entry) => ({ ...entry, uses: templateUses(entry) }))

/** The `uses` line is generated from the prefill, so a template cannot claim a
    schedule it does not carry. */
function templateUses(entry) {
  const head =
    entry.trigger.kind === 'webhook'
      ? `Webhook · ${entry.trigger.events[0]}`
      : `${whenText(entry.trigger).when} ${whenText(entry.trigger).time}`
  return `${head} · ${outputWord(entry.output)}`
}

const counts = computed(() => statusCounts())
const rows = computed(() =>
  automations.items.filter((row) => {
    if (filter.value === 'all') return true
    if (filter.value === 'blocked') return row.blocked
    if (filter.value === 'active') return row.status === 'active' && !row.blocked
    return row.status === filter.value
  }),
)
/* the skeleton is the first read, not every re-read: a second read keeps the
   rows it already has, so the table never blinks */
const loading = computed(() => !automations.loaded)
const total = computed(() => counts.value.all)
const newKey = shortcutLabel('new-automation')

function openDialog(from = null) {
  template.value = from
  dialog.value = true
}

async function create(form) {
  return await automate(form, workspace.value)
}

function onCreated(record) {
  dialog.value = false
  template.value = null
  fresh.value = record?.id || ''
  window.setTimeout(() => (fresh.value = ''), 240)
}

async function onStatus(id, status) {
  try {
    await setAutomationStatus(id, status, workspace.value)
  } catch (problem) {
    toast(problem?.message || 'That was not saved.')
  }
}

/**
 * `Run now` starts a real turn through the one path there is — the same call the
 * entity page and the composer use — so the run lands in `<ws>/runs/<runId>.jsonl`
 * and nowhere else. A blocked automation refuses: the verb on that row is
 * `Bind a machine`, because a queued run is a fifth state the four words cannot
 * express (§10.2).
 */
async function runNow(record) {
  if (!record || record.blocked) return
  try {
    /* the existing turn path, whole: it starts the process, records the live row
       and answers with the run id the log file is named after */
    const answer = await startRun({ name: record.entity, prompt: record.prompt })
    if (answer?.runId) await stampRun(record.id, answer.runId, workspace.value)
    toast(`Run started — ${record.name}`)
  } catch (problem) {
    toast(problem?.message || 'The run could not start.')
  }
}

function onAction(action, record) {
  if (action === 'run') return runNow(record)
  if (action === 'bind') return router.push({ name: 'machines', params: { workspace: workspace.value } })
  if (action === 'pause') return onStatus(record.id, 'paused')
  if (action === 'resume') return onStatus(record.id, 'active')
  if (action === 'archive') return onStatus(record.id, 'archived')
  if (action === 'restore') return onStatus(record.id, 'active')
}

/* The page's own key. The same combo opens a new thread everywhere else in the
   shell, so this listens in the
   capture phase and stops the event before the shell's bubble-phase handler sees
   it — one key, one dialog. Same rule as the entity page's chat key. */
function onKey(event) {
  if (!matchesShortcut('new-automation', event)) return
  if (dialog.value) return
  event.preventDefault()
  event.stopPropagation()
  openDialog()
}

onMounted(() => {
  loadFleet().catch(() => {})
  loadEntities(workspace.value).catch(() => {})
  if (!automations.loaded || automations.workspace !== workspace.value) loadAutomations(workspace.value)
})
onMounted(() => window.addEventListener('keydown', onKey, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true))
</script>

<template>
  <div class="view detail-view automations-stage">
    <div class="automations-page">
      <header class="page-head">
        <div>
          <div class="board-eyebrow">Automations</div>
          <h1>Automations</h1>
          <p class="page-sub">
            {{ automations.loaded ? `${total} on this workspace` : 'Reading the list' }}. A saved turn with a
            reason to start it — once on a clock or on a webhook, and the run lands in the entity's own history.
            <b>Blocked first</b>, then the soonest firing.
          </p>
        </div>
        <div class="head-actions">
          <!-- The two views of these records, in the same corner on both pages: the
               month is the list transposed, so getting from one to the other must not
               need the address bar. Links, not buttons — they change the route, so
               the pressed one is `aria-current`, not `aria-pressed`. -->
          <nav class="seg automations-seg" aria-label="View">
            <router-link :to="{ name: 'automations', params: { workspace } }" aria-current="page">
              List <span class="n">{{ total }}</span>
            </router-link>
            <router-link :to="{ name: 'automations-calendar', params: { workspace } }">Month</router-link>
          </nav>
          <div class="seg automations-seg" role="group" aria-label="Filter by status">
            <button
              v-for="entry in FILTERS"
              :key="entry.id"
              type="button"
              :aria-pressed="filter === entry.id ? 'true' : 'false'"
              @click="filter = entry.id"
            >
              {{ entry.label }} <span class="n">{{ counts[entry.id] }}</span>
            </button>
          </div>
          <button class="btn btn-primary" type="button" @click="openDialog()">
            New automation <span class="btn-kbd">{{ newKey }}</span>
          </button>
        </div>
      </header>

      <div v-if="automations.error" class="errbar" role="status">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
          <path d="M8 2.6l5.8 10.8H2.2z" />
          <path d="M8 6.4v3.1M8 11.4v.1" />
        </svg>
        <div>
          <b>Could not read the automation list</b>
          <p>{{ automations.error }}</p>
          <div class="err-actions">
            <button class="btn btn-sm" type="button" @click="loadAutomations(workspace)">Retry</button>
          </div>
        </div>
      </div>

      <div v-if="loading" class="alist" aria-busy="true" aria-label="Reading the automation list">
        <div class="ahead"><span></span><span>Name</span><span>Entity</span><span>Trigger</span><span>Status</span><span>Last run</span><span></span></div>
        <div class="arows" aria-hidden="true">
          <div v-for="n in 3" :key="n" class="arow">
            <span class="ico"><span class="skel" :style="{ width: '22px', height: '22px', borderRadius: 'var(--r-xs)' }"></span></span>
            <span class="nm">
              <span class="skel" :style="{ width: `${64 - n * 8}%`, height: '12px' }"></span>
              <span class="skel" :style="{ width: `${38 - n * 3}%`, height: '9px', marginTop: '3px' }"></span>
            </span>
            <span class="c-agent"><span class="skel" :style="{ width: '64px', height: '16px' }"></span></span>
            <span class="c-trg"><span class="skel" :style="{ width: '70%', height: '12px' }"></span></span>
            <span class="c-st"><span class="skel" :style="{ width: '48px', height: '14px' }"></span></span>
            <span class="c-last"><span class="skel" :style="{ width: '70%', height: '12px' }"></span></span>
            <span></span>
          </div>
        </div>
      </div>

      <template v-else-if="!automations.items.length">
        <div class="blank">
          <NavIcon name="clock" />
          <h3>No automations yet</h3>
          <p>
            An automation is a saved turn with a reason to start it. Pick a starting point — you can edit
            every word of it before it exists.
          </p>
          <div class="row">
            <button class="btn btn-primary" type="button" @click="openDialog()">New automation</button>
          </div>
        </div>
        <div class="cxns">
          <button v-for="(entry, index) in TEMPLATES" :key="entry.name" class="cxn" type="button" @click="openDialog(entry)">
            <span class="cxn-mk">{{ String(index + 1).padStart(2, '0') }}</span>
            <span class="cxn-b">
              <b>{{ entry.name }}</b>
              <span>{{ entry.summary }}</span>
              <span class="uses">{{ entry.uses }}</span>
            </span>
            <span class="go">Use</span>
          </button>
        </div>
      </template>

      <template v-else>
        <div class="alist">
          <div class="ahead">
            <span></span><span>Name</span><span>Entity</span><span>Trigger</span><span>Status</span><span>Last run</span><span></span>
          </div>
          <div v-if="rows.length" class="arows">
            <AutomationRow
              v-for="row in rows"
              :key="row.id"
              :automation="row"
              :fresh="fresh === row.id"
              :workspace="workspace"
              @action="onAction"
            />
          </div>
          <p v-else class="pempty">
            No automation is <b>{{ filter }}</b>. The filter is still the one you set — <b>All</b> shows every
            row, archived included.
          </p>
        </div>

        <div v-if="counts.blocked" class="notebar" role="status">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
            <circle cx="8" cy="8" r="5.6" />
            <path d="M8 7.2v3.4M8 5.4v.1" />
          </svg>
          <p>
            <b>Waiting for a machine.</b>
            {{ counts.blocked === 1 ? 'One automation cannot run' : `${counts.blocked} automations cannot run` }}
            until a harness is bound.
          </p>
          <div class="grow-r">
            <button class="btn btn-sm" type="button" @click="router.push({ name: 'machines', params: { workspace } })">
              Bind a machine
            </button>
          </div>
        </div>

        <p class="ctx-note">
          Sorted <b>blocked → paused → active → archived</b>, then by the soonest firing, so the thing that is
          quietly not running is never below the fold. A paused automation keeps its trigger, its next firing
          and its history.
        </p>
      </template>
    </div>

    <AutomationDialog
      v-if="dialog"
      :workspace="workspace"
      :template="template"
      :taken="automations.items.map((row) => row.name)"
      :create="create"
      @close="dialog = false"
      @created="onCreated"
    />
  </div>
</template>
