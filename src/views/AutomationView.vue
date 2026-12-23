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
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AutomationDialog from '@/components/automation/AutomationDialog.vue'
import DeliveryLog from '@/components/automation/DeliveryLog.vue'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import AutomationDeleteDialog from '@/components/automation/AutomationDeleteDialog.vue'
import AutomationAssignDialog from '@/components/automation/AutomationAssignDialog.vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import EmojiPicker from '@/components/EmojiPicker.vue'
import AutomationRunDialog from '@/components/automation/AutomationRunDialog.vue'
import AutomationRunDeleteDialog from '@/components/automation/AutomationRunDeleteDialog.vue'
import AutomationDispatchDialog from '@/components/automation/AutomationDispatchDialog.vue'
import AutomationDispatchSettings from '@/components/automation/AutomationDispatchSettings.vue'
import AutomationOutbox from '@/components/automation/AutomationOutbox.vue'
import ArtifactDialog from '@/components/ArtifactDialog.vue'
import ArtifactIcon from '@/components/ArtifactIcon.vue'
import AutomationAskRail from '@/components/automation/AutomationAskRail.vue'
import AskButton from '@/connectors/ask/AskButton.vue'
import { ask, openAsk } from '@/connectors/ask/useAsk'
import PixelBackdrop from '@/components/PixelBackdrop.vue'
import EntityMark from '@/components/EntityMark.vue'
import { artifactsInRun, noteFor, runsOfAutomation } from '@/lib/runlog'
import { dispatchGaps, existingWord, executorWord, kindWord, pickWord, prStageWord, PRIORITY_WORDS, reviewRunCell, runCell, serverCell } from '@/lib/dispatch'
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
  enableAutomationLocal,
  firesOnWords,
  firingsOf,
  isLocalRunner,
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
import { assigneeNames as namesOf } from '@/lib/assignees'
import { hub, openArtifactPreview, toast } from '@/stores/hub'
import {
  anchorOf,
  clockOf,
  duration,
  gap,
  monthDayOf,
  outputWord,
  onceState,
  previousFiring,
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
const savingIcon = ref(false)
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
const status = computed(() => {
  const rec = record.value
  if (!rec) return ''
  if (shared.value) return rec.status === 'archived' ? 'archived' : rec.status === 'paused' ? 'paused' : 'active'
  return statusOf(rec)
})
const statusWord = computed(() => STATUS_WORDS[status.value] || '')
const once = computed(() => (record.value ? onceState(record.value) : ''))
const readOnly = computed(() => record.value?.status === 'archived')
/* Who it is for, and what this account may do with it (ENTITY-108). A shared
   record's rights are the main process's answer; the page draws only the verbs
   it would accept, so a member reads, runs, and sees no Edit. */
const shared = computed(() => isShared(record.value))
const localRunner = computed(() => isLocalRunner(record.value))
const sourceMissing = computed(() => Boolean(record.value?.sourceMissing))
const can = computed(() => rightsOf(record.value))
const locked = computed(() => readOnly.value || !can.value.edit || localRunner.value)
const localCopy = computed(() =>
  shared.value ? automations.items.find((row) => row.sourceId === id.value) || null : null,
)
const webhook = computed(() => record.value?.trigger?.kind === 'webhook')
const firings = computed(() => (readOnly.value || record.value?.blocked ? [] : firingsOf(record.value, 3)))
const prompt = computed(() => String(record.value?.prompt || ''))
const chars = computed(() => new Intl.NumberFormat('en-GB').format(promptDraft.value.length))
const promptMeta = computed(() => {
  if (sourceMissing.value) return 'definition removed'
  if (localRunner.value) return 'synced from workspace · read-only'
  return readOnly.value ? 'archived' : locked.value ? 'read only' : 'sent verbatim'
})
const assigneeNames = computed(() => namesOf(record.value).join(' · '))
/* The rich editor serialises a trailing blank line on its own; that is not a
   person's edit, so compare the text the prompt actually carries. */
const promptDirty = computed(() =>
  promptDraft.value.replace(/\s+$/, '') !== prompt.value.replace(/\s+$/, ''),
)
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
const runCount = computed(() => allRuns.value.length)
const failedRunCount = computed(() => allRuns.value.filter((run) => run.status === 'error').length)
const runsOpen = ref(false)
const history = computed(() => allRuns.value.slice(0, runsOpen.value ? allRuns.value.length : 8))
const lastRunStamp = computed(() => (allRuns.value[0]?.startedAt ? stampOf(allRuns.value[0].startedAt) : ''))

/* The hero's right block: the wait until the next firing, on the same geometry
   the entity page's level block uses. The track is the elapsed fraction of the
   interval between the previous and the next firing; the badge states how long
   is left and the foot names the clock time and the one after it. */
const nowTick = ref(new Date())
let ticker = 0
onMounted(() => {
  ticker = window.setInterval(() => {
    nowTick.value = new Date()
  }, 30_000)
})
onBeforeUnmount(() => {
  if (ticker) window.clearInterval(ticker)
})

const countdown = computed(() => {
  const rec = record.value
  const now = nowTick.value
  const trigger = rec?.trigger
  if (!rec || trigger?.kind === 'webhook') {
    const events = trigger?.events || []
    return {
      badge: '—',
      remaining: 'on a webhook',
      foot: events.length ? events.join(' · ') : 'no event ticked',
      pct: 0,
      aria: 'Starts on a webhook, not on a clock.',
    }
  }
  const nextList = firings.value.map((value) => new Date(value)).filter((date) => Number.isFinite(date.getTime()))
  const next = nextList[0] || null
  const then = nextList[1] || null
  if (!next) {
    const why = rec.blocked
      ? 'waiting for a machine'
      : readOnly.value
        ? 'archived'
        : rec.status === 'paused'
          ? 'paused'
          : once.value === 'done'
            ? 'done'
            : 'nothing scheduled'
    return { badge: '—', remaining: why, foot: why, pct: 0, aria: `No next firing — ${why}.` }
  }
  const previous = previousFiring(trigger, { from: now, anchor: anchorOf(rec) })
  const span = previous && next ? next.getTime() - previous.getTime() : 0
  const elapsed = previous && span > 0 ? now.getTime() - previous.getTime() : 0
  const pct = span > 0 ? Math.max(0, Math.min(100, Math.round((elapsed / span) * 100))) : 0
  const ms = next.getTime() - now.getTime()
  const hours = Math.floor(ms / 3_600_000)
  const minutes = Math.floor(ms / 60_000)
  const days = Math.floor(hours / 24)
  const badge = days ? `${days}d` : hours ? `${hours}h` : `${Math.max(1, minutes)}m`
  const zone = trigger.tz || undefined
  const clockFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, ...(zone ? { timeZone: zone } : {}) })
  const dayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', ...(zone ? { timeZone: zone } : {}) })
  const stamp = `${dayFmt.format(next)} ${clockFmt.format(next)}`
  const thenDay = then ? dayFmt.format(then) : ''
  const remaining = gap(now, next).replace(/^in /, '')
  return {
    badge,
    remaining,
    foot: thenDay ? `${stamp} — then ${thenDay}` : `${stamp}`,
    pct,
    aria: `Next firing ${stamp}, in ${remaining}.`,
  }
})

const askRail = ref(null)
const focusAsk = () => {
  if (ask.open) askRail.value?.focusAsk?.()
  else openAsk()
}

/* The hero wears the hue of the entity it runs as — the same colour its voxel mark
   is, so the two faces on this page agree. */
const heroColor = computed(() => {
  const entity = record.value?.entity
  if (!entity) return 'var(--accent)'
  const mark = markFor(workspace.value, entity, hub.agents.find((entry) => entry.name === entity)?.mark || null)
  return colorById(mark.color, mark.custom).hex
})
const scheduleSentence = computed(() => previewSentence(record.value?.trigger))
const heroEyebrow = computed(() => {
  if (shared.value) return 'Workspace automation · for the team'
  if (localRunner.value) return 'Local runner · from workspace'
  return `Automation · ${record.value?.trigger?.kind === 'webhook' ? 'on a webhook' : 'on a clock'}`
})
const heroDesc = computed(() => {
  if (shared.value) return `${scheduleSentence.value} · shared definition; runs locally on each enabled machine.`
  if (localRunner.value) {
    return sourceMissing.value
      ? 'The workspace definition was removed — this local runner does not fire.'
      : `${scheduleSentence.value} · runs on this machine; prompt and settings stay synced.`
  }
  if (record.value?.machine) return `${scheduleSentence.value} · runs on ${record.value.machine}.`
  return scheduleSentence.value
})
const enabling = ref(false)
const assignOpen = ref(false)

async function enableLocal() {
  if (!record.value || enabling.value || !shared.value) return
  if (localCopy.value) return openLocalCopy()
  enabling.value = true
  failure.value = ''
  try {
    await enableAutomationLocal(id.value, workspace.value)
    toast(`Enabled locally — ${record.value.name}`)
  } catch (problem) {
    failure.value = problem?.message || 'That automation could not be enabled locally.'
  } finally {
    enabling.value = false
  }
}

function openLocalCopy() {
  if (localCopy.value) {
    router.push({ name: 'automation', params: { workspace: workspace.value, id: localCopy.value.id } })
  }
}

function openSource() {
  if (record.value?.sourceId && !sourceMissing.value) {
    router.push({ name: 'automation', params: { workspace: workspace.value, id: record.value.sourceId } })
  }
}

function onAssigned(count) {
  assignOpen.value = false
  toast(`Assigned to ${count} ${count === 1 ? 'member' : 'members'}`)
}
/* Editing the record's own fields stays in the one dialog the list opens; the
   rail is for asking about this record and never replaces that write path. */
const editing = ref(false)

const openEdit = () => {
  if (!locked.value) editing.value = true
}

/** The dialog owns the fields; this is the write it awaits. */
const saveAutomation = (patch) => updateAutomation(id.value, patch, workspace.value)

/** The hero face opens the shared EmojiDrawer through EmojiPicker; a pick saves
    through the page's own write path — the same one the edit dialog awaits — and
    keeps its failure bar. */
async function saveIcon(glyph) {
  const next = String(glyph || '')
  if (!next || !record.value || locked.value || savingIcon.value || next === record.value.icon) return
  savingIcon.value = true
  failure.value = ''
  try {
    await saveAutomation({ icon: next })
  } catch (problem) {
    failure.value = problem?.message || 'That icon could not be saved.'
  } finally {
    savingIcon.value = false
  }
}

function onSaved(saved) {
  editing.value = false
  toast('Automation saved')
  /* Moving a workspace definition back to Just me on a machine that runs it
     detaches that local runner, whose id is not the definition's id. Follow the
     record the write answered with so the page does not land on a gone row. */
  if (saved?.id && saved.id !== id.value) {
    router.replace({ name: 'automation', params: { workspace: workspace.value, id: saved.id } })
  } else if (!saved) {
    router.replace({ name: 'automations', params: { workspace: workspace.value } })
  }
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
  if (!record.value || record.value.blocked || readOnly.value || !can.value.run || shared.value || sourceMissing.value) return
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

/* A dashboard run that failed before it wrote leaves last week's file as the
   newest on the shelf; the page says so instead of letting the gap read as done. */
const dashboardGap = computed(() => {
  if (record.value?.output !== 'dashboard') return ''
  const newest = history.value[0]
  if (!newest || newest.status === 'running' || newest.status === 'ok') return ''
  if ((wroteByRun.value.get(newest.id) || []).length) return ''
  return 'The newest run did not write a dashboard — the last file stays the newest on the shelf.'
})

/* ── deleting runs (ENTITY-106) ──────────────────────────────────────────
   Only a settled run this record started can go: the main process refuses the
   rest, and the row does not offer what would be refused. A run still going has
   `Stop` in that place instead. */
const deletingRun = ref(null)
const clearing = ref(false)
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
const trackerParts = (line, entry = null) => {
  if (line.match === 'existing' || line.existingKey) {
    const key = line.existingKey || line.key
    const state = line.state ? ` · ${line.state}` : ''
    const link = line.linked
      ? ''
      : line.linkSkipped
        ? ` · link skipped (${line.linkSkipped})`
        : entry?.parent?.key
          ? ' · not linked'
          : ''
    return { lead: 'existing ', key, tail: `${state}${link}` }
  }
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
const postMode = computed(() => record.value?.output === 'post')
const outboxRead = ref({ drafts: [], runs: {}, error: '' })
const outboxPanel = ref(null)
const postCellOf = (run) => (postMode.value ? postCell(outboxRead.value.runs?.[run.id]) : { kind: '' })
const postFact = computed(() => {
  const post = record.value?.post
  if (!post?.account) return 'no account picked'
  return `@${post.account} · ${post.mode === 'auto' ? 'publishes automatically' : 'review first'}`
})

async function loadPosts() {
  if (!record.value || !(postMode.value || record.value.post)) {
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

/** The failed auto dispatch's Retry: every line that is not settled, through the same idempotent write. */
async function retryAuto(run) {
  const entry = dispatchOf(run)?.dispatch || null
  const lines = entry?.items || []
  const retryable = lines.filter((line) => {
    if (line.already && !line.error) return false
    if (line.match === 'existing') return !line.key || Boolean(line.error)
    if (line.match === 'created') return !line.linked || Boolean(line.error)
    if (line.match === 'needs-match') return true
    return !line.key || Boolean(line.error)
  })
  const picked = (retryable.length ? retryable : lines).map((line) => line.id)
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
  <div
    class="view detail-view automations-stage automations-page automation-view"
    :data-ask="ask.open ? '1' : '0'"
    :style="{ '--ask-w': `${ask.width}px` }"
  >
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
      <router-link class="crumb" :to="{ name: 'automations', params: { workspace } }">Automations</router-link>
      <span v-if="record" class="tag" :data-st="status">{{ statusWord }}</span>
      <div class="grow-r">
        <button v-if="record && !locked" class="btn btn-sm" type="button" @click="openEdit">Edit</button>
        <AskButton v-if="record" subject="this automation" />
        <button
          v-if="!shared && !record?.blocked && !readOnly && can.edit && !sourceMissing"
          class="btn btn-sm"
          type="button"
          @click="setStatus(record.status === 'paused' ? 'active' : 'paused')"
        >
          {{ record?.status === 'paused' ? 'Resume' : 'Pause' }}
        </button>
        <button
          v-if="shared"
          class="btn btn-sm btn-primary"
          type="button"
          :disabled="enabling"
          @click="localCopy ? openLocalCopy() : enableLocal()"
        >
          {{ enabling ? 'Enabling…' : localCopy ? 'Open local runner' : 'Enable on this machine' }}
        </button>
        <template v-else>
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
            v-else-if="sourceMissing"
            class="btn btn-sm"
            type="button"
            disabled
          >
            Source removed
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
        </template>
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
              <EmojiPicker
                v-if="!locked"
                :model-value="record.icon"
                label="Automation icon"
                heading="Automation icon"
                hint="the emoji the list, calendar and agenda draw"
                :title="'Change the automation icon'"
                :aria-label="`Change the automation icon — currently ${record.icon}`"
                button-class="automation-face"
                drawer-id="automation-hero-icon-drawer"
                :busy="savingIcon"
                @pick="saveIcon"
              >
                <AutomationIcon :icon="record.icon" />
              </EmojiPicker>
              <span v-else class="automation-face" aria-hidden="true"><AutomationIcon :icon="record.icon" /></span>
              <div class="entp-title">
                <p class="eyebrow">{{ heroEyebrow }}</p>
                <h1>{{ record.name }}</h1>
                <p class="entp-desc">{{ heroDesc }}</p>
                <div class="entp-chips">
                  <span class="state" :data-s="record.blocked || sourceMissing ? 'fail' : record.status === 'active' && status !== 'done' ? 'ok' : 'sleep'">
                    <i aria-hidden="true"></i>{{ sourceMissing ? 'Stopped' : statusWord }}
                  </span>
                  <span class="entp-chip">{{ outputWord(record.output, record.post?.connector || 'threads') }}</span>
                  <span v-if="shared" class="entp-chip" :title="firesOnWords(record)">workspace definition</span>
                  <span v-if="shared && record.assignees?.length" class="entp-chip" :title="assigneeNames">Assigned to {{ assigneeNames }}</span>
                  <span v-if="localRunner" class="entp-chip">{{ sourceMissing ? 'source removed' : `from workspace · ${record.source?.name || record.name}` }}</span>
                  <span class="entp-chip"><EntityMark mini :entity="record.entity" :workspace="workspace" />{{ record.entity }}</span>
                  <span v-if="!shared" class="entp-chip">{{ runCount }} {{ runCount === 1 ? 'run' : 'runs' }}</span>
                  <span v-if="!shared && failedRunCount" class="entp-chip">{{ failedRunCount }} failed</span>
                </div>
              </div>
            </header>

            <!-- The hero's right block: the countdown to the next firing on the
                 entity page's level geometry. No level, no XP — this page's unit
                 is a clock, and the badge states how long is left. -->
            <aside
              v-if="!shared"
              class="entp-xp automation-xp automation-countdown"
              :aria-label="countdown.aria"
            >
              <div class="entp-lv">
                <span>IN</span>
                <b>{{ countdown.badge }}</b>
              </div>
              <div class="entp-xp-main">
                <div class="entp-xp-head">
                  <span>Until the next firing</span>
                  <b>{{ countdown.remaining }}</b>
                </div>
                <div
                  class="entp-xp-track"
                  role="progressbar"
                  aria-valuemin="0"
                  aria-valuemax="100"
                  :aria-valuenow="countdown.pct"
                  :aria-valuetext="`${countdown.pct}% of the interval elapsed`"
                >
                  <i :style="{ width: `${countdown.pct}%` }"></i>
                </div>
                <div class="entp-xp-foot">
                  <span>{{ countdown.foot }}</span>
                </div>
              </div>
            </aside>
            <aside v-else class="entp-xp automation-xp" :aria-label="`Assigned to ${assigneeNames || 'nobody yet'}`">
              <div class="entp-lv"><span>FOR</span><b>TEAM</b></div>
              <div class="entp-xp-main">
                <div class="entp-xp-head">
                  <span>Assigned to</span>
                  <b>{{ record.assignees?.length || 0 }} {{ record.assignees?.length === 1 ? 'member' : 'members' }}</b>
                </div>
                <div class="entp-xp-foot">
                  <span>{{ assigneeNames || 'nobody assigned yet' }}</span>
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
                  <span class="sm">{{ chars }} chars · {{ promptMeta }}</span>
                  <button class="btn btn-sm automation-ask" type="button" @click="focusAsk">Ask</button>
                </span>
              </div>
              <div class="panel-b">
                <MarkdownEditor
                  v-model="promptDraft"
                  :rows="promptRows"
                  :disabled="locked || savingPrompt"
                  placeholder="Write the turn this automation starts…"
                />
                <div class="entp-savebar">
                  <span v-if="sourceMissing" class="entp-saved">Workspace definition removed — this local runner does not fire.</span>
                  <span v-else-if="localRunner" class="entp-saved">
                    Synced from the workspace definition — prompt and settings are read-only here.
                  </span>
                  <span v-else-if="readOnly" class="entp-saved">Archived — restore it to edit.</span>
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

            <section v-if="!shared" class="panel">
              <div class="panel-h">
                <span class="t">Runs</span>
                <span class="pact">
                  <span class="sm">
                    {{ history.length }} of {{ allRuns.length }}<template v-if="lastRunStamp"> · last {{ lastRunStamp }}</template><template v-if="failedRunCount"> · {{ failedRunCount }} failed</template>
                  </span>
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
                        class="btn btn-sm btn-ghost run-stop run-del"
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
                          title="Retry the post — a container Threads already holds is published, never created twice"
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
                <p v-if="dashboardGap" class="ctx-note">{{ dashboardGap }}</p>
                <div class="runs-foot">
                  <span class="sm">
                    {{ runsOpen ? `Showing all ${allRuns.length}` : `Showing the last ${history.length} of ${allRuns.length}` }}
                    <template v-if="shared"> · summaries from the team</template>
                  </span>
                  <button
                    v-if="allRuns.length > 8"
                    class="btn btn-sm btn-ghost"
                    type="button"
                    @click="runsOpen = !runsOpen"
                  >
                    {{ runsOpen ? 'Show the last 8' : 'Open the run log' }}
                  </button>
                  <button
                    v-if="failedRuns.length && can.edit"
                    class="btn btn-sm btn-ghost"
                    type="button"
                    :disabled="clearing"
                    :title="`Delete the ${failedRuns.length} failed or stopped ${failedRuns.length === 1 ? 'run' : 'runs'} of this automation — what they write stays on the shelf`"
                    @click="clearFailed"
                  >
                    {{ clearing ? 'Clearing…' : `Clear failed runs · ${failedRuns.length}` }}
                  </button>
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
                    <span v-if="!group.parent && group.items.some((row) => row.line.match === 'existing')" class="sm">no new parent</span>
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
                      <template v-if="trackerParts(row.line, row.entry).key">
                        <span v-if="trackerParts(row.line, row.entry).lead" class="mono">{{ trackerParts(row.line, row.entry).lead }}</span>
                        <a
                          v-if="issueUrl(trackerParts(row.line, row.entry).key)"
                          :href="issueUrl(trackerParts(row.line, row.entry).key)"
                          target="_blank"
                          rel="noreferrer noopener"
                          :title="`${trackerParts(row.line, row.entry).key} on YouTrack`"
                        >{{ trackerParts(row.line, row.entry).key }}</a>
                        <span v-else class="mono">{{ trackerParts(row.line, row.entry).key }}</span>
                        <span v-if="trackerParts(row.line, row.entry).tail" class="mono">{{ trackerParts(row.line, row.entry).tail }}</span>
                      </template>
                      <template v-else>{{ trackerParts(row.line, row.entry).lead }}</template>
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
            <section v-if="localRunner" class="panel">
              <div class="panel-h">
                <span class="t">Source</span>
                <span class="sm">{{ sourceMissing ? 'definition removed' : 'synced from workspace' }}</span>
              </div>
              <div class="panel-b">
                <dl class="props">
                  <div class="prop">
                    <dt>Workspace definition</dt>
                    <dd>
                      <button v-if="record.sourceId && !sourceMissing" class="prop-open" type="button" @click="openSource">
                        {{ record.source?.name || record.name }}
                        <span class="prop-sub">owned by {{ record.source?.owner?.name || record.source?.createdBy || 'the workspace' }}</span>
                      </button>
                      <span v-else>
                        {{ record.source?.name || record.name || 'Removed' }}
                        <span class="prop-sub">removed from the workspace</span>
                      </span>
                    </dd>
                  </div>
                  <div class="prop">
                    <dt>Sync</dt>
                    <dd>
                      {{ sourceMissing ? 'Source removed' : 'Prompt and settings sync automatically' }}
                      <span class="prop-sub">scheduler, credentials and run history stay on this machine</span>
                    </dd>
                  </div>
                </dl>
                <p class="ctx-note">
                  Workspace-owned fields are read-only here. Edit the workspace definition and this runner picks up the change on the next sync.
                </p>
              </div>
            </section>

            <section v-if="shared" class="panel">
              <div class="panel-h">
                <span class="t">Assigned to</span>
                <span class="pact">
                  <span class="sm">{{ record.assignees?.length ? `${record.assignees.length} ${record.assignees.length === 1 ? 'member' : 'members'}` : 'nobody yet' }}</span>
                  <button v-if="can.edit" class="btn btn-sm" type="button" @click="assignOpen = true">Assign…</button>
                </span>
              </div>
              <div class="panel-b">
                <dl class="props">
                  <div class="prop">
                    <dt>Members</dt>
                    <dd>{{ assigneeNames || 'Nobody assigned yet.' }}</dd>
                  </div>
                  <div class="prop">
                    <dt>On this machine</dt>
                    <dd>
                      {{ localCopy ? 'Local runner enabled' : 'No local runner yet' }}
                      <span class="prop-sub">each member enables it on their own machine</span>
                    </dd>
                  </div>
                  <div class="prop">
                    <dt>Sync</dt>
                    <dd>
                      Live definition
                      <span class="prop-sub">prompt and settings edits reach every linked local runner automatically</span>
                    </dd>
                  </div>
                </dl>
                <p class="ctx-note">
                  Assigning puts this definition in their Workspace tab. Nothing runs until they enable a local runner; prompt and settings stay read from this definition.
                </p>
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
                    <dt>Existing issues</dt>
                    <dd>
                      <button class="prop-open" type="button" :disabled="locked" @click="dispatchSettingsOpen = true">
                        {{ existingWord(dispatchSettings) }}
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

            <section v-if="can.edit" class="panel">
              <div class="panel-h"><span class="t">Danger</span></div>
              <div class="panel-b">
                <div class="danger-row">
                  <button v-if="readOnly" class="btn btn-sm" type="button" @click="setStatus('active')">Restore</button>
                  <button class="btn btn-sm btn-danger" type="button" @click="deleteOpen = true">Delete…</button>
                </div>
                <p class="ctx-note">
                  <template v-if="localRunner">
                    Deleting this local runner removes it from this machine. The workspace definition and its other runners stay.
                  </template>
                  <template v-else>
                    Deleting removes the saved turn and its webhook token for good. The runs it already started stay
                    in the entity's history.
                  </template>
                </p>
              </div>
            </section>
          </div>
        </div>
      </template>
    </div>

    <div id="ask-scrim" class="ask-scrim" aria-hidden="true"></div>

    <AutomationAskRail
      v-if="record"
      ref="askRail"
      :automation="record"
      :workspace="workspace"
      :locked="locked"
      :prompt-draft="promptDraft"
      @update:prompt-draft="promptDraft = $event"
    />

    <AutomationDialog
      v-if="editing && record"
      :workspace="workspace"
      :automation="record"
      :taken="automations.items.filter((row) => row.id !== record.id && !row.sourceId).map((row) => row.name)"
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

    <AutomationAssignDialog
      :open="assignOpen"
      :automation="record"
      :workspace="workspace"
      @close="assignOpen = false"
      @saved="onAssigned"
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
  </div>
</template>
