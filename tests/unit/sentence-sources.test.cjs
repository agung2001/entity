/**
 * A goal's words decide which reads it gets — and the words belong to the connectors.
 *
 * The planner is one harness turn over a fixed prompt. Before this, a sentence that
 * said "check the trend" or "check what is decaying" resolved nothing — the model was
 * asked for a content plan with no channel in front of it, and the honest answer
 * ("unknown") reads exactly like a plan that was researched.
 *
 * The vocabulary moved into the connectors (see `connector-router.test.cjs`); what is
 * tested here is this module's own half: the block it hands the model, the rule that
 * travels with it, and the fact that a failure arrives as a sentence.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

const sources = require('../../electron/sentence-sources.cjs')

const ids = (sentence) => sources.intents(sentence).map((one) => one.id)

test('the sentence a person writes resolves both reads, by connector id', () => {
  assert.deepEqual(
    ids('check my youtube channel, check trend do trendjacking and check decay content'),
    ['youtube-studio', 'google-trends'],
  )
})

test('a goal that asks for nothing reads nothing', () => {
  assert.deepEqual(ids('write a pricing page for the shop'), [])
  assert.deepEqual(ids(''), [])
})

test('every intent names where it matched, so a plan can cite it', () => {
  for (const intent of sources.intents('check the trend on my channel')) {
    assert.ok(intent.label, `${intent.id} has no label`)
    assert.ok(intent.why, `${intent.id} does not say why it matched`)
  }
})

test('a source that was not read says why, in the block the model reads', () => {
  const block = sources.blockFor([
    { label: 'Google Trends', rows: 0, note: 'no Google Trends feed is installed in Connectors' },
    { label: 'YouTube Studio', rows: 2, data: [{ subscribers: 2550 }], readAt: '2026-11-10T00:00:00Z' },
  ])
  assert.match(block, /Google Trends: not read — no Google Trends feed is installed/)
  assert.match(block, /YouTube Studio \(read 2026-11-10T00:00:00Z\)/)
  assert.match(block, /2550/)
  /* the rule that forbids an estimate travels with the rows, not elsewhere */
  assert.match(sources.RULE, /never estimate it/)
})

test('a credential is never what the model reads', () => {
  const block = sources.blockFor([
    { label: 'YouTube', rows: 1, data: [{ accessToken: 'secret-value', views: 1 }] },
  ])
  assert.equal(block.includes('secret-value'), false)
  assert.match(block, /\[redacted\]/)
})

test('a fresh read asks the connector to bypass cache and refuses a stored answer', async () => {
  const registry = require('../../electron/connectors/registry.cjs')
  const original = registry.routingById
  let seen = null
  registry.routingById = (id) => ({
    id,
    label: 'Lynk.id',
    read: async (args) => {
      seen = args
      return { rows: [{ revenue: 100 }], note: '', readAt: '2026-12-23T01:00:00Z', cached: true, stale: false }
    },
  })
  try {
    const answer = await sources.read({ workspace: 'ws', sentence: 'what sold this week', fresh: true })
    assert.equal(seen.force, true, 'the routing read was asked for live data')
    assert.equal(answer.sources[0].rows, 0, 'a cached answer is refused for a fresh read')
    assert.match(answer.text, /not read/i)
    assert.match(answer.text, /cached/i)
    assert.equal(answer.text.includes('100'), false)
  } finally {
    registry.routingById = original
  }
})
