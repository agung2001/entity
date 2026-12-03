/**
 * The bar carries two facts, and they come from two places.
 *
 * The **fill** is work: the share of the plan's dated rows that are closed, counted
 * from the rows on the page, so a tick moves it. The **words** are the last read's
 * (`ahead` / `behind` / `met` / `missed` / `unread`), because a pace is what GOAL.js
 * measured and no tick implies one.
 *
 * The bug this pins: the fill used to be the read's fraction too, so a goal nobody
 * had read drew an empty bar beside a note that said "3 of 13" — the bar showed the
 * shape of the deadline and nothing about the work.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

/* `src/lib/goals.js` is the renderer's ESM module; the unit packs are CJS, so it is
   imported once and awaited inside each test. */
const goals = import('../../src/lib/goals.js')

/* A dated row, so it counts: an undated task is not in the fraction. */
const row = (done, date = '2099-01-05') => ({ title: 'A row', date, done })

const dated = (total, done) => Array.from({ length: total }, (_, i) => row(i < done))

test('an unread goal still counts its rows', async () => {
  const { barOf } = await goals
  const bar = barOf({ deadline: '2099-06-01', tasks: dated(13, 3) })

  assert.equal(bar.percent, 23, 'the fill is the rows closed, read or not')
  assert.equal(bar.state, 'unread')
  assert.equal(bar.pace, 'not read yet · Refresh')
  assert.equal(bar.counts.done, 3)
})

test('a tick moves the fill past what the last read answered', async () => {
  const { barOf } = await goals
  /* The read answered 2 of 10 and said the plan was three days behind; three rows
     are closed on the page now. The fill is the rows, the words stay the read's. */
  const bar = barOf({
    deadline: '2099-06-01',
    readAt: new Date().toISOString(),
    read: { done: 2, total: 10, slip: -3 },
    tasks: dated(13, 3),
  })

  assert.equal(bar.percent, 23)
  assert.equal(bar.state, 'behind')
  assert.equal(bar.pace, '3 days behind')
})

test('no dated row is an em dash, never zero percent', async () => {
  const { barOf } = await goals
  const bar = barOf({ deadline: '2099-06-01', tasks: [{ title: 'Undated', date: '', done: true }] })

  assert.equal(bar.percent, null)
  assert.equal(bar.counts.done, 0, 'undated work is outside the fraction')
})

test('the tick is today between the start and the deadline', async () => {
  const { paceOf, shiftDay, today } = await goals
  const start = shiftDay(today(), -10)
  const deadline = shiftDay(today(), 10)

  assert.equal(paceOf({ createdAt: start, deadline }), 50)
  /* A goal made and due on the same day has no span to sit in: the tick is the end. */
  assert.equal(paceOf({ createdAt: today(), deadline: today() }), 100)
})
