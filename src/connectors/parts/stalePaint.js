/**
 * The renderer half of **"a stored answer is painted, then re-read"**.
 *
 * The main process serves the answer it already has, marked `cached` and — past its
 * TTL, or read for a window that has since moved — `stale`. Painting it is the whole
 * point: the alternative is the pane sitting on a skeleton while the service is asked
 * five questions, which is what every dashboard in this app used to do on the visit a
 * person makes most often.
 *
 * This file exists so the second half is written once instead of eight times. It does
 * exactly two things: it records the flag on the connector's own store, and it answers
 * whether the caller should read once more. The caller does the reading, because only
 * it knows the arguments — and it must fire **outside** its `finally`, or the
 * background call's own `reading` flag is cleared by the one that started it.
 *
 * One read, one refresh: what the background read returns is a real read and is never
 * stale, so this cannot loop.
 */
export function paintedStale(store, answer, { force = false, blocked = false } = {}) {
  store.stale = answer?.stale === true
  /* `blocked` is a payload carrying its own "do not ask again" notice — a spent
     quota, a rate limit with a reset time. Reading again would spend the same wait
     for the same answer. */
  return store.stale && !force && !blocked
}
