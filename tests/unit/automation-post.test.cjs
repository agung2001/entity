/**
 * The post a run wrote (ENTITY-107), read by rule: `draft`, `over`, `unreadable`
 * or nothing — and every part through the publish's own `check()`.
 */
const test = require('node:test')
const assert = require('node:assert/strict')

const { parsePost, checkParts, MAX_PARTS } = require('../../electron/automation-post.cjs')
const firing = import('../../electron/automation-firing.mjs')

const page = (json, attrs = 'type="application/json" id="entity-post"') =>
  `<html><body>\n<h1>Why this post</h1>\n<p>The launch notes, read this morning.</p>\n<script ${attrs}>${json}</script>\n</body></html>`

test('a page with no block is nothing, not an error', () => {
  assert.equal(parsePost('<html><body>No post today.</body></html>'), null)
  assert.equal(parsePost(page('{"schema":1,"items":[]}', 'type="application/json" id="entity-items"')), null)
})

test('a valid block is a draft, a chain keeps its order, and the text keeps its line breaks', () => {
  const read = parsePost(page(JSON.stringify({ schema: 1, posts: [{ text: 'Launch day.\n\nRead the notes.  ' }, { text: 'Part two 🎉' }] })))
  assert.equal(read.state, 'draft')
  assert.deepEqual(read.posts.map((post) => post.text), ['Launch day.\n\nRead the notes.', 'Part two 🎉'])
})

test('a part over 500 characters is `over` with its count — never cut', () => {
  const long = 'x'.repeat(612)
  const read = parsePost(page(JSON.stringify({ schema: 1, posts: [{ text: 'fine' }, { text: long }] })))
  assert.deepEqual({ state: read.state, part: read.part, count: read.count, limit: read.limit }, { state: 'over', part: 2, count: 612, limit: 500 })
  /* code points, as a reader counts them: 500 emoji are 500 characters */
  assert.equal(parsePost(page(JSON.stringify({ schema: 1, posts: [{ text: '🎉'.repeat(500) }] }))).state, 'draft')
})

test('a block that does not parse or check is unreadable, with its line and why', () => {
  const broken = parsePost(page('{"schema":1,"posts":[{"text":"a",}]}'))
  assert.equal(broken.state, 'unreadable')
  assert.equal(broken.line, 4, 'the line of the page the parser stopped on')
  assert.match(broken.why, /JSON\.parse/)
  const cases = [
    ['{"schema":2,"posts":[{"text":"a"}]}', /schema is 2/],
    ['{"schema":1}', /no posts list/],
    ['{"schema":1,"posts":[]}', /empty/],
    ['{"schema":1,"posts":[{"text":"   "}]}', /part 1: A Thread cannot be empty/],
    ['{"schema":1,"posts":[{"body":"a"}]}', /part 1 has no text/],
    [JSON.stringify({ schema: 1, posts: Array.from({ length: MAX_PARTS + 1 }, (_, i) => ({ text: `p${i}` })) }), /at most 5/],
  ]
  for (const [json, why] of cases) {
    const read = parsePost(page(json))
    assert.equal(read.state, 'unreadable', json)
    assert.match(read.why, why, json)
  }
  assert.match(parsePost(page('{}', 'id="entity-post"')).why, /not type="application\/json"/)
})

test('a part can opt out of replying to the part before it', () => {
  const read = parsePost(
    page(
      JSON.stringify({
        schema: 1,
        posts: [
          { text: 'Part one.' },
          { text: 'Part two — a reply.', replyToPrevious: true },
          { text: 'Part three — standalone.', replyToPrevious: false },
        ],
      }),
    ),
  )
  assert.equal(read.state, 'draft')
  assert.deepEqual(
    read.posts.map((post) => [post.text, post.replyToPrevious]),
    [
      ['Part one.', false],
      ['Part two — a reply.', true],
      ['Part three — standalone.', false],
    ],
  )
  const invalid = parsePost(page(JSON.stringify({ schema: 1, posts: [{ text: 'One.' }, { text: 'Two.', replyToPrevious: 'no' }] })))
  assert.equal(invalid.state, 'unreadable')
  assert.match(invalid.why, /part 2 replyToPrevious is not true or false/)
})

test('an edit goes through check() again and names the part it refused', () => {
  assert.deepEqual(checkParts(['one ', 'two']), ['one', 'two'])
  assert.throws(() => checkParts(['ok', 'y'.repeat(501)]), /Part 2: That post is 501 characters/)
  assert.throws(() => checkParts([]), /at least one part/)
})

test('Post to Threads adds the post rule to the note, beside the artifact rule', async () => {
  const { noteFor, ARTIFACT_RULE, POST_RULE, POST_PARTS_MAX } = await firing
  assert.equal(noteFor({ output: 'post' }), `${ARTIFACT_RULE}\n\n${POST_RULE}`)
  assert.match(POST_RULE, /id="entity-post"/)
  assert.match(POST_RULE, /Do \*\*not\*\* post it yourself/)
  assert.equal(POST_PARTS_MAX, MAX_PARTS, 'the rule and the reader state one ceiling')
  /* the rule's own example is a block the reader accepts once the ellipsis is words */
  const example = /<script[\s\S]*?<\/script>/.exec(POST_RULE)[0].replace(/…/g, 'Launch day')
  assert.equal(parsePost(example).state, 'draft')
})

test('the run row says what the Outbox recorded, in one of a few words', async () => {
  const { postCell, autoSentence, AUTO_POST_CAP, TEXT_MAX } = await import('../../src/lib/outbox.js')
  const outbox = require('../../electron/automation-outbox.cjs')
  const publish = require('../../electron/connectors/threads/publish.cjs')
  assert.equal(AUTO_POST_CAP, outbox.AUTO_POST_CAP, 'the page states the cap the main process applies')
  assert.equal(TEXT_MAX, publish.TEXT_MAX)
  assert.equal(postCell(null).kind, '')
  assert.equal(postCell({ state: 'none', draft: null }).kind, '')
  assert.equal(postCell({ state: 'over', part: 2, count: 612, limit: 500 }).label, 'over · part 2 · 612/500')
  assert.equal(postCell({ state: 'unreadable', line: 12, why: 'x' }).label, 'unreadable · l.12')
  const draft = (extra) => ({ state: 'draft', draft: { state: 'waiting', parts: [{ text: 'a' }], ...extra } })
  assert.equal(postCell(draft({})).label, 'waiting for review')
  assert.equal(postCell(draft({ stale: true })).label, 'waiting for review · stale')
  assert.equal(postCell(draft({ refused: { reason: 'duplicate' } })).label, 'refused · duplicate')
  const posted = postCell(draft({ state: 'published', url: 'https://threads.example.test/@avery/post/P1' }))
  assert.deepEqual([posted.label, posted.url], ['posted', 'https://threads.example.test/@avery/post/P1'])
  const failed = postCell(draft({ state: 'failed', error: 'Threads did not answer' }))
  assert.deepEqual([failed.label, failed.retry], ['failed · Threads did not answer', true])
  assert.equal(postCell(draft({ state: 'discarded' })).label, 'discarded')
  assert.match(autoSentence('avery'), /Posts as @avery with no review.*7 days.*at most 3 automatic posts/)
})
