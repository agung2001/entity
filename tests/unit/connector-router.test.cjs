/**
 * The words that reach a connector are the connector's own.
 *
 * The planner runs one harness turn with no tools, so a source has to be resolved
 * before the prompt is built. That resolution used to carry its own word table inside
 * the feature — a second list of facts the connectors already knew, which is exactly
 * how two lists come to disagree.
 *
 * What is tested here:
 *
 *  1. **The words a person writes hit** — Indonesian and English, a whole sentence
 *     rather than a mention, because this is what a person types.
 *  2. **A connector that declares nothing is not reachable** — matching is a claim,
 *     not a guess, so a sentence about a pricing page reads nothing.
 *  3. **`defers` settles the sibling** — `channel` belongs to two connectors and only
 *     one of them may answer.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

const router = require('../../electron/connector-router.cjs')
const registry = require('../../electron/connectors/registry.cjs')

const ids = (sentence) => router.route(sentence).map((card) => card.id)

test('a person’s own sentence resolves the sources it names', () => {
  assert.deepEqual(
    ids('check my youtube channel, check trend do trendjacking and check decay content'),
    ['youtube-studio', 'google-trends'],
  )
  assert.deepEqual(
    ids('I want to create content plan for my youtube channel SCOPE, let us do trendjacking with google trend'),
    ['youtube-studio', 'google-trends'],
  )
})

test('Indonesian is not a second thought', () => {
  assert.deepEqual(ids('cek tren terus konten mana yang turun viewsnya'), ['youtube-studio', 'google-trends'])
  assert.deepEqual(ids('which uploads are decaying'), ['youtube-studio'])
})

test('a claim, not a guess: an unrelated sentence reads nothing', () => {
  assert.deepEqual(ids('write a pricing page for the shop'), [])
  assert.deepEqual(ids(''), [])
  assert.deepEqual(ids('research competitors'), [])
  /* "thread" is this app's own word for a conversation, so the Threads connector must
     not open on it — a word that hijacks an existing concept is worse than no word. */
  assert.deepEqual(ids('review this thread'), [])
})

test('every connector that ships a card answers to a sentence a person would write', () => {
  const cases = [
    ['how many hours did we track this week', ['clockify']],
    ['what is on my calendar tomorrow', ['google-calendar']],
    ['how are my habits today', ['habitify']],
    ['how did I sleep last night', ['fitbit']],
    ['did the pull requests merge', ['github']],
    ['what tickets are open in the sprint', ['youtrack']],
    ['what sold this week', ['lynk']],
    ['which machines are on the vpn', ['tailscale']],
    ['show me the repos on this machine', ['orca']],
    ['check my youtube channel and the trend', ['youtube-studio', 'google-trends']],
  ]
  for (const [sentence, want] of cases) {
    assert.deepEqual(ids(sentence), want, sentence)
  }
})

test('a word matches as a prefix, never inside another word', () => {
  const trends = router.patternFor(['trend'])
  assert.match('trendjacking', trends)
  assert.match('trending now', trends)
  const views = router.patternFor(['view'])
  assert.match('the views dropped', views)
  /* `review` must not open the YouTube connector */
  assert.equal(views.test('a review of the pricing page'), false)
})

test('a sibling that defers yields when both match', () => {
  const cards = [
    { id: 'youtube-studio', label: 'YouTube Studio', words: ['channel'], defers: [] },
    { id: 'youtube', label: 'YouTube', words: ['channel', 'search'], defers: ['youtube-studio'] },
  ].map((card) => ({ ...card, pattern: router.patternFor(card.words) }))
  assert.deepEqual(router.route('my channel', cards).map((card) => card.id), ['youtube-studio'])
  /* the loser still answers when the winner is not in the sentence */
  assert.deepEqual(router.route('search my channel', cards).map((card) => card.id), ['youtube-studio'])
  assert.deepEqual(router.route('search only', [
    { ...cards[0], pattern: router.patternFor(['channel']) },
    { ...cards[1], pattern: router.patternFor(['search']) },
  ]).map((card) => card.id), ['youtube'])
})

test('every card on the registry can actually read, and says why it matched', () => {
  const cards = registry.routing()
  assert.ok(cards.length, 'no connector declares a routing card')
  for (const card of cards) {
    assert.equal(typeof card.read, 'function', `${card.id} has no read`)
    assert.ok(card.words.length, `${card.id} declares no words`)
    assert.ok(card.label, `${card.id} has no label`)
    assert.ok(card.why, `${card.id} does not say why a sentence matches it`)
  }
})

test('no two cards claim the same word without one of them deferring', () => {
  const cards = registry.routing()
  const claims = new Map()
  for (const card of cards) {
    for (const word of card.words) {
      const others = (claims.get(word) || []).filter((other) => other !== card.id)
      for (const other of others) {
        const settled =
          (cards.find((entry) => entry.id === card.id)?.defers || []).includes(other) ||
          (cards.find((entry) => entry.id === other)?.defers || []).includes(card.id)
        assert.ok(settled, `"${word}" is claimed by ${card.id} and ${other}, and neither defers`)
      }
      claims.set(word, [...(claims.get(word) || []), card.id])
    }
  }
})

test('the sentences the page documents are the ones the router answers', () => {
  /* Documentation that promises a sentence the matcher drops is worse than no
     documentation: the connector's page would show an example that does not work, and
     nobody would know which of the two is wrong. So every sample is run through the
     router, and it has to come back to its own card. */
  const cards = registry.routing()
  let counted = 0
  for (const card of cards) {
    assert.ok(card.samples.length >= 2, `${card.id} documents no sample sentence`)
    for (const sample of card.samples) {
      counted += 1
      const hit = router.route(sample).map((match) => match.id)
      assert.ok(hit.includes(card.id), `${card.id}: "${sample}" does not route here (${hit.join(', ') || 'nothing'})`)
    }
  }
  assert.ok(counted >= cards.length * 2, 'not every card documents two samples')
})

test('the catalog hands the page the vocabulary and the samples', () => {
  /* The connector page renders `work.routing`; it is derived in
     `connector-catalog.workOf` from the same descriptor the matcher reads. */
  const catalog = require('../../electron/connector-catalog.cjs')
  const card = registry.routing().find((entry) => entry.id === 'google-trends')
  const work = catalog.workOf('google-trends')
  assert.ok(work?.routing, 'no routing block on the catalog row')
  assert.deepEqual(work.routing.words, card.words)
  assert.deepEqual(work.routing.samples, card.samples)
  /* a connector with no mention has no `work` block at all, and still documents itself */
  assert.equal(work.mention, undefined)
})
