/**
 * The Threads dashboard's one read: one account's last 30 days, its counts and the
 * three rates those counts make.
 *
 * **One account per read.** A tab shows one account at a time — the mention is where
 * `all` belongs, because a mention is a question and a tab is a screen — and the
 * account is named by the row the accounts card already holds (`<username>@threads`).
 * The token is minted on this side of the bridge by `oauth-accounts.cjs`, which is the
 * one place that knows how a Threads token renews itself, and it never crosses.
 *
 * **A post whose counts could not be read is not a post with zero views.** The
 * insight call is per post, so one refusal must not become four zeroes in a total — a
 * post that did not answer is left out of the report, and a window where *no* post
 * answered is a refusal with a sentence rather than an empty table.
 */
const { withFreshToken } = require('../_shared.cjs')
const oauthAccounts = require('../../oauth-accounts.cjs')
const { createStore } = require('../_read-cache.cjs')
const {
  text,
  numberOf,
  coded,
  recentPosts,
  postInsights,
  windowSince,
  dailySeries,
  sumMetrics,
  rates,
} = require('./api.cjs')

/* A dashboard is a slow-moving number, so an answer is held for ten minutes in this
   process — switching accounts back and forth should not spend one insight call per
   post each time — and `force` is the Refresh button and the only thing that skips
   it. Keyed per account: two accounts share nothing but the arithmetic. */
const CACHE_MS = 10 * 60_000
/* One key per account and window; a handful of accounts is the whole of it. */
const CACHE_KEYS = 8
/* The store every dashboard in this app shares (`connectors/_read-cache.cjs`), over
   this process's memory: past its ten minutes an answer is **painted** with
   `stale: true` and re-read in the background instead of holding the tab. */
const cache = createStore({ ttlMs: CACHE_MS, slots: CACHE_KEYS })
/* A month of posts is a list, not an archive: past fifty the insight calls become the
   hourly budget rather than the report. */
const POSTS = 50

/**
 * Record what a read just proved — **only when it is news**.
 *
 * `markRow` rewrites `oauth-accounts.json` and stamps `refreshedAt`, which the card
 * prints as `refreshed X ago`. A dashboard read is not a paste: stamping it on every
 * refresh would turn that line into "last tab visit" and rewrite the store on a read
 * path. So the row is touched on a **transition** and left alone otherwise, and
 * `Test all accounts` keeps its own habit of stamping every checked row.
 */
function noteRead(localpart, ok) {
  const row = (oauthAccounts.list().threads || []).find((entry) => entry.localpart === localpart)
  const status = ok ? 'connected' : 'needs sign-in'
  if (row && row.status !== status) oauthAccounts.markRow('threads', localpart, ok)
}

/* A row with no account is a programming error, not a person's: the pane and the
   mention both always name one. */
function accountOf(value) {
  const name = text(value, 80)
  if (!name) throw coded('threads-no-account', 'Threads needs an account for that read.')
  return name
}

/** One post as the report carries it: the post's own text and link, and its counts. */
function rowOf(post, counts) {
  return {
    id: post.id,
    text: text(post.text, 200),
    permalink: post.permalink,
    date: post.timestamp.slice(0, 10),
    views: counts.views,
    likes: counts.likes,
    replies: counts.replies,
    reposts: counts.reposts,
  }
}

async function read({ account, days = 30, force = false } = {}) {
  const localpart = accountOf(account)
  /* `span` is how many days the read covers; `window` is the two dates it lands on.
     They were both called `window` for one edit, and the module would not parse. */
  const span = Math.max(1, numberOf(days) || 30)
  const key = `${localpart}|${span}`
  const held = cache.answer(key, { force })
  if (held) return held

  const since = windowSince(span)
  /* Every Graph read of one attempt goes through the same retry, and a retry starts at
     the top: a token Meta refuses refuses the whole read, not the one call, so the
     second attempt asks for the posts again with the re-pasted token. Reusing the post
     list from the failed attempt would report a month listed under one token against
     counts read with another.
     `inside` and `counted` live outside the callback because the loop below reads them
     after it, and the catch is on the *read*: a token that would not even mint never
     gets as far as one. */
  let inside = []
  let counted = []
  try {
    await withFreshToken('threads', localpart, async (token) => {
      const recent = await recentPosts(token, { limit: POSTS })
      /* The window is a filter over the posts the API already returned, newest first:
         Threads' `since` parameter is not honoured by every version of the endpoint, and
         a total about a month therefore cannot depend on it. */
      inside = recent
        .filter((post) => post.timestamp.slice(0, 10) >= since)
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      counted = await Promise.all(
        inside.map(async (post) => {
          try {
            return rowOf(post, await postInsights(token, post.id))
          } catch {
            return null
          }
        }),
      )
    })
  } catch (problem) {
    /* A token that was dead **and** that no re-paste has replaced: the account, not
       this tab, is what needs fixing — so the row says so instead of claiming
       `connected` while every read answers `OAuthException`. */
    noteRead(localpart, false)
    throw problem
  }
  const posts = counted.filter(Boolean)
  if (!posts.length && inside.length) {
    /* The token answered `/me/threads` and was refused `/insights` on every post:
       that is a scope the grant does not carry, not a post that said nothing. */
    noteRead(localpart, false)
    throw coded(
      'threads-upstream',
      `Threads listed ${inside.length} post${inside.length === 1 ? '' : 's'} for @${localpart} in the last ${span} days but refused the counts for every one — the token may not include the insights scope.`,
    )
  }
  /* A read that answered puts the row back: a token re-pasted on Overview heals the
     account without anyone having to remember to press `Test all accounts`. Written
     only on the transition, so a healthy refresh does not restamp `refreshed X ago`. */
  noteRead(localpart, true)

  const totals = { posts: posts.length, ...sumMetrics(posts) }
  const window = { since, until: new Date().toISOString().slice(0, 10) }
  const value = {
    account: localpart,
    /* How many posts the read counted, so the tab can print a sentence about a
       window that was read and is empty rather than four zeroes. */
    totals,
    rates: rates(posts),
    posts,
    /* The growth chart's own series: one bucket per day, zero-filled. Computed here
       for the same reason the totals are — a second copy of "which day" in the
       renderer is a second answer. */
    daily: dailySeries(posts, window),
    readAt: new Date().toISOString(),
    window,
  }
  cache.store(key, value)
  return value
}

module.exports = { CACHE_MS, CACHE_KEYS, POSTS, accountOf, read }
