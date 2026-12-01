/**
 * One login, several channels: what `@youtube-studio:all:` is allowed to skip.
 *
 * A Studio answer is a *report* (four KPI tiles, then the videos under them), so the
 * resolver works to a row cap. That cap was the whole of the bug: it was a **total**,
 * and the first channel's summary is exactly that many rows — so the loop broke on
 * `rows.length >= cap` before the second account was queried, and a login with three
 * connected channels was answered with one. Nothing was wrong with any row; the
 * missing two channels looked like a fact about the account, which is the worst way
 * for a truncation to fail.
 *
 * `studioShare` is the rule that replaced it: a budget **per account**, shrunk only
 * when there are more channels than the planner's block can carry. It is pure, so the
 * rule is testable without a token, a listener or a browser — which is the reason it
 * lives on its own instead of inline in the loop.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

const {
  studioShare,
  YT_STUDIO_ROWS,
  YT_STUDIO_ALL_ROWS,
} = require('../../electron/connectors/youtube-studio/mention.cjs')

/* What the two real callers pass: the report's own ceiling (`rowCeiling`) — the
   routing card in `connector.cjs` and a `@youtube-studio:` mention both ask for it. */
const REPORT = YT_STUDIO_ROWS

test('three channels are three reports, not the first one and a truncation', () => {
  const share = studioShare(3, REPORT)
  assert.equal(share, 8)
  /* Every channel is read, and the first one cannot eat the others: the budget is
     per account, so 3 × 8 rows always carry all three `account` labels. */
  assert.equal(share * 3, YT_STUDIO_ALL_ROWS)
  /* The KPI tiles alone are four rows, so a channel still gets numbers and not just
     a name — which is what "list my channels" is asking for. */
  assert.ok(share >= 4)
})

test('one account still gets the whole report', () => {
  assert.equal(studioShare(1, REPORT), REPORT)
  /* The report's own ceiling holds even when a caller asks for more. */
  assert.equal(studioShare(1, 999), REPORT)
  assert.equal(studioShare(1, REPORT) * 1, REPORT)
})

test('two channels get a full report each, and no more', () => {
  assert.equal(studioShare(2, REPORT), REPORT)
  assert.equal(studioShare(2, REPORT) * 2, YT_STUDIO_ALL_ROWS)
})

test('more channels than fit shrink the share; none is ever skipped', () => {
  for (const count of [4, 5, 6, 8, 12, YT_STUDIO_ALL_ROWS]) {
    const share = studioShare(count, REPORT)
    assert.ok(share >= 1, `${count} channels left a channel with no rows`)
    assert.ok(share * count <= YT_STUDIO_ALL_ROWS, `${count} channels overran the block`)
  }
  assert.equal(studioShare(5, REPORT), 4)
  /* A login with a network's worth of channels still gets one row per channel rather
     than a subset of them: one row that names the channel beats nine silent ones. */
  assert.equal(studioShare(64, REPORT), 1)
})

test('a caller asking for fewer rows still gets fewer', () => {
  /* A picker preview is not a report: three rows are three rows, whatever the number
     of accounts behind them. */
  assert.equal(studioShare(1, 3), 3)
  assert.equal(studioShare(3, 3), 3)
  /* …and a share never outgrows the caller's own ask when that ask is the smaller. */
  assert.ok(studioShare(1, 3) <= studioShare(1, REPORT))
})

test('a missing or nonsense limit falls back to the report, never to zero rows', () => {
  assert.equal(studioShare(1, undefined), REPORT)
  assert.equal(studioShare(1, 0), REPORT)
  assert.equal(studioShare(1, -5), REPORT)
  assert.equal(studioShare(1, NaN), REPORT)
  assert.equal(studioShare(0, REPORT), REPORT)
})
