/**
 * Publishing a Thread.
 *
 * The connector was read-only and this is the write that reverses that, so the test
 * pins the three things that make a write safe to ship here:
 *
 *   1. **A draft is refused before a request** — empty, and over Meta's 500.
 *   2. **It is two calls, in order, and the second is the only one that posts.** A
 *      container that is created and not published is a draft on Meta's side; getting
 *      the order wrong is how one press becomes two posts.
 *   3. **The URL is not built from the id.** Meta answered `id: 1813984…` for a post
 *      living at `/post/DgoFNsvEoi8`, so a URL assembled from the id is a 404 and the
 *      permalink only exists on a read.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-threads-publish-'))
process.env.ENTITY_HOME = HOME

const secrets = require('../../electron/oauth-secrets.cjs')
const publish = require('../../electron/connectors/threads/publish.cjs')

test.after(() => fs.rmSync(HOME, { recursive: true, force: true }))

const ACCOUNT = 'avery'
const TOKEN = 'THAAALongLivedTokenThatIsNotRefused'

function seed() {
  secrets.putToken({
    connector: 'threads',
    localpart: ACCOUNT,
    provider: 'threads',
    accessToken: TOKEN,
    refreshToken: TOKEN,
    /* Nowhere near its deadline: `accessTokenFor` hands this straight back, which is
       what makes the request list in these tests deterministic. */
    expiresAt: Date.now() + 60 * 24 * 60 * 60_000,
    scopes: [],
  })
}

/** Records every request, and answers Meta's two-step flow. */
function stubGraph({ permalink = 'https://www.threads.com/@avery/post/DgoFNsvEoi8', failPublish = false } = {}) {
  const calls = []
  const answer = (ok, status, body) => ({
    ok,
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  })
  globalThis.fetch = async (url, options = {}) => {
    const at = new URL(String(url))
    const body = new URLSearchParams(String(options.body || ''))
    calls.push({ path: at.pathname, method: options.method || 'GET', body })
    if (at.pathname.endsWith('/threads_publish')) {
      if (failPublish) return answer(true, 200, {}) // no id: a silent publish failure
      return answer(true, 200, { id: '18139842853655754' })
    }
    if (at.pathname.endsWith('/threads')) {
      return answer(true, 200, { id: '17900000000000099' })
    }
    if (at.pathname.includes('18139842853655754') || at.pathname.endsWith('/18139842853655754')) {
      return answer(true, 200, { id: '18139842853655754', permalink })
    }
    return answer(false, 404, {})
  }
  return calls
}

test('an empty draft is refused before any request', async () => {
  assert.throws(() => publish.check({ text: '   ' }), (problem) => problem.code === 'threads-empty')
  seed()
  const calls = stubGraph()
  await assert.rejects(publish.publish({ account: ACCOUNT, text: '   ' }), (p) => p.code === 'threads-empty')
  assert.equal(calls.length, 0, 'an empty draft reached the network')
})

test('a draft over 500 is refused, and the sentence names the number to cut', () => {
  assert.throws(
    () => publish.check({ text: 'x'.repeat(501) }),
    (problem) => problem.code === 'threads-too-long' && /Cut 1/.test(problem.message),
  )
  assert.equal(publish.check({ text: 'x'.repeat(500) }).length, 500, 'exactly 500 is allowed')
})

test('it creates a container, then publishes it — in that order', async () => {
  seed()
  const calls = stubGraph()
  const result = await publish.publish({ account: ACCOUNT, text: 'hello from Entity' })

  const paths = calls.map((call) => call.path)
  const create = paths.findIndex((p) => p.endsWith('/threads'))
  const go = paths.findIndex((p) => p.endsWith('/threads_publish'))
  assert.ok(create >= 0 && go >= 0, 'the two-step flow is not there')
  assert.ok(create < go, 'publish ran before the container existed')

  /* The second call carries the *container's* id, not the post's: publishing the wrong
     one is how a draft nobody can see is left behind. */
  const make = calls[create]
  const ship = calls[go]
  assert.equal(make.method, 'POST')
  assert.equal(make.body.get('media_type'), 'TEXT')
  assert.equal(make.body.get('text'), 'hello from Entity')
  assert.equal(ship.body.get('creation_id'), '17900000000000099')

  assert.equal(result.id, '18139842853655754')
  assert.equal(result.text, 'hello from Entity')
})

test('the URL is the permalink Meta reports, never one built from the id', async () => {
  seed()
  stubGraph()
  const result = await publish.publish({ account: ACCOUNT, text: 'a post' })
  assert.equal(result.url, 'https://www.threads.com/@avery/post/DgoFNsvEoi8')
  assert.ok(!result.url.includes(result.id), 'the URL was assembled from the numeric id')
})

test('a publish with no id is an error that carries the container id', async () => {
  /* The dangerous case: the container exists on Meta's side, so a retry that does not
     know it would create a second draft — and a second draft is a second post. */
  seed()
  stubGraph({ failPublish: true })
  await assert.rejects(publish.publish({ account: ACCOUNT, text: 'a post' }), (problem) => {
    assert.equal(problem.code, 'threads-upstream')
    assert.equal(problem.creationId, '17900000000000099')
    return true
  })
})

test('a reply names the parent post on the container', async () => {
  seed()
  const calls = stubGraph()
  await publish.publish({ account: ACCOUNT, text: 'replying', replyTo: '18111250988308943' })
  const make = calls.find((call) => call.path.endsWith('/threads'))
  assert.equal(make.body.get('reply_to_id'), '18111250988308943')
})

test('a replyTo that is not a post id is refused before a request', async () => {
  seed()
  const calls = stubGraph()
  await assert.rejects(
    publish.publish({ account: ACCOUNT, text: 'hi', replyTo: 'not-an-id' }),
    (problem) => problem.code === 'threads-no-post',
  )
  assert.equal(calls.length, 0)
})

test('an account that is not named is refused before a request', async () => {
  const calls = stubGraph()
  await assert.rejects(publish.publish({ account: '', text: 'hi' }), (p) => p.code === 'threads-no-account')
  assert.equal(calls.length, 0)
})

test('a hint inside the composer is text, not the app\'s `.hint` pill', () => {
  /* `surfaces.css` owns `.hint` as a pill *control* (the harness picker), so a field's
     hint inherits a border and a background — it drew as a second empty input above
     the buttons. `goals.css` documents the same collision and resets it locally; this
     is the same guard for the composer, because a new surface reintroduced it once
     already and only a screenshot caught it. */
  const css = fs.readFileSync(
    path.join(__dirname, '..', '..', 'src', 'styles', 'connector-page.css'),
    'utf8',
  )
  const rule = /\.threads-compose \.hint\s*\{([^}]*)\}/.exec(css)
  assert.ok(rule, 'the composer does not reset the `.hint` pill')
  assert.match(rule[1], /border:\s*0/, 'the hint still draws the pill border')
  assert.match(rule[1], /background:\s*none/, 'the hint still draws the pill background')
})

/* ── the confirm gate ────────────────────────────────────────────────────
   These read the renderer's source rather than a browser, because the property is
   structural: **one** function sends, it is called from **one** place, and that place
   is behind a step the person had to walk into. A refactor that wires `sendPost` back
   to the draft's button is the regression a pixel test would not catch. */
const SRC = path.join(__dirname, '..', '..', 'src')
const dialog = fs.readFileSync(path.join(SRC, 'components', 'ThreadsComposeDialog.vue'), 'utf8')
const store = fs.readFileSync(path.join(SRC, 'connectors', 'threads', 'useThreads.js'), 'utf8')

test('the draft step cannot post: its verb is Next, not Post', () => {
  /* The footer's drafting branch, between its opening tag and `</template>`. */
  const draftFoot = /<template v-else>\s*<button class="btn" type="button" @click="closeComposer\(\)">Cancel<\/button>\s*<button[^>]*@click="next">Next<\/button>/
  assert.match(dialog, draftFoot, 'the drafting footer no longer ends in `Next`')
  assert.ok(
    !/v-else[\s\S]{0,400}?click="(confirm|sendPost)\(\)"[^>]*>\s*Post\s*</.test(dialog),
    'a `Post` in the drafting step sends without a confirmation',
  )
})

test('`sendPost` is called from exactly one place, and that place is the confirm step', () => {
  const calls = [...dialog.matchAll(/sendPost\s*\(/g)].length
  assert.equal(calls, 1, `sendPost is referenced ${calls} times in the dialog`)
  /* The one call sits inside `confirm()`, which only the confirm step's button
     reaches — and only that button says `Post`. */
  assert.match(dialog, /async function confirm\(\)[\s\S]{0,200}?await sendPost\(\)/)
  assert.match(dialog, /step === 'confirm'[\s\S]{0,1200}?@click="confirm"/)
})

test('the confirm step has no editable field', () => {
  /* "a form in a dialog is not a confirmation": if the confirm branch carried a
     textarea it would be the same form twice. */
  const confirmBody = dialog.slice(dialog.indexOf("step === 'confirm'\""), dialog.indexOf('v-else class="mo-body"'))
  assert.ok(confirmBody.length > 100, 'the confirm branch was not found')
  assert.ok(!/<textarea/.test(confirmBody), 'the confirm step edits the post')
})

test('the confirm step reads the facts back, including the words themselves', () => {
  for (const fact of ['Account', 'Kind', 'Length', 'threads-compose-quote']) {
    assert.ok(dialog.includes(fact), `the confirmation does not show ${fact}`)
  }
})

test('the draft survives a step back, and a refusal returns to it', async () => {
  assert.match(store, /export function backToDraft\(\)[\s\S]{0,120}?composer\.step = 'draft'/)
  /* `confirm()` puts the person back on the draft when the post was refused, so the
     error lands where the text they need to fix still is. */
  assert.match(dialog, /if \(!ok\) composer\.step = 'draft'/)
})

test('focus starts on the safe control in the confirm step, never on the verb', () => {
  assert.match(dialog, /draftButton\.value\?\.focus\(\)/, 'the confirm step does not focus `Back to draft`')
  assert.ok(
    !/confirmButton\.value\?\.focus\(\)/.test(dialog),
    'the confirm step puts focus on Post, which makes Enter send by accident',
  )
})

/* ── the body is the person's typography ─────────────────────────────────
   A Thread went out as one paragraph because `check()` funnelled the text through
   `api.cjs`'s `text()`, whose job is to collapse whitespace for a *row label*. A
   label is a summary; a post is what somebody typed, blank lines included. */
const LONG = [
  '🫠 Gue minta Entity nulis post peluncuran. Hasilnya ya post ini 😅',
  'Narsis? Iya 🪞 Tapi memang itu produknya 🤷‍♂️',
  '',
  '🤖 Asisten AI = file .md',
  '💻 Percakapan = proses asli di laptop gue',
  '💸 Biaya = yang dilaporkan harness, bukan tebakan gue',
  '',
  '🏠 Lokal dulu, bukan cloud dulu ❌☁️',
  '👉 github.com/agung2001/entity',
].join('\n')

test('a multi-line post keeps its newlines and its blank lines', () => {
  assert.equal(publish.check({ text: LONG }), LONG, 'the body was reflowed')
  const kept = publish.check({ text: LONG })
  assert.equal((kept.match(/\n/g) || []).length, 8, 'a newline was collapsed')
  assert.equal((kept.match(/\n\n/g) || []).length, 2, 'a blank line was collapsed')
})

test('the text POSTed to Meta is the text that was written', async () => {
  seed()
  const calls = stubGraph()
  await publish.publish({ account: ACCOUNT, text: LONG })
  const container = calls.find((call) => call.path.endsWith('/threads'))
  assert.equal(container.body.get('text'), LONG)
})

test('CRLF and trailing spaces are normalised, and nothing a reader sees is lost', () => {
  assert.equal(publish.check({ text: 'one\r\ntwo  \r\nthree\n' }), 'one\ntwo\nthree')
})

test('an over-long post is refused, never sliced mid-emoji', () => {
  /* The old path counted `.length` — UTF-16 units — so a post of emoji hit the limit
     at about half its real length, and the other path sliced at 500 and cut one in
     half. Neither is a post anybody agreed to. */
  assert.throws(
    () => publish.check({ text: `${'x'.repeat(500)}🚀` }),
    (problem) => problem.code === 'threads-too-long' && /501 characters/.test(problem.message),
  )
  /* 500 code points of emoji is exactly the limit, even though `.length` says 1000. */
  assert.equal(publish.check({ text: '🚀'.repeat(500) }).length, 1000)
})
