/**
 * The stored answer every dashboard reads from: a **map of answers** keyed by the
 * question, served with `stale` instead of a hard expiry.
 *
 * This file exists because the same forty lines had been written once per connector,
 * and most of them had the same three faults:
 *
 *   1. **One slot.** Two callers that ask differently — the pane before its roster
 *      lands (`…|first|…`) and Refresh with the id it just learned — evicted each
 *      other, so every visit after a Refresh was a full read. `slots` keeps them.
 *   2. **A moving value in the key.** A key built on `window.start` or the day rolls
 *      over, so the visit a person actually makes (tomorrow's) was guaranteed a read.
 *      The payload carries its own window; the page prints *that*.
 *   3. **A withheld expiry.** An expired answer was a miss, so the page waited on the
 *      service with nothing to draw. It is now painted with `stale: true`, and the
 *      renderer re-reads once in the background.
 *
 * Two rules a caller cannot opt out of, because they are the ones that were wrong:
 * a stored payload is served **whole** (its `readAt` and its window travel with it, so
 * a heading can never describe a month its numbers did not), and `force` — the Refresh
 * button — never takes the file's word for it.
 *
 * The pure half (`withEntry`, `answerFrom`) is exported on its own: each rule is a
 * unit test with no disk, no token and no listener. `DESIGN.md`, "A stored answer is
 * painted before the service is asked".
 */
const fs = require('node:fs')
const path = require('node:path')

/** Six covers the two spellings a page asks with plus the chips a person flips
 *  between, without holding a megabyte of stale payloads. */
const DEFAULT_SLOTS = 6

/* ── the two pure rules ───────────────────────────────────────────── */

/** The store with one answer added, keeping the `slots` most recent. */
function withEntry(entries, key, value, { now = Date.now(), slots = DEFAULT_SLOTS } = {}) {
  const next = { ...(entries || {}), [String(key)]: { at: now, value } }
  const kept = Object.entries(next)
    .sort((left, right) => right[1].at - left[1].at)
    .slice(0, Math.max(1, Number(slots) || DEFAULT_SLOTS))
  return Object.fromEntries(kept)
}

/**
 * The answer this key already has, or `null` when the read has to happen.
 *
 * `matches` is the connector's own "the question is the same one" — a window that has
 * since rolled over. A payload that no longer matches is still **served**, marked
 * `stale`, because the alternative is a blank page over an answer that is merely one
 * day out. `usable` is the opposite kind of test: a stored payload that was never an
 * answer (a refused read, saved by a build that did not know the difference) is a miss,
 * so the next visit repairs it instead of painting six dashes forever.
 */
function answerFrom(
  entries,
  key,
  { force = false, now = Date.now(), ttlMs = 0, matches = null, usable = null } = {},
) {
  if (force) return null
  const entry = entries?.[String(key)]
  if (!entry?.value) return null
  if (typeof usable === 'function' && !usable(entry.value)) return null
  const ttl = Math.max(0, Number(ttlMs) || 0)
  const expired = ttl > 0 && now - Number(entry.at) >= ttl
  const moved = typeof matches === 'function' && !matches(entry.value)
  return { ...entry.value, cached: true, stale: expired || moved, cacheTtlMs: ttl }
}

/* ── the store itself ─────────────────────────────────────────────── */

/**
 * One store for one connector.
 *
 * `file` names where it lives; without one the same rules run over an in-memory map,
 * which is what YouTrack, Clockify and Threads need (their answers are a board and a
 * window, not a month of somebody's channel). `schema` is bumped when a payload grows:
 * an older file is a miss, never a crash.
 */
function createStore({ file = '', schema = 1, ttlMs = 0, slots = DEFAULT_SLOTS } = {}) {
  let held = {}
  const read = () => {
    if (!file) return held
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (raw?.schema !== schema || !raw?.entries || typeof raw.entries !== 'object') return {}
      const entries = {}
      for (const [key, entry] of Object.entries(raw.entries)) {
        if (!entry || !Number.isFinite(entry.at) || !entry.value) continue
        entries[key] = { at: entry.at, value: entry.value }
      }
      return entries
    } catch {
      return {}
    }
  }
  const write = (entries) => {
    if (!file) {
      held = entries
      return
    }
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const staged = `${file}.${process.pid}.tmp`
      fs.writeFileSync(staged, `${JSON.stringify({ schema, entries }, null, 2)}\n`, 'utf8')
      fs.renameSync(staged, file)
    } catch {
      /* read-only home, a full disk: the next visit asks again instead of failing. */
    }
  }
  return {
    file,
    ttlMs,
    slots,
    entries: read,
    /** The most recent answer whichever question it answered — what a card that only
     *  *reports* on the last read (a roster, a lane count) needs to print. */
    latest() {
      const all = Object.values(read())
      if (!all.length) return null
      return all.sort((left, right) => right.at - left.at)[0].value || null
    },
    /** The stored answer for `key`, or `null`. Same options as `answerFrom`. */
    answer: (key, options = {}) => answerFrom(read(), key, { ttlMs, ...options }),
    /** Keep one answer, pruning the coldest. */
    store: (key, value, now = Date.now()) =>
      write(withEntry(read(), key, value, { now, slots })),
    /** Forget one answer — a refused read must not leave the old one standing. */
    drop(key) {
      const next = { ...read() }
      delete next[String(key)]
      write(next)
    },
    /** Forget everything (a sign-in moved, a folder was replaced). */
    forget() {
      held = {}
      if (!file) return
      try {
        fs.rmSync(file, { force: true })
      } catch {
        /* nothing to remove */
      }
    },
  }
}

module.exports = { DEFAULT_SLOTS, answerFrom, createStore, withEntry }
