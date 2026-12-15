/**
 * Shared automations (ENTITY-108): who a record is for, where it lives, and the
 * one runner that fires it.
 *
 * The bugs this pins:
 *
 * - **an older build losing a row.** `automations.json` must stay the shape an
 *   older build reads — personal rows only — and a file written before `scope`
 *   existed must load as personal, unchanged.
 * - **five members, five runs.** A shared record syncs to every laptop; only the
 *   shared server's clock may fire it, and a second tick or a restarted server
 *   must not fire one occurrence twice.
 * - **an edit colliding with the clock.** The definition, the server's firing
 *   receipt and each run's summary are three files with three writers, so an
 *   owner's edit and the 08:00 firing never write the same file.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-shared-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const { createScheduler } = require('../../electron/automation-scheduler.cjs')

let seq = 0
function fresh(t) {
  const id = workspaces.create({ label: `shared-${(seq += 1)}` }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(id), { recursive: true, force: true }))
  return id
}

const dir = (workspace) => workspaces.workspaceDir(workspace)
const personalFile = (workspace) => path.join(dir(workspace), automations.FILE)
const sharedFile = (workspace, id) => path.join(dir(workspace), 'automations', `${id}.json`)
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

const draft = (extra = {}) => ({
  name: 'Weekly KPIs',
  entity: 'ada',
  prompt: 'Measure the week.',
  output: 'run_only',
  trigger: { kind: 'schedule', time: { kind: 'at', time: '08:00' }, days: { kind: 'every' }, tz: 'UTC' },
  ...extra,
})

const AVERY = { name: 'Avery', email: 'avery@example.test' }

test('a file written before scope existed loads as personal, unchanged', (t) => {
  const workspace = fresh(t)
  const row = {
    id: 'aut_old111',
    name: 'Morning brief',
    entity: 'ada',
    prompt: 'Write the brief.',
    output: 'artifact',
    status: 'active',
    trigger: { kind: 'schedule', time: { kind: 'at', time: '07:00' }, days: { kind: 'every' }, tz: 'UTC' },
    createdAt: '2026-03-01T00:00:00.000Z',
  }
  fs.writeFileSync(personalFile(workspace), JSON.stringify({ schema: 1, automations: [row] }))
  const [record] = automations.read({ workspace }).automations
  assert.equal(record.scope, 'personal')
  assert.deepEqual(record.kpis, [])
  assert.equal(record.owner, null)
  assert.equal(automations.scopeOf('anything else'), 'personal')
  assert.equal(automations.scopeOf('shared'), 'shared')
  assert.equal(fs.existsSync(path.join(dir(workspace), 'automations')), false, 'a read writes nothing')
})

test('a shared record lives in its own synced file, and automations.json keeps only personal rows', (t) => {
  const workspace = fresh(t)
  automations.create({ workspace, automation: draft({ name: 'Mine' }), actor: AVERY })
  const before = fs.readFileSync(personalFile(workspace), 'utf8')
  const answer = automations.create({ workspace, automation: draft({ scope: 'shared' }), actor: AVERY })
  const shared = answer.automations.find((row) => row.name === 'Weekly KPIs')

  assert.equal(shared.scope, 'shared')
  assert.deepEqual(shared.owner, AVERY, 'the owner is the account the main process passed')
  assert.equal(fs.readFileSync(personalFile(workspace), 'utf8'), before, 'one record, one write: the personal file is untouched')
  const onDisk = readJson(sharedFile(workspace, shared.id))
  assert.equal(onDisk.schema, 1)
  assert.equal(onDisk.automation.id, shared.id)
  assert.equal(onDisk.automation.scope, 'shared')
  assert.ok(!('lastRun' in onDisk.automation) && !('lastFiring' in onDisk.automation), 'runtime is never in the definition')
  /* what an older build reads: the same shape, personal rows only */
  const old = readJson(personalFile(workspace))
  assert.deepEqual(old.automations.map((row) => row.name), ['Mine'])

  /* a name is unique across both homes */
  assert.throws(() => automations.create({ workspace, automation: draft({ name: 'weekly kpis' }) }), /already exists/)
})

test('a record moves to the workspace and back, and the move is the only write', (t) => {
  const workspace = fresh(t)
  const created = automations.create({ workspace, automation: draft(), actor: AVERY }).automations[0]
  automations.ran({ workspace, id: created.id, lastRun: { runId: 'run_local1', at: '2026-03-04T08:00:05.000Z', ms: 900 } })

  const moved = automations.update({ workspace, id: created.id, patch: { scope: 'shared' }, actor: AVERY })
  const shared = moved.automations.find((row) => row.id === created.id)
  assert.equal(shared.scope, 'shared')
  assert.equal(readJson(personalFile(workspace)).automations.length, 0, 'it left the personal file')
  assert.ok(fs.existsSync(sharedFile(workspace, created.id)))
  assert.equal(shared.answeredUntil, '2026-03-04T08:00:05.000Z', 'the firing its local run answered stays answered')

  const back = automations.update({ workspace, id: created.id, patch: { scope: 'personal' }, actor: AVERY })
  assert.equal(back.automations[0].scope, 'personal')
  assert.equal(fs.existsSync(sharedFile(workspace, created.id)), false, 'the shared copy goes, and a sync carries the delete')
  assert.throws(() => automations.update({ workspace, id: created.id, patch: { scope: 'everyone' } }), /who an automation can be for/)
})

test('the clock and a run write the receipt and a summary — never the definition', (t) => {
  const workspace = fresh(t)
  const record = automations.create({ workspace, automation: draft({ scope: 'shared' }), actor: AVERY }).automations[0]
  const definition = fs.readFileSync(sharedFile(workspace, record.id), 'utf8')

  automations.fired({
    workspace,
    id: record.id,
    firing: { occurrence: '2026-03-04T08:00:00.000Z', at: '2026-03-04T08:00:03.000Z', outcome: 'started', runId: 'run_srv1' },
    lastRun: { runId: 'run_srv1', at: '2026-03-04T08:00:03.000Z', ok: true, ms: 0 },
  })
  automations.ran({
    workspace,
    id: record.id,
    lastRun: { runId: 'run_srv1', at: '2026-03-04T08:00:03.000Z', ok: true, ms: 41_000, exit: 0 },
    where: 'server',
  })
  assert.equal(fs.readFileSync(sharedFile(workspace, record.id), 'utf8'), definition, 'the owner’s file was not touched')

  const firing = readJson(path.join(dir(workspace), 'automations', record.id, 'firing.json'))
  assert.equal(firing.lastFiring.occurrence, '2026-03-04T08:00:00.000Z')
  const [summary] = automations.summaries({ workspace, id: record.id })
  assert.equal(summary.runId, 'run_srv1')
  assert.equal(summary.state, 'ok')
  assert.equal(summary.ms, 41_000)
  assert.equal(summary.where, 'server')

  const read = automations.read({ workspace }).automations[0]
  assert.equal(read.lastRun.runId, 'run_srv1', 'lastRun is the newest summary')
  assert.equal(read.lastFiring.occurrence, '2026-03-04T08:00:00.000Z')
  assert.equal(read.summaries.length, 1)

  /* a member's Run now on a laptop leaves its own summary beside it */
  automations.ran({ workspace, id: record.id, lastRun: { runId: 'run_lap1', at: '2026-03-04T09:00:00.000Z', ms: 0 }, by: AVERY })
  const running = automations.summaries({ workspace, id: record.id })[0]
  assert.equal(running.runId, 'run_lap1')
  assert.equal(running.state, 'running', 'a start stamp reads running until its exit')
  assert.deepEqual(running.by, AVERY)
  assert.equal(running.where, 'member')

  /* deleting the newest summary moves lastRun back and keeps its firing answered */
  automations.forgetRuns({ workspace, id: record.id, runIds: ['run_lap1'] })
  const after = automations.read({ workspace }).automations[0]
  assert.equal(after.lastRun.runId, 'run_srv1')
  assert.equal(after.answeredUntil, '2026-03-04T09:00:00.000Z')
})

test('summaries are capped, and a file that does not parse is named and never removed', (t) => {
  const workspace = fresh(t)
  const record = automations.create({ workspace, automation: draft({ scope: 'shared' }), actor: AVERY }).automations[0]
  for (let n = 0; n < automations.SUMMARY_KEEP + 3; n += 1) {
    const at = new Date(Date.UTC(2026, 2, 1, 0, n)).toISOString()
    automations.writeSummary({ workspace, id: record.id, runId: `run_${String(n).padStart(3, '0')}`, patch: { at, ok: true, ms: 10, state: 'ok' } })
  }
  const kept = automations.summaries({ workspace, id: record.id })
  assert.equal(kept.length, automations.SUMMARY_KEEP)
  assert.equal(kept.at(-1).runId, 'run_003', 'the oldest go first')

  const broken = path.join(dir(workspace), 'automations', 'aut_bad999.json')
  fs.writeFileSync(broken, '{ "schema": 1, "automation": { "id": ')
  const answer = automations.read({ workspace })
  assert.equal(answer.unreadable.length, 1)
  assert.equal(answer.unreadable[0].file, 'automations/aut_bad999.json')
  automations.setStatus({ workspace, id: record.id, status: 'paused' })
  assert.ok(fs.existsSync(broken), 'a write never removes a file it could not read')
})

test('KPI targets are checked on a write, stamped with who set them, and read leniently', (t) => {
  const workspace = fresh(t)
  const record = automations.create({ workspace, automation: draft({ scope: 'shared', output: 'kpi' }), actor: AVERY }).automations[0]
  assert.equal(record.output, 'kpi')
  const answer = automations.update({
    workspace,
    id: record.id,
    actor: AVERY,
    patch: {
      kpis: [
        { key: 'mrr', label: 'MRR', unit: 'USD', target: 25000, direction: 'up', setBy: 'Somebody else' },
        { key: 'churn', label: 'Churn', unit: '%', target: '3', direction: 'down' },
      ],
    },
  })
  const kpis = answer.automations[0].kpis
  assert.deepEqual(kpis.map((kpi) => [kpi.key, kpi.target, kpi.direction]), [['mrr', 25000, 'up'], ['churn', 3, 'down']])
  assert.equal(kpis[0].setBy, 'Avery', 'the window never names who set a target')
  const setAt = kpis[0].setAt

  /* an unchanged row keeps who set it; a changed one is the new actor's */
  const next = automations.update({
    workspace,
    id: record.id,
    actor: { name: 'Blake', email: 'blake@example.test' },
    patch: { kpis: [kpis[0], { ...kpis[1], target: 2.5 }] },
  }).automations[0].kpis
  assert.equal(next[0].setBy, 'Avery')
  assert.equal(next[0].setAt, setAt)
  assert.equal(next[1].setBy, 'Blake')

  for (const [bad, why] of [
    [[{ key: 'mrr', label: 'MRR', target: 'lots' }], /target that is a number/],
    [[{ key: '1x', label: 'X', target: 1 }], /needs a key/],
    [[{ key: 'a', label: 'A', target: 1 }, { key: 'a', label: 'B', target: 2 }], /share the key/],
    [[{ key: 'a', label: '', target: 1 }], /has no name/],
    [[{ key: 'a', label: 'A', target: 1, direction: 'sideways' }], /up or down/],
  ]) {
    assert.throws(() => automations.update({ workspace, id: record.id, patch: { kpis: bad } }), why)
  }
  /* a read drops what it cannot check instead of drawing a zero */
  assert.deepEqual(
    automations.kpisOf([{ key: 'ok', label: 'Ok', target: 1 }, { key: 'bad', label: 'Bad', target: null }]).map((kpi) => kpi.key),
    ['ok'],
  )
})

/* ── the one runner ────────────────────────────────────────────────────── */

function fakeRunner() {
  const starts = []
  return {
    starts,
    activeFor: () => '',
    async start(args) {
      starts.push(args)
      return { runId: `run_${args.automation}_${starts.length}`, entity: args.name }
    },
  }
}

const at = (iso) => () => new Date(iso)

test('a laptop never fires a shared record; the shared server fires it once', async (t) => {
  const workspace = fresh(t)
  const record = automations.create({
    workspace,
    automation: draft({ scope: 'shared', output: 'artifact' }),
    actor: AVERY,
  }).automations[0]
  /* written before the clock's occurrence, so 08:00 is owed */
  fs.writeFileSync(
    sharedFile(workspace, record.id),
    JSON.stringify({ schema: 1, automation: { ...readJson(sharedFile(workspace, record.id)).automation, createdAt: '2026-03-01T00:00:00.000Z' } }),
  )
  const now = at('2026-03-04T08:00:20.000Z')

  const laptop = fakeRunner()
  await createScheduler({ runner: laptop, now }).tick()
  await createScheduler({ runner: laptop, now, host: false }).tick()
  assert.equal(laptop.starts.length, 0, 'a member’s machine never fires a shared record')

  const server = fakeRunner()
  const clock = createScheduler({ runner: server, now, host: true })
  await clock.tick()
  assert.equal(server.starts.length, 1)
  const { noteFor } = await import('../../electron/automation-firing.mjs')
  assert.equal(server.starts[0].note, noteFor({ ...record, scope: 'shared' }), 'the shared shelf rule rides on the note')
  assert.match(server.starts[0].note, /automations\/weekly-kpis\//)

  await clock.tick()
  /* a restarted server is a new clock reading the same receipt */
  await createScheduler({ runner: server, now: at('2026-03-04T08:01:00.000Z'), host: true }).tick()
  assert.equal(server.starts.length, 1, 'one occurrence, one run, whoever wakes up next')
  assert.equal(createScheduler({ runner: server, host: true }).status().host, true)
})

test('with no shared server, only the machine its owner names fires a shared record', async (t) => {
  const workspace = fresh(t)
  const record = automations.create({
    workspace,
    automation: draft({ scope: 'shared', runnerMachine: 'build-1' }),
    actor: AVERY,
  }).automations[0]
  fs.writeFileSync(
    sharedFile(workspace, record.id),
    JSON.stringify({ schema: 1, automation: { ...readJson(sharedFile(workspace, record.id)).automation, createdAt: '2026-03-01T00:00:00.000Z' } }),
  )
  const now = at('2026-03-04T08:00:20.000Z')

  /* every other member’s laptop declines: not theirs to fire */
  const other = fakeRunner()
  await createScheduler({ runner: other, now, localMachine: () => 'laptop-2' }).tick()
  assert.equal(other.starts.length, 0, 'a member that was not named never fires it')

  /* the named machine fires it once; the second tick reads its own receipt */
  const named = fakeRunner()
  const clock = createScheduler({ runner: named, now, localMachine: () => 'build-1' })
  await clock.tick()
  assert.equal(named.starts.length, 1)
  await clock.tick()
  assert.equal(named.starts.length, 1, 'one occurrence, one run on the named machine')
  const [summary] = automations.summaries({ workspace, id: record.id })
  assert.equal(summary.where, 'member', 'a named-machine firing is a member run, not the shared server')

  /* when a shared server exists, it alone fires — the named machine stands down */
  const namedWithServer = fakeRunner()
  await createScheduler({ runner: namedWithServer, now: at('2026-03-05T08:00:20.000Z'), hasServer: () => true, localMachine: () => 'build-1' }).tick()
  assert.equal(namedWithServer.starts.length, 0)

  /* an empty name never fires anywhere */
  const workspace2 = fresh(t)
  const bare = automations.create({ workspace: workspace2, automation: draft({ scope: 'shared' }), actor: AVERY }).automations[0]
  fs.writeFileSync(
    sharedFile(workspace2, bare.id),
    JSON.stringify({ schema: 1, automation: { ...readJson(sharedFile(workspace2, bare.id)).automation, createdAt: '2026-03-01T00:00:00.000Z' } }),
  )
  const nobody = fakeRunner()
  await createScheduler({ runner: nobody, now, localMachine: () => 'build-1' }).tick()
  assert.equal(nobody.starts.length, 0)
})

test('the decorated row says where a named-runner shared record fires', () => {
  const access = require('../../electron/automation-access.cjs')
  const record = { id: 'aut_x', name: 'X', scope: 'shared', runnerMachine: 'build-1', owner: { name: 'Avery', email: 'avery@example.test' } }
  const actor = { name: 'Avery', email: 'avery@example.test', role: 'owner' }
  const here = access.decorate({ automations: [record] }, { actor, machine: 'build-1.local' }).automations[0]
  assert.equal(here.firesOn, 'here')
  const elsewhere = access.decorate({ automations: [record] }, { actor, machine: 'laptop-2' }).automations[0]
  assert.equal(elsewhere.firesOn, 'named')
  const noName = access.decorate({ automations: [{ ...record, runnerMachine: '' }] }, { actor, machine: 'build-1' }).automations[0]
  assert.equal(noName.firesOn, 'nowhere')
})

test('a personal record still fires on the machine that holds it', async (t) => {
  const workspace = fresh(t)
  fs.writeFileSync(
    personalFile(workspace),
    JSON.stringify({
      schema: 1,
      automations: [{ ...draft(), id: 'aut_mine11', status: 'active', createdAt: '2026-03-01T00:00:00.000Z' }],
    }),
  )
  const laptop = fakeRunner()
  await createScheduler({ runner: laptop, now: at('2026-03-04T08:00:20.000Z') }).tick()
  assert.equal(laptop.starts.length, 1)
})

test('a shared run that ran elsewhere is deleted as its summary', async (t) => {
  const { createRunDeleter } = require('../../electron/automation-runs.cjs')
  const workspace = fresh(t)
  const record = automations.create({ workspace, automation: draft({ scope: 'shared' }), actor: AVERY }).automations[0]
  automations.writeSummary({ workspace, id: record.id, runId: 'run_srv1', patch: { at: '2026-03-04T08:00:03.000Z', ok: true, ms: 10, state: 'ok' } })
  automations.writeSummary({ workspace, id: record.id, runId: 'run_srv2', patch: { at: '2026-03-05T08:00:03.000Z', ok: false, ms: 10, exit: 1, state: 'failed' } })
  automations.writeSummary({ workspace, id: record.id, runId: 'run_srv3', patch: { at: '2026-03-06T08:00:03.000Z', ok: true, ms: 0, state: 'running' } })
  /* this machine has none of the logs: the runs ran on the shared server */
  const runner = {
    read: () => {
      throw new Error('no such run')
    },
    list: () => [],
    snapshot: () => null,
  }
  const deleter = createRunDeleter({ runner })
  await assert.rejects(deleter.deleteRun({ workspace, automation: record.id, runId: 'run_srv3' }), /still going/)
  const answer = await deleter.deleteRun({ workspace, automation: record.id, runId: 'run_srv1' })
  assert.deepEqual(answer.removed.runIds, ['run_srv1'])
  const cleared = deleter.clearFailedRuns({ workspace, automation: record.id })
  assert.deepEqual(cleared.removed.runIds, ['run_srv2'])
  assert.deepEqual(automations.summaries({ workspace, id: record.id }).map((entry) => entry.runId), ['run_srv3'])
})
