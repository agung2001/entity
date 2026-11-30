/**
 * The decay engine: a pure function, so it is tested without a token or a clock.
 *
 * Four facts only — the 60-day floor, the two thresholds at their own boundaries,
 * `dead` on a window with no views at all, and the `null` a missing lifetime count
 * must stay instead of becoming a 0% ratio. Everything is arithmetic on a window end
 * the report supplies, so no fixture and no mock is needed.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

const { decayOf, DECAY_MIN_AGE_DAYS, DECAY_FADING, DECAY_SLIPPING } = require(
  '../../electron/connectors/youtube-studio/decay.cjs',
)

const WINDOW_END = '2024-06-30'
const day = (ageDays) =>
  new Date(Date.parse(`${WINDOW_END}T00:00:00Z`) - ageDays * 86_400_000).toISOString().slice(0, 10)
const run = (videos, windowDays = 28) => decayOf({ videos, windowDays, windowEnd: WINDOW_END })
const one = (video) => run([{ id: 'v', title: 'v', published: day(100), ...video }])

test('an upload younger than the floor is never judged', () => {
  const result = run([
    { id: 'young', published: day(DECAY_MIN_AGE_DAYS - 1), lifetimeViews: 3000, windowViews: 0 },
    { id: 'old', published: day(DECAY_MIN_AGE_DAYS), lifetimeViews: 30_000, windowViews: 0 },
  ])
  assert.equal(result.judged, 1)
  assert.deepEqual(result.rows.map((row) => row.id), ['old'])
})

test('the two thresholds, at their boundaries', () => {
  /* 1,000 lifetime views over 100 days of life is 10 a day; a 28-day window of `n`
     views is `n / 280` of that pace. Under a tenth is fading, under 0.35 is slipping. */
  const decayed = (windowViews) => one({ lifetimeViews: 1000, windowViews })
  const bandOf = (windowViews) => decayed(windowViews).rows[0]?.band
  assert.equal(bandOf(27), 'fading')
  assert.equal(bandOf(28), 'slipping') /* 0.10 — the boundary is not "under" it */
  assert.equal(bandOf(97), 'slipping')
  /* Exactly 0.35 is at its own pace, so it is no row and one live upload. */
  assert.deepEqual([decayed(98).rows.length, decayed(98).bands.live], [0, 1])
  assert.deepEqual([DECAY_FADING, DECAY_SLIPPING, DECAY_MIN_AGE_DAYS], [0.1, 0.35, 60])
})

test('no views in the window at all is dead', () => {
  const result = one({ lifetimeViews: 4000, windowViews: 0 })
  assert.deepEqual([result.bands.dead, result.decaying], [1, 1])
  assert.equal(result.rows[0].band, 'dead')
})

test('a missing lifetime count is null, never a 0% ratio', () => {
  /* An unreadable lifetime count still cannot become a pace of 0: `was` stays null and
     the ratio with it, so the row is dead on its window views and nothing else. */
  const [dead] = one({ lifetimeViews: null, windowViews: 0 }).rows
  assert.deepEqual([dead.wasPerDay, dead.nowPerDay, dead.ratio], [null, 0, null])
  /* And with views in the window but no lifetime to compare, it cannot be called decayed. */
  const live = one({ lifetimeViews: null, windowViews: 14 })
  assert.deepEqual([live.judged, live.decaying, live.bands.live], [1, 0, 1])
})
