/**
 * A trigger that fires once (ENTITY-106).
 *
 * Every saved trigger used to repeat, so a one-off job was saved as a weekly
 * schedule and paused by hand after it fired — or it fired again next week. A
 * once-trigger is a day mode on the same clock (`days: { kind: 'once', date }`),
 * so the bugs worth pinning are the ones a second code path would have had:
 *
 * - it fires **once** — on time or as a catch-up — and never again, through a
 *   second tick and a restart;
 * - a past date is **refused** at save, by the store as well as by the dialog;
 * - after it ran the record reads **done**, and a once-trigger missed beyond its
 *   window reads **missed**, never done;
 * - the store's copy of the instant agrees with the firing module's, zone by zone.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-once-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const { createScheduler } = require('../../electron/automation-scheduler.cjs')

const firing = import('../../electron/automation-firing.mjs')
const schedule = import('../../src/lib/schedule.js')

const once = (date, time = '09:00', tz = 'UTC') => ({
  kind: 'schedule',
  time: { kind: 'at', times: [time] },
  days: { kind: 'once', date },
  tz,
})

let seq = 0
function fresh(t) {
  const id = workspaces.create({ label: `once-${(seq += 1)}` }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(id), { recursive: true, force: true }))
  return id
}

function seed(workspace, records) {
  const file = path.join(workspaces.workspaceDir(workspace), automations.FILE)
  fs.writeFileSync(file, JSON.stringify({ schema: 1, automations: records }, null, 2))
}

const record = (extra = {}) => ({
  id: 'aut_once01',
  name: 'Launch thread',
  entity: 'ada',
  prompt: 'Post the launch thread.',
  output: 'run_only',
  status: 'active',
  trigger: once('2026-12-15'),
  createdAt: '2026-12-01T00:00:00.000Z',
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

test('a once-trigger normalises in both copies, and refuses a day the calendar lacks', async () => {
  const { normaliseTrigger } = await firing
  assert.deepEqual(normaliseTrigger(once('2026-12-15')), once('2026-12-15'))
  assert.deepEqual(automations.triggerOf(once('2026-12-15')), once('2026-12-15'))
  for (const bad of ['2026-02-30', '15/12/2026', '', '2026-13-01']) {
    assert.equal(normaliseTrigger(once(bad)), null, `${bad} is not a date`)
    assert.equal(automations.triggerOf(once(bad)), null, `${bad} is not a date (store)`)
  }
  const interval = { kind: 'schedule', time: { kind: 'every', hours: 6 }, days: { kind: 'once', date: '2026-12-15' } }
  assert.equal(normaliseTrigger(interval), null, 'an interval that fires once is not a shape')
  assert.equal(automations.triggerOf(interval), null)
  const multi = { ...once('2026-12-15'), time: { kind: 'at', times: ['09:00', '17:00'] } }
  assert.equal(normaliseTrigger(multi), null, 'a once-trigger has one time of day')
  assert.equal(automations.triggerOf(multi), null)
  const legacy = { ...once('2026-12-15'), time: { kind: 'at', time: '09:00' } }
  assert.deepEqual(normaliseTrigger(legacy), once('2026-12-15'), 'legacy single time reads as times[0]')
})

test('the store and the firing module name the same instant in every zone', async () => {
  const { onceAt } = await firing
  for (const tz of ['UTC', 'Asia/Jakarta', 'America/New_York', 'Europe/London', 'Australia/Sydney']) {
    for (const [date, time] of [['2026-12-15', '09:00'], ['2026-03-08', '02:30'], ['2026-07-01', '23:45']]) {
      const trigger = once(date, time, tz)
      assert.equal(automations.onceInstant(trigger), onceAt(trigger).getTime(), `${date} ${time} ${tz}`)
    }
  }
  assert.equal(onceAt(once('2026-12-15', '09:00', 'Asia/Jakarta')).toISOString(), '2026-12-15T02:00:00.000Z')
})

test('nextRuns answers the one occurrence while it is ahead, and nothing after', async () => {
  const { nextRuns, runsBetween, previousFiring } = await firing
  const trigger = once('2026-12-15')
  const before = nextRuns(trigger, { from: new Date('2026-12-10T00:00:00Z'), count: 3 })
  assert.deepEqual(before.map((when) => when.toISOString()), ['2026-12-15T09:00:00.000Z'], 'one, never three')
  /* months ahead is not outside a window: it is simply the one firing */
  assert.equal(nextRuns(trigger, { from: new Date('2026-06-01T00:00:00Z') }).length, 1)
  assert.deepEqual(nextRuns(trigger, { from: new Date('2026-12-15T09:00:01Z') }), [])
  assert.equal(
    previousFiring(trigger, { from: new Date('2027-02-01T00:00:00Z') }).toISOString(),
    '2026-12-15T09:00:00.000Z',
    'a missed once-trigger is still the firing it owes, however long ago',
  )
  const month = runsBetween(trigger, new Date('2026-12-01T00:00:00Z'), new Date('2027-01-01T00:00:00Z'))
  assert.equal(month.length, 1, 'the month keeps the dot on that day')
  assert.equal(runsBetween(trigger, new Date('2027-01-01T00:00:00Z'), new Date('2027-02-01T00:00:00Z')).length, 0)
})

test('the scheduler fires a once-trigger once, and then it reads done', async (t) => {
  const workspace = fresh(t)
  seed(workspace, [record()])
  const runner = fakeRunner()
  const { onceState } = await firing

  await createScheduler({ runner, now: () => new Date('2026-12-15T08:59:00Z') }).tick()
  assert.equal(runner.starts.length, 0, 'not before its time')
  assert.equal(onceState(read(workspace), new Date('2026-12-15T08:59:00Z')), 'pending')

  await createScheduler({ runner, now: () => new Date('2026-12-15T09:00:20Z') }).tick()
  assert.equal(runner.starts.length, 1)
  const after = read(workspace)
  assert.equal(after.lastFiring.occurrence, '2026-12-15T09:00:00.000Z')

  for (const when of ['2026-12-15T09:01:00Z', '2026-12-16T09:00:20Z', '2027-12-15T09:00:20Z']) {
    await createScheduler({ runner, now: () => new Date(when) }).tick()
  }
  assert.equal(runner.starts.length, 1, 'never again — not the next day, not the next year')
  assert.equal(onceState(read(workspace), new Date('2026-12-20T00:00:00Z')), 'done')
})

test('a missed once-trigger catches up once inside its window, and reads missed beyond it', async (t) => {
  const { onceState } = await firing
  const workspace = fresh(t)
  seed(workspace, [record()])
  const runner = fakeRunner()
  /* the app was shut at 09:00 and opened at 12:00 — inside the 24 h window */
  await createScheduler({ runner, now: () => new Date('2026-12-15T12:00:00Z') }).tick()
  assert.equal(runner.starts.length, 1, 'caught up')
  assert.equal(read(workspace).lastRun.caughtUpFrom, '2026-12-15T09:00:00.000Z')
  assert.equal(onceState(read(workspace), new Date('2026-12-15T12:01:00Z')), 'done')

  const late = fresh(t)
  seed(late, [record()])
  const second = fakeRunner()
  await createScheduler({ runner: second, now: () => new Date('2026-12-18T09:00:00Z') }).tick()
  assert.equal(second.starts.length, 0, 'three days late is outside the window')
  assert.equal(onceState(read(late), new Date('2026-12-18T09:00:00Z')), 'missed', 'never done')

  /* paused through it: never ran, so missed — and never due */
  assert.equal(onceState(record({ status: 'paused' }), new Date('2026-12-16T00:00:00Z')), 'missed')
  assert.equal(onceState(record(), new Date('2026-12-15T09:00:30Z')), 'due')
  assert.equal(onceState(record({ trigger: { ...once('x'), days: { kind: 'every' } } })), '', 'not a once-trigger')
})

test('a past date is refused at save; a done record keeps its date through a rename; a new date re-arms', async (t) => {
  const workspace = fresh(t)
  assert.throws(
    () =>
      automations.create({
        workspace,
        automation: { name: 'Too late', entity: 'ada', prompt: 'Hi.', trigger: once('2020-01-01') },
      }),
    (error) => error.code === 'invalid' && /already passed/.test(error.message) && /Nothing was changed\./.test(error.message),
  )
  assert.equal(automations.read({ workspace }).automations.length, 0, 'nothing was written')

  /* a done record: the date is behind it, and it ran */
  seed(workspace, [record({
    trigger: once('2021-06-01'),
    createdAt: '2021-05-01T00:00:00.000Z',
    lastRun: { at: '2021-06-01T09:00:05.000Z', runId: 'run_1', ok: true, ms: 4000 },
    lastFiring: { occurrence: '2021-06-01T09:00:00.000Z', at: '2021-06-01T09:00:05.000Z', outcome: 'started', runId: 'run_1' },
  })])
  const renamed = automations.update({
    workspace,
    id: 'aut_once01',
    patch: { name: 'Launch thread (sent)', trigger: once('2021-06-01') },
  }).automations[0]
  assert.equal(renamed.name, 'Launch thread (sent)', 'an unchanged past date is not a new promise')

  assert.throws(
    () => automations.update({ workspace, id: 'aut_once01', patch: { trigger: once('2021-06-02') } }),
    /already passed/,
  )

  const { onceState, owedFiring } = await schedule
  const ahead = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
  const rearmed = automations.update({ workspace, id: 'aut_once01', patch: { trigger: once(ahead) } }).automations[0]
  assert.equal(onceState(rearmed), 'pending', 'a new date re-arms it')
  assert.equal(owedFiring(rearmed, new Date(`${ahead}T09:00:10Z`))?.cause, '', 'and the clock will owe it')
})

test('the words: a sentence, a trigger cell, and done in the last-run cell', async () => {
  const { previewSentence, whenText, triggerLine, lastRunText } = await schedule
  assert.equal(previewSentence(once('2026-12-15')), 'Runs once, on Tue 15 Dec at 09:00.')
  assert.deepEqual(whenText(once('2026-12-15')), { when: 'Once', time: 'Tue 15 Dec 09:00' })

  const done = record({
    lastRun: { at: '2026-12-15T09:00:05.000Z', runId: 'run_1', ok: true, ms: 41_000 },
    lastFiring: { occurrence: '2026-12-15T09:00:00.000Z', at: '2026-12-15T09:00:05.000Z', outcome: 'started', runId: 'run_1' },
  })
  const later = new Date('2026-12-20T00:00:00Z')
  assert.equal(triggerLine(done, later).detail, 'done')
  assert.match(lastRunText(done, later).detail, /^ran once · ok · 41 s$/)

  const missed = record()
  const text = lastRunText(missed, new Date('2026-12-18T09:00:00Z'))
  assert.match(text.detail, /^missed · Tue 15 Dec 09:00/)
  assert.equal(text.late, true)
})
