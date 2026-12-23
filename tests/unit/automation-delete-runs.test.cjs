/**
 * Deleting an automation's runs (ENTITY-106).
 *
 * The Runs panel only grew: a failed run, a run stopped by hand and a test run
 * sat beside the real ones, and the only way out was deleting a `.jsonl` on disk.
 * `automations.deleteRun` is that way out, and the refusals are the feature:
 *
 * - a run that does not name this automation — a chat's, another record's — is
 *   never reachable from here;
 * - a run still going is refused (`Stop` first);
 * - a run id or an artifact id that walks out of its folder is refused, and an
 *   artifact the run did not write cannot be named into the delete;
 * - `lastRun` follows the newest run that is left, and the firing the deleted run
 *   answered is not owed again.
 *
 * `clearFailedRuns` removes failed and stopped runs only.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-delete-runs-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const artifacts = require('../../electron/artifact-store.cjs')
const { createRunner } = require('../../electron/runner-local.cjs')
const { createRunDeleter } = require('../../electron/automation-runs.cjs')

const firing = import('../../electron/automation-firing.mjs')

let seq = 0
function fresh(t) {
  const id = workspaces.create({ label: `delete-runs-${(seq += 1)}` }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(id), { recursive: true, force: true }))
  return id
}

const runsDir = (workspace) => path.join(workspaces.workspaceDir(workspace), 'runs')

/** One run file, the way the runner's `publish()` writes it: a state line, then an exit. */
function writeRun(workspace, id, { automation = 'aut_brief1', startedAt, code = 0, canceled = false, open = false }) {
  fs.mkdirSync(runsDir(workspace), { recursive: true })
  const lines = [
    {
      runId: id,
      workspace,
      seq: 1,
      at: startedAt,
      kind: 'state',
      data: { status: 'running', entity: 'ada', harness: 'claude', prompt: 'Write the brief.', automation, startedAt },
    },
  ]
  if (!open) {
    const endedAt = new Date(Date.parse(startedAt) + 30_000).toISOString()
    lines.push({ runId: id, workspace, seq: 2, at: endedAt, kind: 'exit', data: { code, canceled, ms: 30_000, endedAt } })
  }
  fs.writeFileSync(path.join(runsDir(workspace), `${id}.jsonl`), lines.map((line) => JSON.stringify(line)).join('\n') + '\n')
}

function seedRecord(workspace, extra = {}) {
  const file = path.join(workspaces.workspaceDir(workspace), automations.FILE)
  fs.writeFileSync(
    file,
    JSON.stringify({
      schema: 1,
      automations: [
        {
          id: 'aut_brief1',
          name: 'Morning brief',
          entity: 'ada',
          prompt: 'Write the brief.',
          status: 'active',
          trigger: { kind: 'schedule', time: { kind: 'at', time: '07:00' }, days: { kind: 'every' }, tz: 'UTC' },
          createdAt: '2026-03-01T00:00:00.000Z',
          ...extra,
        },
      ],
    }),
  )
}

/** The real runner reads the logs; `running` names the runs this process still owns. */
function deleter(running = [], runtime = null) {
  const runner = createRunner()
  return createRunDeleter({
    runtime,
    runner: {
      read: runner.read,
      list: (args) =>
        runner.list(args).map((run) => (running.includes(run.id) ? { ...run, status: 'running' } : run)),
      snapshot: ({ runId }) => (running.includes(runId) ? { runId } : null),
    },
  })
}

const read = (workspace) => automations.read({ workspace }).automations[0]
const exists = (workspace, id) => fs.existsSync(path.join(runsDir(workspace), `${id}.jsonl`))

function seedHistory(workspace) {
  writeRun(workspace, 'r_old', { startedAt: '2026-03-02T07:00:05.000Z' })
  writeRun(workspace, 'r_new', { startedAt: '2026-03-03T07:00:05.000Z', code: 1 })
  writeRun(workspace, 'r_chat', { automation: '', startedAt: '2026-03-03T08:00:00.000Z' })
  writeRun(workspace, 'r_other', { automation: 'aut_other9', startedAt: '2026-03-03T09:00:00.000Z' })
  seedRecord(workspace, {
    lastRun: { runId: 'r_new', at: '2026-03-03T07:00:05.000Z', ok: false, ms: 30_000, exit: 1 },
    lastFiring: { occurrence: '2026-03-03T07:00:00.000Z', at: '2026-03-03T07:00:05.000Z', outcome: 'started', runId: 'r_new' },
  })
}

test('a run that does not name this automation is refused, and nothing moves', async (t) => {
  const workspace = fresh(t)
  seedHistory(workspace)
  const { deleteRun } = deleter()
  for (const runId of ['r_chat', 'r_other']) {
    await assert.rejects(
      deleteRun({ workspace, automation: 'aut_brief1', runId }),
      (error) => error.code === 'invalid' && /not started by “Morning brief”/.test(error.message),
    )
    assert.ok(exists(workspace, runId), `${runId} is still on disk`)
  }
  await assert.rejects(deleteRun({ workspace, automation: 'aut_nope00', runId: 'r_old' }), { code: 'not_found' })
  await assert.rejects(deleteRun({ workspace, automation: 'aut_brief1', runId: 'r_missing' }), { code: 'not_found' })
})

test('a run still going is refused; Stop comes first', async (t) => {
  const workspace = fresh(t)
  seedHistory(workspace)
  writeRun(workspace, 'r_live', { startedAt: '2026-03-04T07:00:05.000Z', open: true })
  await assert.rejects(
    deleter(['r_live']).deleteRun({ workspace, automation: 'aut_brief1', runId: 'r_live' }),
    (error) => error.code === 'running' && /stop it first/.test(error.message),
  )
  assert.ok(exists(workspace, 'r_live'))
})

test('a run id or an artifact id that walks out of its folder is refused', async (t) => {
  const workspace = fresh(t)
  seedHistory(workspace)
  const { deleteRun } = deleter()
  for (const runId of ['../automations', '..', 'a/b', '..\\x', '.hidden']) {
    await assert.rejects(deleteRun({ workspace, automation: 'aut_brief1', runId }), { code: 'invalid' }, runId)
  }
  assert.ok(fs.existsSync(path.join(workspaces.workspaceDir(workspace), automations.FILE)), 'the record file is untouched')

  for (const id of ['../automations.json', '/etc/hosts', 'C:/Windows/win.ini', 'reports/../../x']) {
    await assert.rejects(
      deleteRun({ workspace, automation: 'aut_brief1', runId: 'r_old', deleteArtifacts: true, artifacts: [id] }),
      { code: 'invalid' },
      id,
    )
  }
  assert.ok(exists(workspace, 'r_old'), 'a refused artifact list deletes nothing, not even the log')
})

test('deleting the newest run rewinds lastRun, and its firing stays answered', async (t) => {
  const workspace = fresh(t)
  seedHistory(workspace)
  const answer = await deleter().deleteRun({ workspace, automation: 'aut_brief1', runId: 'r_new' })

  assert.equal(exists(workspace, 'r_new'), false, 'the log is gone')
  assert.deepEqual(answer.removed, { runIds: ['r_new'], artifacts: [] })
  const after = read(workspace)
  assert.equal(after.lastRun.runId, 'r_old', 'lastRun follows the newest run left')
  assert.equal(after.lastRun.at, '2026-03-02T07:00:05.000Z')
  assert.equal(after.lastRun.ok, true)
  assert.equal(after.answeredUntil, '2026-03-03T07:00:05.000Z')

  const { owedFiring } = await firing
  /* the firing the deleted run answered is not owed again — even with lastFiring gone */
  assert.equal(owedFiring({ ...after, lastFiring: null }, new Date('2026-03-03T07:30:00Z')), null)

  await deleter().deleteRun({ workspace, automation: 'aut_brief1', runId: 'r_old' })
  assert.equal(read(workspace).lastRun, null, 'no run left, no last run')
  assert.ok(exists(workspace, 'r_chat') && exists(workspace, 'r_other'), 'nobody else’s history moved')
})

test('an older run going leaves lastRun alone', async (t) => {
  const workspace = fresh(t)
  seedHistory(workspace)
  await deleter().deleteRun({ workspace, automation: 'aut_brief1', runId: 'r_old' })
  assert.equal(read(workspace).lastRun.runId, 'r_new')
  assert.equal(read(workspace).answeredUntil, '')
})

test('what the run wrote stays unless asked, and only what it wrote can go', async (t) => {
  const workspace = fresh(t)
  seedHistory(workspace)
  const page = artifacts.saveText({ workspace, name: 'brief.html', text: '<p>brief</p>' })
  const other = artifacts.saveText({ workspace, name: 'notes.html', text: '<p>mine</p>' })
  const shelf = (id) => artifacts.list({ workspace }).items.find((item) => item.id === id)
  /* the run's window: put the page's clock inside r_old's thirty seconds, the other file outside */
  const dirOf = (id) => artifacts.absolute(workspaces.open(workspace), id)
  fs.utimesSync(dirOf(page.id), new Date('2026-03-02T07:00:20Z'), new Date('2026-03-02T07:00:20Z'))
  fs.utimesSync(dirOf(other.id), new Date('2026-03-05T10:00:00Z'), new Date('2026-03-05T10:00:00Z'))

  await assert.rejects(
    deleter().deleteRun({ workspace, automation: 'aut_brief1', runId: 'r_old', deleteArtifacts: true, artifacts: [other.id] }),
    /was not written by this run/,
  )
  assert.ok(shelf(other.id) && exists(workspace, 'r_old'), 'a file the run did not write cannot be named in')

  const kept = await deleter().deleteRun({ workspace, automation: 'aut_brief1', runId: 'r_old' })
  assert.deepEqual(kept.removed.artifacts, [])
  assert.ok(shelf(page.id), 'unticked, the page stays')

  writeRun(workspace, 'r_old', { startedAt: '2026-03-02T07:00:05.000Z' })
  const gone = await deleter().deleteRun({
    workspace,
    automation: 'aut_brief1',
    runId: 'r_old',
    deleteArtifacts: true,
    artifacts: [page.id],
  })
  assert.deepEqual(gone.removed.artifacts, [page.id])
  assert.equal(shelf(page.id), undefined, 'ticked, the page goes')
  assert.ok(shelf(other.id), 'and nothing else on the shelf')
})

test('Clear failed runs removes failed and stopped runs only', async (t) => {
  const workspace = fresh(t)
  seedHistory(workspace)
  writeRun(workspace, 'r_stopped', { startedAt: '2026-03-01T07:00:05.000Z', code: 143, canceled: true })
  writeRun(workspace, 'r_live', { startedAt: '2026-03-04T07:00:05.000Z', open: true })
  writeRun(workspace, 'r_other_fail', { automation: 'aut_other9', startedAt: '2026-03-01T09:00:00.000Z', code: 2 })

  const answer = await deleter(['r_live']).clearFailedRuns({ workspace, automation: 'aut_brief1' })
  assert.deepEqual([...answer.removed.runIds].sort(), ['r_new', 'r_stopped'])
  assert.equal(exists(workspace, 'r_new'), false)
  assert.equal(exists(workspace, 'r_stopped'), false)
  assert.ok(exists(workspace, 'r_old'), 'an ok run stays')
  assert.ok(exists(workspace, 'r_live'), 'a running run is never a failed one')
  assert.ok(exists(workspace, 'r_other_fail'), 'another automation’s failure is not this page’s')
  assert.equal(read(workspace).lastRun.runId, 'r_live', 'the newest run left, still going')
})

test('a machine-bound run is deleted on the target before the local log, and an unreachable target keeps everything', async (t) => {
  const workspace = fresh(t)
  seedHistory(workspace)
  seedRecord(workspace, {
    machine: 'build-box',
    lastRun: { runId: 'r_new', at: '2026-03-03T07:00:05.000Z', ok: false, ms: 30_000, exit: 1 },
    lastFiring: { occurrence: '2026-03-03T07:00:00.000Z', at: '2026-03-03T07:00:05.000Z', outcome: 'started', runId: 'r_new' },
  })
  const calls = []
  const runtime = {
    syncDeletedRuns: async (args) => {
      calls.push(args)
    },
  }
  const answer = await deleter([], runtime).deleteRun({ workspace, automation: 'aut_brief1', runId: 'r_new' })
  assert.deepEqual(answer.removed.runIds, ['r_new'])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].alias, 'build-box')
  assert.deepEqual(calls[0].runIds, ['r_new'])
  assert.equal(calls[0].record.lastRun.runId, 'r_old')
  assert.equal(calls[0].record.answeredUntil, '2026-03-03T07:00:05.000Z')
  assert.equal(exists(workspace, 'r_new'), false)

  /* offline: the remote cleanup refuses first, so the local run is untouched */
  writeRun(workspace, 'r_new', { startedAt: '2026-03-03T07:00:05.000Z', code: 1 })
  seedRecord(workspace, {
    machine: 'build-box',
    lastRun: { runId: 'r_new', at: '2026-03-03T07:00:05.000Z', ok: false, ms: 30_000, exit: 1 },
    lastFiring: { occurrence: '2026-03-03T07:00:00.000Z', at: '2026-03-03T07:00:05.000Z', outcome: 'started', runId: 'r_new' },
  })
  const offline = {
    syncDeletedRuns: async () => {
      throw new Error('build-box is unreachable')
    },
  }
  await assert.rejects(
    deleter([], offline).deleteRun({ workspace, automation: 'aut_brief1', runId: 'r_new' }),
    /unreachable/,
  )
  assert.ok(exists(workspace, 'r_new'), 'nothing local changed when the target refused')
  assert.equal(read(workspace).lastRun.runId, 'r_new')
})
