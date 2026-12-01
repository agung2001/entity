/**
 * YouTube Studio's own half of the read cache: **a refused read is not an empty
 * dashboard.**
 *
 * The store itself is shared now (`tests/unit/read-cache.test.cjs`); what is particular
 * to this connector is what it does when Google says no. The metrics query *is* the
 * answer — without it every tile is a dash — so a refused one is a read that did not
 * happen, which is a different fact from "nothing happened in the window". This file
 * pins both halves of that: the last good numbers stay, and the refusal is named.
 *
 * Paid for once: a burst of concurrent token refreshes made Google answer `401` for a
 * grant nobody touched, the refused reads were stored (only the word "quota" was
 * guarded against), and the dashboard then opened instantly and empty.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

const { CACHE_MS, keptAnswer } = require('../../electron/connectors/youtube-studio/dashboard.cjs')

const AT = Date.parse('2026-11-30T05:00:00.000Z')

/** The shape `dashboard()` writes: the payload verbatim, carrying its own window. */
const payloadOf = (start = '2026-11-01', readAt = '2026-11-30T05:00:00.000Z') => ({
  readAt,
  cached: false,
  cacheTtlMs: CACHE_MS,
  window: { days: 28, start, end: '2026-11-28', prevStart: '', prevEnd: '' },
  totals: { views: 1 },
})

const FAILED = { call: 'reports.query · totals', ok: false, ms: 120, why: 'Rate Limit Exceeded' }

test('a refused metrics query keeps the last good numbers instead of blanking them', () => {
  const kept = { at: AT, value: payloadOf() }
  const answer = keptAnswer({ kept, calls: [FAILED], refused: true })
  assert.equal(answer.totals.views, 1)
  assert.equal(answer.cached, true)
  assert.equal(answer.stale, true)
  /* The refusal is visible, not hidden behind the read that worked. */
  assert.equal(answer.calls.length, 1)
  assert.equal(answer.calls[0].ok, false)
})

test('a refusal with nothing stored answers nothing, so the first read is not invented', () => {
  assert.equal(keptAnswer({ kept: null, calls: [FAILED], refused: true }), null)
  /* A stored answer that is itself empty is not "good numbers" to protect. */
  assert.equal(
    keptAnswer({ kept: { at: AT, value: { ...payloadOf(), totals: null } }, calls: [FAILED], refused: true }),
    null,
  )
})

test('a spent quota keeps the answer and names the clock, as it always did', () => {
  const kept = { at: AT, value: payloadOf() }
  const answer = keptAnswer({
    kept,
    calls: [FAILED],
    refused: true,
    quota: { why: 'Quota exceeded for quota metric' },
  })
  assert.equal(answer.quota.message, 'Quota exceeded for quota metric')
  assert.equal(answer.quota.readAt, '2026-11-30T05:00:00.000Z')
  /* The quota banner carries the sentence; the calls are not doubled up beside it. */
  assert.equal(answer.calls, undefined)
})

test('a read that answered keeps nothing — it is the answer', () => {
  const kept = { at: AT, value: payloadOf() }
  assert.equal(keptAnswer({ kept, calls: [], refused: false, quota: null }), null)
})

/* ── the catalogue's window views: a refused batch is not a quiet channel ─────
   `viewsByUpload` joins the batched `filters=video==…` answers back onto the ids they
   were asked for. Paid for once: the window views were paged with `startIndex`, Google
   refuses page two with `400 The query is not supported`, and the old code treated that
   as "the whole dimension is unreadable" — every upload `null`, every one judged `live`,
   and a channel with 810 decaying uploads showed an empty Decay panel. */

const { viewsByUpload } = require('../../electron/connectors/youtube-studio/dashboard.cjs')

test('an answered batch measures every id in it, and an absent row is a quiet window', () => {
  const ids = ['a', 'b', 'c', 'd']
  const batches = [['a', 'b'], ['c', 'd']]
  const answers = [
    [
      { video: 'a', views: 17 },
      /* `b` is missing: the filter named it, so nothing happened in the window. */
    ],
    [
      { video: 'c', views: 0 },
      { video: 'd', views: 4 },
    ],
  ]
  const views = viewsByUpload(ids, batches, answers)
  assert.deepEqual([...views.entries()], [
    ['a', 17],
    ['b', 0],
    ['c', 0],
    ['d', 4],
  ])
})

test('a refused batch is null for its own ids only, never for the ones beside it', () => {
  const ids = ['a', 'b', 'c']
  const batches = [['a', 'b'], ['c']]
  const views = viewsByUpload(ids, batches, [null, [{ video: 'c', views: 9 }]])
  assert.deepEqual([...views.entries()], [
    ['a', null],
    ['b', null],
    ['c', 9],
  ])
})

test('a non-numeric count stays null instead of becoming a zero', () => {
  const views = viewsByUpload(['a'], [['a']], [[{ video: 'a', views: 'not a number' }]])
  assert.equal(views.get('a'), null)
})
