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
import AutomationDialog from '@/components/automation/AutomationDialog.vue'
import DeliveryLog from '@/components/automation/DeliveryLog.vue'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import AutomationDeleteDialog from '@/components/automation/AutomationDeleteDialog.vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import AutomationRunDialog from '@/components/automation/AutomationRunDialog.vue'
import AutomationRunDeleteDialog from '@/components/automation/AutomationRunDeleteDialog.vue'
import AutomationDispatchDialog from '@/components/automation/AutomationDispatchDialog.vue'
import AutomationDispatchSettings from '@/components/automation/AutomationDispatchSettings.vue'
import AutomationOutbox from '@/components/automation/AutomationOutbox.vue'
import AutomationKpis from '@/components/automation/AutomationKpis.vue'
import AutomationKpiTargets from '@/components/automation/AutomationKpiTargets.vue'
import ArtifactDialog from '@/components/ArtifactDialog.vue'
import ArtifactIcon from '@/components/ArtifactIcon.vue'
import PromptEnhanceDialog from '@/components/PromptEnhanceDialog.vue'
import PixelBackdrop from '@/components/PixelBackdrop.vue'
import WebhookSection from '@/components/automation/WebhookSection.vue'
import EntityMark from '@/components/EntityMark.vue'
import { artifactsInRun, noteFor, runsOfAutomation, shelfOf } from '@/lib/runlog'
import { dispatchGaps, executorWord, kindWord, pickWord, prStageWord, PRIORITY_WORDS, reviewRunCell, runCell, serverCell } from '@/lib/dispatch'
import AutomationReviewLoop from '@/components/automation/AutomationReviewLoop.vue'
import { AUTO_POST_CAP, postCell } from '@/lib/outbox'
import { artifacts, loadArtifacts } from '@/stores/artifacts'
import { cancelRun, loadRuns, runs, startRun } from '@/stores/runs'
import {
  automate,
  automationById,
  automations,
  clearFailedAutomationRuns,
  dispatchRun,
  firesOnWords,
  firingsOf,
  isShared,
  rightsOf,
  answerBoardPrompt,
  loadDispatches,
  reviewLoop,
  loadOutbox,
  runItems,
  loadAutomations,
  loadSchedulerStatus,
  setAutomationStatus,
  stampRun,
  updateAutomation,
} from '@/stores/automations'
import { colorById, markFor } from '@/composables/entityMark'
import { loadFleet } from '@/stores/fleet'
import { hub, openArtifactPreview, toast } from '@/stores/hub'
import {
  CATCH_UP_WINDOWS,
  clockOf,
  duration,
  gap,
  monthDayOf,
  outputWord,
  onceState,
  previewSentence,
  stampOf,
  STATUS_WORDS,
  statusOf,
} from '@/lib/schedule'

const route = useRoute()
const router = useRouter()
const workspace = computed(() => String(route.params.workspace || ''))
const id = computed(() => String(route.params.id || ''))
const record = computed(() => automationById(id.value))

const failure = ref('')
const starting = ref(false)
const openedRun = ref('')
/* `Delete…` is the page's, and the dialog names what goes before anything does */
const deleteOpen = ref(false)
/* The prompt is the design, so it is edited in the app's own editor, not read as
   a `<pre>`. `promptDraft` is seeded from the record whenever the page lands on
   a different automation; `promptDirty` is the only thing the save bar reads. */
const promptDraft = ref('')
const savingPrompt = ref(false)

/* the same word the list prints — `Done` for a once-trigger that ran (ENTITY-106) */
const status = computed(() => (record.value ? statusOf(record.value) : ''))
const statusWord = computed(() => STATUS_WORDS[status.value] || '')
const once = computed(() => (record.value ? onceState(record.value) : ''))
const readOnly = computed(() => record.value?.status === 'archived')
/* Who it is for, and what this account may do with it (ENTITY-108). A shared
   record's rights are the main process's answer; the page draws only the verbs
   it would accept, so a member reads, runs, and sees no Edit. */
const shared = computed(() => isShared(record.value))
const can = computed(() => rightsOf(record.value))
const locked = computed(() => readOnly.value || !can.value.edit)
const scopeFact = computed(() =>
  shared.value
    ? `${firesOnWords(record.value)} · output on artifacts/${shelfOf(record.value)}/`
    : 'fires on this machine · output on your own shelf',
)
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
  if (!record.value || locked.value || savingPrompt.value || !promptDirty.value) return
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

/* The enhance dialog rewrites this field and nothing else: it runs no turn and
   writes no record until the prompt's own Save. */
const enhancing = ref(false)

function onEnhanced({ text }) {
  promptDraft.value = String(text || '')
  enhancing.value = false
  toast('Prompt enhanced — Save to keep it')
}

/**
 * This automation's own turns: the runs that name it.
 *
 * Not "runs whose prompt equals the saved prompt" — that read the prompt as
 * identity, so editing the prompt (the one thing this page exists to do) sent the
 * whole log away with no way back, though every run file was still on disk. The
 * run says whose it is (`automation`), the fallback is in `runsOfAutomation`.
 */
/* A shared record's runs that ran on another machine — the shared server, a
   teammate's Run now — are summaries here: when, how it ended, how long, what it
   wrote. Never the transcript, so the row has no timeline to open. */
const SUMMARY_STATUS = { ok: 'ok', failed: 'error', stopped: 'canceled', running: 'running' }
const summaryRuns = computed(() =>
  (shared.value ? record.value?.summaries || [] : []).map((summary) => ({
    id: summary.runId,
    automation: record.value.id,
    entity: record.value.entity,
    startedAt: summary.at,
    status: SUMMARY_STATUS[summary.state] || 'error',
    ms: summary.state === 'running' ? null : summary.ms,
    summary,
  })),
)
const allRuns = computed(() => {
  const local = runsOfAutomation(runs.history, record.value)
  const here = new Set(local.map((run) => run.id))
  return [...local, ...summaryRuns.value.filter((run) => !here.has(run.id))].sort((a, b) =>
    String(b.startedAt || '').localeCompare(String(a.startedAt || '')),
  )
})
const history = computed(() => allRuns.value.slice(0, 8))

/* The hero's level, on the entity page's own arithmetic: there, a conversation is
   a chapter worth 20 XP and a turn a line worth 10; here the chapter is a run of
   this automation. Same badge, same track, same three facts — the page a row
   opens reads like the page its entity opens. */
const runCount = computed(() => allRuns.value.length)
const stoppedRuns = computed(() => allRuns.value.filter((run) => run.status === 'canceled').length)
const experience = computed(() => runCount.value * 20)
const level = computed(() => Math.floor(experience.value / 100) + 1)
const levelXp = computed(() => experience.value % 100)
const levelLabel = computed(() => String(level.value).padStart(2, '0'))

/* The hero wears the hue of the entity it runs as — the same colour its voxel mark
   is, so the two faces on this page agree. */
const heroColor = computed(() => {
  const entity = record.value?.entity
  if (!entity) return 'var(--accent)'
  const mark = markFor(workspace.value, entity, hub.agents.find((entry) => entry.name === entity)?.mark || null)
  return colorById(mark.color, mark.custom).hex
})
const scheduleSentence = computed(() => previewSentence(record.value?.trigger))
/* The panel's Last run fact: the clock, then what the run's own exit said. A run
   this app stopped says `stopped` and never `failed · exit 143` — the number is
   the signal's, not the model's, and the run dialog names who stopped it. */
const lastRunFact = computed(() => {
  const last = record.value?.lastRun
  if (!last?.at) return 'never ran'
  const at = clockOf(last.at)
  if (last.canceled === true) return `${at} · stopped`
  if (last.ok === false) {
    return `${at} · failed${Number.isFinite(last.exit) && last.exit !== 0 ? ` · exit ${last.exit}` : ''}`
  }
  return `${at} · ${duration(last.ms)}`
})
const scheduleNext = computed(() => firings.value[0] || '')
const scheduleMeta = computed(() => {
  if (record.value?.blocked) return `${record.value.machine || 'a machine'} is not answering`
  /* printed in the record's own zone: the zone's name sits beside it */
  if (scheduleNext.value) return `next ${stampOf(scheduleNext.value, record.value?.trigger?.tz)}`
  if (once.value === 'done') return 'done — it ran once, nothing is scheduled again'
  if (once.value === 'missed') return 'missed — edit the date to run it'
  return readOnly.value ? 'archived' : record.value?.status === 'paused' ? 'paused — the time is kept' : 'nothing scheduled'
})

/* What the clock last did with this record — the one fact a person cannot see
   in the run list when the answer was "not run": a skip or a refused start. */
const lastFiringFact = computed(() => {
  const firing = record.value?.lastFiring
  if (!firing?.occurrence) return ''
  const at = stampOf(firing.occurrence, record.value?.trigger?.tz)
  if (firing.outcome === 'skipped') return `${at} · skipped — the previous run was still going`
  if (firing.outcome === 'failed') return `${at} · did not start — ${firing.reason || 'the runner refused it'}`
  return `${at} · started on the clock`
})
/* The Next-firings head says whether a clock is actually ticking in the process
   this page talks to, and when it last looked — not a promise, a reading. */
const clockFact = computed(() => {
  /* a shared record's clock is the shared server's, not this process's */
  if (shared.value && record.value?.firesOn !== 'here') return firesOnWords(record.value)
  const scheduler = automations.scheduler
  if (!scheduler) return 'computed'
  if (!scheduler.running) return 'computed · no clock is running here'
  return scheduler.lastTickAt ? `computed · clock checked ${clockOf(scheduler.lastTickAt)}` : 'computed · clock starting'
})

/* The catch-up row reads the record's two fields, in words; the dialog is where
   they are set. */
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

/* The Properties panel is the one editing surface: a fact opens the dialog the
   list already opens, so an automation has one design whether it is being built,
   edited or read. Nothing here is written field by field. */
const editing = ref(false)

const openEdit = () => {
  if (!locked.value) editing.value = true
}

/** The dialog owns the fields; this is the write it awaits. */
const saveAutomation = (patch) => updateAutomation(id.value, patch, workspace.value)

function onSaved() {
  editing.value = false
  toast('Automation saved')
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
  if (!record.value || record.value.blocked || readOnly.value || !can.value.run) return
  starting.value = true
  failure.value = ''
  try {
    const answer = await startRun({
      name: record.value.entity,
      prompt: prompt.value,
      model: record.value.model || '',
      note: noteFor(record.value),
      /* whose run this is: the log keeps it, so editing the prompt below cannot
         orphan the row this click is about to write */
      automation: id.value,
    })
    if (answer?.runId) {
      await stampRun(id.value, answer.runId, workspace.value)
    }
    /* The receipt is the app's own pill, not a surface of its own: the run is a row
       in Runs below the button before the toast is read, and that row carries its
       own Stop. The reassurance is the half worth keeping, and it is one line — a
       pill is one line. */
    toast('Run started — the turn keeps its own process')
    loadRuns(workspace.value).catch(() => {})
    loadArtifacts(workspace.value).catch(() => {})
  } catch (problem) {
    failure.value = problem?.message || 'The run could not start.'
  } finally {
    starting.value = false
  }
}

/**
 * Stop is the running row's own verb, not a toast's: a toast outlives nothing, and a
 * page can have two rows going at once. The row's state pill is the receipt the
 * signal writes — this only asks.
 */
async function stopRun(run) {
  try {
    await cancelRun(run.id)
    toast(`Stopped ${record.value?.name || 'the run'}`)
  } catch (problem) {
    toast(problem?.message || 'The run could not be stopped.')
  }
}

/**
 * Asked, not yet gone. The click returns as soon as the signal is sent, but the
 * process can take a moment to die (SIGTERM, then SIGKILL), so the label holds on
 * the journal's own word — the live entry the runner publishes reads `canceled`
 * before the exit line lands.
 */
const isStopping = (run) => runs.cancelling === run.id || runs.live[run.id]?.status === 'canceled'

/** per run id: the artifacts the shelf says that run wrote (see `src/lib/runlog.js`) */
const wroteByRun = computed(() => {
  const map = new Map()
  for (const run of history.value) {
    if (run.summary) {
      /* the summary's own list: the run's window is another machine's clock */
      const byId = new Map(artifacts.items.map((item) => [item.id, item]))
      map.set(
        run.id,
        run.summary.wrote.map(
          (file) => byId.get(file) || { id: file, name: file.split('/').pop(), kind: 'page', ext: file.split('.').pop() },
        ),
      )
      continue
    }
    map.set(run.id, artifactsInRun(run, artifacts.items))
  }
  return map
})

const openArtifact = (item) => openArtifactPreview(item.id)

/* ── deleting runs (ENTITY-106) ──────────────────────────────────────────
   Only a settled run this record started can go: the main process refuses the
   rest, and the row does not offer what would be refused. A run still going has
   `Stop` in that place instead. */
const deletingRun = ref(null)
const clearing = ref(false)
/* the KPIs panel re-reads when a run settles here or a summary lands from the team */
const kpiTick = computed(() => `${automations.summaryTick}:${history.value.map((run) => `${run.id}:${run.status}`).join(',')}`)
const deletable = (run) => run.automation === id.value && run.status !== 'running' && can.value.edit
const failedRuns = computed(() =>
  allRuns.value.filter((run) => deletable(run) && (run.status === 'error' || run.status === 'canceled')),
)

function onRunDeleted({ run, removed }) {
  const files = removed?.artifacts?.length || 0
  toast(`Deleted the run from ${stampOf(run.startedAt)}${files ? ` and ${files === 1 ? 'its file' : `${files} files`}` : ''}`)
}

async function clearFailed() {
  if (clearing.value || !failedRuns.value.length) return
  clearing.value = true
  failure.value = ''
  try {
    const answer = await clearFailedAutomationRuns(id.value, workspace.value)
    const n = answer?.removed?.runIds?.length || 0
    toast(`Cleared ${n} failed ${n === 1 ? 'run' : 'runs'} — what they wrote stays on the shelf`)
  } catch (problem) {
    failure.value = problem?.message || 'The failed runs were not cleared.'
  } finally {
    clearing.value = false
  }
}

/* ── dispatch (ENTITY-105) ────────────────────────────────────────────
   Whether a run row draws `Dispatch N` is the main process's reading of the
   report that run wrote (`automations.items`) — never a guess here, and never
   for a record whose Output is not *a report with work items*. */
const itemsMode = computed(() => record.value?.output === 'items')
const itemsByRun = ref({})
const dispatchOf = (run) => itemsByRun.value[run.id] || null
const cellOf = (run) => runCell(dispatchOf(run))

async function loadItems() {
  if (!itemsMode.value || !record.value) {
    itemsByRun.value = {}
    return
  }
  const ids = history.value.filter((run) => run.status !== 'running').map((run) => run.id)
  if (!ids.length) return
  try {
    itemsByRun.value = (await runItems(id.value, ids, workspace.value))?.runs || {}
  } catch {
    /* a run row without its Dispatch cell is the honest fallback */
    itemsByRun.value = {}
  }
}

/* The panel: one row per dispatched item, read from `dispatches.json`; Refresh
   is the only thing that asks YouTrack for State again. */
const panel = ref({ dispatches: [], error: '', readAt: '' })
const refreshingPanel = ref(false)
async function loadPanel({ refresh = false } = {}) {
  if (!record.value || !(itemsMode.value || record.value.dispatch)) {
    panel.value = { dispatches: [], error: '', readAt: '' }
    return
  }
  if (refresh) refreshingPanel.value = true
  try {
    panel.value = await loadDispatches(id.value, { refresh }, workspace.value)
  } catch (problem) {
    panel.value = { dispatches: [], error: problem?.message || 'dispatches.json could not be read.', readAt: '' }
  } finally {
    refreshingPanel.value = false
  }
}
/* Answering that dialog: the terminal and the option come from the panel, never
   from a typed string, and the board refuses a prompt that has gone. */
const answeringBoard = ref('')
async function answerBoard(group, option) {
  if (answeringBoard.value || !group?.waiting) return
  answeringBoard.value = group.waiting.terminal
  try {
    await answerBoardPrompt(id.value, { dispatch: group.id, terminal: group.waiting.terminal, option }, workspace.value)
    toast(`${option} — sent to the server agent`)
  } catch (problem) {
    toast(problem?.message || 'That answer did not reach the board.')
  } finally {
    answeringBoard.value = ''
    await loadPanel({ refresh: true })
  }
}

/* One report per entry, newest first: a daily audit files five items a day, and a
   flat table grew a row per item forever. The newest report is open, the older ones
   are behind one verb — stale work is still there, it just does not crowd the panel. */
const reportGroups = computed(() =>
  (panel.value.dispatches || [])
    .map((entry) => ({
      id: entry.id,
      entry,
      at: entry.createdAt || '',
      parent: entry.parent?.key || '',
      parentUrl: issueUrl(entry.parent?.key || ''),
      /* the dialog a server agent is stopped on: a job reads "running" either way, so
         this is the only place a person learns a cluster is waiting on a permission */
      waiting: entry.executor?.waiting || null,
      items: (entry.items || []).map((line) => ({ entry, line, key: `${entry.id}:${line.id}` })),
    }))
    .filter((group) => group.items.length),
)
const reportsOpen = ref(false)
const shownReports = computed(() => (reportsOpen.value ? reportGroups.value : reportGroups.value.slice(0, 1)))
const hiddenReports = computed(() => Math.max(0, reportGroups.value.length - shownReports.value.length))
const panelExecutor = computed(() => record.value?.dispatch?.executor?.type || 'none')
const runWord = (line) => {
  const exec = line.executor
  if (!exec) return '—'
  if (exec.state === 'failed') return `failed${exec.error ? ` · ${exec.error}` : ''}`
  return exec.state || '—'
}
/* The tracker's own origin comes from the main process (the definition the write
   used), so a key in the panel is a link to YouTrack and not a host this page
   guessed. `http` is never built from the record. */
const trackerBase = computed(() => {
  let base = String(panel.value.tracker?.base || '')
  while (base.endsWith('/')) base = base.slice(0, -1)
  return base
})
const issueUrl = (key) => (trackerBase.value && key ? `${trackerBase.value}/issue/${encodeURIComponent(key)}` : '')

/** A cell's YouTrack fact: the word before the key, the key to link, what follows. */
const trackerParts = (line) => {
  const after = (state, linked) => `${state ? ` · ${state}` : ''}${linked ? '' : ' · not linked'}`
  if (line.already) return { lead: 'already ', key: line.already, tail: '' }
  if (line.key) return { lead: '', key: line.key, tail: after(line.state, line.linked) }
  return { lead: line.error ? 'failed' : '—', key: '', tail: '' }
}

watch(
  () => [
    itemsMode.value,
    history.value.map((run) => `${run.id}:${run.status}`).join(','),
    artifacts.items.length,
    automations.dispatchTick,
  ],
  () => {
    loadItems()
    loadPanel()
  },
  { immediate: true },
)

/* ── the review loop (ENTITY-111) ─────────────────────────────────────
   A record whose code goes to the server's agents shows the PRs they opened and
   the rounds Entity reviewed. One read feeds the panel, the Runs panel's Wrote
   cell (a round's verdict) and the Dispatches PR cell (its stage). */
const reviewMode = computed(() => record.value?.dispatch?.kind === 'code' && record.value?.dispatch?.executor?.type === 'orca')
const reviewRead = ref(null)
const reviewLoading = ref(false)
async function loadReview() {
  if (!reviewMode.value || !record.value) {
    reviewRead.value = null
    return
  }
  reviewLoading.value = true
  try {
    reviewRead.value = await reviewLoop(id.value, workspace.value)
  } catch (problem) {
    reviewRead.value = { enabled: false, rows: [], rounds: {}, error: problem?.message || 'The review loop could not be read.' }
  } finally {
    reviewLoading.value = false
  }
}
const reviewCellOf = (run) => (reviewRead.value?.rounds?.[run.id] ? reviewRunCell(reviewRead.value.rounds[run.id]) : { kind: '' })
const reviewRowOf = (number) => reviewRead.value?.rows?.find((row) => row.number === number) || null
watch(
  () => [reviewMode.value, id.value, automations.reviewTick, history.value.map((run) => `${run.id}:${run.status}`).join(',')],
  () => loadReview(),
  { immediate: true },
)

/* ── Post to Threads (ENTITY-107) ─────────────────────────────────────
   The run row's outcome and the Outbox panel are one read of `automations.outbox`:
   what each run's page carries (draft · over · unreadable) and the Outbox entries.
   The page never reads a post block and never publishes on its own — Publish and
   Retry are the Outbox panel's buttons. */
const postMode = computed(() => record.value?.output === 'post' || record.value?.output === 'message')
const messageMode = computed(() => record.value?.output === 'message')
const outboxRead = ref({ drafts: [], runs: {}, error: '' })
const outboxPanel = ref(null)
const postCellOf = (run) => (postMode.value ? postCell(outboxRead.value.runs?.[run.id]) : { kind: '' })
const postFact = computed(() => {
  if (messageMode.value) {
    const message = record.value?.message
    if (!message?.destination) return 'no destination picked'
    const name = message.connector === 'telegram' ? 'Telegram' : 'Discord'
    return `${name} · ${message.destination} · ${message.mode === 'auto' ? 'sends automatically' : 'review first'}`
  }
  const post = record.value?.post
  if (!post?.account) return 'no account picked'
  return `@${post.account} · ${post.mode === 'auto' ? 'publishes automatically' : 'review first'}`
})

async function loadPosts() {
  if (!record.value || !(postMode.value || record.value.post || record.value.message)) {
    outboxRead.value = { drafts: [], runs: {}, error: '' }
    return
  }
  const ids = history.value.filter((run) => run.status !== 'running').map((run) => run.id)
  try {
    outboxRead.value = { ...(await loadOutbox(id.value, ids, workspace.value)), error: '' }
  } catch (problem) {
    outboxRead.value = { drafts: [], runs: {}, error: problem?.message || 'outbox.json could not be read.' }
  }
}

watch(
  () => [
    postMode.value,
    history.value.map((run) => `${run.id}:${run.status}`).join(','),
    artifacts.items.length,
    automations.outboxTick,
  ],
  () => loadPosts(),
  { immediate: true },
)

/** The row's Retry is the Outbox's own button, pressed from the row. */
const retryPost = (run) => outboxPanel.value?.retry(run.id)

const dispatching = ref(null)
const dispatchSettingsOpen = ref(false)
const dispatchSettings = computed(() => record.value?.dispatch || null)
const dispatchGapsNow = computed(() => dispatchGaps(dispatchSettings.value))
const autoWord = computed(() => {
  const auto = dispatchSettings.value?.auto
  if (!auto?.enabled) {
    return dispatchGapsNow.value.length ? `off — first ${dispatchGapsNow.value[0]}` : 'off — a click files each report'
  }
  return `after each run · up to ${auto.cap} items · ${auto.through ? 'through to the executor' : 'YouTrack only'}`
})
/* The Dispatch panel's head: what a click still needs, read from the same
   `dispatchGaps` the store refuses on — a head that says *ready* about a sheet
   with a gap in it would be the panel disagreeing with the write. */
const dispatchFact = computed(() => {
  if (!itemsMode.value) return 'no work items written'
  if (!dispatchSettings.value?.kind) return 'not confirmed yet'
  const gaps = dispatchGapsNow.value.length
  return gaps ? `${gaps} to fill` : 'ready to dispatch'
})

const openDispatch = (run) => {
  dispatching.value = run
}

/* "Change in Properties": the dialog closes and the one editing surface opens */
function toSettings() {
  dispatching.value = null
  dispatchSettingsOpen.value = true
}

function onDispatchSaved() {
  dispatchSettingsOpen.value = false
  toast('Dispatch settings saved')
}

function onDispatchClosed() {
  dispatching.value = null
  loadItems()
}

/** The failed auto dispatch's Retry: the same pick, through the same idempotent write. */
async function retryAuto(run) {
  const picked = dispatchOf(run)?.dispatch?.auto?.picked || []
  if (!picked.length) return openDispatch(run)
  try {
    /* the retry follows the record's own opt-in: YouTrack only unless *Go through to
       the executor* was ticked, so a retry never starts agents behind a person's back */
    await dispatchRun(id.value, run.id, picked, workspace.value, {
      through: record.value?.dispatch?.auto?.through === true,
    })
    toast('Auto dispatch retried — the receipt is on the run')
  } catch (problem) {
    toast(problem?.message || 'The retry did not write anything.')
  }
  loadItems()
  loadPanel()
}

onMounted(() => {
  loadFleet().catch(() => {})
  loadArtifacts(workspace.value).catch(() => {})
  if (!runs.loaded || runs.workspace !== workspace.value) loadRuns(workspace.value).catch(() => {})
  if (!automationById(id.value)) loadAutomations(workspace.value)
  loadSchedulerStatus().catch(() => {})
})
</script>

<template>
  <div class="view detail-view automations-stage automations-page automation-view">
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
          v-if="!record?.blocked && !readOnly && can.edit"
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
          v-else-if="readOnly && can.edit"
          class="btn btn-sm btn-primary"
          type="button"
          @click="setStatus('active')"
        >
          Restore
        </button>
        <button
          v-else-if="!readOnly"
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
             mark — so the page a row opens looks like the page its entity opens. It
             is the only motion on this page: a record draws no sky behind itself. -->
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
                  <span class="state" :data-s="record.blocked ? 'fail' : record.status === 'active' && status !== 'done' ? 'ok' : 'sleep'">
                    <i aria-hidden="true"></i>{{ statusWord }}
                  </span>
                  <span class="entp-chip">{{ outputWord(record.output) }}</span>
                  <span v-if="shared" class="entp-chip" :title="firesOnWords(record)">for the workspace</span>
                  <span class="entp-chip"><EntityMark mini :entity="record.entity" :workspace="workspace" />{{ record.entity }}</span>
                  <span class="entp-chip">run by {{ record.createdBy || 'a member' }}</span>
                  <span class="entp-chip">created {{ monthDayOf(record.createdAt) }}</span>
                </div>
              </div>
            </header>

            <!-- The entity page's level block, in an automation's words: the badge,
                 the track, and the two counts behind it. A run is this page's unit
                 the way a conversation is the entity's. -->
            <aside
              class="entp-xp automation-xp"
              title="Every run of this automation earns experience."
              :aria-label="`Level ${level}, ${levelXp} of 100 experience. ${runCount} ${runCount === 1 ? 'run' : 'runs'}, ${stoppedRuns} stopped.`"
            >
              <div class="entp-lv">
                <span>LV</span>
                <b>{{ levelLabel }}</b>
              </div>
              <div class="entp-xp-main">
                <div class="entp-xp-head">
                  <span>Experience</span>
                  <b>{{ levelXp }} / 100 XP</b>
                </div>
                <div
                  class="entp-xp-track"
                  role="progressbar"
                  aria-valuemin="0"
                  aria-valuemax="100"
                  :aria-valuenow="levelXp"
                  :aria-valuetext="`${levelXp} of 100 XP to level ${level + 1}`"
                >
                  <i :style="{ width: `${levelXp}%` }"></i>
                </div>
                <div class="entp-xp-foot">
                  <span>{{ runCount }} {{ runCount === 1 ? 'run' : 'runs' }}</span>
                  <span>{{ stoppedRuns }} stopped</span>
                </div>
              </div>
            </aside>
          </div>
        </section>

        <div class="dgrid">
          <div class="dcol">
            <section class="panel">
              <div class="panel-h">
                <span class="t">Prompt</span>
                <span class="pact">
                  <span class="sm">{{ chars }} chars · {{ readOnly ? 'archived' : locked ? 'read only' : 'sent verbatim' }}</span>
                  <!-- The prompt is a field, so its Enhance sits on the field (see
                       `docs/design/goals.md`: one dialog, and the composer's own copy
                       stands down). This page has no composer, so it stands alone. -->
                  <button
                    v-if="!locked"
                    class="btn btn-sm automation-enh"
                    type="button"
                    :disabled="savingPrompt"
                    @click="enhancing = true"
                  >
                    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                      <path d="M8 2.2l1.1 3.1 3.1 1.1-3.1 1.1L8 10.6 6.9 7.5 3.8 6.4l3.1-1.1L8 2.2zM12.4 10.2l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6.6-1.6z" />
                    </svg>
                    Enhance
                  </button>
                </span>
              </div>
              <div class="panel-b prompt-b">
                <MarkdownEditor
                  v-model="promptDraft"
                  :rows="promptRows"
                  :disabled="locked || savingPrompt"
                  placeholder="Write the turn this automation starts…"
                />
                <div class="entp-savebar">
                  <span v-if="readOnly" class="entp-saved">Archived — restore it to edit.</span>
                  <span v-else-if="locked" class="entp-saved">
                    A workspace automation — {{ record.owner?.name || record.createdBy || 'its owner' }} or a workspace admin edits it.
                  </span>
                  <span v-else-if="promptDirty" class="entp-dirty"><i></i> Unsaved changes</span>
                  <span v-else class="entp-saved">Markdown — the whole prompt, sent verbatim.</span>
                  <span v-if="!locked" class="r">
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
                <span class="t">Runs</span>
                <span class="pact">
                  <span class="sm">last {{ history.length }} · {{ shared ? 'run logs here, summaries from the team' : 'from the run log' }}</span>
                  <!-- drawn only while there is something to clear: a header verb
                       that does nothing is a header that lies -->
                  <button
                    v-if="failedRuns.length && can.edit"
                    class="btn btn-sm"
                    type="button"
                    :disabled="clearing"
                    :title="`Delete the ${failedRuns.length} failed or stopped ${failedRuns.length === 1 ? 'run' : 'runs'} of this automation — what they wrote stays`"
                    @click="clearFailed"
                  >
                    {{ clearing ? 'Clearing…' : `Clear failed runs · ${failedRuns.length}` }}
                  </button>
                </span>
              </div>
              <div class="panel-b">
                <div class="runs" :data-items="itemsMode || postMode ? '1' : undefined">
                  <div class="run-h">
                    <span>Started</span><span>Result</span><span>Wrote</span><span>Took</span>
                  </div>
                  <div v-if="!history.length" class="runs-empty">
                    Nothing has run yet. <b>Run now</b> starts one{{
                      webhook ? '.' : ', and the schedule starts one when it fires.'
                    }}
                  </div>
                  <!-- A row that opens a dialog is a button, so it cannot *contain* the
                       artifact's button or the running run's `Stop`. The opener is a
                       stretched layer under the row and every real control is above it:
                       three targets, no nesting. -->
                  <div v-for="run in history" :key="run.id" class="run-r">
                    <button
                      v-if="!run.summary"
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
                      <span class="why-txt">
                        <span class="state" :data-s="run.status === 'ok' ? 'ok' : run.status === 'running' ? 'live' : 'fail'">
                          <i aria-hidden="true"></i>{{ run.status === 'canceled' ? 'stopped' : run.status }}
                        </span>
                        <template v-if="run.error"> · {{ run.error }}</template>
                        <!-- a summary names where it ran: the transcript stayed there -->
                        <template v-if="run.summary">
                          · {{ run.summary.where === 'server' ? 'on the shared server' : `by ${run.summary.by?.name || 'a member'}` }}</template>
                      </span>
                      <!-- The one verb a row can carry, beside the state it changes:
                           it is gone the moment the run settles, and it sits above
                           the row's stretched opener so a click stops the run
                           instead of opening it. -->
                      <button
                        v-if="run.status === 'running' && !run.summary"
                        class="btn btn-sm run-stop"
                        type="button"
                        :disabled="isStopping(run)"
                        :title="`Stop the run started ${run.startedAt ? stampOf(run.startedAt) : 'now'}`"
                        @click.stop="stopRun(run)"
                      >
                        {{ isStopping(run) ? 'Stopping…' : 'Stop' }}
                      </button>
                      <!-- A settled row's one verb sits where Stop sits on a running
                           row, above the stretched opener, and asks first. -->
                      <button
                        v-else-if="deletable(run)"
                        class="btn btn-sm btn-ghost run-stop"
                        type="button"
                        :title="`Delete the run started ${run.startedAt ? stampOf(run.startedAt) : ''}`"
                        @click.stop="deletingRun = run"
                      >
                        Delete
                      </button>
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
                      <template v-else-if="!cellOf(run).kind && !postCellOf(run).kind && !reviewCellOf(run).kind">—</template>
                      <!-- a review round (ENTITY-111): the verdict Entity posted, or why it posted none -->
                      <em v-if="reviewCellOf(run).kind" :title="reviewCellOf(run).title">{{ reviewCellOf(run).label }}</em>
                      <!-- Post to Threads: the outcome the Outbox recorded for this run —
                           posted with its permalink, waiting, failed with Retry, discarded,
                           refused — or why the page's post never reached the Outbox. -->
                      <template v-if="postCellOf(run).kind">
                        <em :title="postCellOf(run).title">{{ postCellOf(run).label }}</em>
                        <a
                          v-if="postCellOf(run).url"
                          class="run-art"
                          :href="postCellOf(run).url"
                          target="_blank"
                          rel="noopener noreferrer"
                          :title="postCellOf(run).url"
                          @click.stop
                        ><span>permalink</span></a>
                        <button
                          v-if="postCellOf(run).retry"
                          class="run-art"
                          type="button"
                          :title="messageMode ? 'Retry the message — a part with an id is never sent again' : 'Retry the post — a container Threads already holds is published, never created twice'"
                          @click.stop="retryPost(run)"
                        >
                          <span>Retry</span>
                        </button>
                      </template>
                      <!-- The rule made visible: a valid block draws Dispatch, an empty one
                           says so, an unreadable one names its line — and a report with
                           no block draws nothing. -->
                      <template v-if="cellOf(run).kind === 'dispatch'">
                        <button class="run-art" type="button" :title="cellOf(run).title" @click.stop="openDispatch(run)">
                          <span>{{ cellOf(run).label }}</span>
                        </button>
                        <em
                          v-if="cellOf(run).note"
                          :title="dispatchOf(run)?.dispatch?.auto?.error || cellOf(run).note"
                        >{{ cellOf(run).note }}</em>
                        <button
                          v-if="cellOf(run).retry"
                          class="run-art"
                          type="button"
                          title="Retry the auto dispatch — only the lines that failed are written"
                          @click.stop="retryAuto(run)"
                        >
                          <span>Retry</span>
                        </button>
                      </template>
                      <em v-else-if="cellOf(run).kind" :title="cellOf(run).title">{{ cellOf(run).label }}</em>
                    </span>
                    <span>{{ run.ms === null || run.ms === undefined ? '—' : duration(run.ms) }}</span>
                  </div>
                </div>
              </div>
            </section>

            <AutomationReviewLoop
              v-if="reviewMode"
              :automation="record"
              :workspace="workspace"
              :status="reviewRead"
              :loading="reviewLoading"
              :editable="!locked"
              @changed="loadReview"
              @open-run="(runId) => (openedRun = runId)"
            />

            <AutomationKpis
              v-if="record.output === 'kpi' || record.kpis?.length"
              :automation="record"
              :workspace="workspace"
              :tick="kpiTick"
            />

            <AutomationOutbox
              v-if="postMode || outboxRead.drafts.length"
              ref="outboxPanel"
              :automation="record"
              :workspace="workspace"
              :drafts="outboxRead.drafts"
              :error="outboxRead.error"
              @changed="loadPosts"
            />

            <!-- Read-only: one row per dispatched item, stage by stage. The file is
                 drawn on open; Refresh is the one read that asks YouTrack again. -->
            <section v-if="itemsMode || record.dispatch" class="panel">
              <div class="panel-h">
                <span class="t">Dispatches</span>
                <span class="pact">
                  <span class="sm">{{ panel.readAt ? `State read ${clockOf(panel.readAt)}` : 'from dispatches.json' }}</span>
                  <button
                    v-if="reportGroups.length"
                    class="btn btn-sm"
                    type="button"
                    :disabled="refreshingPanel"
                    title="Read each issue's State back from YouTrack"
                    @click="loadPanel({ refresh: true })"
                  >
                    {{ refreshingPanel ? 'Reading…' : 'Refresh' }}
                  </button>
                </span>
              </div>
              <div class="panel-b">
                <div v-if="panel.error" class="errbar" role="status">
                  <div>
                    <b>YouTrack could not be read</b>
                    <p>{{ panel.error }}</p>
                  </div>
                </div>
                <div v-if="!reportGroups.length" class="runs-empty" :data-dispatches="1">
                  Nothing dispatched yet. A run whose report names its items gets <b>Dispatch</b> in its Wrote cell.
                </div>
                <div v-for="group in shownReports" :key="group.id" class="disp-group" data-report>
                  <div class="disp-h">
                    <span class="mono">{{ group.at ? monthDayOf(group.at) : 'this report' }}</span>
                    <span v-if="group.parent" class="par">
                      Parent
                      <a
                        v-if="group.parentUrl"
                        :href="group.parentUrl"
                        target="_blank"
                        rel="noreferrer noopener"
                        :title="`${group.parent} on YouTrack`"
                      >{{ group.parent }}</a>
                      <span v-else class="mono">{{ group.parent }}</span>
                    </span>
                    <span class="sm">{{ group.items.length }} {{ group.items.length === 1 ? 'item' : 'items' }}</span>
                  </div>
                  <p v-if="group.waiting" class="board-wait" data-board-wait="1" :data-terminal="group.waiting.terminal">
                    <span class="bw-t" :title="group.waiting.detail || ''">⏸ {{ group.waiting.title }}</span>
                    <span v-if="group.waiting.detail" class="bw-d" :title="group.waiting.detail">{{ group.waiting.detail }}</span>
                    <button
                      v-for="option in group.waiting.options"
                      :key="option"
                      class="btn btn-sm"
                      type="button"
                      :data-answer="option"
                      :disabled="Boolean(answeringBoard)"
                      @click="answerBoard(group, option)"
                    >{{ option }}</button>
                  </p>
                  <p v-else-if="group.entry.executor?.autoAnswered" class="board-wait is-quiet" data-board-wait="auto">
                    <span class="bw-d" :title="group.entry.executor.autoAnswered.detail">answered automatically · {{ group.entry.executor.autoAnswered.option }} · {{ (group.entry.executor.autoAnswered.paths || []).join(' ') }}</span>
                  </p>
                  <p v-else-if="group.entry.executor?.waitingError" class="board-wait is-quiet" data-board-wait="error">
                    <span class="bw-d" :title="group.entry.executor.waitingError">the input dialog could not be read — {{ group.entry.executor.waitingError }}</span>
                  </p>
                  <div class="runs" data-dispatches="1" :data-server="panelExecutor === 'orca' ? '1' : null">
                  <div class="run-h">
                    <span>Item</span><span>Title</span><span>YouTrack</span>
                    <span>{{ panelExecutor === 'entity' ? 'Run' : panelExecutor === 'orca' ? 'Server' : 'After' }}</span>
                    <span v-if="panelExecutor === 'orca'">PR · review</span>
                  </div>
                  <div v-for="row in group.items" :key="row.key" class="run-r">
                    <span :title="row.entry.parent?.key ? `parent ${row.entry.parent.key}` : ''">
                      {{ PRIORITY_WORDS[row.line.priority] }} · {{ row.line.id }}
                    </span>
                    <span class="why"><span class="why-txt" :title="row.line.title">{{ row.line.title }}</span></span>
                    <span class="run-yt-cell" :title="row.line.error || ''">
                      <template v-if="trackerParts(row.line).key">
                        <span v-if="trackerParts(row.line).lead" class="mono">{{ trackerParts(row.line).lead }}</span>
                        <a
                          v-if="issueUrl(trackerParts(row.line).key)"
                          :href="issueUrl(trackerParts(row.line).key)"
                          target="_blank"
                          rel="noreferrer noopener"
                          :title="`${trackerParts(row.line).key} on YouTrack`"
                        >{{ trackerParts(row.line).key }}</a>
                        <span v-else class="mono">{{ trackerParts(row.line).key }}</span>
                        <span v-if="trackerParts(row.line).tail" class="mono">{{ trackerParts(row.line).tail }}</span>
                      </template>
                      <template v-else>{{ trackerParts(row.line).lead }}</template>
                    </span>
                    <span v-if="panelExecutor === 'orca'" :title="serverCell(row.entry, row.line).title">
                      {{ serverCell(row.entry, row.line).label }}
                    </span>
                    <span v-else :title="row.line.executor?.error || row.entry.executor?.error || ''">
                      {{ panelExecutor === 'entity' ? runWord(row.line) : '—' }}
                    </span>
                    <span v-if="panelExecutor === 'orca'">{{ prStageWord(serverCell(row.entry, row.line).pr, reviewRowOf(serverCell(row.entry, row.line).pr)) }}</span>
                  </div>
                  </div>
                </div>
                <p v-if="hiddenReports" class="disp-older">
                  <button class="btn btn-sm btn-ghost" type="button" data-reports-more @click="reportsOpen = true">
                    Show {{ hiddenReports }} older {{ hiddenReports === 1 ? 'report' : 'reports' }}
                  </button>
                </p>
                <p v-else-if="reportsOpen && reportGroups.length > 1" class="disp-older">
                  <button class="btn btn-sm btn-ghost" type="button" @click="reportsOpen = false">Show the newest report only</button>
                </p>
              </div>
            </section>
          </div>

          <div class="dcol">
            <AutomationKpiTargets
              v-if="record.output === 'kpi' || record.kpis?.length"
              :automation="record"
              :workspace="workspace"
              :editable="!locked"
            />

            <section class="panel">
              <div class="panel-h">
                <span class="t">Properties</span>
                <span v-if="readOnly" class="sm">archived</span>
                <span v-else-if="locked" class="sm">read only</span>
                <span v-else class="sm">click a fact to edit</span>
              </div>
              <div class="panel-b">
                <dl class="props">
                  <div class="prop"><dt>Status</dt><dd><span class="tag" :data-st="status">{{ statusWord }}</span></dd></div>
                  <div class="prop">
                    <dt>Who it is for</dt>
                    <dd>
                      <button class="prop-open" type="button" :disabled="locked" @click="openEdit">
                        <span v-if="shared" class="tag" data-st="shared">Workspace</span>{{ shared ? 'The workspace' : 'Just me' }}
                        <span class="prop-sub">{{ scopeFact }}</span>
                      </button>
                    </dd>
                  </div>
                  <div class="prop">
                    <dt>Entity</dt>
                    <dd>
                      <button class="prop-open" type="button" :disabled="locked" @click="openEdit">
                        <span class="ent">
                          <EntityMark animate :entity="record.entity" :workspace="workspace" />
                          <span class="ent-nm">{{ record.entity }}</span>
                        </span>
                      </button>
                    </dd>
                  </div>
                  <div class="prop">
                    <dt>Model</dt>
                    <dd class="mono">
                      <button class="prop-open" type="button" :disabled="locked" @click="openEdit">
                        {{ record.model || "the entity's own" }}
                      </button>
                    </dd>
                  </div>
                  <div class="prop">
                    <dt>Machine</dt>
                    <dd class="mono">
                      <button class="prop-open" type="button" :disabled="locked" @click="openEdit">
                        {{ record.machine || 'this machine' }}
                      </button>
                    </dd>
                  </div>
                  <div class="prop">
                    <dt>Output</dt>
                    <dd>
                      <button class="prop-open" type="button" :disabled="locked" @click="openEdit">
                        {{ outputWord(record.output) }}
                      </button>
                    </dd>
                  </div>
                  <div v-if="postMode" class="prop">
                    <dt>{{ messageMode ? 'Message' : 'Post' }}</dt>
                    <dd>
                      <button class="prop-open" type="button" :disabled="locked" @click="openEdit">
                        {{ postFact }}
                        <span class="prop-sub">{{
                          messageMode
                            ? (record.message?.mode === 'auto'
                                ? 'no review · a failed part stops the chain · the destination must still answer'
                                : 'drafts wait in the Outbox · Send is a button')
                            : record.post?.mode === 'auto'
                              ? `no review · never a repeat from 7 days · at most ${AUTO_POST_CAP} a day`
                              : 'drafts wait in the Outbox · Publish is a button'
                        }}</span>
                      </button>
                    </dd>
                  </div>
                  <!-- The trigger's two facts live here now: the clock row said them
                       twice, and a second panel is a second thing to keep in step. -->
                  <div class="prop">
                    <dt>Trigger</dt>
                    <dd>
                      <button class="prop-open" type="button" :disabled="locked" @click="openEdit">
                        {{ webhook ? `Webhook · ${(record.trigger?.events || []).length} events` : scheduleSentence }}
                        <span class="prop-sub">
                          {{ webhook ? (record.trigger?.events || []).join(' · ') || 'no event ticked' : `${record.trigger?.tz || 'this machine'} · ${scheduleMeta}` }}
                        </span>
                      </button>
                    </dd>
                  </div>
                  <div v-if="!webhook" class="prop">
                    <dt>If missed</dt>
                    <dd>
                      <button class="prop-open" type="button" :disabled="locked" @click="openEdit">
                        {{ catchUpLine }}
                      </button>
                    </dd>
                  </div>
                  <div v-if="!webhook && lastFiringFact" class="prop">
                    <dt>Last firing</dt>
                    <dd class="mono">{{ lastFiringFact }}</dd>
                  </div>
                  <div class="prop">
                    <dt>Last run</dt>
                    <dd class="mono">
                      {{ lastRunFact }}
                    </dd>
                  </div>
                  <div class="prop">
                    <dt>Created by</dt>
                    <dd>{{ record.createdBy || 'a member' }} <span class="mono">{{ monthDayOf(record.createdAt) }}</span></dd>
                  </div>
                </dl>
                <!-- The URL block is a fact of the trigger, not a panel of its own: it
                     sits under the row that opens the same field. -->
                <p v-if="webhook && !can.token" class="ctx-note">
                  The webhook URL carries a token, and only {{ record.owner?.name || 'the person who made it' }} holds it.
                </p>
                <WebhookSection
                  v-if="webhook && can.token"
                  compact
                  :automation="record"
                  :events="record.trigger?.events || []"
                  :workspace="workspace"
                />
              </div>
            </section>

            <!-- Dispatch is its own panel, not four rows in Properties (ENTITY-105).
                 Nothing here is a fact about the turn: Output says a report carries
                 work items, and these four say where those items go afterwards.
                 Reading what an automation *does* no longer means walking past the
                 tracker it files into. -->
            <section v-if="itemsMode || record.dispatch" class="panel">
              <div class="panel-h">
                <span class="t">Dispatch</span>
                <span class="sm">{{ dispatchFact }}</span>
              </div>
              <div class="panel-b">
                <dl class="props">
                  <!-- four facts, each opening the one sheet that sets them -->
                  <div class="prop">
                    <dt>Kind</dt>
                    <dd>
                      <button class="prop-open" type="button" :disabled="locked" @click="dispatchSettingsOpen = true">
                        {{ kindWord(dispatchSettings) }}
                        <span class="prop-sub">
                          {{
                            dispatchSettings?.confirmedBy
                              ? `confirmed by ${dispatchSettings.confirmedBy}`
                              : dispatchSettings?.kind
                                ? 'confirmed'
                                : 'read the signals and confirm Code or General'
                          }}
                        </span>
                      </button>
                    </dd>
                  </div>
                  <div class="prop">
                    <dt>Tracker</dt>
                    <dd class="mono">
                      <button class="prop-open" type="button" :disabled="locked" @click="dispatchSettingsOpen = true">
                        {{
                          dispatchSettings?.tracker?.project
                            ? `issues in ${dispatchSettings.tracker.project}`
                            : 'not set'
                        }}
                      </button>
                    </dd>
                  </div>
                  <div class="prop">
                    <dt>Executor</dt>
                    <dd>
                      <button class="prop-open" type="button" :disabled="locked" @click="dispatchSettingsOpen = true">
                        {{ executorWord(dispatchSettings) }}
                        <span class="prop-sub">default pick {{ pickWord(dispatchSettings?.pick) }}</span>
                      </button>
                    </dd>
                  </div>
                  <div class="prop">
                    <dt>Auto dispatch</dt>
                    <dd>
                      <button class="prop-open" type="button" :disabled="locked" @click="dispatchSettingsOpen = true">
                        {{ autoWord }}
                      </button>
                    </dd>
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
                <span class="sm">{{ webhook ? 'on an event' : clockFact }}</span>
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
                    <span>{{
                      readOnly
                        ? 'archived'
                        : record.blocked
                          ? 'needs a machine'
                          : once === 'done'
                            ? 'done — it ran once; Edit sets a new date'
                            : once === 'missed' || once === 'due'
                              ? 'its one date has passed'
                              : 'paused'
                    }}</span>
                  </span>
                </div>
                <div v-for="when in firings" :key="when" class="trgrow">
                  <span class="b">
                    <b>{{ stampOf(when, record.trigger?.tz) }}</b>
                    <span>{{ gap(new Date(), when) }}</span>
                  </span>
                </div>
              </div>
            </section>

            <section v-if="can.edit" class="panel">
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

    <AutomationDialog
      v-if="editing && record"
      :workspace="workspace"
      :automation="record"
      :taken="automations.items.filter((row) => row.id !== record.id).map((row) => row.name)"
      :create="automate"
      :update="saveAutomation"
      @close="editing = false"
      @saved="onSaved"
    />

    <AutomationRunDialog
      v-if="openedRun"
      :run-id="openedRun"
      :automation="record"
      :workspace="workspace"
      @open-artifact="openArtifact"
      @close="openedRun = ''"
    />

    <AutomationRunDeleteDialog
      :open="Boolean(deletingRun)"
      :run="deletingRun"
      :automation="record"
      :workspace="workspace"
      :wrote="deletingRun ? wroteByRun.get(deletingRun.id) || [] : []"
      @close="deletingRun = null"
      @deleted="onRunDeleted"
    />

    <AutomationDispatchDialog
      :open="Boolean(dispatching)"
      :automation="record"
      :workspace="workspace"
      :run="dispatching"
      :read="dispatching ? dispatchOf(dispatching) : null"
      @settings="toSettings"
      @dispatched="loadPanel()"
      @close="onDispatchClosed"
    />

    <AutomationDispatchSettings
      :open="dispatchSettingsOpen"
      :automation="record"
      :workspace="workspace"
      @saved="onDispatchSaved"
      @close="dispatchSettingsOpen = false"
    />

    <AutomationDeleteDialog
      :open="deleteOpen"
      :automation="record"
      :workspace="workspace"
      @close="deleteOpen = false"
      @deleted="onDeleted"
    />

    <!-- The same dialog the composer and the task dialogs use, in its two-step
         mode: say how the prompt should read, then confirm the difference site by
         site. It writes this field only — a run is still started by Run now. -->
    <PromptEnhanceDialog
      :open="enhancing"
      from="automation"
      :seed="promptDraft"
      :entity="record?.entity || ''"
      :scope="record?.name || ''"
      @apply="onEnhanced"
      @close="enhancing = false"
    />

    <!-- The artifact page as a dialog over the run it was written by: a run's
         `Wrote` cell is a quick look, not a navigation. Same surface a chat or a
         goal opens for its files. -->
    <ArtifactDialog />
  </div>
</template>
