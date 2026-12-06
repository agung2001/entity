/**
 * A refused Threads token: the three things that used to go wrong together.
 *
 * The token is the whole credential on this connector, and it is **pasted** rather
 * than consented, so the most ordinary repair is a second paste. Three separate bugs
 * followed from that, and each one is pinned below:
 *
 *   1. The cache held the superseded token for fifty minutes, so the tab kept
 *      answering `OAuthException` after a paste that had already worked. `forgetToken`
 *      was written for exactly this and nothing called it.
 *   2. The connector row stayed `connected` forever, so the card never said *which*
 *      account was broken.
 *   3. The tab put its account chips inside the success branch, so the one account
 *      that refused was also the state where the picker disappeared.
 *
 * `markRow` writes `~/.entity/oauth-accounts.json`, so this file runs in its own
 * ENTITY_HOME — the same rule every store under `electron/` follows.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

/* `oauth-accounts.cjs` resolves ENTITY_HOME at load, so this must be set before the
   first require of it, and nothing may pull it in earlier in this file. */
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-threads-refresh-'))
process.env.ENTITY_HOME = HOME

const oauthAccounts = require('../../electron/oauth-accounts.cjs')
const secrets = require('../../electron/oauth-secrets.cjs')
const shared = require('../../electron/connectors/_shared.cjs')
const dashboard = require('../../electron/connectors/threads/dashboard.cjs')

test.after(() => fs.rmSync(HOME, { recursive: true, force: true }))

const ACCOUNT = 'avery'
const DEAD = 'THAADeadTokenEveryReadIsRefusedWith190'
const REPASTED = 'THAARepastedTokenTheStoreNowHolds'

/** One connected row and one long-lived token, as a paste leaves them. */
function seed({ status = 'connected' } = {}) {
  fs.writeFileSync(
    path.join(HOME, 'oauth-accounts.json'),
    `${JSON.stringify({
      schema: 1,
      accounts: {
        threads: [{ email: `${ACCOUNT}@threads`, localpart: ACCOUNT, scopes: [], missing: [], status }],
      },
    })}\n`,
  )
  rePaste(DEAD, { expiresInMs: 60 * 24 * 60 * 60_000 })
}

/**
 * A paste, and only a paste: the store gets the token and **the cache is left alone**.
 * That distinction is the whole test below — `forgetToken` here would erase the very
 * state a re-paste has to survive.
 */
function rePaste(token, { expiresInMs = 60 * 24 * 60 * 60_000 } = {}) {
  secrets.putToken({
    connector: 'threads',
    localpart: ACCOUNT,
    provider: 'threads',
    /* For Threads the two slots hold the same value: the token is its own renewal. */
    accessToken: token,
    refreshToken: token,
    expiresAt: Date.now() + expiresInMs,
    scopes: [],
  })
}

const statusOf = () =>
  (oauthAccounts.list().threads || []).find((row) => row.localpart === ACCOUNT)?.status

/**
 * The Graph API, answered the way Meta answers a token it no longer honours: a 400
 * whose `error.message` is the sentence the tab was showing.
 *
 * `dead` names the tokens that are refused, so a test can make the *cached* token die
 * while the stored one works — which is the exact state a re-paste leaves behind.
 */
function stubGraph({ dead = [DEAD], refuseInsights = false } = {}) {
  const seen = []
  /* One response for both readers: `_shared` reads `.text()` and `oauth-accounts`
     reads `.json()`, and a stub missing either turns a refusal into a TypeError. */
  const answer = (ok, status, body) => ({
    ok,
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  })
  globalThis.fetch = async (url) => {
    const parsed = new URL(String(url))
    const token = parsed.searchParams.get('access_token') || ''
    seen.push({ path: parsed.pathname, token })
    if (dead.includes(token)) {
      return answer(false, 400, {
        error: {
          message:
            'Error validating access token: You cannot access the app till you log in to www.threads.com and follow the instructions given.',
          type: 'OAuthException',
          code: 190,
        },
      })
    }
    if (parsed.pathname.endsWith('/me/threads')) {
      const day = new Date().toISOString().slice(0, 10)
      return answer(true, 200, {
        data: [
          {
            id: '17900000000000001',
            text: 'a post',
            timestamp: `${day}T09:00:00+0000`,
            permalink: 'https://www.threads.net/@avery/post/x',
          },
        ],
      })
    }
    if (parsed.pathname.endsWith('/insights')) {
      if (refuseInsights) return answer(false, 400, { error: { message: 'insights scope missing' } })
      return answer(true, 200, {
        data: [
          { name: 'views', values: [{ value: 12 }] },
          { name: 'likes', values: [{ value: 2 }] },
          { name: 'replies', values: [{ value: 1 }] },
          { name: 'reposts', values: [{ value: 0 }] },
        ],
      })
    }
    return answer(false, 404, {})
  }
  return seen
}

test('a refusal is marked `threads-token` so a caller can tell it from any other 400', async () => {
  stubGraph()
  const api = require('../../electron/connectors/threads/api.cjs')
  await assert.rejects(api.recentPosts(DEAD), (problem) => {
    assert.equal(problem.code, 'threads-token')
    assert.match(problem.message, /You cannot access the app/)
    return true
  })
  /* A 400 that is not Meta blaming the token stays what it was. */
  globalThis.fetch = async () => ({
    ok: false,
    status: 400,
    text: async () => JSON.stringify({ error: { message: 'bad parameter', code: 100 } }),
  })
  await assert.rejects(api.recentPosts(DEAD), (problem) => problem.code === 'threads-upstream')
})

test('a re-pasted token is used at once instead of the cached one', async () => {
  seed()
  const seen = stubGraph({ dead: [DEAD] })
  /* The failure mode: the token is nowhere near `expiresAt`, so `accessTokenFor`
     hands back the cached one and never looks at the store. This first read is
     *supposed* to fail — it is here to warm the cache on the dead token. */
  await assert.rejects(dashboard.read({ account: ACCOUNT, force: true }))

  /* The re-paste: a new token in the store, the old one still in the cache. */
  rePaste(REPASTED)
  const before = seen.length
  const report = await dashboard.read({ account: ACCOUNT, force: true })
  assert.equal(report.totals.posts, 1)
  const after = seen.slice(before)
  assert.ok(
    after.some((call) => call.token === REPASTED),
    'the re-pasted token was never sent',
  )
  assert.ok(
    after.some((call) => call.token === DEAD),
    'the cached token was never tried, so the retry was not exercised',
  )
  assert.equal(statusOf(), 'connected')
})

test('a token that is dead in the store is reported and marks the row', async () => {
  /* Not near its deadline: the state the live account was actually in, where
     `accessTokenFor` hands the stale token straight back. */
  seed()
  stubGraph({ dead: [DEAD, REPASTED] })
  await assert.rejects(dashboard.read({ account: ACCOUNT, force: true }), (problem) => {
    assert.equal(problem.code, 'threads-token')
    assert.match(problem.message, /Error validating access token/)
    return true
  })
  assert.equal(statusOf(), 'needs sign-in', 'a dead grant still claimed to be connected')
})

test('a dead token is not retried into a second identical request', async () => {
  seed()
  /* Same token in the store and in the cache: nothing new to try, so one refusal is
     the whole answer. A retry here would be a second call that can only say the same. */
  const seen = stubGraph({ dead: [DEAD] })
  await assert.rejects(dashboard.read({ account: ACCOUNT, force: true }))
  assert.equal(seen.filter((call) => call.path.endsWith('/me/threads')).length, 1)
})

test('a read that answers puts a `needs sign-in` row back to `connected`', async () => {
  seed({ status: 'needs sign-in' })
  assert.equal(statusOf(), 'needs sign-in')
  stubGraph({ dead: [] })
  await dashboard.read({ account: ACCOUNT, force: true })
  assert.equal(statusOf(), 'connected')
})

test('a read that answered posts but no counts marks the row too', async () => {
  /* `/me/threads` answering and every `/insights` refusing is a grant without that
     scope, not a month with no numbers: the read is still broken for this tab. */
  seed()
  stubGraph({ dead: [], refuseInsights: true })
  await assert.rejects(
    dashboard.read({ account: ACCOUNT, force: true }),
    /refused the counts for every one/,
  )
  assert.equal(statusOf(), 'needs sign-in')
})

test('`markRow` is exported so a read can record what it just proved', () => {
  assert.equal(typeof oauthAccounts.markRow, 'function')
})

test('a read that changes nothing leaves the row, and its stamp, alone', async () => {
  /* `refreshedAt` is printed as `refreshed X ago`. A dashboard refresh is not a paste,
     so a healthy read must not restamp it — only a transition may write the store. */
  seed()
  /* No token is refused here: `dead: []` is what makes this a healthy read. */
  stubGraph({ dead: [] })
  await dashboard.read({ account: ACCOUNT, force: true })
  const first = (oauthAccounts.list().threads || []).find((row) => row.localpart === ACCOUNT)
  assert.equal(first.status, 'connected')
  await dashboard.read({ account: ACCOUNT, force: true })
  const second = (oauthAccounts.list().threads || []).find((row) => row.localpart === ACCOUNT)
  assert.equal(second.refreshedAt, first.refreshedAt, 'a healthy read restamped the card')
})
