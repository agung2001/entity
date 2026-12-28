/**
 * The Ask rail's prompt fences must stay valid JSON even when the dashboard read is
 * larger than the prompt budget.
 *
 * Paid for once on Google Calendar (ENTITY-153): the rail `clipJson` sliced the JSON
 * string at `MAX_PAYLOAD` and appended `…(truncated)`, so the entity was handed a
 * broken document cut mid-object. The shared shrinker now trims lists/keys and
 * announces the cut in `truncated` while every fence still parses.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const { promptFor } = require('../../electron/connector-ask.cjs')

test('an over-large dashboard read reaches the Ask prompt as valid JSON', () => {
  const payload = {
    readAt: '2026-12-07T00:00:00Z',
    cached: true,
    accessToken: 'ya29.secret-value',
    events: Array.from({ length: 40 }, (_, index) => ({
      id: `evt-${index}`,
      title: `Planning ${index}`,
      description: 'x'.repeat(800),
      attendees: Array.from({ length: 8 }, (_, who) => ({
        name: `Person ${who}`,
        email: `person${who}@example.test`,
      })),
    })),
  }
  const prompt = promptFor({
    workspace: 'ws',
    entity: 'Avery',
    scope: 'dashboard',
    connector: { label: 'Google Calendar' },
    facts: { totals: { events: 40 } },
    payload,
    history: [],
    message: 'list my events',
  })
  const blocks = [...prompt.matchAll(/```json\n([\s\S]*?)\n```/g)].map((match) => match[1])
  assert.ok(blocks.length >= 3, 'expected connector, facts and read fences')
  for (const block of blocks) {
    assert.ok(block.length <= 24_000, `fence is ${block.length} chars`)
    assert.doesNotThrow(() => JSON.parse(block), 'a fence is not valid JSON')
  }
  const read = blocks[blocks.length - 1]
  assert.match(read, /"events"/, 'the read fence is missing')
  assert.match(read, /"truncated"/)
  assert.match(read, /the payload, by size/)
  assert.equal(prompt.includes('ya29.secret-value'), false, 'a credential reached the prompt')
  assert.equal(prompt.includes('…(truncated)'), false, 'the payload was still sliced as text')
})
