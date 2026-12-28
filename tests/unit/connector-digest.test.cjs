/**
 * A dashboard payload handed to a model has to stay small **and** stay honest.
 *
 * The dashboards are the richest thing in this app and they are written for a page: a
 * year of daily points, every upload in the catalogue, thumbnails, account rows. None of
 * that fits a prompt, and most of it is presentational rather than informative.
 *
 * The rule this file exists for is the one that is easy to get wrong: **a shortened list
 * must announce that it was shortened**. A model handed 8 of 979 uploads and not told so
 * writes "the channel has 8 videos" and sounds confident about it. So `truncated` travels
 * beside the data, and the second test below is the one that matters.
 *
 * The other two rules are about not leaking and not inventing: a credential never reaches
 * a prompt, an image URL becomes a placeholder, and nothing here computes a total — a
 * number the connector owns has one definition, and this is not it.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

const { digest, rowsOf, MAX_ROWS, MAX_CHARS } = require('../../electron/connector-digest.cjs')

test('a long list is cut to the row ceiling', () => {
  const payload = { videos: Array.from({ length: 979 }, (_, index) => ({ id: `v${index}`, views: index })) }
  const bounded = digest(payload)
  assert.equal(bounded.videos.length, MAX_ROWS)
})

test('a cut list says it was cut, with both counts', () => {
  const bounded = digest({ videos: Array.from({ length: 979 }, (_, index) => ({ id: `v${index}` })) })
  assert.deepEqual(bounded.truncated, ['videos 979→8'])
})

test('a payload that fits announces nothing', () => {
  const bounded = digest({ views: 81_338, subscribers: 2_550, videos: [{ id: 'a' }, { id: 'b' }] })
  assert.equal(bounded.truncated, undefined)
  assert.equal(bounded.views, 81_338)
  assert.equal(bounded.subscribers, 2_550)
})

test('a credential is never what the model reads', () => {
  const bounded = digest({
    accessToken: 'ya29.very-secret',
    refresh_token: 'nope',
    apiKey: 'k',
    password: 'hunter2',
    author: 'Avery',
  })
  for (const value of Object.values(bounded)) {
    assert.notEqual(value, 'ya29.very-secret')
    assert.notEqual(value, 'nope')
    assert.notEqual(value, 'k')
    assert.notEqual(value, 'hunter2')
  }
  assert.equal(bounded.author, 'Avery')
})

test('an image becomes a placeholder rather than a signed URL', () => {
  const bounded = digest({
    thumbnail: 'https://yt3.ggpht.com/a-900-character-signed-url',
    avatarUrl: 'https://example.test/avatar.png',
    title: 'STOP Nyomot Gambar',
  })
  assert.equal(bounded.thumbnail, '[image]')
  assert.equal(bounded.avatarUrl, '[image]')
  assert.equal(bounded.title, 'STOP Nyomot Gambar')
})

test('a long string is clipped, and says so', () => {
  const bounded = digest({ body: 'x'.repeat(5_000) })
  assert.equal(bounded.body.endsWith('…'), true)
  assert.ok(bounded.body.length <= 401)
})

test('the read shape is the one every routing card answers with', () => {
  const answer = rowsOf({ readAt: '2026-11-10T00:00:00Z', stale: true, totals: { views: 81_338 } })
  assert.equal(answer.rows.length, 1)
  assert.equal(answer.rows[0].totals.views, 81_338)
  assert.equal(answer.readAt, '2026-11-10T00:00:00Z')
  assert.equal(answer.stale, true)
  assert.equal(answer.note, '')
})

test('nothing to read is a sentence, not an empty list', () => {
  const answer = rowsOf(null)
  assert.deepEqual(answer.rows, [])
  assert.match(answer.note, /answered with nothing/)
})

test('an over-large payload is clipped and the clip is announced', () => {
  const wide = {}
  for (let index = 0; index < 400; index += 1) wide[`k${index}`] = 'v'.repeat(60)
  const answer = rowsOf(wide)
  assert.equal(answer.rows.length, 1)
  assert.match(JSON.stringify(answer.rows[0].truncated), /by size/)
})


test('an over-large structured payload stays valid JSON and names the lists it shortened', () => {
  const payload = {
    readAt: '2026-12-07T00:00:00Z',
    stale: false,
    cached: true,
    events: Array.from({ length: 200 }, (_, index) => ({
      id: `evt-${index}`,
      title: `Planning ${index}`,
      description: 'a'.repeat(400),
      location: 'b'.repeat(400),
      notes: 'c'.repeat(400),
      summary: 'd'.repeat(400),
      attendees: Array.from({ length: 12 }, (_, who) => ({
        name: `Person ${who}`,
        email: `person${who}@example.test`,
      })),
    })),
  }
  const answer = rowsOf(payload)
  assert.equal(answer.rows.length, 1)
  const row = answer.rows[0]
  const text = JSON.stringify(row)
  assert.ok(text.length <= MAX_CHARS, `row is ${text.length} chars`)
  assert.doesNotThrow(() => JSON.parse(text))
  assert.equal(typeof row, 'object')
  assert.equal(typeof row.data, 'undefined')
  assert.match(JSON.stringify(row.truncated), /the payload, by size/)
  assert.ok(row.truncated.some((note) => /→/.test(note)), 'no list count in truncated')
  assert.equal(answer.readAt, '2026-12-07T00:00:00Z')
  assert.equal(answer.cached, true)
})

test('a credential stays redacted when the payload has to be shrunk to fit', () => {
  const payload = {
    accessToken: 'ya29.secret-value',
    events: Array.from({ length: 200 }, (_, index) => ({
      id: `evt-${index}`,
      title: `Planning ${index}`,
      description: 'a'.repeat(400),
      location: 'b'.repeat(400),
      notes: 'c'.repeat(400),
      summary: 'd'.repeat(400),
    })),
  }
  const answer = rowsOf(payload)
  assert.equal(JSON.stringify(answer.rows).includes('ya29.secret-value'), false)
  assert.ok(JSON.stringify(answer.rows).length <= MAX_CHARS + 2)
})
