/**
 * The shared read cache every dashboard stands on.
 *
 * This file exists because the same forty lines had been written once per connector and
 * three of the faults were the same everywhere, silently — the page simply took seconds:
 *
 *   1. **One slot thrashed.** Two callers that ask differently evicted each other, so
 *      every visit after a Refresh was a full read.
 *   2. **A moving value in the key** made the visit a person actually makes (tomorrow's)
 *      a guaranteed miss. The shared store cannot fix a caller's key, but `matches` is
 *      how a moved window is now served *stale* instead of withheld.
 *   3. **A withheld expiry** meant the page waited on the service with nothing to draw.
 *
 * No token, no disk, no listener: the two pure halves are the whole rule.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

const {
  DEFAULT_SLOTS,
  answerFrom,
  createStore,
  withEntry,
} = require('../../electron/connectors/_read-cache.cjs')

const TTL = 24 * 60 * 60_000
const AT = Date.parse('2026-11-30T05:00:00.000Z')

/** The shape a dashboard writes: the payload verbatim, carrying its own window. */
const payloadOf = (start = '2026-11-01', readAt = '2026-11-30T05:00:00.000Z') => ({
  readAt,
  cached: false,
  cacheTtlMs: TTL,
  window: { days: 28, start, end: '2026-11-28' },
  totals: { views: 1 },
})

/* ── one slot per question, not one slot in total ────────────────────── */

test('two spellings of the same question are two answers, and neither evicts the other', () => {
  let entries = {}
  entries = withEntry(entries, 'avery|first|28', payloadOf(), { now: AT })
  entries = withEntry(entries, 'avery|UCexample01|28', payloadOf(), { now: AT + 1000 })

  assert.equal(Object.keys(entries).length, 2)
  assert.ok(answerFrom(entries, 'avery|first|28', { now: AT + 2000, ttlMs: TTL }))
  assert.ok(answerFrom(entries, 'avery|UCexample01|28', { now: AT + 2000, ttlMs: TTL }))
})

test('the store keeps the most recent answers and lets the coldest go', () => {
  let entries = {}
  for (let index = 0; index < DEFAULT_SLOTS + 3; index += 1) {
    entries = withEntry(entries, `avery|channel-${index}`, payloadOf(), { now: AT + index })
  }
  assert.equal(Object.keys(entries).length, DEFAULT_SLOTS)
  assert.ok(entries[`avery|channel-${DEFAULT_SLOTS + 2}`])
  assert.equal(entries['avery|channel-0'], undefined)
})

/* ── a stored answer is painted, then re-read ────────────────────────── */

test('a fresh answer is served from the file and says so', () => {
  const entries = withEntry({}, 'k', payloadOf(), { now: AT })
  const answer = answerFrom(entries, 'k', { now: AT + 60_000, ttlMs: TTL })
  assert.equal(answer.cached, true)
  assert.equal(answer.stale, false)
  /* Served whole: its own window and `readAt` travel with it. */
  assert.equal(answer.window.start, '2026-11-01')
  assert.equal(answer.readAt, '2026-11-30T05:00:00.000Z')
  assert.equal(answer.cacheTtlMs, TTL)
})

test('an answer past its TTL is still served, marked stale instead of withheld', () => {
  const entries = withEntry({}, 'k', payloadOf(), { now: AT })
  const answer = answerFrom(entries, 'k', { now: AT + TTL + 1, ttlMs: TTL })
  assert.equal(answer.cached, true)
  /* The renderer reads this as "paint it, then read again in the background". A
     `null` here was a blocking read on the visit a person makes every day. */
  assert.equal(answer.stale, true)
})

test('an answer for a question that moved is stale, not wrong', () => {
  const entries = withEntry({}, 'k', payloadOf('2026-10-31'), { now: AT })
  const matches = (value) => value.window.start === '2026-11-01'
  const answer = answerFrom(entries, 'k', { now: AT + 60_000, ttlMs: TTL, matches })
  assert.equal(answer.stale, true)
  /* Not re-dated: the numbers are the ones that were read, with that window. */
  assert.equal(answer.window.start, '2026-10-31')
})

test('a payload that was never an answer is a miss, so the next visit repairs it', () => {
  const refused = { ...payloadOf(), totals: null }
  const entries = withEntry({}, 'k', refused, { now: AT })
  const usable = (value) => value.totals !== null
  assert.equal(answerFrom(entries, 'k', { now: AT, ttlMs: TTL, usable }), null)
})

test('nothing stored is a miss, and `force` never takes the file’s word for it', () => {
  const entries = withEntry({}, 'k', payloadOf(), { now: AT })
  assert.equal(answerFrom({}, 'k', { now: AT, ttlMs: TTL }), null)
  assert.equal(answerFrom(entries, 'other', { now: AT, ttlMs: TTL }), null)
  assert.equal(answerFrom(entries, 'k', { force: true, now: AT, ttlMs: TTL }), null)
})

/* ── the store in front of the rules ─────────────────────────────────── */

test('a memory store keeps the same rules, and drops one answer on request', () => {
  const store = createStore({ ttlMs: TTL })
  store.store('a', payloadOf(), AT)
  store.store('b', payloadOf('2026-10-31'), AT + 1)
  assert.equal(store.answer('a', { now: AT }).stale, false)
  store.drop('a')
  assert.equal(store.answer('a', { now: AT }), null)
  assert.ok(store.answer('b', { now: AT + 1 }))
  store.forget()
  assert.equal(store.answer('b', { now: AT + 1 }), null)
})
