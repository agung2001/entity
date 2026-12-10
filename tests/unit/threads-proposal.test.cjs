/**
 * The proposal gate: how a harness gets to *ask* for a Threads post without ever
 * being able to send one.
 *
 * This is the property the whole feature exists for, so it is pinned from both ends:
 * the store refuses to be a publish path, and the source has exactly one place that
 * calls `publish.cjs` from a card. A regression here is an agent speaking to
 * somebody's audience on its own.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const proposals = require('../../electron/threads-proposals.cjs')

test.beforeEach(() => proposals.reset())

test('a proposal is recorded for its own thread, and nothing else', () => {
  const held = proposals.propose({ threadId: 't_a', workspace: 'ws', text: 'hello' })
  assert.ok(held.id)
  assert.equal(proposals.listFor('t_a').length, 1)
  assert.equal(proposals.listFor('t_b').length, 0, 'a draft leaked into another thread')
})

test('a proposal with no thread or no text is refused', () => {
  assert.throws(() => proposals.propose({ text: 'hi' }), /belongs to a thread/)
  assert.throws(() => proposals.propose({ threadId: 't_a', text: '   ' }), /needs text/)
})

test('newest first, so the card nearest the composer is the one just written', () => {
  /* This is not cosmetic: the top card is the one a person presses. Oldest-first
     posted the wrong draft during testing. */
  proposals.propose({ threadId: 't_a', text: 'first' })
  proposals.propose({ threadId: 't_a', text: 'second' })
  proposals.propose({ threadId: 't_a', text: 'third' })
  assert.deepEqual(
    proposals.listFor('t_a').map((held) => held.text),
    ['third', 'second', 'first'],
  )
})

test('a thread gets three drafts, and a fourth is refused with a sentence', () => {
  for (const word of ['one', 'two', 'three']) proposals.propose({ threadId: 't_a', text: word })
  assert.throws(() => proposals.propose({ threadId: 't_a', text: 'four' }), /already has 3 drafts/)
  /* A dismissed one frees its slot without a sweep. */
  proposals.drop('t_a', proposals.listFor('t_a')[0].id)
  assert.ok(proposals.propose({ threadId: 't_a', text: 'four' }))
})

test('take is how a card becomes a post, and it does not survive being taken twice', () => {
  const held = proposals.propose({ threadId: 't_a', text: 'once' })
  assert.equal(proposals.take('t_a', held.id)?.text, 'once')
  proposals.drop('t_a', held.id)
  assert.equal(proposals.take('t_a', held.id), null, 'a dismissed draft could still post')
})

test('a proposal in another thread cannot be taken by naming its id', () => {
  const held = proposals.propose({ threadId: 't_a', text: 'secret' })
  assert.equal(proposals.take('t_b', held.id), null)
  assert.equal(proposals.listFor('t_a').length, 1, 'the failed take removed the draft')
})

test('the proposal store never publishes', () => {
  /* The module's whole job. Comments talk about publishing — that is the point of
     the file — so the check strips them and looks at the code only. */
  const source = fs
    .readFileSync(path.join(__dirname, '..', '..', 'electron', 'threads-proposals.cjs'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
  assert.ok(!/publish\(|fetch\(|graph\.threads/i.test(source), 'the proposal store reaches the network')
})

test('`publish.cjs` is called from exactly one place in the main process', () => {
  const root = path.join(__dirname, '..', '..', 'electron')
  const hits = []
  for (const file of fs.readdirSync(root)) {
    if (!file.endsWith('.cjs')) continue
    if (/threads\/publish\.cjs/.test(fs.readFileSync(path.join(root, file), 'utf8'))) hits.push(file)
  }
  /* And the connector's own folder, which is where those verbs belong. */
  const owners = []
  const connectors = path.join(root, 'connectors')
  for (const dir of fs.readdirSync(connectors, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) {
    for (const file of fs.readdirSync(path.join(connectors, dir)).filter((f) => f.endsWith('.cjs'))) {
      if (/publish\.cjs'\)\./.test(fs.readFileSync(path.join(connectors, dir, file), 'utf8'))) {
        owners.push(`${dir}/${file}`)
      }
    }
  }
  /* The connector's own call table declares the Dashboard verbs; the chat route is
     the second. The automations' Outbox (ENTITY-107) is the one top-level door —
     a person's Publish, or the record's own auto setting — and the post reader
     beside it imports `check()` only; `automation-outbox.test.cjs` pins both.
     Anything else is another way to post. */
  assert.deepEqual(
    hits.sort(),
    ['automation-outbox.cjs', 'automation-post.cjs'],
    `a top-level module reaches a connector's publish: ${hits.join(', ')}`,
  )
  /* Exactly the connector's own call table — the only file that may reach the
     publish verbs — and nothing at the top level. */
  assert.deepEqual(owners.sort(), ['threads/connector.cjs'])
})
