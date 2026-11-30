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
