/**
 * Which connector a sentence is asking about — matched from the connectors' own
 * vocabulary, never from a list kept in a feature.
 *
 * A thread and a goal both need the same answer: "check the trend" is the Google
 * Trends connector, "what is decaying" is YouTube Studio. That mapping used to live
 * in whichever feature needed it (a word table inside the planner), which is how
 * two lists of the same facts come to disagree. The words belong to the connector
 * that answers them, next to the code that reads it, because that is the only place
 * where a rename is noticed:
 *
 * ```js
 * // electron/connectors/<id>/connector.cjs
 * routing: {
 *   words: ['youtube', 'channel', 'views', 'decay'],
 *   defers: ['youtube-studio'],   // optional: who wins when both match
 *   read: async ({ workspace }) => ({ rows, note, readAt, stale }),
 * }
 * ```
 *
 * Three things this module deliberately does **not** do:
 *
 * 1. **It does not guess a synonym.** A connector that does not list a word does
 *    not answer to it. That is what keeps a plan from silently reading the wrong
 *    source; the fix for a missing word is one line in the connector's folder.
 * 2. **It does not read anything.** `route()` is pure and cheap, so a caller can
 *    ask it in a prompt path that has no tools at all.
 * 3. **It does not run an agent.** A matched card is a *read*; starting a run is a
 *    person's decision (a mention), never a word match.
 *
 * `defers` is the answer to the one problem a shared vocabulary creates: `channel`,
 * `video` and `views` are claimed by more than one connector. A card that lists
 * `defers: ['youtube-studio']` yields to it when both match, and a test asserts that
 * no two cards claim the same word without one of them deferring.
 */
const registry = require('./connectors/registry.cjs')

/** A word is matched at a boundary and then as a prefix: `decay` covers `decaying`,
 *  `trend` covers `trendjacking`, and `view` never matches inside `review`. */
const ESCAPE = /[.*+?^${}()|[\]\\]/g

function patternFor(words) {
  const usable = (Array.isArray(words) ? words : [])
    .map((word) => String(word || '').trim())
    .filter(Boolean)
    /* longest first, so `trendjacking` is not read as `trend` and left half-matched */
    .sort((left, right) => right.length - left.length)
  if (!usable.length) return null
  const body = usable.map((word) => word.replace(ESCAPE, '\\$&')).join('|')
  return new RegExp(`\\b(?:${body})\\w*`, 'i')
}

/** Every connector that answers to words, in registry order, with its pattern compiled. */
function cards() {
  return registry.routing().map((card) => ({ ...card, pattern: patternFor(card.words) }))
}

/** A card's id and label only: what a caller needs to name the source it used. */
function brief({ id, label, why }) {
  return { id, label, why }
}

/**
 * The connectors one sentence asks for, in registry order.
 *
 * A deferral is resolved here rather than at the caller, so every feature that asks
 * gets the same winner: `@youtube:` and `@youtube-studio:` both claiming `channel`
 * means one of them names the other in `defers`, and the loser drops out.
 */
function route(sentence, list = cards()) {
  const text = String(sentence || '')
  if (!text.trim()) return []
  const matched = list.filter((card) => card.pattern && card.pattern.test(text))
  const ids = new Set(matched.map((card) => card.id))
  return matched
    .filter((card) => !(card.defers || []).some((other) => other !== card.id && ids.has(other)))
    .map(brief)
}

module.exports = { cards, route, patternFor }
