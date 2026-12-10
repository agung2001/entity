/**
 * What a shared automation's run leaves for the team (ENTITY-108), and the KPI
 * values every run of a KPI check measured.
 *
 * A shared run's log stays on the machine that ran it — a transcript can carry
 * private context (a connector's answer, a file the harness opened), so it never
 * travels. What travels is a **summary**: when it started, how it ended, how long
 * it took, what it wrote on the shared shelf and, for a KPI check, the values its
 * report measured. The summary is written by the process that ran the turn, heard
 * on the run's own `exit` (`onRunEvent`, fed every runner event by the call table
 * beside the scheduler, the dispatcher and the outbox), so the clock, a catch-up
 * and a member's `Run now` all leave one.
 *
 * Two things happen at that exit and nowhere else:
 *
 * - the pages the run wrote under `artifacts/automations/` are **claimed** in the
 *   shelf's scope index, so they travel — a file the shelf has not claimed stays
 *   on this machine, which is the rule for every shared file;
 * - a KPI check's report is read once (`automation-metrics.cjs`) and the values
 *   kept on the summary, so a member's machine draws the trend without the report
 *   and without a model.
 */
const automations = require('./automations-store.cjs')
const artifacts = require('./artifact-store.cjs')
const { metricsOfRun, compactMetrics } = require('./automation-metrics.cjs')

let firingLib = null
const loadFiring = () => (firingLib ||= import('./automation-firing.mjs'))

/* the KPIs panel's window: the trend reads this many runs, newest first */
const KPI_RUNS = 12

const stateOfRun = (run) =>
  run.status === 'running' ? 'running' : run.status === 'canceled' ? 'stopped' : run.status === 'ok' ? 'ok' : 'failed'

function createSharedRuns({ runner, emit = () => {}, log = () => {}, host = false } = {}) {
  const recordOf = (workspace, id) =>
    automations.read({ workspace }).automations.find((entry) => entry.id === String(id || '')) || null

  /** The files a run wrote on the shared shelf, in its own folder tree. */
  async function wroteOnShelf(workspace, run, list) {
    const { artifactsInRun } = await loadFiring()
    return artifactsInRun(run, list).filter(
      (item) => String(item.id).startsWith('automations/') && (item.scope === 'shared' || item.unclaimed),
    )
  }

  /** Settle one run's summary from its log — the exit, the files, the values. */
  async function settle(workspace, runId) {
    let run
    try {
      run = runner.read({ workspace, runId })
    } catch {
      return null
    }
    if (!run?.automation || run.status === 'running' || !run.startedAt) return null
    const record = recordOf(workspace, run.automation)
    if (record?.scope !== 'shared') return null
    const list = artifacts.list({ workspace }).items
    const wrote = await wroteOnShelf(workspace, run, list)
    const unclaimed = wrote.filter((item) => item.unclaimed).map((item) => item.id)
    if (unclaimed.length) {
      artifacts.claim({ workspace, ids: unclaimed, owner: record.owner || { name: record.createdBy || record.name, email: '' } })
    }
    const metrics = record.output === 'kpi' ? compactMetrics(await metricsOfRun({ workspace, run, shelf: list })) : undefined
    const had = automations.summaries({ workspace, id: record.id }).find((entry) => entry.runId === run.id)
    const summary = automations.writeSummary({
      workspace,
      id: record.id,
      runId: run.id,
      patch: {
        /* the start stamp's own `at` is what the clock discharged; keep it */
        at: had?.at || run.startedAt,
        endedAt: run.endedAt || '',
        ok: run.status === 'ok',
        ms: Math.max(0, Number(run.ms) || 0),
        exit: Number.isFinite(Number(run.exitCode)) && run.exitCode !== null ? Number(run.exitCode) : 0,
        canceled: run.status === 'canceled',
        stoppedBy: String(run.stoppedBy || ''),
        state: stateOfRun(run),
        where: had?.where || (host ? 'server' : 'member'),
        wrote: wrote.map((item) => item.id),
        ...(metrics !== undefined ? { metrics } : {}),
      },
    })
    try {
      emit({ kind: 'automations-changed', workspace, at: new Date().toISOString(), data: { id: record.id, outcome: 'summary', runId: run.id } })
    } catch {
      /* a window that is gone reads the summary on its next load */
    }
    return summary
  }

  /** Fed every runner event; only an exit is a summary's moment. */
  function onRunEvent(event) {
    if (event?.kind !== 'exit' || !event.runId || !event.workspace) return
    const workspace = String(event.workspace)
    const timer = setTimeout(() => {
      settle(workspace, event.runId).catch((error) => log(`automation summary ${workspace}/${event.runId}: ${error?.message || error}`))
    }, 0)
    timer.unref?.()
  }

  /**
   * `automations.kpis { workspace, automation }` → `{ kpis, runs }`: the targets,
   * and the values each of the newest runs measured, newest first. A shared
   * record's values come from its summaries — the team's history, synced — and a
   * run whose log is here but whose summary has no values yet is read from its
   * report. A personal record has only its own logs.
   */
  async function kpis({ workspace, automation } = {}) {
    const record = recordOf(workspace, automation)
    if (!record) {
      const error = new Error('That automation is not in this workspace. Nothing was changed.')
      error.code = 'not_found'
      throw error
    }
    const rows = new Map()
    if (record.scope === 'shared') {
      for (const summary of automations.summaries({ workspace, id: record.id }).slice(0, KPI_RUNS)) {
        if (summary.state === 'running') continue
        rows.set(summary.runId, { runId: summary.runId, at: summary.at, state: summary.state, where: summary.where, read: summary.metrics })
      }
    }
    const local = runner
      .list({ workspace })
      .filter((run) => run.automation === record.id && run.status !== 'running')
      .slice(0, KPI_RUNS)
    let list = null
    for (const run of local) {
      if (rows.get(run.id)?.read) continue
      list ||= artifacts.list({ workspace }).items
      const read = compactMetrics(await metricsOfRun({ workspace, run, shelf: list }))
      rows.set(run.id, { runId: run.id, at: run.startedAt, state: stateOfRun(run), where: 'here', read })
    }
    const runs = [...rows.values()]
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .slice(0, KPI_RUNS)
      .map((row) => ({
        runId: row.runId,
        at: row.at,
        state: row.state,
        where: row.where,
        /* `metrics` · `unreadable` · `none` — the same three answers as the reader */
        read: row.read?.state || 'none',
        period: row.read?.period || '',
        line: row.read?.line || 0,
        why: row.read?.why || '',
        artifact: row.read?.artifact || '',
        values: row.read?.state === 'metrics' ? row.read.metrics : [],
      }))
    return { kpis: record.kpis || [], runs }
  }

  return { onRunEvent, settle, kpis }
}

module.exports = { createSharedRuns, KPI_RUNS }
