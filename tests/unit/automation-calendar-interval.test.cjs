/**
 * Calendar intervals — every N days, weeks or months.
 *
 * The interval dial used to stop at 24 hours because it counted minutes. A
 * cadence like "every 2 weeks" is a calendar date at a wall clock, not a fixed
 * number of minutes: months have different lengths, DST changes a day's seconds,
 * and the phase has to survive restarts and machines in other zones. So the
 * trigger stores `days: { kind: 'interval', every, unit, anchor }` at one clock
 * time; the scheduler, preview and calendar all derive from `automation-firing`.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-calendar-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const { createScheduler } = require('../../electron/automation-scheduler.cjs')

const firing = import('../../electron/automation-firing.mjs')
const schedule = import('../../src/lib/schedule.js')

const interval = (every, unit, anchor, { time = '06:00', tz = 'UTC' } = {}) => ({
  kind: 'schedule',
  time: { kind: 'at', times: [time] },
  days: { kind: 'interval', every, unit, anchor },
  tz,
})

let seq = 0
function fresh(t) {
  const id = workspaces.create({ label: `calendar-${(seq += 1)}` }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(id), { recursive: true, force: true }))
  return id
}

function seed(workspace, records) {
  const file = path.join(workspaces.workspaceDir(workspace), automations.FILE)
  fs.writeFileSync(file, JSON.stringify({ schema: 1, automations: records }, null, 2))
}

const record = (extra = {}) => ({
  id: 'aut_cal01',
  name: 'Server audit',
  entity: 'ada',
  prompt: 'Audit the server.',
  output: 'run_only',
  status: 'active',
  trigger: interval(2, 'weeks', '2027-03-01', { time: '06:00' }),
  createdAt: '2027-03-01T00:00:00.000Z',
  ...extra,
})

function fakeRunner() {
  const starts = []
  return {
    starts,
    activeFor: () => '',
    async start(args) {
      starts.push(args)
      return { runId: `run_${starts.length}`, entity: args.name }
    },
  }
}

const read = (workspace) => automations.read({ workspace }).automations[0]

test('calendar intervals normalise in both copies and refuse malformed shapes', async () => {
  const { normaliseTrigger } = await firing
  const good = interval(2, 'weeks', '2026-12-23', { tz: 'Asia/Jakarta' })
  assert.deepEqual(normaliseTrigger(good), good)
  assert.deepEqual(automations.triggerOf(good), good)
  assert.deepEqual(normaliseTrigger(interval(90, 'days', '2026-01-31', { tz: 'UTC' })), interval(90, 'days', '2026-01-31'))

  const bad = [
    interval(0, 'weeks', '2026-12-23'),
    interval(366, 'days', '2026-12-23'),
    interval(53, 'weeks', '2026-12-23'),
    interval(13, 'months', '2026-12-23'),
    interval(2, 'years', '2026-12-23'),
    interval(2, 'weeks', '2026-02-30'),
    { ...good, time: { kind: 'at', times: ['06:00', '18:00'] } },
    { ...good, time: { kind: 'every', minutes: 60 } },
    { ...good, time: { kind: 'at', time: '25:00' } },
  ]
  for (const trigger of bad) {
    assert.equal(normaliseTrigger(trigger), null, JSON.stringify(trigger))
    assert.equal(automations.triggerOf(trigger), null, `store: ${JSON.stringify(trigger)}`)
  }
})

test('every two weeks fires on the anchored fortnight, not the week between', async () => {
  const { nextRuns, previousFiring, runsBetween } = await firing
  const trigger = interval(2, 'weeks', '2026-12-23', { time: '06:00', tz: 'Asia/Jakarta' })
  /* 06:00 WIB is 23:00 UTC the day before */
  assert.equal(nextRuns(trigger, { from: new Date('2026-12-22T22:00:00Z'), count: 1 })[0].toISOString(), '2026-12-22T23:00:00.000Z')
  const runs = nextRuns(trigger, { from: new Date('2026-12-23T00:00:00Z'), count: 3 })
  assert.deepEqual(runs.map((when) => when.toISOString()), [
    '2027-01-05T23:00:00.000Z',
    '2027-01-19T23:00:00.000Z',
    '2027-02-02T23:00:00.000Z',
  ], 'two weeks apart, same Wednesday 06:00 WIB')

  assert.equal(previousFiring(trigger, { from: new Date('2026-12-22T22:59:00Z') }), null, 'nothing before the anchor')
  assert.equal(
    previousFiring(trigger, { from: new Date('2027-01-04T00:00:00Z') }).toISOString(),
    '2026-12-22T23:00:00.000Z',
    'the week between is not a firing',
  )
  const between = runsBetween(trigger, new Date('2027-01-01T00:00:00Z'), new Date('2027-02-01T00:00:00Z'))
  assert.deepEqual(between.map((when) => when.toISOString()), [
    '2027-01-05T23:00:00.000Z',
    '2027-01-19T23:00:00.000Z',
  ])
})

test('day and month intervals keep wall-clock time and clamp month ends without drifting', async () => {
  const { nextRuns, previousFiring, runsBetween } = await firing
  const every3Days = interval(3, 'days', '2026-03-01', { time: '07:30', tz: 'Asia/Jakarta' })
  const days = nextRuns(every3Days, { from: new Date('2026-03-01T00:00:00Z'), count: 3 })
  assert.deepEqual(days.map((when) => when.toISOString()), [
    '2026-03-01T00:30:00.000Z',
    '2026-03-04T00:30:00.000Z',
    '2026-03-07T00:30:00.000Z',
  ])

  const monthly = interval(1, 'months', '2026-01-31', { time: '09:00' })
  const months = nextRuns(monthly, { from: new Date('2026-01-30T00:00:00Z'), count: 5 })
  assert.deepEqual(months.map((when) => when.toISOString()), [
    '2026-01-31T09:00:00.000Z',
    '2026-02-28T09:00:00.000Z',
    '2026-03-31T09:00:00.000Z',
    '2026-04-30T09:00:00.000Z',
    '2026-05-31T09:00:00.000Z',
  ], 'the 31st clamps in short months and returns in the next 31-day month')
  assert.equal(previousFiring(monthly, { from: new Date('2026-03-15T00:00:00Z') }).toISOString(), '2026-02-28T09:00:00.000Z')
  assert.deepEqual(
    runsBetween(monthly, new Date('2026-03-01T00:00:00Z'), new Date('2026-05-01T00:00:00Z')).map((when) => when.toISOString()),
    ['2026-03-31T09:00:00.000Z', '2026-04-30T09:00:00.000Z'],
  )

  /* DST spring-forward in New York: 02:30 becomes 03:30, the day after is 02:30 again */
  const daily = interval(1, 'days', '2026-03-07', { time: '02:30', tz: 'America/New_York' })
  assert.deepEqual(
    nextRuns(daily, { from: new Date('2026-03-07T12:00:00Z'), count: 3 }).map((when) => when.toISOString()),
    ['2026-03-08T07:30:00.000Z', '2026-03-09T06:30:00.000Z', '2026-03-10T06:30:00.000Z'],
  )
})

test('the words and the dials round-trip through the shared model', async () => {
  const {
    dialsFromTrigger,
    previewSentence,
    scheduleTrigger,
    whenText,
  } = await schedule
  const tz = 'Asia/Jakarta'
  const trigger = scheduleTrigger(
    {
      repeat: 'interval',
      times: ['06:00'],
      days: [1, 2, 3, 4, 5, 6, 0],
      date: '',
      anchor: '2026-12-23',
      every: { value: 2, unit: 'weeks' },
    },
    tz,
  )
  assert.deepEqual(trigger, {
    kind: 'schedule',
    time: { kind: 'at', times: ['06:00'] },
    days: { kind: 'interval', every: 2, unit: 'weeks', anchor: '2026-12-23' },
    tz,
  })
  assert.equal(previewSentence(trigger), 'Runs every 2 weeks on Wednesday at 06:00.')
  assert.deepEqual(whenText(trigger), { when: 'Every 2 weeks', time: '06:00' })
  assert.deepEqual(dialsFromTrigger(trigger), {
    repeat: 'interval',
    times: ['06:00'],
    days: [1, 2, 3, 4, 5, 6, 0],
    date: '',
    anchor: '2026-12-23',
    every: { value: 2, unit: 'weeks' },
  })

  assert.equal(previewSentence(interval(1, 'weeks', '2026-12-23')), 'Runs every week on Wednesday at 06:00.')
  assert.equal(previewSentence(interval(3, 'days', '2026-12-23')), 'Runs every 3 days at 06:00.')
  assert.equal(previewSentence(interval(1, 'months', '2026-01-31', { time: '09:00' })), 'Runs every month on day 31 at 09:00.')
  assert.deepEqual(whenText(interval(1, 'months', '2026-01-31')), { when: 'Every month', time: '06:00' })
  assert.deepEqual(whenText(interval(2, 'days', '2026-01-31')), { when: 'Every 2 days', time: '06:00' })
})

test('the store saves a calendar interval, and the scheduler fires it only on its fortnight', async (t) => {
  const workspace = fresh(t)
  const trigger = interval(2, 'weeks', '2027-03-01', { time: '06:00' })
  const created = automations.create({
    workspace,
    automation: { name: 'Server audit', entity: 'ada', prompt: 'Audit the server.', trigger },
  })
  assert.deepEqual(created.automations[0].trigger, trigger)
  assert.match(created.automations[0].id, /^aut_/)
  const updated = automations.update({
    workspace,
    id: created.automations[0].id,
    patch: { trigger: interval(3, 'months', '2026-04-01', { time: '07:00' }) },
  })
  assert.deepEqual(updated.automations[0].trigger, interval(3, 'months', '2026-04-01', { time: '07:00' }))

  const second = fresh(t)
  seed(second, [record()])
  const runner = fakeRunner()
  await createScheduler({ runner, now: () => new Date('2027-03-01T05:59:00Z') }).tick()
  assert.equal(runner.starts.length, 0, 'not before the anchored time')
  await createScheduler({ runner, now: () => new Date('2027-03-01T06:00:20Z') }).tick()
  assert.equal(runner.starts.length, 1)
  assert.equal(read(second).lastFiring.occurrence, '2027-03-01T06:00:00.000Z')

  await createScheduler({ runner, now: () => new Date('2027-03-08T06:00:20Z') }).tick()
  assert.equal(runner.starts.length, 1, 'the week between is quiet')
  await createScheduler({ runner, now: () => new Date('2027-03-15T06:00:20Z') }).tick()
  assert.equal(runner.starts.length, 2, 'the next fortnight fires once')
  assert.equal(read(second).lastFiring.occurrence, '2027-03-15T06:00:00.000Z')
  await createScheduler({ runner, now: () => new Date('2027-03-15T06:05:00Z') }).tick()
  assert.equal(runner.starts.length, 2, 'a second tick does not repeat it')
})
