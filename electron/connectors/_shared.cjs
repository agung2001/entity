/**
 * The plumbing every account-bearing connector shares.
 *
 * This file exists because five connectors answer from the same Google (or X)
 * account and must agree about *how*: which account a mention names, what `all`
 * means, how a rejected token is reported, how a picked id is read, and how many
 * rows one account may take. Five copies of that is five places to break it — and
 * the mention grammar already broke three times by being written twice.
 *
 * A connector module exports `{ resolve, preview }` and imports from here. Nothing
 * in this file knows what a message, a file or a video is: it knows accounts,
 * tokens, HTTP and the row shape.
 */
const oauthAccounts = require('../oauth-accounts.cjs')

/* ── access tokens, cached ────────────────────────────────────────────────
   A refresh is a network round-trip, and the composer asks for a suggestion on
   nearly every keystroke. Without a cache, typing one search cost seven token
   refreshes before it cost seven searches (measured). An access token is good for
   an hour; it is held for 50 minutes, which leaves room for clock skew and never
   hands back one that expires mid-call. */
const TOKEN_TTL_MS = 50 * 60_000
const tokenCache = new Map()
/* One refresh per grant **at a time**. Two readers asking for the same account while
   its token is stale both miss the cache and both refresh; the loser of that race gets
   a token Google has already moved on from and the whole read answers `401 needs a
   sign-in` for an account nobody touched. Everyone waits on the same promise instead. */
const tokenInFlight = new Map()

/**
 * A live access token for one account, reusing the last one until it is stale.
 *
 * `channel` names a **grant**: YouTube Studio's consent signs in as one channel, so a
 * login that added three channels holds three tokens and only the one for a channel
 * can read that channel's numbers. Omitting it reads the account's own current grant,
 * which is what every caller without a channel means. The cache is keyed the same way,
 * or the first channel's token would answer for the second.
 */
async function accessToken(connector, localpart, channel = '') {
  const key = `${connector}:${localpart}${channel ? `#${channel}` : ''}`
  const hit = tokenCache.get(key)
  if (hit && Date.now() - hit.at < TOKEN_TTL_MS) return hit.token
  /* A refresh already running for this grant is *the* refresh: a second one is a second
     token for one consent, and a 401 storm that looks like a dead account. */
  const pending = tokenInFlight.get(key)
  if (pending) return pending
  const run = (async () => {
    const answer = await oauthAccounts.accessTokenFor(connector, localpart, undefined, channel)
    /* `accessTokenFor` answers `{ accessToken, scopes }`; every caller here wants the
       string, so the unwrapping happens once, here. Doing it at each call site is how
       `Bearer [object Object]` reached Google. */
    const token = String(answer?.accessToken || answer || '')
    if (!token) throw new Error(`@${connector}: no access token for ${localpart}.`)
    tokenCache.set(key, { token, at: Date.now() })
    /* A dead grant must not stay cached: the next mention should retry, because the
       person may have signed in again in between. */
    if (tokenCache.size > 64) tokenCache.delete(tokenCache.keys().next().value)
    return token
  })()
  tokenInFlight.set(key, run)
  try {
    return await run
  } finally {
    tokenInFlight.delete(key)
  }
}

/** Drop a cached token — called when a refresh is rejected so the next attempt
 *  re-reads the store instead of repeating a dead token. */
function forgetToken(connector, localpart) {
  /* Every grant of the account, so a re-consent is never answered from the cache. */
  for (const key of [...tokenCache.keys()]) {
    if (key === `${connector}:${localpart}` || key.startsWith(`${connector}:${localpart}#`)) {
      tokenCache.delete(key)
    }
  }
}

/**
 * A read, with the one retry a **re-pasted** token earns.
 *
 * A Threads token is the whole credential, and the ordinary repair is to paste a new
 * one on Overview. `adopt` writes that new token to the store — but the read path holds
 * the previous one in `tokenCache` for fifty minutes, so the tab kept answering
 * `OAuthException` for up to an hour after a paste that had already worked. Nothing
 * called `forgetToken`, which was written for exactly this.
 *
 * So a refusal Meta blames on *this token* (`code: '<connector>-token'`) buys **one**
 * retry, and only when the store now holds a *different* token: that is a re-paste, and
 * the retry is the paste taking effect. When the store holds the same token there is
 * nothing new to try, and the refusal is reported as-is rather than refreshed into a
 * second identical no — a dead grant is fixed by a person, not by a loop.
 */
async function withFreshToken(connector, localpart, run) {
  const first = await accessToken(connector, localpart)
  try {
    return await run(first)
  } catch (problem) {
    if (problem?.code !== `${connector}-token`) throw problem
    /* Read the store directly: the cache is the thing under suspicion. */
    const stored = await oauthAccounts.accessTokenFor(connector, localpart)
    const next = String(stored?.accessToken || stored || '')
    if (!next || next === first) throw problem
    forgetToken(connector, localpart)
    return await run(next)
  }
}

/** The connector id a resolver kind reads accounts from (`drive` → `google-drive`). */
const CONNECTOR_OF = { drive: 'google-drive', calendar: 'google-calendar' }
const connectorOfKind = (kind) => CONNECTOR_OF[kind] || kind

/** Every account of a connector, with whether this machine holds a token for it. */
const accountsOf = (connector) => oauthAccounts.connectedAccounts(connector)

/**
 * The accounts a mention may read: the named one, or every usable one.
 *
 * `all` is a reserved scope word, so an account can never shadow it. An unknown
 * account is an **error** that names the accounts that exist — a typo must not
 * quietly become a search that returns mail from the wrong place.
 */
function accountScope(connector, localpart, head = '') {
  const accounts = accountsOf(connector)
  const usable = accounts.filter((entry) => entry.status === 'connected' && entry.hasToken)

  if (localpart === 'all') {
    if (!usable.length) {
      throw new Error(
        `@${head || connector}:all: has no usable account yet. Connect one on the connector's page.`,
      )
    }
    return usable
  }

  if (localpart) {
    const hit = accounts.filter(
      (entry) => entry.localpart === localpart || entry.email === localpart,
    )
    if (!hit.length) {
      const known = accounts.map((entry) => entry.localpart).filter(Boolean)
      throw new Error(
        known.length
          ? `@${head || connector}:${localpart}: is not an account here. This machine has: ${known.join(', ')}.`
          : `@${head || connector}:${localpart}: is not an account here. Connect it on the ${connector} page first.`,
      )
    }
    return hit
  }

  if (!usable.length) {
    throw new Error(
      `No usable account for @${head || connector}: yet. Connect one on the connector's page.`,
    )
  }
  return usable
}

/**
 * How many rows each account gets when one mention spans several.
 *
 * `all` must actually *read* every account: taking `limit` rows from the first one
 * left the rest unqueried, which made `all` a lie the moment there were two.
 */
const quotaFor = (accounts, limit) =>
  accounts.map(() => Math.max(1, Math.ceil(Number(limit) / Math.max(1, accounts.length))))

/** `id:<a>[,<b>…]` at the head of a query — the picked form. */
function idScope(query) {
  const match = /^id:\s*(.+)$/i.exec(String(query || '').trim())
  if (!match) return null
  /* Shape only: ids are opaque, and a provider may issue a short one. A length
     guard here silently demoted a real id to a search. */
  const ids = match[1]
    .split(',')
    .map((value) => value.trim().split(/\s+/)[0])
    .filter((value) => /^[A-Za-z0-9_-]+$/.test(value))
  return ids.length ? ids : null
}

/**
 * One authenticated GET, with the failure a person can act on.
 *
 * Three failures look alike and are not: a disabled API (a *project* problem, with
 * the console link Google supplied), a rejected token (a *consent* problem the card
 * already knows how to fix), and everything else.
 */
async function get(url, accessTokenValue, connector) {
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${accessTokenValue}`, accept: 'application/json' },
  })
  const body = await response.json().catch(() => ({}))
  if (response.ok) return body
  const said = String(body?.error?.message || body?.error || `HTTP ${response.status}`)
  /* The status rides along on every refusal. A caller that has to tell "this grant
     cannot read that channel" (403) from "the token is dead" (401) cannot read the
     difference out of a sentence, and guessing it would report the wrong fix. The
     message stays the part a person is shown. */
  const refuse = (message) => Object.assign(new Error(message), { status: response.status })
  if (
    body?.error?.status === 'PERMISSION_DENIED' ||
    /has not been used in project|is disabled/i.test(said)
  ) {
    throw refuse(
      `@${connector}: the API is not enabled in this Google Cloud project. Enable it, wait a minute, and try again — ${said.slice(0, 220)}`,
    )
  }
  /* A 401 that says "insufficient permission" is a *scope* problem, not a stale
     token: the consent Google holds is valid, it just does not carry the scope
     this report needs. Saying "sign in again" sent people to a sign-in that
     returns the same token and the same 401. */
  if (
    /insufficient permission|insufficient_scope/i.test(said) ||
    body?.error?.reason === 'insufficientPermissions'
  ) {
    throw refuse(
      `@${connector}: the connected account lacks permission for this report — Google answered 401 ${said.slice(0, 160).replace(/\.+$/, '')}. Re-consent with the scope this view needs, or read it as unavailable.`,
    )
  }
  if (response.status === 401 || /invalid_grant|Invalid Credentials/i.test(said)) {
    throw refuse(
      `@${connector}: needs a sign-in — Google rejected the token. Sign in on the connector's page.`,
    )
  }
  throw refuse(`@${connector}: Google answered ${said.slice(0, 180)}.`)
}

/** A picked row becomes a quoted query, never the row's whole label. */
function queryInsert(text, max = 60) {
  const clean = String(text || '')
    .replace(/["']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return ''
  /* Cut on a word boundary, never mid-character: slicing through an emoji left
     half a code point and an unbalanced quote. */
  const cut =
    clean.length <= max
      ? clean
      : `${clean.slice(0, max).replace(/\s+\S*$/, '').trim() || clean.slice(0, max)}`
  const value = cut.trim()
  if (!value) return ''
  return /\s/.test(value) ? `"${value}"` : value
}

module.exports = {
  TOKEN_TTL_MS,
  accessToken,
  withFreshToken,
  forgetToken,
  connectorOfKind,
  accountsOf,
  accountScope,
  quotaFor,
  idScope,
  get,
  queryInsert,
}
