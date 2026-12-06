/**
 * The next firing is derived, and it has to cross a day boundary correctly.
 *
 * The bug this pins: a schedule whose next firing is tomorrow morning is the
 * normal case for 20 of a day's 24 hours, so a derivation that forgets to step the
 * date answers `today` for most of the day — and the row says "in 9 h" about a
 * time that already passed. Weekly is worse: it silently returns two firings in
 * the same week when the weekday is today's.
 *
 * The preview sentence is the feature's whole point (there is no cron field), so
 * its three shapes are checked here too: a clock on every day, a clock on named
 * days, and an interval.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

/* `src/lib/schedule.js` is the renderer's ESM module; the unit packs are CJS, so
   it is imported once and awaited inside each test. */
const schedule = import('../../src/lib/schedule.js')

const clock = (at, time, days = { kind: 'every' }) => ({
  kind: 'schedule',
  time: { kind: 'at', time },
  days,
})

/* Monday 10 March 2025, 22:00 local — the hour at which "today 07:00" is wrong. */
const mondayNight = new Date(2025, 2, 10, 22, 0)

test('a daily clock crosses the day boundary', async () => {
  const { nextRuns } = await schedule
  const runs = nextRuns(clock('', '07:00'), { from: mondayNight })

  assert.equal(runs.length, 2, 'exactly two, never one and never a guess')
  assert.equal(runs[0].getDate(), 11, 'tomorrow, not today')
  assert.equal(runs[0].getHours(), 7)
  assert.equal(runs[1].getDate(), 12)
})

test('a weekly clock skips the days it does not fire on', async () => {
  const { nextRuns } = await schedule
  const fridays = clock('', '16:30', { kind: 'weekly', daysOfWeek: [5] })
  const runs = nextRuns(fridays, { from: mondayNight })

  assert.equal(runs[0].getDay(), 5)
  assert.equal(runs[0].getDate(), 14)
  assert.equal(runs[1].getDate(), 21, 'the next week, not the same afternoon')
})

test('the preview writes the three shapes in words', async () => {
  const { previewSentence } = await schedule
  assert.equal(previewSentence(clock('', '07:00')), 'Runs every day at 07:00.')
  assert.equal(
    previewSentence(clock('', '07:00', { kind: 'weekly', daysOfWeek: [1, 2, 3, 4, 5] })),
    'Runs every weekday at 07:00.',
  )
  assert.equal(
    previewSentence({ kind: 'schedule', time: { kind: 'every', hours: 6 }, days: { kind: 'every' } }),
    'Runs every 6 h.',
  )
})

/* The other direction: a firing that already passed is the one a shut laptop
   owes. Same walk as `nextRuns`, so the two can never name different firings. */
test('the previous firing is the one the clock already passed', async () => {
  const { previousFiring } = await schedule
  const daily = clock('', '07:00')

  assert.equal(previousFiring(daily, { from: mondayNight }).getTime(), new Date(2025, 2, 10, 7).getTime())
  assert.equal(
    previousFiring(daily, { from: new Date(2025, 2, 10, 6, 0) }).getTime(),
    new Date(2025, 2, 9, 7).getTime(),
    'before 07:00 the last firing is yesterday’s',
  )

  const fridays = clock('', '16:30', { kind: 'weekly', daysOfWeek: [5] })
  assert.equal(previousFiring(fridays, { from: mondayNight }).getTime(), new Date(2025, 2, 7, 16, 30).getTime())

  const every6h = { kind: 'schedule', time: { kind: 'every', hours: 6 }, days: { kind: 'every' } }
  const anchor = new Date(2025, 2, 10, 1, 0)
  assert.equal(
    previousFiring(every6h, { from: mondayNight, anchor }).getTime(),
    new Date(2025, 2, 10, 19, 0).getTime(),
    'anchor + the largest whole step',
  )
  assert.equal(previousFiring(every6h, { from: mondayNight }), null, 'no anchor, no history to be late for')
})

/* One derivation, three consumers. Each cause answers a different question, and
   the discharged case is what stops the sweep looping on the same firing. */
test('the owed firing says why it was missed', async () => {
  const { owedFiring } = await schedule
  const record = (patch) => ({
    status: 'active',
    trigger: clock('', '07:00'),
    createdAt: new Date(2025, 2, 9, 0, 0).toISOString(),
    lastRun: { at: new Date(2025, 2, 9, 7, 0).toISOString(), ok: true, ms: 0 },
    catchUp: true,
    catchUpWindow: 24,
    ...patch,
  })

  assert.equal(owedFiring(record({}), mondayNight).cause, '', 'owed, in the window, machine answering')
  assert.equal(owedFiring(record({ blocked: true }), mondayNight).cause, 'no_machine')
  assert.equal(owedFiring(record({ catchUp: false }), mondayNight).cause, 'skipped')
  assert.equal(owedFiring(record({ catchUpWindow: 6 }), mondayNight).cause, 'too_old')
  assert.equal(owedFiring(record({ status: 'paused' }), mondayNight), null)
  assert.equal(owedFiring(record({ trigger: { kind: 'webhook', events: ['push'] } }), mondayNight), null)
  assert.equal(
    owedFiring(record({ lastRun: { at: new Date(2025, 2, 10, 8, 0).toISOString(), ok: true, ms: 0 } }), mondayNight),
    null,
    'today’s 07:00 already ran — one comparison stops the loop',
  )
})
