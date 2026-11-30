/**
 * The bytes of an artifact, remembered per *version* of the file.
 *
 * A thread paints the same screenshot every time it is opened, so re-reading it
 * through the call table on each visit is waste — the renderer keeps what it
 * read. But an agent revises a file **in place**: same id, same place on the
 * shelf, new bytes. A cache keyed on the id alone then answers a "make the
 * button blue" turn with the screenshot from the turn before. That was the bug:
 * the card and the artifact page both looked right and showed yesterday's
 * design, and asking for a change kept referring to the old file.
 *
 * So an entry is stamped with the file's own signature — `modifiedAt:size`,
 * which both the shelf listing and a read already carry. A rewritten file is a
 * different signature, therefore a miss, by construction rather than by
 * remembering to clear something. `loadArtifacts` drops entries whose signature
 * moved on, so the memory cannot accumulate stale versions either.
 *
 * Pure ESM with no Vue, no DOM and no imports, so
 * `tests/unit/artifact-read-cache.test.cjs` holds the rule instead of a
 * reviewer. Keys are opaque here; which workspace and id they hold is the
 * store's business.
 */

/** The identity of one version of a file, from a shelf row or a read result. */
export function signatureOf(item) {
  if (!item || !item.modifiedAt) return ''
  const size = Number.isFinite(item.size) ? item.size : ''
  return `${item.modifiedAt}:${size}`
}

export function createReadCache({ limit = 24 } = {}) {
  const entries = new Map()
  const cap = Number.isFinite(limit) && limit > 0 ? limit : 24

  /* Insertion order is recency of use: a hit re-inserts, so the first key is
     always the read nobody has asked for in the longest time. */
  function remember(key, entry) {
    entries.delete(key)
    entries.set(key, entry)
    while (entries.size > cap) entries.delete(entries.keys().next().value)
  }

  return {
    /**
     * `signature` is what the shelf says the file is *now*. An empty one means
     * the shelf has not been read yet, which cannot contradict the entry — and
     * asking again would be exactly the read this cache exists to avoid.
     */
    get(key, signature = '') {
      const hit = entries.get(key)
      if (!hit) return undefined
      if (signature && hit.signature && signature !== hit.signature) return undefined
      remember(key, hit)
      return hit.value
    },
    set(key, signature, value) {
      remember(key, { signature: String(signature || signatureOf(value)), value })
    },
    /** Answers whether an entry was actually there — the store counts drops. */
    drop(key) {
      return entries.delete(key)
    },
    /** Drop everything a predicate names; answers how many entries went. */
    dropWhere(test) {
      let dropped = 0
      for (const [key, entry] of [...entries]) {
        if (!test(key, entry)) continue
        entries.delete(key)
        dropped += 1
      }
      return dropped
    },
    /** Answers how many entries went, so a reset can tell a memory from a no-op. */
    clear() {
      const cleared = entries.size
      entries.clear()
      return cleared
    },
    get size() {
      return entries.size
    },
  }
}
