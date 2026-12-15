/**
 * Channel identity for the YouTube Studio connector: what a login answers, what a
 * person pasted, and whether the grant may read it.
 *
 * **A Google login is not a channel.** One login can manage several — a personal
 * channel, a brand account, a network's worth — and neither of Google's two
 * enumerators returns them: `channels.list?mine=true` answers the login's own
 * channel (one, measured), and `managedByMe` is the CMS partner's door, a 403 for
 * everybody else. So enumeration is a *starting point*, not the list: a channel
 * Google does not enumerate must be named once and remembered on the account row
 * (`oauth-accounts.cjs` keeps it; this module is what resolves and checks it).
 *
 * Four jobs, and nothing else — a mention, a tab and a binding form all ask these
 * rather than keeping their own copy of Google's channel plumbing:
 *
 *   ytChannels(token)            what the grant answers right now
 *   parseChannelRef(text)        what a person pasted, as `{ kind, value }`
 *   resolveChannel(token, ref)   the channel behind that reference, or a refusal
 *   channelsOf(token, {…})       live ∪ bound, with the public numbers filled in
 *
 * Two rules:
 *
 *   1. **A bound channel stores no numbers.** Subscribers, video counts and titles
 *      move; a stored copy is a dashboard showing last month. A binding keeps the id
 *      (the identity), a name (so a dead token still names something) and when it
 *      was added — everything else is read.
 *   2. **Existence and access are different questions.** A channel id resolves for
 *      anybody; whether *this grant* may read its numbers is one Analytics probe
 *      (`verifyRead`), and its answer is three-valued, because "Google refused" and
 *      "nothing was learned" are not the same thing.
 */
const { get } = require('../_shared.cjs')

const YT_DATA = 'https://www.googleapis.com/youtube/v3'
const YT_ANALYTICS = 'https://youtubeanalytics.googleapis.com/v2/reports'
const CONNECTOR = 'youtube-studio'

/** The shape an id must match before it may reach a Google URL. Channels, uploads
 *  playlists and videos are all read out of one answer, so the guard lives here. */
const CHANNEL_ID = /^[A-Za-z0-9_-]{6,64}$/

/* The access probe reads the shortest window Analytics offers, ending at its own
   two-day lag: a report that includes today is a partial day, and a partial day is
   the one shape of "no data" that looks like a refusal. */
const PROBE_DAYS = 7
const LAG_DAYS = 2

const NOT_A_REFERENCE =
  'That does not name a channel. Paste its Studio link, its @handle, or its UC… id.'

const text = (value, max = 200) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const num = (value) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}
const decode = (value) => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}
/* The one place a channel URL is built, so a chip, a mention row and a stored
   binding cannot point at three different addresses. */
const studioUrl = (id) => `https://studio.youtube.com/channel/${id}`

/* ── what a person pasted ──────────────────────────────────────────── */

/**
 * `{ kind: 'id' | 'handle' | 'username', value }`, or null when it names nothing.
 *
 * Four shapes are accepted because four are what a person has in hand: the Studio
 * link copied out of the address bar, a `@handle`, a bare handle, and the raw `UC…`
 * id. A URL's **path** decides, so `/channel/UC…`, `/@handle`, and the legacy
 * `/c/name` and `/user/name` all resolve. A link to a *video* resolves to nothing
 * rather than guessing which channel owns it — a guess there writes a binding to
 * the wrong channel and the person never learns why the numbers are not theirs.
 */
function parseChannelRef(raw) {
  const value = text(raw, 400)
  if (!value) return null
  /* A channel id is opaque and self-identifying: YouTube issues `UC` + 22 base64url
     characters. The guard is wider so an id from a future scheme still resolves. */
  if (/^UC[A-Za-z0-9_-]{10,62}$/.test(value)) return { kind: 'id', value }

  const looksLikeUrl = /^https?:\/\//i.test(value) || /^(?:[\w-]+\.)*youtube\.com\//i.test(value) || /^youtu\.be\//i.test(value)
  if (looksLikeUrl) {
    let url
    try {
      url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
    } catch {
      return null
    }
    if (!/(^|\.)(youtube\.com|youtu\.be)$/i.test(url.hostname)) return null
    const parts = url.pathname.split('/').filter(Boolean).map(decode)
    if (!parts.length) return null
    if (parts[0] === 'channel' && parts[1] && CHANNEL_ID.test(parts[1])) return { kind: 'id', value: parts[1] }
    if (parts[0].startsWith('@') && parts[0].length > 1) return { kind: 'handle', value: parts[0] }
    if ((parts[0] === 'c' || parts[0] === 'user') && parts[1]) return { kind: 'username', value: parts[1] }
    /* `/watch`, `/shorts`, `/video`, `/playlist`, `/results`: a video or a search,
       not a channel. */
    return null
  }

  if (/^@[A-Za-z0-9._-]{3,60}$/.test(value)) return { kind: 'handle', value }
  /* A bare word is the handle without its `@` — which `forHandle` also accepts —
     and the last thing to try, so one drag-and-drop of a link cannot land here. */
  if (/^[A-Za-z0-9._-]{3,60}$/.test(value)) return { kind: 'handle', value }
  return null
}

/* ── what Google answers ───────────────────────────────────────────── */

/**
 * One `channels.list` answer, or `[]`.
 *
 *  Swallowing the failure is deliberate and old: `ytChannels` answers `[]` for "owns
 *  none" and for "the call was refused" alike, and every caller above it is a
 *  preview or a roster row that must still render. The dashboard's own reads use
 *  `query`/`data`, which record the refusal instead of hiding it. */
async function readChannels(token, params) {
  const url = new URL(`${YT_DATA}/channels`)
  url.searchParams.set('part', 'snippet,statistics,contentDetails')
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value))
  try {
    const body = await get(url, token, CONNECTOR)
    return body?.items || []
  } catch {
    return []
  }
}

/**
 * The channel a **fresh consent** signs in as — the store's `grantChannel` hook.
 *
 * A YouTube token acts as one channel: `mine=true` answers it and nothing else, which
 * is why the instinct that "one login is one grant" loses the second channel. This
 * answers the one channel, so `oauth-accounts.cjs` can file the grant under it.
 *
 * Deliberately narrow: **one** channel, from the token's own answer. A `managedByMe`
 * fallback would answer a content owner's list, which is a different thing, and a
 * consent that cannot name its channel files as a plain account.
 */
async function grantChannel(token) {
  const row = (await readChannels(token, { mine: 'true', maxResults: '1' }))
    .map(channelRowOf)
    .find(Boolean)
  return row ? { id: row.id, title: row.title, handle: row.handle } : null
}

/**
 * Every channel the grant answers, as far as Google will enumerate it.
 *
 * `mine` is the login's own channel, and `managedByMe` is tried only when that came
 * back empty — it is a content owner's list, so a brand account's 403 there is
 * expected rather than a failure, and asking it first would spend a call per visit
 * to learn nothing. **Neither is a complete list** (see the header): a channel a
 * login manages but Google does not enumerate is bound by name instead.
 */
async function ytChannels(token) {
  const mine = await readChannels(token, { mine: 'true', maxResults: '50' })
  if (mine.length) return mine
  return readChannels(token, { managedByMe: 'true', maxResults: '50' })
}

/**
 * One `channels.list` item in the shape every reader in this folder wants.
 *
 * The single definition of that shape: the roster, the chip row, a binding and the
 * mention all read a channel through this, so `uploads` cannot be missing from one
 * of them (the video table silently loses its fallback when it is).
 */
function channelRowOf(item) {
  const id = String(item?.id || '')
  if (!CHANNEL_ID.test(id)) return null
  const uploads = String(item?.contentDetails?.relatedPlaylists?.uploads || '')
  return {
    id,
    title: String(item?.snippet?.title || id),
    handle: String(item?.snippet?.customUrl || ''),
    url: studioUrl(id),
    subscribers: num(item?.statistics?.subscriberCount),
    videos: num(item?.statistics?.videoCount),
    /* Lifetime views: one field of the same `channels.list` answer, and the only
       denominator the tab has for a window's views. */
    views: num(item?.statistics?.viewCount),
    uploads: CHANNEL_ID.test(uploads) ? uploads : '',
  }
}

/**
 * The channel a reference names, or a sentence saying what was not found.
 *
 * Public data only — one `channels.list` by id, handle or username. Whether this
 * grant may read the channel is `verifyRead`, because a channel that exists and a
 * channel this login manages are different answers.
 */
async function resolveChannel(token, ref) {
  if (!ref) throw new Error(NOT_A_REFERENCE)
  const params =
    ref.kind === 'id'
      ? { id: ref.value }
      : ref.kind === 'username'
        ? { forUsername: ref.value }
        : { forHandle: ref.value }
  const row = (await readChannels(token, params)).map(channelRowOf).find(Boolean)
  if (!row) {
    throw new Error(
      `No channel called ${ref.value} — check the link, the handle, or the id. A channel this login does not manage still resolves; a private one and a typo look the same to Google.`,
    )
  }
  return row
}

/**
 * Can this grant read that channel's numbers?
 *
 * One Analytics query, and **three** answers, because two failures are not "no":
 *
 *   true    Google answered the report
 *   false   Google refused it — a 403/400, which is what a channel this login does
 *           not manage looks like
 *   null    nothing was learned: the quota is spent, the token was refused, the
 *           network failed. The binding is still written and the tab reports what it
 *           sees on the next read, which is the honest order — a quota at midnight
 *           Pacific must not read as "this channel is not yours".
 */
async function verifyRead(token, id) {
  if (!CHANNEL_ID.test(String(id || ''))) return { readable: false, why: 'that is not a channel id' }
  const end = new Date(Date.now() - LAG_DAYS * 86_400_000)
  const start = new Date(end.getTime() - (PROBE_DAYS - 1) * 86_400_000)
  const url = new URL(YT_ANALYTICS)
  url.searchParams.set('ids', `channel==${id}`)
  url.searchParams.set('startDate', start.toISOString().slice(0, 10))
  url.searchParams.set('endDate', end.toISOString().slice(0, 10))
  url.searchParams.set('metrics', 'views')
  try {
    await get(url, token, CONNECTOR)
    return { readable: true, why: '' }
  } catch (problem) {
    const status = Number(problem?.status) || 0
    const said = String(problem?.message || problem)
    if (/quota/i.test(said)) {
      return { readable: null, why: 'the Analytics quota is spent, so Google could not check it' }
    }
    if (status === 401) {
      return { readable: null, why: 'the grant was refused, so nothing could be checked' }
    }
    if (status === 400 || status === 403) return { readable: false, why: said }
    return { readable: null, why: said }
  }
}

/* ── the list the tab offers ───────────────────────────────────────── */

/**
 * What the grant answers, then what was bound by name.
 *
 * Live first, because the channel the login leads with is the one the tab opens on
 * — the chip row's `main` badge reads that order. A bound id the live read already
 * returned is that row and not a second one. `bound: true` marks the rows the token
 * did not enumerate, which is what the tab uses to offer removing a binding (and
 * never a live channel: it would come back on the next visit).
 *
 * Pure and exported: the ordering rule is the whole decision, and it is testable
 * without a token.
 */
function mergeChannels(live = [], bound = []) {
  const rows = new Map()
  for (const item of live) {
    const row = channelRowOf(item)
    if (row) rows.set(row.id, { ...row, bound: false })
  }
  for (const entry of bound) {
    const id = String(entry?.id || '')
    if (!CHANNEL_ID.test(id) || rows.has(id)) continue
    rows.set(id, {
      id,
      title: String(entry.title || id),
      handle: String(entry.handle || ''),
      url: studioUrl(id),
      /* Not stored: a number from the last time somebody looked is not a number. */
      subscribers: null,
      videos: null,
      views: null,
      uploads: '',
      bound: true,
    })
  }
  return [...rows.values()]
}

/**
 * The merged list, with one `channels.list` for the bound channels the token did not
 * return.
 *
 * Their titles, uploads playlist and lifetime counts are public, and a chip that
 * cannot name itself (or a video table that lost its fallback because the uploads
 * playlist was never read) is worse than one Data API unit. One call for the whole
 * set, never one per channel.
 */
async function channelsOf(token, { live = [], bound = [] } = {}) {
  const rows = mergeChannels(live, bound)
  const missing = rows.filter((row) => row.bound).map((row) => row.id)
  if (!missing.length) return rows
  const items = await readChannels(token, { id: missing.slice(0, 50).join(',') })
  const filled = new Map(items.map((item) => [String(item?.id || ''), channelRowOf(item)]))
  return rows.map((row) => {
    const fresh = filled.get(row.id)
    return fresh ? { ...fresh, bound: row.bound } : row
  })
}

/**
 * The channels a sentence names, matched against the roster's own rows.
 *
 * A title can contain another title ("Avery Studio" sits inside "Avery Studio
 * (SHELF)"), so the longest match is consumed before a shorter one is looked
 * for. That way naming only the longer channel does not also read the shorter one,
 * while a sentence naming both still finds both. No API call: the roster is the
 * dashboard's cached read, and this is pure so the matching rule is testable.
 */
function channelsNamedIn(sentence, accounts = []) {
  const text = String(sentence || '').toLowerCase()
  if (!text.trim()) return []
  const entries = []
  const seen = new Set()
  for (const account of Array.isArray(accounts) ? accounts : []) {
    const localpart = String(account?.localpart || '')
    for (const channel of account?.channels || []) {
      const id = String(channel?.id || '')
      if (!CHANNEL_ID.test(id)) continue
      const key = `${localpart}:${id}`
      if (seen.has(key)) continue
      seen.add(key)
      const title = String(channel?.title || '').trim()
      const handle = String(channel?.handle || '').replace(/^@/, '').trim()
      const row = { id, localpart, title: title || id }
      const needles = [...new Set([title, handle, id].map((value) => value.toLowerCase()).filter((value) => value.length >= 2))]
      for (const needle of needles) entries.push({ row, key, needle })
    }
  }
  entries.sort((left, right) => right.needle.length - left.needle.length)
  const consumed = new Array(text.length).fill(false)
  const found = []
  const foundKeys = new Set()
  for (const { row, key, needle } of entries) {
    if (foundKeys.has(key)) continue
    let from = 0
    let hit = -1
    while (from <= text.length - needle.length) {
      const at = text.indexOf(needle, from)
      if (at < 0) break
      let free = true
      for (let index = at; index < at + needle.length; index += 1) {
        if (consumed[index]) {
          free = false
          break
        }
      }
      if (free) {
        hit = at
        break
      }
      from = at + 1
    }
    if (hit < 0) continue
    for (let index = hit; index < hit + needle.length; index += 1) consumed[index] = true
    found.push(row)
    foundKeys.add(key)
  }
  return found
}

module.exports = {
  CHANNEL_ID,
  NOT_A_REFERENCE,
  studioUrl,
  parseChannelRef,
  channelRowOf,
  grantChannel,
  ytChannels,
  resolveChannel,
  verifyRead,
  mergeChannels,
  channelsOf,
  channelsNamedIn,
}
