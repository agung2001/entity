/**
 * One glyph from the app's shared emoji drawer — project tiles and automation
 * icons both draw from it, so both stores validate with the same rule.
 *
 * A grapheme may be several code points: a flag is two regional indicators, a
 * keycap ends in U+20E3, and a family/kiss sequence can be 15 UTF-16 units.
 * Testing only `Extended_Pictographic` silently rejected flags and keycaps and
 * reset a saved glyph to the default.
 */
const EMOJI_MAX = 16
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' })

/** The trimmed glyph when `value` is exactly one emoji, otherwise ''. */
function emojiOf(value) {
  const glyph = String(value ?? '').trim()
  if (!glyph || glyph.length > EMOJI_MAX) return ''
  if ([...graphemes.segment(glyph)].length !== 1) return ''
  return /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20E3]/u.test(glyph) ? glyph : ''
}

module.exports = { EMOJI_MAX, emojiOf }
