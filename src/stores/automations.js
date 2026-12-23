/**
 * Automations — every saved turn this workspace has, read from
 * `automations.json`.
 *
 * One store because one record is drawn in four places: the list, the month, the
 * page and the rail's count. Every write answers with the whole list, which is
 * what keeps those four agreeing without a Refresh.
 *
 * The list is *completed* here, not in the main process, because two of its facts
 * are derived and only the renderer holds their inputs:
 *
 * - **`blocked`** comes from the fleet's probes (`src/stores/fleet.js:25`). A
 *   stored `blocked` goes stale the moment a machine answers, and then the list
 *   lies in the one place it must not.
 * - **the sort's second key** is the next firing, derived from the trigger by
 *   `src/lib/schedule.js` — one implementation, so `Daily 07:00` in a row and
 *   `Next two · …` in the dialog can never disagree.
 */
import { reactive } from 'vue'
import { call, onRunEvent } from '@/composables/localBridge'
import { computed } from 'vue'
import { moodGlyph, markFor } from '@/composables/entityMark'
import { anchorOf, clockOf, nextRuns, owedFiring, statusOf } from '@/lib/schedule'
import { fleet } from '@/stores/fleet'
import { hub, toast } from '@/stores/hub'
import { loadRuns } from '@/stores/runs'

export const automations = reactive({
  loading: false,
  loaded: false,
  error: '',
  workspace: '',
  items: [],
  /* rows `automations.json` holds that this build cannot draw — kept on disk,
     named here (ENTITY-96) */
  unreadable: [],
  /* the main process's clock: `{ running, lastTickAt, … }`, or null before it answers */
  scheduler: null,
  /* moves whenever the main process wrote `dispatches.json` (an auto dispatch, an
     executor run settling), so the page re-reads its run rows and its panel */
  dispatchTick: 0,
  /* a review round started, posted or re-queued (ENTITY-111) */
  reviewTick: 0,
  /* moves whenever the main process wrote `outbox.json` (a draft landed, a post
     went out on its own), so the page re-reads its Outbox and run rows */
  outboxTick: 0,
  /* moves whenever a shared run's summary was written (ENTITY-108), so the KPIs
     panel re-reads the values */
  summaryTick: 0,
  /* where a shared record fires, from this machine's point of view: `here` is the
     shared server's own window, `connected` a workspace with a server to fire it */
  sharedServer: { here: false, connected: false },
  /* this account in this workspace: `{ name, email, role }` — what the controls are drawn for */
  actor: { name: '', email: '', role: '' },
  /* runtime targets deployed on ssh hosts, alias → state; a deployed target is
     answering even before the fleet page runs its own probe */
  runtimeTargets: {},
})

export const resetAutomations = () => {
  automations.loading = false
  automations.loaded = false
  automations.error = ''
  automations.workspace = ''
  automations.items = []
  automations.unreadable = []
  automations.runtimeTargets = {}
}

/** The rail's number: every automation in the workspace, 0 until a read lands. */
export const automationCount = () => (automations.loaded ? automations.items.length : 0)

/**
 * The entity field's rows, built the way New goal builds its "Planned by" list: the
 * mark, the name, the harness, and the entity's mood emoji as the row's glyph. One
 * list for the dialog and for the page's own edit, so the two selectors cannot
 * diverge into two ideas of what an entity is.
 */
export const entityChoices = computed(() =>
  (hub.agents || []).map((entry) => ({
    id: entry.id || entry.name,
    label: entry.name,
    meta: entry.harnessLabel,
    glyph: moodGlyph(markFor(hub.workspace, entry.id || entry.name, entry.mark).mood),
  })),
)

/** `blocked` is the machine's answer, not a field on disk. */
const blockedFor = (record) => {
  if (record.status !== 'active') return false
  const machine = String(record.machine || '')
  if (!machine) return false
  if (automations.runtimeTargets?.[machine]?.installed === true) return false
  return (fleet.probes[machine]?.state) !== 'ok'
}

/**
 * The scheduler lives in the main process (`electron/automation-scheduler.cjs`)
 * and is the **only** thing that fires a schedule — on time, or once to catch up
 * a missed firing. The window used to sweep missed firings itself when the list
 * loaded; two owners of one firing is a double run waiting for a race, so the
 * window now only listens: the scheduler says `automations-changed` on the event
 * stream, and the list, the runs and the toast follow.
 */
let listening = null
function listen() {
  if (listening) return
  try {
    listening = onRunEvent((event) => {
      if (event?.kind !== 'automations-changed' || !event.workspace) return
      if (event.workspace !== automations.workspace) return
      refresh(event.workspace).catch(() => {})
      const data = event.data || {}
      if (data.outcome === 'dispatched') automations.dispatchTick += 1
      if (data.outcome === 'review') automations.reviewTick += 1
      if (data.outcome === 'outbox') automations.outboxTick += 1
      if (data.outcome === 'summary' || data.outcome === 'settled') automations.summaryTick += 1
      /* a review round (ENTITY-111) is one of the automation's runs, so its start and its verdict reload Runs too */
      if (data.outcome === 'started' || data.outcome === 'settled' || data.outcome === 'review') loadRuns(event.workspace).catch(() => {})
      if (data.outcome === 'started' && data.late) {
        toast(`${data.name} caught up — the ${clockOf(data.occurrence)} firing ran at ${clockOf(new Date())}`)
      } else if (data.outcome === 'runtime-failed') {
        toast(`${data.name || 'An automation'} could not sync to its machine — ${data.reason}`)
      } else if (data.outcome === 'failed') {
        const when = data.occurrence ? ` at ${clockOf(data.occurrence)}` : ''
        toast(`${data.name || 'An automation'} did not start${when} — ${data.reason}`)
      }
    })
  } catch {
    listening = null
  }
}

/** A quiet re-read: no loading state, so a row does not flash when the clock writes. */
async function runtimeTargetsFor(workspace) {
  try {
    const status = await call('automations.runtimeStatus', { workspace })
    automations.runtimeTargets = status?.targets && typeof status.targets === 'object' ? status.targets : {}
  } catch {
    automations.runtimeTargets = {}
  }
  return automations.runtimeTargets
}

async function refresh(workspace) {
  const [answer] = await Promise.all([
    call('automations.read', { workspace, probes: fleet.probes }),
    runtimeTargetsFor(workspace),
  ])
  applyAutomations(workspace, answer)
}

/** What the page may promise about the clock in this process. */
export async function loadSchedulerStatus() {
  try {
    automations.scheduler = await call('automations.schedulerStatus', {})
  } catch {
    automations.scheduler = null
  }
  return automations.scheduler
}

const RANK = { blocked: 0, paused: 1, active: 2, archived: 3 }
const NEXT = new Map()
/* `blocked` is not a stored status: a record it is true for is still `active` on
   disk, so the rank has to read the flag and not the word. */
const rankOf = (record) => RANK[record.blocked ? 'blocked' : record.status] ?? RANK.active

function order(a, b) {
  const rank = rankOf(a) - rankOf(b)
  if (rank) return rank
  const left = NEXT.get(a.id)
  const right = NEXT.get(b.id)
  if (left && right) return left - right
  if (left) return -1
  if (right) return 1
  return a.name.localeCompare(b.name)
}

/** Adopt the whole list a read or a write answered with, so there is one path. */
export function applyAutomations(workspace, answer) {
  const now = new Date()
  automations.workspace = workspace
  automations.loaded = true
  automations.error = ''
  NEXT.clear()
  automations.unreadable = Array.isArray(answer?.unreadable) ? answer.unreadable : []
  if (answer?.sharedServer) automations.sharedServer = answer.sharedServer
  if (answer?.actor) automations.actor = answer.actor
  automations.items = (Array.isArray(answer?.automations) ? answer.automations : [])
    .map((record) => ({ ...record, blocked: blockedFor(record) }))
    .map((record) => {
      const runs = ['active', 'blocked'].includes(record.status)
        ? nextRuns(record.trigger, { from: now, anchor: anchorOf(record) })
        : []
      NEXT.set(record.id, runs[0]?.getTime() || 0)
      return { ...record, nextRuns: runs.map((when) => when.toISOString()) }
    })
    .sort(order)
  return automations.items
}

export async function loadAutomations(workspace = hub.workspace) {
  if (!workspace) {
    resetAutomations()
    return []
  }
  if (automations.workspace !== workspace) {
    automations.items = []
    automations.loaded = false
  }
  automations.loading = true
  automations.error = ''
  try {
    const [answerRaw] = await Promise.all([
      call('automations.read', { workspace, probes: fleet.probes }),
      runtimeTargetsFor(workspace),
    ])
    const answer = applyAutomations(workspace, answerRaw)
    /* a stamp written in another window (or before a reload) still has a run to
       learn from; this is the only place the list is read, so it is the one place
       that can correct it */
    reconcileStamps(workspace).catch(() => {})
    listen()
    return answer
  } catch (problem) {
    /* The message names the file and the line — it is the fix, not an apology. */
    automations.error = problem?.message || 'The automation list could not be read.'
    return automations.items
  } finally {
    automations.loading = false
  }
}

async function write(fn, args, workspace = hub.workspace) {
  const answer = await call(fn, { workspace, probes: fleet.probes, ...args })
  applyAutomations(workspace, answer)
  return answer
}

export const automate = (automation, workspace) =>
  write('automations.create', { automation: { ...automation, createdBy: hub.session?.name || '' } }, workspace)

/** `paused` · `active` (resume) · `archived` · `active` (restore). */
export const setAutomationStatus = (id, status, workspace) =>
  write('automations.status', { id, status }, workspace)

export const rotateWebhook = (id, workspace) => write('automations.rotate', { id }, workspace)

/** The page's own edit — prompt, name, entity, model override, output, machine, trigger. */
export const updateAutomation = (id, patch, workspace) =>
  write('automations.update', { id, patch }, workspace)

/**
 * Delete one run of this automation from its Runs panel (ENTITY-106). The main
 * process refuses a run that is not this record's or is still going, and removes
 * only the artifacts named here that the run actually wrote. The run list is
 * re-read so the row is gone from the panel as well as from the disk.
 */
export async function deleteAutomationRun(id, runId, { artifacts = [] } = {}, workspace = hub.workspace) {
  const answer = await write(
    'automations.deleteRun',
    { automation: id, runId, deleteArtifacts: artifacts.length > 0, artifacts },
    workspace,
  )
  await loadRuns(workspace).catch(() => {})
  return answer
}

/** Every failed or stopped run of this automation, in one write. What they wrote stays. */
export async function clearFailedAutomationRuns(id, workspace = hub.workspace) {
  const answer = await write('automations.clearFailedRuns', { automation: id }, workspace)
  await loadRuns(workspace).catch(() => {})
  return answer
}

/* ── dispatch (ENTITY-105) ─────────────────────────────────────────────
   Every read and write is the main process's: the renderer never parses a
   report, never holds a YouTrack token and never decides whether Dispatch is
   drawn — it draws what `automations.items` answered. */

/** What each run's report carries: `{ runs: { [runId]: { state, items, line, why, dispatch } } }`. */
export const runItems = (id, runIds, workspace = hub.workspace) =>
  call('automations.items', { workspace, automation: id, runIds })

/** The facts behind Code or General, read now. */
export const detectDispatch = (id, workspace = hub.workspace) => call('automations.detect', { workspace, automation: id })

/** Read-only match preview before Dispatch: existing/new/needs-choice per item. */
export const previewDispatch = (id, runId, workspace = hub.workspace) =>
  call('automations.dispatchPreview', { workspace, automation: id, runId })

/** Can the code executor be reached: `{ rows: [{ id, ok, label, detail }] }`. `server` and `repo` are the unsaved fields. */
export const dispatchReadiness = (id, { server, repo, checkout }, workspace = hub.workspace) =>
  call('automations.dispatchReadiness', { workspace, automation: id, server, repo, checkout })

/* ── the review loop (ENTITY-111) ─────────────────────────────────────
   GitHub, git and the reviewer's runs are the main process's; the page asks for
   the panel and sends a switch or one PR's action. */

/** Local repository choices: `{ running, detail, repos: [{ path, name, slug }] }` from Orca. */
export const orcaRepos = () => call('automations.orcaRepos')

/**
 * GitHub repository choices for a server agent: Orca's repositories on that ssh
 * host, `{ running, detail, repos: [{ path, name, slug }], skipped }`, read over
 * ssh. `ask` skips the half-minute cache (the dialog's *Ask again*).
 */
export const serverRepos = (server, { ask = false } = {}) => call('automations.serverRepos', { server, ask })

/**
 * The tracker's projects for the *Issues go to* picker: `[{ key, name }]`, read
 * from YouTrack with this workspace's connector. A tracker with no server or no
 * token refuses with its own sentence, which the sheet prints.
 */
export const trackerProjects = (workspace = hub.workspace) => call('automations.trackerProjects', { workspace })

/** The panel: `{ enabled, maxParallel, blocked, reviewer, rows, rounds, error }`. */
export const reviewLoop = (id, workspace = hub.workspace) => call('automations.reviewLoop', { workspace, automation: id })

/** Turn the workspace's loop on or off, or set how many rounds run at once. */
export const setReviewLoop = (id, patch, workspace = hub.workspace) =>
  call('automations.reviewLoopSet', { workspace, automation: id, ...patch })

/** One PR: `review` · `rereview` · `unlock` · `pause` · `resume`. */
export const reviewAct = (id, { repo, number, action }, workspace = hub.workspace) =>
  call('automations.reviewAct', { workspace, automation: id, repo, number, action })

/** Open a PR's review worktree in VS Code (or the file manager, `action: 'folder'`). */
export const reviewOpen = (id, { repo, number, key, action = 'editor' }, workspace = hub.workspace) =>
  call('automations.reviewOpen', { workspace, automation: id, repo, number, key, action })

/**
 * File the picked items; `through` decides whether the executor starts in the same
 * write. `undefined` is the one click that does both, `false` is *File issues only*
 * (the executor waits for a second click), `true` starts it. A second write files
 * nothing twice — the main process skips every line `dispatches.json` already has.
 */
export const dispatchRun = (id, runId, itemIds, workspace = hub.workspace, { through, choices } = {}) =>
  call('automations.dispatch', {
    workspace,
    automation: id,
    runId,
    itemIds,
    ...(through === undefined ? {} : { through }),
    ...(choices ? { choices } : {}),
  })

/** Answer the input dialog an Orca agent is stopped on — a permission prompt on the
    server has no other way in, and an unanswered one holds its cluster for ever.
    `terminal` and `option` are the board's own strings, read from the panel. */
export const answerBoardPrompt = (id, { dispatch, terminal, option }, workspace = hub.workspace) =>
  call('automations.boardAnswer', { workspace, automation: id, dispatch, terminal, option })

/** The Dispatches panel; `refresh` reads the issues' State back from YouTrack. */
export const loadDispatches = (id, { refresh = false } = {}, workspace = hub.workspace) =>
  call('automations.dispatches', { workspace, automation: id, refresh })

/* ── Post to Threads (ENTITY-107) ──────────────────────────────────────
   The renderer never reads a post block and never holds a Threads token: the
   main process reads the run's page, checks every part, and owns the Outbox.
   `publishDraft` is the one renderer path to a post, and the Outbox panel's
   Publish / Retry buttons are its only callers. */

/** The connected Threads accounts, each with whether it can publish and why not. */
export const loadPostAccounts = (workspace = hub.workspace) => call('automations.postAccounts', { workspace })

/** The Outbox and what each run's page carries: `{ drafts, runs: { [runId]: { state, draft, … } }, cap }`. */
export const loadOutbox = (id, runIds, workspace = hub.workspace) =>
  call('automations.outbox', { workspace, automation: id, runIds })

/** Save edited parts — every one through `check()` again in the main process. */
export const editDraft = (id, runId, texts, workspace = hub.workspace) =>
  call('automations.editDraft', { workspace, automation: id, runId, texts })

/** Publish (or Retry) one draft. `confirm` answers the one ask a stale or repeated draft gets. */
export const publishDraft = (id, runId, { confirm = false } = {}, workspace = hub.workspace) =>
  call('automations.publishDraft', { workspace, automation: id, runId, confirm })

export const discardDraft = (id, runId, workspace = hub.workspace) =>
  call('automations.discardDraft', { workspace, automation: id, runId })

/** What every post automation posted or is waiting to post, for the month view. A read. */
export const loadPostingPlan = (workspace = hub.workspace) =>
  call('automations.postingPlan', { workspace })

/* ── shared automations (ENTITY-108) ────────────────────────────────── */

/** Who it is for, read off the record: a row written before the field is personal. */
export const isShared = (record) => record?.scope === 'shared'

/** A local runner follows a workspace definition (ENTITY-139). */
export const isLocalRunner = (record) => Boolean(record?.sourceId)

/** What this account may do on one row — the main process decided it; a personal row is all yours. */
export const rightsOf = (record) => record?.can || { read: true, run: true, edit: true, token: true }

/**
 * What a workspace definition is, in the words the row and the page print: it is
 * a synced definition, never a server job — a member enables a local runner.
 */
export function firesOnWords(record) {
  if (!isShared(record)) return ''
  return 'a workspace definition — enable it on a machine to run it locally'
}

/** Enable a workspace automation as a linked local runner on this machine. */
export const enableAutomationLocal = (id, workspace = hub.workspace) =>
  write('automations.enableLocal', { id }, workspace)

/** Assign a workspace automation to workspace members `[{ name, email }]`. */
export const assignAutomation = (id, assignees, workspace = hub.workspace) =>
  write('automations.assign', { id, assignees }, workspace)

/** Delete the saved turn and its webhook token. Runs already started stay in the
    entity's history — this removes the reason to run, not what it did. */
export const deleteAutomation = (id, workspace) => write('automations.delete', { id }, workspace)

/** `Copy`: the full URL is built in main at click time and never sits in the DOM. */
export async function webhookUrl(id, workspace = hub.workspace) {
  return (await call('automations.token', { workspace, id }))?.url || ''
}

/** Stamp the row's last-run cell after `run.start` answered with a run id.
    `extra` carries the firing a catch-up discharged, so the receipt survives a
    reload; this is the only writer of `lastRun` from the renderer. */
export async function stampRun(id, runId, workspace, extra = {}) {
  const at = new Date().toISOString()
  const answer = await write(
    'automations.ran',
    { id, lastRun: { runId, at, ok: true, ms: 0, ...extra } },
    workspace,
  )
  settleWhenDone(id, runId, workspace, { at, caughtUpFrom: String(extra.caughtUpFrom || '') })
  /* A harness that refuses to start fails in milliseconds, and its `exit` can
     land before the write above returned — the listener was not there to hear it.
     One read of the run list settles anything that already finished, including
     this run, so the race cannot leave an `ok · 0 s` behind. */
  reconcileStamps(workspace).catch(() => {})
  return answer
}

/* Runs stamped here and still waiting for their exit line: runId → the stamp. */
const SETTLING = new Map()

/**
 * The stamp above is a *start*, because the row has to answer "when" before the
 * answer exists: `ok: true, ms: 0` is a receipt nobody has earned yet. The run's
 * own `exit` line is the real one, and it lands here.
 *
 * Without this the page contradicted itself: a Morning brief cut off at exit 143
 * read `Today 07:01 · caught up 07:00` in the row and `failed · exit 143` twelve
 * lines below it, and the row never learned. One listener per stamped run, closed
 * by the first `exit` that carries that id — a reload mid-run is the other way a
 * stamp outlives its run, and `reconcileStamps` covers that half.
 */
function settleWhenDone(id, runId, workspace, stamp) {
  if (!runId) return
  const stop = onRunEvent((event) => {
    if (event.kind !== 'exit' || event.runId !== runId) return
    const pending = take(runId)
    if (pending) void settle(pending, runId, event.data || {})
  })
  SETTLING.set(runId, { id, workspace, ...stamp, stop })
}

/** One pending stamp, dropped with its listener: a run is settled once. */
function take(runId) {
  const pending = SETTLING.get(runId)
  if (!pending) return null
  SETTLING.delete(runId)
  try {
    pending.stop()
  } catch {
    /* already closed */
  }
  return pending
}

/** Write the run's own answer over the stamp, and keep the Firing that was owed. */
async function settle(pending, runId, data) {
  const code = Number.isFinite(Number(data.code)) ? Number(data.code) : null
  try {
    await write(
      'automations.ran',
      {
        id: pending.id,
        lastRun: {
          runId,
          /* the start, not the end: the row says when the run ran, and an
             interval trigger anchors its cadence on this same field */
          at: pending.at,
          ok: code === 0 && data.canceled !== true,
          ms: Math.max(0, Number(data.ms) || 0),
          exit: code ?? 0,
          canceled: data.canceled === true,
          stoppedBy: String(data.stoppedBy || ''),
          caughtUpFrom: pending.caughtUpFrom || '',
        },
      },
      pending.workspace,
    )
  } catch {
    /* the automation was deleted, or the app is closing: the run panel is the record */
  }
}

/**
 * A window that reloaded while a run was in flight lost the listener, not the
 * run — the exit is still in the journal. So a row still carrying the start
 * stamp (`ms: 0, exit: 0`, not canceled) is checked against the run list on the
 * next read of the workspace, and settled from what the journal says.
 *
 * Only the unearned shape is a candidate, and only a run with an exit line can
 * answer it, so a settled row is never rewritten and a run still going is left
 * to its own event.
 */
async function reconcileStamps(workspace) {
  const waiting = automations.items.filter(
    (row) =>
      row.lastRun?.runId &&
      row.lastRun.ms === 0 &&
      row.lastRun.exit === 0 &&
      row.lastRun.canceled !== true,
  )
  if (!waiting.length) return
  let history = []
  try {
    history = (await call('run.list', { workspace })) || []
  } catch {
    /* no readable history is not a reason to fail the page's own read */
    return
  }
  const byId = new Map(history.map((run) => [run.id, run]))
  for (const row of waiting) {
    const run = byId.get(row.lastRun.runId)
    /* no exit line yet, or a run still going: its own event will settle it */
    if (!run || run.ms === null || run.ms === undefined || run.status === 'running') continue
    /* the listener may still be armed (a fail-fast run's exit landed before the
       stamp did) — take it, so one run never writes its last run twice */
    const pending = take(row.lastRun.runId) || {
      id: row.id,
      workspace,
      at: row.lastRun.at,
      caughtUpFrom: row.lastRun.caughtUpFrom,
    }
    await settle(pending, row.lastRun.runId, {
      code: run.exitCode,
      ms: run.ms,
      canceled: run.status === 'canceled',
      stoppedBy: run.stoppedBy || '',
    })
  }
}

export const automationById = (id) =>
  automations.items.find((entry) => entry.id === String(id || '')) || null

/** The filter's numbers, in the order the seg draws them. */
export function statusCounts() {
  const rows = automations.items
  const count = (name) => rows.filter((row) => row.status === name).length
  /* a once-trigger that ran is still `active` on disk, but it can no longer
     fire: it is counted apart, and never as paused (ENTITY-106) */
  const done = rows.filter((row) => !row.blocked && statusOf(row) === 'done').length
  return {
    all: rows.length,
    active: count('active') - rows.filter((row) => row.blocked).length - done,
    paused: count('paused'),
    done,
    blocked: rows.filter((row) => row.blocked).length,
    /* all three causes: the bar counts every firing the promise did not keep. */
    missed: rows.filter((row) => owedFiring(row)?.cause).length,
    archived: count('archived'),
  }
}

/** The page's Next-firings panel: derived, never stored (§8). */
export const firingsOf = (record, count = 3) =>
  record
    ? nextRuns(record.trigger, { from: new Date(), anchor: anchorOf(record), count }).map((when) =>
        when.toISOString(),
      )
    : []
