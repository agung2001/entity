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
import { clockOf, nextRuns, owedFiring } from '@/lib/schedule'
import { ARTIFACT_RULE } from '@/lib/runlog'
import { fleet } from '@/stores/fleet'
import { hub, toast } from '@/stores/hub'
import { runs, startRun } from '@/stores/runs'

export const automations = reactive({
  loading: false,
  loaded: false,
  error: '',
  workspace: '',
  items: [],
})

export const resetAutomations = () => {
  automations.loading = false
  automations.loaded = false
  automations.error = ''
  automations.workspace = ''
  automations.items = []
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
  return (fleet.probes[machine]?.state) !== 'ok'
}

/* One key per firing, added *before* the await: two sweeps in flight would
   otherwise both pass the guard and start the same firing twice. */
const SWEPT = new Set()

/**
 * The automation discharges its own debt: the most recent firing the clock owed
 * while the app was shut or the machine was busy, run once, now.
 *
 * Sequential on purpose — `startRun` is a single-flight gate, and two concurrent
 * calls is exactly the bug it guards. No button calls this and no run is started
 * for a firing the person did not ask to catch up (`owedFiring` answers the cause).
 */
export async function sweepCatchUp(workspace = hub.workspace, now = new Date()) {
  if (!workspace) return
  /* a snapshot: `stampRun` replaces `items` mid-pass */
  for (const record of [...automations.items]) {
    const owed = owedFiring(record, now)
    if (!owed || owed.cause) continue
    /* a run already starting, or one in flight for this entity, is picked up by
       the next sweep instead of by a second start. */
    if (runs.starting) continue
    if (Object.values(runs.live).some((run) => run.workspace === workspace && run.entity === record.entity)) continue
    const key = `${record.id}:${owed.at.toISOString()}`
    if (SWEPT.has(key)) continue
    SWEPT.add(key)
    try {
      const answer = await startRun({
        name: record.entity,
        prompt: record.prompt,
        model: record.model || '',
        note: record.output === 'artifact' ? ARTIFACT_RULE : '',
        /* a caught-up firing is this record's run, exactly like `Run now` */
        automation: record.id,
      })
      await stampRun(record.id, answer.runId, workspace, { caughtUpFrom: owed.at.toISOString() })
      toast(`${record.name} caught up — the ${clockOf(owed.at)} firing ran at ${clockOf(new Date())}`)
    } catch {
      /* a failure stays in the row (`missed · no machine`); toasting it would
         report the same fact twice. The next sweep tries again. */
    }
  }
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
  automations.items = (Array.isArray(answer?.automations) ? answer.automations : [])
    .map((record) => ({ ...record, blocked: blockedFor(record) }))
    .map((record) => {
      const runs = ['active', 'blocked'].includes(record.status)
        ? nextRuns(record.trigger, { from: now, anchor: record.lastRun?.at || null })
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
    const answer = applyAutomations(workspace, await call('automations.read', { workspace, probes: fleet.probes }))
    /* a stamp written in another window (or before a reload) still has a run to
       learn from; this is the only place the list is read, so it is the one place
       that can correct it */
    reconcileStamps(workspace).catch(() => {})
    /* the page's own read is also the sweep's trigger — no second clock, no
       daemon, and a firing owed while the app was shut is run when the list lands. */
    sweepCatchUp(workspace).catch(() => {})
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

/** The filter's five numbers, in the order the seg draws them. */
export function statusCounts() {
  const rows = automations.items
  const count = (name) => rows.filter((row) => row.status === name).length
  return {
    all: rows.length,
    active: count('active') - rows.filter((row) => row.blocked).length,
    paused: count('paused'),
    blocked: rows.filter((row) => row.blocked).length,
    /* all three causes: the bar counts every firing the promise did not keep. */
    missed: rows.filter((row) => owedFiring(row)?.cause).length,
    archived: count('archived'),
  }
}

/** The page's Next-firings panel: derived, never stored (§8). */
export const firingsOf = (record, count = 3) =>
  record
    ? nextRuns(record.trigger, { from: new Date(), anchor: record.lastRun?.at || null, count }).map((when) =>
        when.toISOString(),
      )
    : []
