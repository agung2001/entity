const test = require('node:test')
const assert = require('node:assert/strict')

const load = () => import('../../src/data/emoji.js')

test('the emoji drawer carries the standard Unicode set, including the crown', async () => {
  const { EMOJI_GROUPS, EMOJI_COUNT, EMOJI_SET_VERSION } = await load()
  const items = EMOJI_GROUPS.flatMap((group) => group.items)
  assert.equal(items.length, EMOJI_COUNT, 'the exported count matches the groups')
  assert.ok(items.length > 3000, 'the whole fully-qualified set, not a shortlist')
  assert.match(EMOJI_SET_VERSION, /^\d+\.\d+$/)
  for (const group of EMOJI_GROUPS) {
    assert.ok(group.id && group.label && group.items.length, `group ${group.id} is populated`)
  }
  const glyphs = new Set(items.map((item) => item.glyph))
  assert.equal(glyphs.size, items.length, 'no glyph appears twice')
  assert.ok(glyphs.has('👑'), 'the crown is present')
  assert.ok(glyphs.has('😄') && glyphs.has('😎') && glyphs.has('🧠') && glyphs.has('😴') && glyphs.has('🤩'),
    'every built-in quick mood is in the library')
})

test('the crown can be found by searching crown', async () => {
  const { EMOJI_GROUPS } = await load()
  const q = 'crown'
  const matches = EMOJI_GROUPS.flatMap((group) => group.items)
    .filter((emoji) => emoji.glyph === q || `${emoji.name} ${emoji.keywords}`.toLowerCase().includes(q))
  assert.ok(matches.some((item) => item.glyph === '👑'), 'the crown itself is in the results')
})
