/**
 * The decay engine: a pure function, so it is tested without a token or a clock.
 *
 * Six facts only — the 60-day floor, the two thresholds at their own boundaries, `dead`
 * on a window with no views at all, the `null` a missing lifetime count must stay
 * instead of becoming a 0% ratio, the counts belonging to one privacy selection, and the
 * `missing` flags that stop an unreadable window from reading as "nothing is decaying".
 * Everything is arithmetic on a window the report supplies, so no fixture and no mock is
 * needed.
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
const one = (video) => run([{ id: 'v', title: 'v', published: day(100), privacy: 'public', ...video }])
const publicBlock = (result) => result.selections.public

test('an upload younger than the floor is never judged', () => {
  const result = run([
    { id: 'young', published: day(DECAY_MIN_AGE_DAYS - 1), lifetimeViews: 3000, windowViews: 0, privacy: 'public' },
    { id: 'old', published: day(DECAY_MIN_AGE_DAYS), lifetimeViews: 30_000, windowViews: 0, privacy: 'public' },
  ])
  assert.equal(publicBlock(result).judged, 1)
  /* The young one is still counted as a public upload: it is the M of `N of M`, and it is
     the reason `visible` and `judged` are different numbers. */
  assert.deepEqual([publicBlock(result).visible, publicBlock(result).judged], [2, 1])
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
  assert.deepEqual([decayed(98).rows.length, publicBlock(decayed(98)).bands.live], [0, 1])
  assert.deepEqual([DECAY_FADING, DECAY_SLIPPING, DECAY_MIN_AGE_DAYS], [0.1, 0.35, 60])
})

test('no views in the window at all is dead', () => {
  const result = one({ lifetimeViews: 4000, windowViews: 0 })
  assert.deepEqual([publicBlock(result).bands.dead, publicBlock(result).decaying], [1, 1])
  assert.equal(result.rows[0].band, 'dead')
})

test('a missing lifetime count is null, never a 0% ratio', () => {
  /* An unreadable lifetime count still cannot become a pace of 0: `was` stays null and
     the ratio with it, so the row is dead on its window views and nothing else. */
  const [dead] = one({ lifetimeViews: null, windowViews: 0 }).rows
  assert.deepEqual([dead.wasPerDay, dead.nowPerDay, dead.ratio], [null, 0, null])
  /* And with views in the window but no lifetime to compare, it cannot be called decayed. */
  const live = one({ lifetimeViews: null, windowViews: 14 })
  assert.deepEqual([publicBlock(live).judged, publicBlock(live).decaying, publicBlock(live).bands.live], [1, 0, 1])
})

test('every count belongs to the selection the table is filtered to', () => {
  /* Four public and two unlisted uploads, all decaying. The header may not print the
     catalogue's dead count beside a table of public rows: `bands` is the chip's own. */
  const decaying = (privacy, id) => ({
    id,
    title: id,
    published: day(300),
    privacy,
    lifetimeViews: 40,
    windowViews: 0,
  })
  const result = run([
    decaying('public', 'a'),
    decaying('public', 'b'),
    decaying('unlisted', 'c'),
    decaying('unlisted', 'd'),
    { id: 'private', title: 'private', published: day(300), privacy: 'private', lifetimeViews: 1, windowViews: 0 },
    { id: 'young', title: 'young', published: day(3), privacy: 'public', lifetimeViews: 1, windowViews: 0 },
  ])
  const { public: pub, unlisted, both } = result.selections
  assert.deepEqual([pub.visible, pub.decaying, pub.bands.dead, pub.hidden], [3, 2, 2, 3])
  assert.deepEqual([unlisted.visible, unlisted.decaying, unlisted.bands.dead, unlisted.hidden], [2, 2, 2, 4])
  /* `both` is public + unlisted and never private — the private one is in neither. */
  assert.deepEqual([both.visible, both.decaying, both.bands.dead, both.hidden], [5, 4, 4, 1])
  /* The rows carry every privacy value; the page filters, so one answer serves both chips. */
  assert.equal(result.rows.length, 5)
})

test('a window nobody could read is named, not reported as a clean channel', () => {
  const unread = run([
    { id: 'a', title: 'a', published: day(300), privacy: 'public', lifetimeViews: 900, windowViews: null },
  ])
  assert.equal(publicBlock(unread).decaying, 0)
  assert.equal(unread.missing.windowViews, true)
  const noPrivacy = run([
    { id: 'a', title: 'a', published: day(300), privacy: null, lifetimeViews: 900, windowViews: 0 },
  ])
  assert.equal(noPrivacy.missing.privacy, true)
  const fine = one({ lifetimeViews: 900, windowViews: 0 })
  assert.deepEqual(fine.missing, { windowViews: false, privacy: false })
})
