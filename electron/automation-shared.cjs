/**
 * What a shared automation's run leaves for the team (ENTITY-108).
 *
 * A shared run's log stays on the machine that ran it — a transcript can carry
 * private context (a connector's answer, a file the harness opened), so it never
 * travels. What travels is a **summary**: when it started, how it ended, how long
 * it took and what it wrote on the shared shelf. The summary is written by the process that ran the turn, heard
 * on the run's own `exit` (`onRunEvent`, fed every runner event by the call table
 * beside the scheduler, the dispatcher and the outbox), so the clock, a catch-up
 * and a member's `Run now` all leave one.
 *
 * Two things happen at that exit and nowhere else:
 *
 * - the pages the run wrote under `artifacts/automations/` are **claimed** in the
 *   shelf's scope index, so they travel — a file the shelf has not claimed stays
 *   on this machine, which is the rule for every shared file;
 * - a dashboard's `.dashboard` file is read by the shelf's own preview from the
 *   sibling files, so nothing extra is copied into the summary.
 */
const automations = require('./automations-store.cjs')
const artifacts = require('./artifact-store.cjs')

let firingLib = null
const loadFiring = () => (firingLib ||= import('./automation-firing.mjs'))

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

  return { onRunEvent, settle }
}

module.exports = { createSharedRuns }
