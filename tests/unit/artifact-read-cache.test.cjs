/**
 * A file a turn revises in place is a *different file* to the read cache.
 *
 * The bug this pins, seen in a real thread: a card under "make the button blue"
 * showed the screenshot from the turn before — and the artifact page, opened
 * from that card, showed it too. The id was the same, so the renderer's read
 * cache answered with the bytes it had. A cache keyed on the id alone cannot
 * tell a revision from a repeat.
 *
 * So the key stays the id and the *version* is compared: `modifiedAt:size`,
 * which the shelf listing and a read both already carry. These tests hold that
 * rule because it is the reason the cache exists — not an optimisation detail
 * someone may simplify back into the bug.
 */
const assert = require('node:assert/strict')
const test = require('node:test')

const load = () => import('../../src/lib/artifact-read-cache.js')

const row = (modifiedAt, size) => ({ id: 'shots/page.png', modifiedAt, size })

test('a version is the file it came from, not its name', async () => {
  const { signatureOf } = await load()
  const before = signatureOf(row('2026-11-22T09:00:00.000Z', 1200))
  const after = signatureOf(row('2026-11-22T09:04:00.000Z', 1400))
  assert.notEqual(before, after, 'a later write is a different version')
  /* a rewrite that keeps its length is still a rewrite */
  assert.notEqual(signatureOf(row('2026-11-22T09:04:00.000Z', 1200)), before)
  /* and a row with no clock cannot claim to be any version */
  assert.equal(signatureOf({ size: 1200 }), '')
  assert.equal(signatureOf(null), '')
})

test('the same version is served from memory', async () => {
  const { createReadCache } = await load()
  const reads = createReadCache()
  const version = 'v1:12'
  reads.set('ws:shots/page.png', version, { dataUrl: 'old' })
  assert.deepEqual(reads.get('ws:shots/page.png', version), { dataUrl: 'old' })
})

test('a revised file is a miss, not yesterday’s bytes', async () => {
  const { createReadCache } = await load()
  const reads = createReadCache()
  reads.set('ws:shots/page.png', 'v1:12', { dataUrl: 'old' })
  assert.equal(reads.get('ws:shots/page.png', 'v2:14'), undefined)
})

test('a shelf that has not been read yet cannot contradict what was painted', async () => {
  const { createReadCache } = await load()
  const reads = createReadCache()
  reads.set('ws:shots/page.png', 'v1:12', { dataUrl: 'old' })
  /* an empty signature is "unknown", not "changed": the next read would be the
     waste this cache exists to avoid */
  assert.deepEqual(reads.get('ws:shots/page.png', ''), { dataUrl: 'old' })
  assert.deepEqual(reads.get('ws:shots/page.png'), { dataUrl: 'old' })
})

test('a rewritten file is remembered once, at its new version', async () => {
  const { createReadCache } = await load()
  const reads = createReadCache()
  reads.set('ws:shots/page.png', 'v1:12', { dataUrl: 'old' })
  reads.set('ws:shots/page.png', 'v2:14', { dataUrl: 'new' })
  assert.deepEqual(reads.get('ws:shots/page.png', 'v2:14'), { dataUrl: 'new' })
  assert.equal(reads.size, 1, 'one id keeps one entry')
})

test('the oldest read leaves when the cache is full', async () => {
  const { createReadCache } = await load()
  const reads = createReadCache({ limit: 2 })
  reads.set('a', 'v:1', 1)
  reads.set('b', 'v:1', 2)
  /* using `a` makes it recent again, so `b` is the one to go */
  reads.get('a', 'v:1')
  reads.set('c', 'v:1', 3)
  assert.equal(reads.get('b', 'v:1'), undefined)
  assert.equal(reads.get('a', 'v:1'), 1)
  assert.equal(reads.get('c', 'v:1'), 3)
})

test('a workspace and a stale version can both be dropped by name', async () => {
  const { createReadCache } = await load()
  const reads = createReadCache()
  reads.set('ws-one:a', 'v1:1', 'a1')
  reads.set('ws-one:b', 'v1:1', 'b1')
  reads.set('ws-two:a', 'v1:1', 'a2')

  /* what the shelf says the files are now: `b` moved on, `a` did not */
  const current = new Map([
    ['a', 'v1:1'],
    ['b', 'v2:2'],
  ])
  const dropped = reads.dropWhere((key, entry) => {
    const now = current.get(key.split(':').pop())
    return Boolean(now) && now !== entry.signature
  })
  assert.equal(dropped, 1)
  assert.equal(reads.get('ws-one:b', 'v2:2'), undefined)
  assert.equal(reads.get('ws-one:a', 'v1:1'), 'a1')

  reads.dropWhere((key) => key.startsWith('ws-one:'))
  assert.equal(reads.get('ws-one:a', 'v1:1'), undefined)
  assert.equal(reads.get('ws-two:a', 'v1:1'), 'a2', 'another workspace is untouched')
})
