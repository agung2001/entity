/**
 * Deleting an automation's runs (ENTITY-106) — the one way out of a Runs panel
 * that only ever grew.
 *
 * A run is the entity's own history (`<ws>/runs/<runId>.jsonl`), so this file is
 * careful about whose run it removes and what goes with it:
 *
 * - **only a run that names this automation.** The log's state line carries
 *   `automation: <id>`; a chat's run, another automation's run, or a run written
 *   before the field existed is refused — this verb is reached from one record's
 *   page, and that is the only history it may touch.
 * - **never a run that is still going.** `Stop` first; the row already has it.
 * - **the artifacts stay** unless the person ticked *Also delete what it wrote*,
 *   and then only the files `artifactsInRun` answers for this run — the same
 *   derivation the dialog listed — inside the shelf, through `artifacts.remove`,
 *   which refuses a path that walks out of it. A caller cannot name a file of its
 *   own choosing: an id the run did not write refuses the whole delete.
 * - **`lastRun` follows** the newest run that is left (`forgetRuns`), and the
 *   firing the deleted run answered stays answered.
 *
 * A dispatched run's issues and its `dispatches.json` entry are not this run's
 * files, so nothing here reaches them.
 */
const fs = require('node:fs')
const path = require('node:path')
const workspaces = require('./workspace-store.cjs')
const automations = require('./automations-store.cjs')
const artifacts = require('./artifact-store.cjs')

/* the firing module is ESM, shared with the renderer; one import per process */
let firingLib = null
const loadFiring = () => (firingLib ||= import('./automation-firing.mjs'))

/* the statuses `Clear failed runs` removes: a failure and a run somebody stopped */
const FAILED = ['error', 'canceled']

function refusal(message, code = 'run') {
  const error = new Error(`${message} Nothing was changed.`)
  error.code = code
  return error
}

/** A run id is a filename: anything that could leave `runs/` is not one. */
function runIdOf(value) {
  const id = String(value || '')
  if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$/.test(id) || id.includes('..')) {
    throw refusal('That is not a run id.', 'invalid')
  }
  return id
}

/** An artifact id is a relative path under the shelf, and nothing else. */
function artifactIdOf(value) {
  const id = String(value || '').replace(/\\/g, '/')
  if (!id || id.startsWith('/') || /^[A-Za-z]:/.test(id) || id.split('/').some((part) => part === '..' || part === '.')) {
    throw refusal(`“${String(value)}” is not a file on this workspace's shelf.`, 'invalid')
  }
  return id
}

/** The record this verb answers for, or the refusal every write here gives. */
function recordOf(workspace, id) {
  const record = automations.read({ workspace }).automations.find((entry) => entry.id === String(id || ''))
  if (!record) throw refusal('That automation is not in this workspace.', 'not_found')
  return record
}

/** One run as `lastRun` holds it — the shape `automations.ran` writes on exit. */
function lastRunFrom(run) {
  if (!run?.startedAt) return null
  return {
    runId: run.id,
    at: run.startedAt,
    ok: run.status === 'ok' || run.status === 'running',
    ms: Math.max(0, Number(run.ms) || 0),
    exit: Number.isFinite(Number(run.exitCode)) && run.exitCode !== null ? Number(run.exitCode) : 0,
    canceled: run.status === 'canceled',
    stoppedBy: String(run.stoppedBy || ''),
    caughtUpFrom: '',
  }
}

function receiptsAfter(record, runIds, nextRun) {
  const gone = new Set((Array.isArray(runIds) ? runIds : []).map(String))
  if (!record.lastRun?.runId || !gone.has(record.lastRun.runId)) {
    return { lastRun: record.lastRun || null, answeredUntil: record.answeredUntil || '' }
  }
  const marks = [record.answeredUntil, record.lastRun.at].filter((value) => Number.isFinite(Date.parse(value || '')))
  const answeredUntil = marks.sort((a, b) => Date.parse(b) - Date.parse(a))[0] || ''
  return { lastRun: nextRun ? lastRunFrom(nextRun) : null, answeredUntil }
}

function createRunDeleter({ runner, runtime = null }) {
  const isActive = (runId) => Boolean(runner.snapshot({ runId }))

  /** A machine-bound run is also on its host; deleting only the local copy lets
      the next pull bring it back, so the target is cleaned before the local write. */
  async function syncRemote(record, workspace, runIds, artifacts, nextRun) {
    if (!record.machine || record.scope === 'shared') return
    const api = typeof runtime === 'function' ? runtime() : runtime
    if (!api?.syncDeletedRuns) return
    return api.syncDeletedRuns({
      workspace,
      alias: record.machine,
      automation: record.id,
      runIds,
      artifacts,
      record: { ...record, ...receiptsAfter(record, runIds, nextRun) },
    })
  }

  /** This automation's runs, newest first, as the run list summarises them. */
  const runsOf = (workspace, id) => runner.list({ workspace }).filter((run) => run.automation === id)

  /** Remove the logs, then let `lastRun` follow what is left — one write. */
  function forget(workspace, record, runIds) {
    const dir = path.join(workspaces.open(workspace).path, 'runs')
    for (const runId of runIds) fs.rmSync(path.join(dir, `${runId}.jsonl`), { force: true })
    const next = runsOf(workspace, record.id).find((run) => !runIds.includes(run.id)) || null
    return automations.forgetRuns({ workspace, id: record.id, runIds, next: lastRunFrom(next) })
  }

  /**
   * `automations.deleteRun { workspace, automation, runId, deleteArtifacts?, artifacts? }`.
   *
   * `artifacts` is the list the dialog showed; when it is given, every id must be
   * one this run wrote, or nothing is deleted. Without it, `deleteArtifacts`
   * removes exactly what the derivation answers.
   */
  async function deleteRun({ workspace, automation, runId, deleteArtifacts = false, artifacts: asked, probes } = {}) {
    const record = recordOf(workspace, automation)
    const id = runIdOf(runId)
    let run
    try {
      run = runner.read({ workspace, runId: id })
    } catch {
      /* a shared record's run may have run on another machine: its summary is
         what this workspace holds of it, and deleting it is deleting the row */
      const summary = summaryOf(workspace, record, id)
      if (!summary) throw refusal('That run is not in this workspace.', 'not_found')
      return deleteSummary(workspace, record, summary, { deleteArtifacts, asked, probes })
    }
    if (run.automation !== record.id) {
      throw refusal(`That run was not started by “${record.name}”, so it is not this page's to delete.`, 'invalid')
    }
    /* a log that still says `running` with no child in this process died with
       the hub — the run list already calls it stopped, and so does this */
    if (isActive(id)) {
      throw refusal('That run is still going — stop it first.', 'running')
    }

    let removable = []
    if (deleteArtifacts === true) {
      const { artifactsInRun } = await loadFiring()
      const wrote = artifactsInRun(run, artifacts.list({ workspace }).items).map((item) => item.id)
      if (Array.isArray(asked)) {
        const ids = asked.map(artifactIdOf)
        const stray = ids.find((entry) => !wrote.includes(entry))
        if (stray) throw refusal(`${stray} was not written by this run.`, 'invalid')
        removable = ids
      } else {
        removable = wrote
      }
    }

    const nextRun = runsOf(workspace, record.id).find((run) => run.id !== id) || null
    await syncRemote(record, workspace, [id], removable, nextRun)
    forget(workspace, record, [id])
    const removed = []
    for (const file of removable) {
      try {
        if (artifacts.remove({ workspace, id: file }).removed) removed.push(file)
      } catch {
        /* a file that refused stays on the shelf, where the person can see it */
      }
    }
    return { ...automations.read({ workspace, probes }), removed: { runIds: [id], artifacts: removed } }
  }

  /** The summary of one shared run, or null for a personal record or an unknown id. */
  function summaryOf(workspace, record, runId) {
    if (record.scope !== 'shared') return null
    return automations.summaries({ workspace, id: record.id }).find((entry) => entry.runId === runId) || null
  }

  /**
   * Delete a shared run this machine only knows as a summary. The log is on the
   * machine that ran it; what goes here is the summary (and, after a sync, every
   * member's copy of it), plus the files it wrote when asked — the summary's own
   * list, the same one the row showed.
   */
  function deleteSummary(workspace, record, summary, { deleteArtifacts = false, asked, probes } = {}) {
    if (summary.state === 'running') {
      throw refusal('That run is still going on the machine that runs it.', 'running')
    }
    let removable = []
    if (deleteArtifacts === true) {
      if (Array.isArray(asked)) {
        const ids = asked.map(artifactIdOf)
        const stray = ids.find((entry) => !summary.wrote.includes(entry))
        if (stray) throw refusal(`${stray} was not written by this run.`, 'invalid')
        removable = ids
      } else {
        removable = summary.wrote
      }
    }
    automations.forgetRuns({ workspace, id: record.id, runIds: [summary.runId], next: null })
    const removed = []
    for (const file of removable) {
      try {
        if (artifacts.remove({ workspace, id: file }).removed) removed.push(file)
      } catch {
        /* a file that refused stays on the shelf, where the person can see it */
      }
    }
    return { ...automations.read({ workspace, probes }), removed: { runIds: [summary.runId], artifacts: removed } }
  }

  /**
   * `automations.clearFailedRuns { workspace, automation }` — every failed or
   * stopped run of this automation, in one write. A run still going is never one
   * of them, and what those runs wrote stays on the shelf.
   */
  async function clearFailedRuns({ workspace, automation, probes } = {}) {
    const record = recordOf(workspace, automation)
    const runIds = runsOf(workspace, record.id)
      .filter((run) => FAILED.includes(run.status) && !isActive(run.id))
      .map((run) => run.id)
    if (runIds.length) {
      const nextRun = runsOf(workspace, record.id).find((run) => !runIds.includes(run.id)) || null
      await syncRemote(record, workspace, runIds, [], nextRun)
      forget(workspace, record, runIds)
    }
    /* a shared record's failed runs that ran elsewhere are summaries here */
    const elsewhere =
      record.scope === 'shared'
        ? automations
            .summaries({ workspace, id: record.id })
            .filter((entry) => ['failed', 'stopped'].includes(entry.state) && !runIds.includes(entry.runId))
            .map((entry) => entry.runId)
        : []
    if (elsewhere.length) automations.forgetRuns({ workspace, id: record.id, runIds: elsewhere, next: null })
    return { ...automations.read({ workspace, probes }), removed: { runIds: [...runIds, ...elsewhere], artifacts: [] } }
  }

  return { deleteRun, clearFailedRuns }
}

module.exports = { createRunDeleter, FAILED }
