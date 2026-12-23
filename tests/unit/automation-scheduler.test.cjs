/**
 * A schedule fires on its own, once per occurrence, in the zone it was saved in.
 *
 * The bugs this pins:
 *
 * - **nothing fired** (ENTITY-93). The page listed Next firings and the delete
 *   dialog promised to stop them, and no process ever started one. The scheduler
 *   is driven here with an injected clock and a fake runner, so the start it makes
 *   — entity, prompt, model, the artifact note, the automation id — is the same
 *   call `Run now` makes.
 * - **a firing twice**. A second tick, a restart, or a run still going must not
 *   start the same occurrence again; three days shut is one catch-up, not three.
 * - **the stored zone ignored** (ENTITY-94). The same record must name the same
 *   instant under two process zones, so the check runs in two child processes.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-scheduler-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const { createScheduler } = require('../../electron/automation-scheduler.cjs')

const firing = import('../../electron/automation-firing.mjs')

let seq = 0
/** One workspace per test, removed after it so a later tick never sees it. */
function fresh(t) {
  const id = workspaces.create({ label: `scheduler-${(seq += 1)}` }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(id), { recursive: true, force: true }))
  return id
}

/** Write records straight to the file, with the history a test needs. */
function seed(workspace, records) {
  const file = path.join(workspaces.workspaceDir(workspace), automations.FILE)
  fs.writeFileSync(file, JSON.stringify({ schema: 1, automations: records }, null, 2))
}

const record = (extra = {}) => ({
  id: 'aut_aaa111',
  name: 'Morning brief',
  entity: 'ada',
  prompt: 'Write the brief.',
  output: 'run_only',
  status: 'active',
  trigger: { kind: 'schedule', time: { kind: 'at', time: '07:00' }, days: { kind: 'every' }, tz: 'UTC' },
  createdAt: '2026-03-01T00:00:00.000Z',
  ...extra,
})

/** A runner that records its starts and can be told an automation or entity is busy. */
function fakeRunner({ busyAutomation = '', busyEntity = '', refuse = '' } = {}) {
  const starts = []
  return {
    starts,
    busy: { automation: busyAutomation, entity: busyEntity },
    activeFor({ automation, entity }) {
      if (automation && automation === this.busy.automation) return 'run_busy'
      if (entity && entity === this.busy.entity) return 'run_other'
      return ''
    },
    async start(args) {
      if (refuse) throw new Error(refuse)
      starts.push(args)
      return { runId: `run_${starts.length}`, entity: args.name }
    },
  }
}

const at = (iso) => () => new Date(iso)
const read = (workspace) => automations.read({ workspace }).automations[0]

test('an on-time occurrence starts once, through the Run now call, and never twice', async (t) => {
  const workspace = fresh(t)
  seed(workspace, [record({ output: 'artifact', model: 'sonnet' })])
  const runner = fakeRunner()
  const scheduler = createScheduler({ runner, now: at('2026-03-04T07:00:20.000Z') })

  await scheduler.tick()
  const { ARTIFACT_RULE } = await firing
  assert.equal(runner.starts.length, 1)
  assert.deepEqual(runner.starts[0], {
    workspace,
    name: 'ada',
    prompt: 'Write the brief.',
    model: 'sonnet',
    note: ARTIFACT_RULE,
    automation: 'aut_aaa111',
    trigger: 'schedule',
    occurrence: '2026-03-04T07:00:00.000Z',
    caughtUpFrom: '',
  })
  const after = read(workspace)
  assert.equal(after.lastFiring.occurrence, '2026-03-04T07:00:00.000Z')
  assert.equal(after.lastFiring.outcome, 'started')
  assert.equal(after.lastRun.runId, 'run_1')
  assert.equal(after.lastRun.caughtUpFrom, '', 'on time is not a catch-up')

  await scheduler.tick()
  /* a restart is a new scheduler reading the same file */
  await createScheduler({ runner, now: at('2026-03-04T07:01:00.000Z') }).tick()
  assert.equal(runner.starts.length, 1, 'the occurrence is answered for')
})

test('the hook runs once per workspace per pass, and a hook that throws is not the clock’s failure', async (t) => {
  const workspace = fresh(t)
  seed(workspace, [record({ output: 'artifact' })])
  const seen = []
  let thrown = false
  const scheduler = createScheduler({
    runner: fakeRunner(),
    now: at('2026-03-04T07:00:20.000Z'),
    onWorkspace: async (id) => {
      seen.push(id)
      if (!thrown) {
        thrown = true
        throw new Error('the board is down')
      }
    },
  })

  const results = await scheduler.tick()
  assert.ok(seen.includes(workspace), 'the workspace is handed to the hook once')
  assert.equal(seen.filter((id) => id === workspace).length, 1, 'and not twice')
  assert.equal(results.filter((row) => row.workspace === workspace && row.outcome === 'started').length, 1, 'the record still fires after the hook fails')
  assert.doesNotMatch(String(scheduler.status().lastError), /the board is down/, 'a hook failure is logged, not stored as the clock’s error')
})

test('a run_only record carries no note, and a paused or webhook record never fires', async (t) => {
  const workspace = fresh(t)
  seed(workspace, [
    record(),
    record({ id: 'aut_bbb222', name: 'Paused one', status: 'paused' }),
    record({
      id: 'aut_ccc333',
      name: 'Hook',
      trigger: { kind: 'webhook', events: ['push'], url: '', tokenRef: '' },
    }),
  ])
  const runner = fakeRunner()
  await createScheduler({ runner, now: at('2026-03-04T07:00:05.000Z') }).tick()
  assert.equal(runner.starts.length, 1)
  assert.equal(runner.starts[0].automation, 'aut_aaa111')
  assert.equal(runner.starts[0].note, '')
})

test('three days shut is one catch-up inside the window, with the receipt', async (t) => {
  const workspace = fresh(t)
  seed(workspace, [record({ lastRun: { at: '2026-03-01T07:00:10.000Z', ok: true, ms: 1000, runId: 'run_old' } })])
  const runner = fakeRunner()
  const scheduler = createScheduler({ runner, now: at('2026-03-04T09:30:00.000Z') })
  await scheduler.tick()
  await scheduler.tick()
  assert.equal(runner.starts.length, 1, 'one run for the most recent occurrence, never one per missed day')
  const after = read(workspace)
  assert.equal(after.lastFiring.occurrence, '2026-03-04T07:00:00.000Z')
  assert.equal(after.lastRun.caughtUpFrom, '2026-03-04T07:00:00.000Z')
})

test('a missed occurrence the record does not catch up, or one too old, is left alone', async (t) => {
  const workspace = fresh(t)
  const history = { lastRun: { at: '2026-03-03T07:00:10.000Z', ok: true, ms: 1000, runId: 'run_old' } }
  seed(workspace, [
    record({ ...history, catchUp: false }),
    record({ ...history, id: 'aut_bbb222', name: 'Narrow window', catchUpWindow: 6 }),
  ])
  const runner = fakeRunner()
  await createScheduler({ runner, now: at('2026-03-04T15:00:00.000Z') }).tick()
  assert.equal(runner.starts.length, 0)
  assert.equal(read(workspace).lastFiring, null, 'nothing was done, so nothing is written')

  /* but on time, `catchUp: false` still runs: the setting is about a missed firing */
  await createScheduler({ runner, now: at('2026-03-05T07:00:30.000Z') }).tick()
  assert.equal(runner.starts.length, 2)
})

test('a run of the same automation still going skips the occurrence, and says why', async (t) => {
  const workspace = fresh(t)
  seed(workspace, [record()])
  const runner = fakeRunner({ busyAutomation: 'aut_aaa111' })
  const scheduler = createScheduler({ runner, now: at('2026-03-04T07:00:20.000Z') })
  await scheduler.tick()
  assert.equal(runner.starts.length, 0)
  const after = read(workspace)
  assert.equal(after.lastFiring.outcome, 'skipped')
  assert.equal(after.lastFiring.reason, 'running')

  /* the run ends; the skipped occurrence is not run late */
  runner.busy.automation = ''
  await scheduler.tick()
  assert.equal(runner.starts.length, 0)
})

test('an entity busy with another turn is a wait, not a skip', async (t) => {
  const workspace = fresh(t)
  seed(workspace, [record()])
  const runner = fakeRunner({ busyEntity: 'ada' })
  await createScheduler({ runner, now: at('2026-03-04T07:00:20.000Z') }).tick()
  assert.equal(runner.starts.length, 0)
  assert.equal(read(workspace).lastFiring, null)

  runner.busy.entity = ''
  await createScheduler({ runner, now: at('2026-03-04T07:10:00.000Z') }).tick()
  assert.equal(runner.starts.length, 1, 'caught up once the entity is free')
  assert.equal(read(workspace).lastRun.caughtUpFrom, '2026-03-04T07:00:00.000Z')
})

test('a start the runner refuses is recorded, not retried every tick', async (t) => {
  const workspace = fresh(t)
  seed(workspace, [record()])
  const runner = fakeRunner({ refuse: 'No entity called "ada" in this workspace.' })
  const scheduler = createScheduler({ runner, now: at('2026-03-04T07:00:20.000Z') })
  await scheduler.tick()
  const after = read(workspace)
  assert.equal(after.lastFiring.outcome, 'failed')
  assert.match(after.lastFiring.reason, /No entity called/)
  assert.equal(after.lastRun, null)
})

test('the run exit settles the start stamp, and keeps the caught-up receipt', async (t) => {
  const workspace = fresh(t)
  seed(workspace, [record({ lastRun: { at: '2026-03-03T07:00:10.000Z', ok: true, ms: 1, runId: 'run_old' } })])
  const runner = fakeRunner()
  const events = []
  const scheduler = createScheduler({ runner, emit: (event) => events.push(event), now: at('2026-03-04T08:00:00.000Z') })
  await scheduler.tick()
  scheduler.onRunEvent({ kind: 'exit', runId: 'run_1', data: { code: 2, ms: 4100, canceled: false } })
  const after = read(workspace)
  assert.equal(after.lastRun.ok, false)
  assert.equal(after.lastRun.exit, 2)
  assert.equal(after.lastRun.ms, 4100)
  assert.equal(after.lastRun.caughtUpFrom, '2026-03-04T07:00:00.000Z')
  assert.deepEqual(
    events.map((event) => event.data.outcome),
    ['started', 'settled'],
    'the window hears both writes',
  )
  assert.equal(events[0].data.late, true)
})

test('the status says whether a clock is ticking, and stop retires it', async () => {
  const scheduler = createScheduler({ runner: fakeRunner(), now: at('2026-03-04T07:00:00.000Z') })
  assert.equal(scheduler.status().running, false)
  scheduler.start()
  assert.equal(scheduler.status().running, true)
  /* one clock per process: a second start (a reloaded call table) retires the first */
  const second = createScheduler({ runner: fakeRunner() }).start()
  assert.equal(scheduler.status().running, false)
  second.stop()
  assert.equal(second.status().running, false)
})

/* The same record, two process zones, one instant. */
test('a stored zone names the same instant whatever zone the process is in', () => {
  const url = require('node:url').pathToFileURL(path.join(__dirname, '../../electron/automation-firing.mjs')).href
  const code = `
    const { nextRuns, previousFiring } = await import(${JSON.stringify(url)})
    const trigger = { kind: 'schedule', time: { kind: 'at', time: '07:00' }, days: { kind: 'weekly', daysOfWeek: [1] }, tz: 'Asia/Jakarta' }
    const from = new Date('2026-03-04T00:00:00.000Z')
    console.log(JSON.stringify({
      next: nextRuns(trigger, { from }).map((when) => when.toISOString()),
      previous: previousFiring(trigger, { from }).toISOString(),
    }))`
  const under = (TZ) =>
    JSON.parse(
      execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, TZ } }).toString(),
    )
  const utc = under('UTC')
  const jakarta = under('Asia/Jakarta')
  const angeles = under('America/Los_Angeles')
  assert.deepEqual(utc, jakarta)
  assert.deepEqual(utc, angeles)
  /* Monday 07:00 in Jakarta (UTC+7) is Monday 00:00 UTC */
  assert.deepEqual(utc.next, ['2026-03-09T00:00:00.000Z', '2026-03-16T00:00:00.000Z'])
  assert.equal(utc.previous, '2026-03-02T00:00:00.000Z')
})

test('a clock inside a spring-forward gap fires once, an hour later on the wall', async () => {
  const { nextRuns, runsBetween } = await firing
  const trigger = { kind: 'schedule', time: { kind: 'at', time: '02:30' }, days: { kind: 'every' }, tz: 'America/New_York' }
  const runs = nextRuns(trigger, { from: new Date('2026-03-07T12:00:00.000Z'), count: 3 })
  assert.deepEqual(
    runs.map((when) => when.toISOString()),
    ['2026-03-08T07:30:00.000Z', '2026-03-09T06:30:00.000Z', '2026-03-10T06:30:00.000Z'],
  )
  const month = runsBetween(
    { ...trigger, tz: 'Asia/Jakarta', time: { kind: 'at', time: '07:00' } },
    new Date('2026-03-01T00:00:00.000Z'),
    new Date('2026-04-01T00:00:00.000Z'),
  )
  assert.equal(month.length, 31, 'one chip a day, none doubled or lost at the edges')
  assert.ok(month.every((when) => when.getUTCHours() === 0))
})

test('an interval in minutes fires on its anchored cadence and catches up once', async (t) => {
  const workspace = fresh(t)
  seed(workspace, [
    record({
      trigger: { kind: 'schedule', time: { kind: 'every', minutes: 15 }, days: { kind: 'every' }, tz: 'UTC' },
      createdAt: '2026-03-04T07:00:00.000Z',
    }),
  ])
  const runner = fakeRunner()
  await createScheduler({ runner, now: at('2026-03-04T07:35:00.000Z') }).tick()
  assert.equal(runner.starts.length, 1)
  const after = read(workspace)
  assert.equal(after.lastFiring.occurrence, '2026-03-04T07:30:00.000Z')
  assert.equal(after.lastRun.caughtUpFrom, '2026-03-04T07:30:00.000Z')
  await createScheduler({ runner, now: at('2026-03-04T07:36:00.000Z') }).tick()
  assert.equal(runner.starts.length, 1, 'the same occurrence is not run twice')
})

test('a multi-time schedule catches up the latest time of the day, not the earliest', async (t) => {
  const workspace = fresh(t)
  seed(workspace, [
    record({
      trigger: {
        kind: 'schedule',
        time: { kind: 'at', times: ['07:00', '17:00'] },
        days: { kind: 'every' },
        tz: 'UTC',
      },
      createdAt: '2026-03-03T00:00:00.000Z',
    }),
  ])
  const runner = fakeRunner()
  await createScheduler({ runner, now: at('2026-03-04T18:00:00.000Z') }).tick()
  assert.equal(runner.starts.length, 1)
  const after = read(workspace)
  assert.equal(after.lastFiring.occurrence, '2026-03-04T17:00:00.000Z')
  assert.equal(after.lastRun.caughtUpFrom, '2026-03-04T17:00:00.000Z')
  await createScheduler({ runner, now: at('2026-03-04T18:05:00.000Z') }).tick()
  assert.equal(runner.starts.length, 1, 'the earlier 07:00 slot is never replayed')
})
