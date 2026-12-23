/**
 * What moved on a YouTube Studio channel in the last 28 days, read by the grant
 * this machine already holds for that connector.
 *
 * Two answers, both read-only:
 *
 *   roster()             every YouTube Studio account, and the channels it owns
 *   dashboard({…})       six counts, the daily series, the videos, the traffic, decay
 *
 * **The Decay panel is judged on its own 90-day window** (`DECAY_DAYS`, One's report
 * window), never on the period chip: `dead` means no views in those 90 days, and a
 * 7-day chip would call the whole channel dead. Everything else on the page follows
 * `days`.
 *
 * **Nothing here writes to YouTube and no scope beyond reading is used.** Five
 * Analytics reports and at most two Data API calls per read; why each one exists
 * is noted where it is made.
 *
 * **A metric the grant cannot read is `null`, never `0`.** `0` is an answer about
 * the window ("nothing happened"); `null` is an answer about the grant ("this
 * token may not see it"). Summing the visible half of a half-readable report
 * would print a smaller true-looking number, so one unknown keeps the count
 * unknown and the page prints `—` with the missing scope named.
 *
 * **Every window ends `today − 2`,** because Analytics settles two days late and
 * asking for today returns a partial day that reads as a collapse on the chart.
 * The window arithmetic is `ytWindow` from the connector itself, so the dashboard
 * and the `@youtube-studio:` mention can never disagree about which days they mean.
 *
 * **One read a day — and a stored answer is never withheld to make a fresh one.**
 * Answers are written to `<~/.entity>/youtube-studio-dashboard.json` and served
 * from there for a day: a dashboard number that changed twice in an afternoon is
 * not the number a person is asking about. Three rules make that file actually
 * answer, because a cache nobody hits is a cache that reads Google every visit:
 *
 *   1. **The file holds a set of answers, not one.** A single slot thrashed: the
 *      page asks with an empty channel (`…|first|…`, before the roster resolves)
 *      and Refresh asks with the channel id, so each write evicted the other and
 *      *every* visit after a Refresh was a full read. `CACHE_SLOTS` keeps them.
 *   2. **The key never contains the calendar.** `window.start` moves every day, so
 *      a key built on it guaranteed one full read a day — the exact visit a person
 *      makes. The payload carries its own `window` and `readAt`, and the page
 *      prints those, so an older answer cannot wear today's heading.
 *   3. **An expired answer is still painted.** It comes back `cached: true` and
 *      `stale: true`, and the renderer re-reads once in the background, so the
 *      page opens on the numbers it already has instead of on a five-second wait.
 *
 * `force` is still the only door to Google, and a stale answer never blocks it.
 *
 * **A failed read is never cached.** A refused or rate-limited read leaves the
 * stored answer where it was, so the page can keep showing the last good numbers
 * with their own `readAt` instead of a zero it invented.
 */
const os = require('node:os')
const path = require('node:path')
const { accountsOf, accessToken, get } = require('../_shared.cjs')
const accountStore = require('../../oauth-accounts.cjs')
const { ytWindow, YT_TRAFFIC_NAMES } = require('./mention.cjs')
const {
  NOT_A_REFERENCE,
  channelsOf,
  parseChannelRef,
  resolveChannel,
  verifyRead,
  ytChannels,
} = require('./channels.cjs')
const { decayOf } = require('./decay.cjs')
const { answerFrom, createStore } = require('../_read-cache.cjs')

const CONNECTOR = 'youtube-studio'
/* One visit, one read. `Refresh` is the only thing that reads sooner. */
const CACHE_MS = 24 * 60 * 60_000
/* `ENTITY_HOME` first, exactly like every other store: a test must never write the
   developer's real `~/.entity`. */
const ROOT = process.env.ENTITY_HOME
  ? path.resolve(process.env.ENTITY_HOME)
  : path.join(os.homedir(), '.entity')
const CACHE_FILE = path.join(ROOT, 'youtube-studio-dashboard.json')
/* Bumped when the payload grows: a stored answer from before the playlist card
   would render a table of dashes rather than a table the reader can trust — which is
   also why `3` is here, for the decay block a `2` never carried — and `4` for the
   playlist detail and the comment likes a `3` did not have — `5` for the whole catalogue the Decay panel judges.
   `6` changed the *shape of the file*: one answer became a map of answers, keyed
   without the calendar (`see the header`). `7` is the decay block that is judged on
   its own 90-day window and counted per privacy selection (`decay.cjs`), so a `6`
   answer's catalogue views are the period chip's and its counts answer a set the table
   no longer shows. `8` is the catalogue whose window views are asked for by id rather
   than paged by `startIndex` — a `7` answer could hold a whole channel of `live` because
   page two of that query was refused. An older file is a miss, not a crash. */
const CACHE_SCHEMA = 8

const YT_DATA = 'https://www.googleapis.com/youtube/v3'
const YT_ANALYTICS = 'https://youtubeanalytics.googleapis.com/v2/reports'

const DEFAULT_DAYS = 28
const MAX_DAYS = 730
/* The Decay panel's own window, and it is **not** the period chip's. One's report is one
   fixed 90-day window and `?period=` only slices the daily series; a decay verdict that
   moved with the chart's range would call almost every upload `dead` on a 7-day chip
   because nothing happened in seven days. Same span, same two-day Analytics lag. */
const DECAY_DAYS = 90
/* Analytics is the scale here; anything longer is a mistake or an injection
   attempt, and a Google URL is only ever built from an id that matches this. */
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/
/* The seven counts, in one request. Revenue is deliberately not in this list. */
const METRICS = [
  'views',
  'estimatedMinutesWatched',
  'averageViewDuration',
  'averageViewPercentage',
  'subscribersGained',
  'subscribersLost',
  'likes',
  'comments',
].join(',')
const MONEY = 'estimatedRevenue,estimatedAdRevenue'

/**
 * Run `work` over `items` with at most `limit` in flight, keeping the results in order.
 *
 * A dashboard read is a dozen round trips; done one after another it is a dozen
 * latencies, which is what made switching channel or window feel slow while the sibling
 * app felt instant. Google answers these in parallel, and four at a time stays clear of
 * its per-user rate limit.
 */
async function pool(items, limit, work) {
  const out = new Array(items.length)
  let next = 0
  const run = async () => {
    while (next < items.length) {
      const index = next
      next += 1
      out[index] = await work(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run))
  return out
}

const num = (value) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** `PT1H2M3S` → 3723. Analytics rates a video by minutes; a length column has to
 *  speak seconds or `1:02:03` becomes `62:03`. */
function secondsOf(iso) {
  const match = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(iso || ''))
  if (!match) return null
  const [, d, h, m, s] = match.map((part) => Number(part) || 0)
  const total = d * 86_400 + h * 3_600 + m * 60 + s
  return total || null
}

/* ── the day-long cache, on disk ───────────────────────────────────
   The store every dashboard in this app shares (`connectors/_read-cache.cjs`): a map
   of answers keyed by the question, each served whole — its own `window` and `readAt`
   travel with it — and an expired one painted with `stale: true` rather than withheld.
   One entry per account, channel and span, so the two spellings the page asks with
   (`first` before the roster lands, and the channel id Refresh uses) no longer evict
   each other. */
const cache = createStore({ file: CACHE_FILE, schema: CACHE_SCHEMA, ttlMs: CACHE_MS })

/** Whether a stored answer still answers the window being asked for. A payload read
 *  for last month's window is served, marked `stale`, and never re-dated. */
const sameWindow = (window) => (value) =>
  String(value?.window?.start || '') === String(window?.start || '')

/** A stored payload with no totals while the grant *can* read analytics is not an
 *  answer: it is a read that was refused and saved by a build that did not know the
 *  difference. Serving it would paint an empty dashboard instantly, forever. */
const readableStore = (value) => !(value?.scopes?.analytics === true && !value?.totals)


/* ── the two transports, each recording what it cost ─────────────────
   A call that fails is a *named* gap, not a silent `null`: the page's footers say
   which call produced a card and, when one was not called or was refused, which
   one and what Google said. `null` and `[]` are different answers — a refusal is
   `null`, an empty window is `[]`. */

async function query(token, params, calls, name) {
  const at = Date.now()
  try {
    const url = new URL(YT_ANALYTICS)
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value))
    const body = await get(url, token, CONNECTOR)
    calls.push({ call: name, ok: true, ms: Date.now() - at })
    const headers = (body.columnHeaders || []).map((header) => String(header?.name || ''))
    return (body.rows || []).map((row) => {
      const out = {}
      for (const [index, header] of headers.entries()) out[header] = row[index]
      return out
    })
  } catch (problem) {
    calls.push({ call: name, ok: false, ms: Date.now() - at, why: reasonOf(problem) })
    return null
  }
}

async function data(token, name, url, calls) {
  const at = Date.now()
  try {
    const body = await get(url, token, CONNECTOR)
    calls.push({ call: name, ok: true, ms: Date.now() - at })
    return body
  } catch (problem) {
    calls.push({ call: name, ok: false, ms: Date.now() - at, why: reasonOf(problem) })
    return null
  }
}

const reasonOf = (problem) => String(problem?.message || problem).slice(0, 300)

/* A quota is a clock and a refused scope is a state of the grant; both arrive as
   `403`, and only the sentence separates them. */
const quotaWhy = (calls) =>
  calls.find((entry) => entry.ok === false && /quota/i.test(String(entry.why || ''))) || null

/**
 * The answer a refused read gives, or `null` when this read *is* the answer.
 *
 * Two refusals keep the last good payload, and they say so differently: a spent quota
 * is a clock with a named reset, while any other refusal — a rate limit, a token that
 * died mid-read — appends the calls that just failed, so the page's own footers name
 * what Google said instead of showing only the read that worked. A refusal with
 * nothing stored keeps nothing: the first read of a channel has no number to protect.
 *
 * Pure, so "a refused read never blanks a page that already has numbers" is a test and
 * not a claim. `dashboard` is what refuses to *store* one.
 */
function keptAnswer({ kept, calls = [], refused = false, quota = null } = {}) {
  if (!kept?.value) return null
  /* A quota is a clock, not an error: the last good answer for this key stays on
     screen with its own `readAt`, which is the only honest thing to show when
     Google will not answer until midnight Pacific. */
  if (quota) {
    return {
      ...kept.value,
      cached: true,
      stale: true,
      cacheTtlMs: CACHE_MS,
      quota: { message: quota.why, readAt: kept.value.readAt },
    }
  }
  if (!refused || !kept.value.totals) return null
  return {
    ...kept.value,
    cached: true,
    stale: true,
    cacheTtlMs: CACHE_MS,
    calls: [...(kept.value.calls || []), ...calls],
  }
}

/* ── who is here, and which channels they own ────────────────────── */

/**
 * Every YouTube Studio account on this machine, with the channels each one offers.
 *
 * A row is one account and never rejects: a refused grant is a row carrying
 * Google's own sentence, because hiding the account would hide which one broke.
 * `channels` is what the token answers **plus** what was bound to the account by
 * name (`channels.cjs`, one `channels.list` per readable account), and only an
 * account whose token actually refreshes is asked — a row with no token has nothing
 * to ask with.
 */
/* The roster is what the page waits for before it can paint anything, and it costs one
   Google call per account (`channels.list`, plus one per bound channel). Nothing on it
   moves inside a few minutes, so it is held in memory for `ROSTER_MS` and dropped the
   moment a channel is added or removed. Without this the dashboard sat behind 4–6 round
   trips on every page load, which is the difference the sibling app has. */
const ROSTER_MS = 5 * 60_000
let rosterCache = null

async function roster({ force = false } = {}) {
  if (!force && rosterCache && Date.now() - rosterCache.at < ROSTER_MS) return rosterCache.value
  const rows = accountsOf(CONNECTOR)
  const accounts = []
  /* Read together, not one account after another: three sign-ins cost one round trip
     instead of three. */
  const read = await pool(rows, 3, async (row) => {
    const entry = {
      localpart: String(row.localpart || ''),
      email: String(row.email || ''),
      status: String(row.status || ''),
      scopes: Array.isArray(row.scopes) ? row.scopes : [],
      missing: Array.isArray(row.missing) ? row.missing : [],
      hasToken: row.hasToken === true,
      channels: [],
      error: null,
    }
    if (!entry.hasToken) {
      /* Not an error the person caused, but it is why the tab is locked. */
      entry.error = 'no token is stored for this account on this machine'
      return entry
    }
    try {
      const token = await accessToken(CONNECTOR, entry.localpart)
      const bound = Array.isArray(row.channels) ? row.channels : []
      /* One read **per grant**. A Google token acts as one channel, so a login that
         signed in three times answers one channel per token — and the channel Google
         never enumerated is the one in the binding list. */
      const live = [...(await ytChannels(token))]
      for (const grant of bound.filter((channel) => channel.grant === true)) {
        try {
          live.push(...(await ytChannels(await accessToken(CONNECTOR, entry.localpart, grant.id))))
        } catch {
          /* A dead grant is still a channel: its binding names it, and the dashboard
             reports Google's own refusal when the person opens it. */
        }
      }
      /* Live ∪ bound. Google enumerates the login's own channel and nothing more, so
         a brand account is only ever in one of those two lists. */
      entry.channels = await channelsOf(token, { live, bound })
      /* `ytChannels` answers `[]` for a refused call as well as for an account
         that owns nothing, so a grant that dies between the refresh and
         `channels.list` reads as "no channel". The card keeps the row either way.
         ponytail: one extra `get` would separate them — only if a real grant
         turns out to die in that window. */
    } catch (problem) {
      entry.error = reasonOf(problem)
    }
    return entry
  })
  for (const entry of read) if (entry) accounts.push(entry)
  const value = { accounts, readAt: new Date().toISOString() }
  rosterCache = { at: Date.now(), value }
  return value
}

/* ── the numbers ─────────────────────────────────────────────────── */

/** One Analytics row, in the shape the tiles read. Every field may be `null`. */
function totalsOf(row, revenue) {
  const gained = num(row?.subscribersGained)
  const lost = num(row?.subscribersLost)
  return {
    views: num(row?.views),
    minutes: num(row?.estimatedMinutesWatched),
    avgViewSeconds: num(row?.averageViewDuration),
    avgViewPercent: num(row?.averageViewPercentage),
    gained,
    lost,
    net: gained === null || lost === null ? null : gained - lost,
    likes: num(row?.likes),
    comments: num(row?.comments),
    revenue: num(revenue?.estimatedRevenue),
    adRevenue: num(revenue?.estimatedAdRevenue),
  }
}

/**
 * The video table.
 *
 * Analytics is what makes a *window* number possible, so without it the table
 * falls back to the Data API's lifetime counts — the uploads playlist gives the
 * ids in publish order and `videos.list` gives each one's lifetime views and
 * comments. Those rows carry `lifetime: true` and the card says so: a lifetime
 * count printed under a 28-day heading would be the same lie as a `0`.
 */
async function fallbackVideos(token, picked, calls) {
  const uploads = picked.uploads
  if (!uploads) return { videos: [], videoCount: null, lifetime: true }
  const playlist = new URL(`${YT_DATA}/playlistItems`)
  playlist.searchParams.set('part', 'snippet,contentDetails')
  playlist.searchParams.set('playlistId', uploads)
  playlist.searchParams.set('maxResults', '25')
  const listing = await data(token, 'playlistItems.list', playlist, calls)
  const ids = (listing?.items || [])
    .map((item) => String(item?.contentDetails?.videoId || item?.snippet?.resourceId?.videoId || ''))
    .filter((id) => ID_RE.test(id))
  if (!ids.length) return { videos: [], videoCount: 0, lifetime: true }

  const detail = new URL(`${YT_DATA}/videos`)
  detail.searchParams.set('part', 'snippet,statistics,status,contentDetails')
  detail.searchParams.set('id', ids.join(','))
  const body = await data(token, 'videos.list', detail, calls)
  const byId = new Map((body?.items || []).map((item) => [String(item.id), item]))
  const videos = ids
    .map((id) => {
      const item = byId.get(id)
      if (!item) return null
      return {
        id,
        title: String(item.snippet?.title || id),
        privacy: String(item.status?.privacyStatus || ''),
        views: num(item.statistics?.viewCount),
        minutes: null,
        likes: num(item.statistics?.likeCount),
        comments: num(item.statistics?.commentCount),
        durationSeconds: secondsOf(item.contentDetails?.duration),
        published: String(item.snippet?.publishedAt || '').slice(0, 10),
        lifetime: true,
      }
    })
    .filter(Boolean)
  return { videos, videoCount: videos.length, lifetime: true }
}

/** Titles, privacy, length, lifetime views and publish dates for the videos the
 *  window ranked. */
async function videoMeta(token, ids, calls) {
  if (!ids.length) return new Map()
  const url = new URL(`${YT_DATA}/videos`)
  /* `contentDetails` and `statistics` ride the call that already runs: a length and a
     lifetime view count cost no extra unit, and the table and the decay block have a
     column for each. */
  url.searchParams.set('part', 'snippet,status,contentDetails,statistics')
  url.searchParams.set('id', ids.join(','))
  const body = await data(token, 'videos.list', url, calls)
  return new Map((body?.items || []).map((item) => [String(item.id), item]))
}

/**
 * Comments with no reply, oldest first — the thing Studio buries two clicks deep.
 *
 * `commentThreads.list` costs one Data API unit and needs `youtube.force-ssl`, so
 * it is asked only when the grant carries that scope; the card's footer names the
 * scope instead of printing a zero it never measured.
 */
async function unreplied(token, picked, calls) {
  const url = new URL(`${YT_DATA}/commentThreads`)
  url.searchParams.set('part', 'snippet')
  url.searchParams.set('allThreadsRelatedToChannelId', picked.id)
  url.searchParams.set('order', 'time')
  url.searchParams.set('maxResults', '100')
  const body = await data(token, 'commentThreads.list', url, calls)
  if (!body) return { comments: null, unreplied: null }
  const waiting = (body.items || [])
    .filter((item) => item?.snippet && Number(item.snippet.totalReplyCount) === 0)
    .map((item) => {
      const snippet = item.snippet
      const top = snippet.topLevelComment?.snippet || {}
      return {
        id: String(item.id || ''),
        author: String(top.authorDisplayName || ''),
        text: String(top.textDisplay || ''),
        /* Likes are one field of the same `snippet` this call already returned; a
           thread nobody agreed with and one everybody did are different inbox work. */
        likes: num(top.likeCount),
        videoId: String(snippet.videoId || ''),
        publishedAt: String(top.publishedAt || snippet.publishedAt || ''),
      }
    })
    /* Oldest first: the comment that has waited longest is the one to answer. */
    .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt))
  const now = Date.now()
  const kept = waiting.slice(0, 3).map((entry) => {
    const at = Date.parse(entry.publishedAt)
    return {
      ...entry,
      waitingDays: Number.isFinite(at) ? Math.max(0, Math.floor((now - at) / 86_400_000)) : null,
    }
  })
  return { comments: kept, unreplied: waiting.length }
}

/**
 * The playlist table: the playlists Analytics ranked, joined to their titles and to
 * what is *inside* each one.
 *
 * Three reads, because no two of them answer the same question:
 *
 *   reports.query      the window's views and watch time, per playlist
 *   playlists.list     the title, the item count, when the playlist itself was made
 *   playlistItems.list + videos.list
 *                      the videos in the playlist, and their lifetime counts — which is
 *                      where the median, the growth ratio, the shorts split and the
 *                      total runtime come from. Analytics refuses a `playlist` dimension
 *                      joined to `video`, so this half cannot come from one query.
 *
 * **`Views` is the window's, `Lifetime` is the playlist's own.** Mixing them into one
 * column is the mistake this table exists to avoid: a 28-day row and a three-year row
 * print the same digits and mean different months.
 * ponytail: the top `PLAYLIST_DETAIL_ROWS` playlists get one page of 50 items each, not
 * their whole contents — upgrade: page each playlist to the end (One's 20-page ceiling)
 * once a channel's long playlists make the median wrong enough to matter.
 */
async function playlistsOf(token, picked, ranked, calls) {
  if (!ranked) return null
  const seen = new Map()
  for (const row of ranked) {
    const id = String(row.playlist || '')
    if (!ID_RE.test(id)) continue
    seen.set(id, {
      id,
      title: '',
      videoCount: null,
      totalViews: num(row.views),
      minutes: num(row.estimatedMinutesWatched),
      newestPublished: '',
    })
  }
  if (!seen.size) return []

  /* One `.list` covers every id: a per-playlist read would be 25 units for one
     table. Titles are what this read is for — the numbers already arrived. */
  const url = new URL(`${YT_DATA}/playlists`)
  url.searchParams.set('part', 'snippet,contentDetails')
  url.searchParams.set('id', [...seen.keys()].join(','))
  url.searchParams.set('maxResults', '50')
  const body = await data(token, 'playlists.list', url, calls)
  for (const item of body?.items || []) {
    const entry = seen.get(String(item.id))
    if (!entry) continue
    entry.title = String(item.snippet?.title || item.id)
    entry.videoCount = num(item.contentDetails?.itemCount)
    entry.newestPublished = String(item.snippet?.publishedAt || '').slice(0, 10)
  }
  /* A playlist Analytics knows but `playlists.list` did not describe (deleted,
     or moved to private mid-read) keeps its numbers and no name: the row is the
     views, and hiding it would shrink the total somebody came to read. */
  const rows = [...seen.values()].filter((entry) => entry.totalViews !== null)
  const inside = await playlistsInside(token, rows.slice(0, PLAYLIST_DETAIL_ROWS), calls)
  for (const entry of rows) Object.assign(entry, inside.get(entry.id) || emptyPlaylistDetail())
  return rows.map((entry) => ({ ...entry, channelId: String(picked.id) }))
}

/**
 * Every upload on the channel, with the window's views joined on — One's `catalogue`.
 *
 * The Decay panel is about the *tail*: an upload that stopped earning two years ago is
 * exactly what it exists to find, and a top-50 ranking cannot see it. So the whole
 * uploads playlist is read (paged to One's own ceiling, `MAX_CATALOGUE`), every batch's
 * lifetime count and privacy fetched in one `videos.list`, and the window's views asked
 * for by id in `filters=video==…` batches.
 *
 * **An upload with no row in that answer earned 0 views in the window** — `0`, not
 * `null`: the filter asked for that upload by name, so Analytics omitting it means
 * nothing happened, not that it could not tell.
 *
 * **Never `startIndex`.** The `video` dimension does not paginate: `startIndex=200`
 * answers `400 The query is not supported`, and this read used to treat that as "the
 * whole dimension is unreadable" — every upload `null`, every one judged `live`, and a
 * channel with 843 decaying uploads showed an empty Decay panel. A filter names the
 * videos it wants, so a batch can never silently run past an end it did not know about.
 * A batch that *is* refused costs only its own ids (`null`, never `0`), and the rest of
 * the catalogue is still judged.
 *
 * ponytail: 20 playlist pages + 20 `videos.list` batches is ~40 Data API units on a
 * 1000-upload channel, One's own ceiling and cost, spent once a day into the cache.
 */
async function catalogueOf(token, picked, window, calls) {
  if (!picked.uploads) return null
  const ids = []
  let pageToken = ''
  for (let page = 0; page < CATALOGUE_PAGES && ids.length < MAX_CATALOGUE; page += 1) {
    const url = new URL(`${YT_DATA}/playlistItems`)
    url.searchParams.set('part', 'contentDetails')
    url.searchParams.set('playlistId', picked.uploads)
    url.searchParams.set('maxResults', String(VIDEOS_PER_CALL))
    if (pageToken) url.searchParams.set('pageToken', pageToken)
    const body = await data(token, 'playlistItems.list', url, calls)
    for (const item of body?.items || []) {
      const id = String(item?.contentDetails?.videoId || '')
      if (ID_RE.test(id)) ids.push(id)
      if (ids.length >= MAX_CATALOGUE) break
    }
    pageToken = String(body?.nextPageToken || '')
    if (!pageToken) break
  }
  if (!ids.length) return []

  const meta = new Map()
  const batches = []
  for (let at = 0; at < ids.length; at += VIDEOS_PER_CALL) batches.push(ids.slice(at, at + VIDEOS_PER_CALL))
  const pages = await pool(batches, 4, (batch) => {
    const url = new URL(`${YT_DATA}/videos`)
    url.searchParams.set('part', 'snippet,status,contentDetails,statistics')
    url.searchParams.set('id', batch.join(','))
    return data(token, 'videos.list', url, calls)
  })
  for (const body of pages) for (const item of body?.items || []) meta.set(String(item.id), item)

  /* The window's views, one filtered query per `CATALOGUE_VIEW_BATCH` ids. A batch of
     n ids can match at most n rows, so no response can run past the 200-row ceiling
     that made the old page-by-page read fail. */
  const viewBatches = []
  for (let at = 0; at < ids.length; at += CATALOGUE_VIEW_BATCH) {
    viewBatches.push(ids.slice(at, at + CATALOGUE_VIEW_BATCH))
  }
  const answers = await pool(viewBatches, 3, (batch) =>
    query(
      token,
      {
        ids: `channel==${picked.id}`,
        startDate: window.start,
        endDate: window.end,
        dimensions: 'video',
        metrics: 'views',
        filters: `video==${batch.join(',')}`,
      },
      calls,
      'reports.query · catalogue views',
    ),
  )
  const views = viewsByUpload(ids, viewBatches, answers)

  return ids
    .map((id) => {
      const item = meta.get(id)
      if (!item) return null
      return {
        id,
        title: String(item.snippet?.title || id),
        publishedAt: String(item.snippet?.publishedAt || '').slice(0, 10),
        durationSeconds: secondsOf(item.contentDetails?.duration),
        lifetimeViews: num(item.statistics?.viewCount),
        /* `null` when Google did not say, never `public` by default: a private upload
           read as public would be offered in a selection it is not in. */
        privacy: ['public', 'unlisted', 'private'].includes(String(item.status?.privacyStatus))
          ? String(item.status.privacyStatus)
          : null,
        /* `null` only for a batch Google refused: an upload inside a batch it answered
           earned the `0` Analytics left out for it. */
        windowViews: views.get(id) ?? null,
      }
    })
    .filter(Boolean)
}

/**
 * The window's views per upload id, one entry for every id the catalogue holds.
 *
 * **`0` and `null` are different answers, and the batch decides which one.** A batch
 * Google answered for measures every id in it: `n` views, or `0` when the answer left
 * that id out (the filter named it, so an absent row is a quiet window, not a lost one).
 * A batch that was refused measures nothing in it, so its ids are `null` — and they are
 * the *only* ones: one failed request used to cost the whole catalogue, which judged
 * every upload `live` and emptied the Decay panel on a channel with 810 decaying ones.
 *
 * Pure, so "a refused batch does not blank its neighbours" is a test and not a claim.
 */
function viewsByUpload(ids, batches, answers) {
  const measured = new Map()
  const refused = new Set()
  for (const [index, answer] of answers.entries()) {
    if (answer === null) {
      for (const id of batches[index] || []) refused.add(id)
      continue
    }
    for (const row of answer) measured.set(String(row.video || ''), num(row.views))
  }
  const out = new Map()
  for (const id of ids) out.set(id, refused.has(id) ? null : measured.has(id) ? measured.get(id) : 0)
  return out
}

/** The top rows get their whole contents, up to four pages each. */
const PLAYLIST_DETAIL_ROWS = 8
const VIDEOS_PER_CALL = 50
const PAGES_PER_PLAYLIST = 4
/* Twenty pages of fifty is One's own catalogue ceiling — 1000 uploads — and it is the
   number that decides whether the Decay panel can see a channel at all: at eight pages
   this read stopped at the newest 400, so a 978-upload channel's whole tail (a video
   from last November, one view, no watch since) was not catalogued and could not be
   judged. The cost is the ceiling's: ~40 Data API units on a full channel, once a day. */
const CATALOGUE_PAGES = 20
const MAX_CATALOGUE = 1000
/* Ids per `filters=video==…` query. A batch of n can match at most n rows, which keeps
   every answer under Analytics' 200-row ceiling without paginating (see `catalogueOf`). */
const CATALOGUE_VIEW_BATCH = 200

/* Every field of the "inside" half, so a row the enumeration missed prints a dash
   instead of `undefined` — the same rule the rest of this folder keeps. */
const emptyPlaylistDetail = () => ({
  lifetimeViews: null,
  medianViews: null,
  growth: null,
  shorts: null,
  longform: null,
  counted: null,
  totalDurationSeconds: null,
  averageDurationSeconds: null,
  oldestPublishedAt: '',
  newestPublishedAt: '',
})

const medianOf = (values) => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/**
 * Median, growth, shorts split and total runtime for one playlist's videos.
 *
 * One's arithmetic, kept exactly: a Short is a video under 60 s, the "newest third" is
 * `max(2, ceil(n / 3))` of the most recent uploads, and growth is their median against
 * the rest — `1.0×` is flat, and `null` when either side is too thin to compare, which
 * is not the same answer as `1×`.
 */
function playlistDetail(videos) {
  if (!videos.length) return emptyPlaylistDetail()
  const views = videos.map((video) => video.views)
  const published = videos.map((video) => video.publishedAt).filter(Boolean).sort()
  const newestFirst = [...videos].sort(
    (left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt),
  )
  const recentCount = Math.max(2, Math.ceil(videos.length / 3))
  const recent = newestFirst.slice(0, recentCount)
  const earlier = newestFirst.slice(recentCount)
  const recentMedian = medianOf(recent.map((video) => video.views))
  const earlierMedian = medianOf(earlier.map((video) => video.views))
  const growth =
    recent.length < 2 || earlier.length < 2 || !(earlierMedian > 0)
      ? null
      : Math.min(99, Math.max(0, Math.round((recentMedian / earlierMedian) * 10) / 10))
  const durations = videos.map((video) => video.durationSeconds)
  const totalDurationSeconds = durations.reduce((sum, value) => sum + value, 0)
  const shorts = durations.filter((value) => value < 60).length
  return {
    lifetimeViews: views.reduce((sum, value) => sum + value, 0),
    medianViews: Math.round(medianOf(views)),
    growth,
    shorts,
    longform: videos.length - shorts,
    counted: videos.length,
    totalDurationSeconds,
    averageDurationSeconds: Math.round(totalDurationSeconds / videos.length),
    /* Date-only: `videos.list` answers a full timestamp, and the page formats a day. A
       timestamp here is `…ZT12:00:00` on the other side, which is not a date. */
    oldestPublishedAt: (published[0] || '').slice(0, 10),
    newestPublishedAt: (published[published.length - 1] || '').slice(0, 10),
  }
}

/* One's demand band, its numbers kept: a playlist that earns GAP_MULTIPLIER× the
   channel median while holding few videos or nothing new. 1.5, 3 and 180 days are the
   thresholds the sibling app uses, so the two pages point at the same playlists. */
const GAP_MULTIPLIER = 1.5
const GAP_THIN_VIDEOS = 3
const GAP_STALE_DAYS = 180
const MAX_GAP_ROWS = 6

/**
 * Which playlists the audience rewards more than the catalogue deserves.
 *
 * Pure arithmetic on the rows above — no Google call and no model, so the band stands on
 * every load. The ratio is against the channel's *own* median, which is what makes a
 * small channel and a large one read the same way.
 */
function playlistDemand(rows) {
  const medians = rows.map((row) => num(row.medianViews)).filter((value) => value !== null)
  const baseline = Math.round(medianOf(medians) || 0)
  if (baseline <= 0) return { baseline: 0, rows: [] }
  const now = Date.now()
  const out = []
  for (const row of rows) {
    const median = num(row.medianViews)
    if (median === null || median < GAP_MULTIPLIER * baseline) continue
    const newest = Date.parse(`${String(row.newestPublishedAt || '')}T00:00:00Z`)
    const ageDays = Number.isFinite(newest) ? Math.floor((now - newest) / 86_400_000) : 0
    const stale = ageDays > GAP_STALE_DAYS
    const thin = (num(row.videoCount) || 0) <= GAP_THIN_VIDEOS
    if (!stale && !thin) continue
    const ratio = median / baseline
    out.push({
      /* Thin first: a playlist with three videos is the concrete thing to fix, and it is
         usually stale too. The playlist id, not its title, because this is what a review
         may cite. */
      id: `${thin ? 'thin-playlist' : 'stale-playlist'}:${row.id}`,
      signal: thin ? 'thin-playlist' : 'stale-playlist',
      playlistId: row.id,
      topic: String(row.title || row.id).slice(0, 60),
      detail: `${ratio.toFixed(1)}× the channel median of ${baseline} views, on ${row.videoCount} videos — ${[
        stale ? `newest upload ${String(row.newestPublishedAt || '').slice(0, 10)}` : '',
        thin ? 'too few videos' : '',
      ]
        .filter(Boolean)
        .join(', ')}.`.slice(0, 160),
      ratio,
      /* Entity reads one channel at a time: there is no sibling report to say which other
         channel already covers this topic, so the field is empty rather than guessed. */
      coveredBy: [],
    })
  }
  return { baseline, rows: out.sort((left, right) => right.ratio - left.ratio).slice(0, MAX_GAP_ROWS) }
}

/**
 * The videos inside the ranked playlists, with their lifetime counts.
 *
 * One page each (`playlistItems.list`), then every id in as few batched `videos.list`
 * calls as Google allows — a per-video read would be hundreds of units for one table.
 */
async function playlistsInside(token, rows, calls) {
  const out = new Map()
  if (!rows.length) return out
  const listed = new Map()
  const crawled = await pool(rows, 4, async (row) => {
    const ids = []
    let pageToken = ''
    /* Every page of the playlist, not the first one: a row reading `Videos 80` beside
       `Sh / Lg 0 / 50` is two different sets on one line. `PAGES_PER_PLAYLIST` is the
       ceiling, and a row that hits it says so rather than pretending it counted all. */
    for (let page = 0; page < PAGES_PER_PLAYLIST; page += 1) {
      const url = new URL(`${YT_DATA}/playlistItems`)
      /* `contentDetails` is the id list; the title, length and view count come from
         `videos.list` below, which is one batch shared by all of them. */
      url.searchParams.set('part', 'contentDetails')
      url.searchParams.set('playlistId', row.id)
      url.searchParams.set('maxResults', String(VIDEOS_PER_CALL))
      if (pageToken) url.searchParams.set('pageToken', pageToken)
      const body = await data(token, 'playlistItems.list', url, calls)
      for (const item of body?.items || []) {
        const id = String(item?.contentDetails?.videoId || '')
        if (ID_RE.test(id)) ids.push(id)
      }
      pageToken = String(body?.nextPageToken || '')
      if (!pageToken) break
    }
    return { id: row.id, ids }
  })
  for (const entry of crawled) if (entry.ids.length) listed.set(entry.id, entry.ids)

  const stats = new Map()
  const every = [...new Set([...listed.values()].flat())]
  const chunks = []
  for (let at = 0; at < every.length; at += VIDEOS_PER_CALL) chunks.push(every.slice(at, at + VIDEOS_PER_CALL))
  const bodies = await pool(chunks, 4, (chunk) => {
    const url = new URL(`${YT_DATA}/videos`)
    url.searchParams.set('part', 'statistics,contentDetails,snippet')
    url.searchParams.set('id', chunk.join(','))
    return data(token, 'videos.list', url, calls)
  })
  for (const body of bodies) for (const item of body?.items || []) stats.set(String(item.id), item)

  for (const [id, ids] of listed) {
    out.set(
      id,
      playlistDetail(
        ids
          .map((videoId) => stats.get(videoId))
          .filter(Boolean)
          .map((item) => ({
            views: num(item.statistics?.viewCount) || 0,
            durationSeconds: secondsOf(item.contentDetails?.duration) || 0,
            publishedAt: String(item.snippet?.publishedAt || ''),
          })),
      ),
    )
  }
  return out
}

/**
 * The window's days, with the ones Analytics left out filled in as zero.
 *
 * Analytics omits a day with nothing on it rather than answering `0`, so a 28-day
 * window came back as 27 rows on a real channel and the chart drew 27 bars under an
 * axis that said 28. A missing day in a daily series is a day with no views, which is
 * `0` — the one place on this page where that is the measured answer.
 */
function seriesWithDays(rows, start, end) {
  const byDay = new Map(rows.map((row) => [String(row.day || ''), num(row.views)]))
  const first = Date.parse(`${String(start || '')}T00:00:00Z`)
  const last = Date.parse(`${String(end || '')}T00:00:00Z`)
  if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return rows
  const out = []
  for (let at = first; at <= last; at += 86_400_000) {
    const day = new Date(at).toISOString().slice(0, 10)
    out.push({ day, views: byDay.get(day) ?? 0 })
  }
  return out
}

/** Where the views came from, as Studio names it. */
function trafficOf(rows) {
  if (!rows) return null
  const total = rows.reduce((acc, row) => acc + (num(row.views) || 0), 0)
  return rows.slice(0, 6).map((row) => {
    const key = String(row.insightTrafficSourceType || '')
    const views = num(row.views) || 0
    return {
      name: YT_TRAFFIC_NAMES[key] || key || 'Unknown',
      views,
      share: total ? Number(((views / total) * 100).toFixed(1)) : 0,
    }
  })
}

/**
 * Six counts, the daily series, the videos and the traffic for one channel.
 *
 * Throws only when there is nothing to read with — no usable account, no live
 * token, no channel. Everything Google refuses after that is a named gap in
 * `calls` and a `null` field, because a page that throws away the answer it
 * already has is worse than a page with one dash on it.
 */
async function dashboard({ account = '', channel = '', days = DEFAULT_DAYS, force = false } = {}) {
  const rows = accountsOf(CONNECTOR).filter(
    (row) => row.hasToken === true && row.status === 'connected',
  )
  const wanted = String(account || '')
  const row = wanted
    ? rows.find((entry) => entry.localpart === wanted || entry.email === wanted)
    : rows[0]
  if (!row) {
    throw new Error(
      wanted
        ? `No YouTube Studio account called ${wanted} is signed in on this machine.`
        : 'No YouTube Studio account on this machine is answering. Sign in on this page first.',
    )
  }

  const span = Math.min(MAX_DAYS, Math.max(1, Math.round(Number(days)) || DEFAULT_DAYS))
  const window = ytWindow(span)
  /* **One window for the catalogue and for everything the decay block prints**, so a
     row's view count and the `Now /day` beside it can never be different spans. On the
     90-day chip that is the page's own window, reused rather than recomputed — two
     `Date.now()` calls either side of midnight would otherwise date the two halves a day
     apart. On any other chip it is `DECAY_DAYS` regardless, and the block carries it so
     the page can say so. */
  const decayWindow = span === DECAY_DAYS ? window : ytWindow(DECAY_DAYS)
  const scopes = Array.isArray(row.scopes) ? row.scopes : []
  /* Reading a number and being allowed to read it are different questions. This
     is the grant's answer, not the call's: a scope that is present but whose
     call fails must not be reported as a missing permission — the banner for
     that is `calls`, which says what Google actually said. */
  const canAnalytics = scopes.includes('yt-analytics.readonly')
  const canComments = scopes.includes('youtube.force-ssl')

  /* An empty `channel` means "whichever channel this account leads with", so the
     cache can be consulted before the channel is resolved — a visit that is
     served from the file then costs Google nothing at all. **The calendar is not
     in the key**: `window.start` moves every day, and a key built on it guaranteed
     one full read a day. The payload carries the window it was read for. */
  const asked = String(channel || '')
  const key = [
    row.localpart,
    ID_RE.test(asked) ? asked : 'first',
    span,
    scopes.slice().sort().join(','),
  ].join('|')
  const stored = cache.entries()
  const answered = answerFrom(stored, key, {
    force,
    ttlMs: CACHE_MS,
    matches: sameWindow(window),
    usable: readableStore,
  })
  if (answered) return answered

  const calls = []
  const token = await accessToken(CONNECTOR, row.localpart)
  /* The same union the roster drew: what the grant answers, plus what was bound by
     name. Resolving only from `ytChannels` is what made a brand channel impossible
     to open even after it was added. */
  const owned = await channelsOf(token, {
    live: await ytChannels(token),
    bound: Array.isArray(row.channels) ? row.channels : [],
  })
  /* `ytChannels` answers `[]` for "owns none" and for "the call was refused"
     alike — it is the composer's helper and a preview must never throw. Both
     mean this page has no channel to show, so the sentence names both ways out
     instead of guessing which happened. */
  const picked = asked
    ? owned.find((item) => String(item.id) === asked) || null
    : owned[0]
  if (!picked) {
    throw new Error(
      asked
        ? `@${CONNECTOR}:${row.localpart}: ${asked} is not a channel this account offers. Add it on this tab — paste its Studio link, @handle or UC… id — or sign in again if it was there before.`
        : `@${CONNECTOR}:${row.localpart}: no channel came back for this account — sign in with the account that manages one, or add a channel on this tab.`,
    )
  }

  /* **The numbers belong to a grant, not to the account.** A consent signs in as one
     channel and its token reads that channel's analytics; the account's own token
     answers a different channel with `403`. So a channel with its own grant is read
     with it, and a channel bound by name falls back to the account's grant — which
     is what `accessToken` already does when the channel has none. */
  const channelToken = await accessToken(CONNECTOR, row.localpart, picked.id)

  const ids = `channel==${picked.id}`

  /* One query per question, all in flight together: nine round trips in sequence
     is nine latencies for one screen. */
  const [current, previous, series, byVideo, traffic, byPlaylist, money, moneyBefore] = await Promise.all([
    canAnalytics
      ? query(
          channelToken,
          { ids, startDate: window.start, endDate: window.end, metrics: METRICS },
          calls,
          'reports.query · totals',
        )
      : null,
    canAnalytics
      ? query(
          channelToken,
          { ids, startDate: window.prevStart, endDate: window.prevEnd, metrics: METRICS },
          calls,
          'reports.query · previous window',
        )
      : null,
    canAnalytics
      ? query(
          channelToken,
          {
            ids,
            startDate: window.start,
            endDate: window.end,
            dimensions: 'day',
            metrics: 'views',
            sort: 'day',
          },
          calls,
          'reports.query · daily series',
        )
      : null,
    canAnalytics
      ? query(
          channelToken,
          {
            ids,
            startDate: window.start,
            endDate: window.end,
            dimensions: 'video',
            metrics: 'views,estimatedMinutesWatched,likes,comments',
            sort: '-views',
            maxResults: 50,
          },
          calls,
          'reports.query · videos',
        )
      : null,
    canAnalytics
      ? query(
          channelToken,
          {
            ids,
            startDate: window.start,
            endDate: window.end,
            dimensions: 'insightTrafficSourceType',
            metrics: 'views',
            sort: '-views',
            maxResults: 25,
          },
          calls,
          'reports.query · traffic sources',
        )
      : null,
    /* The playlist ranking is a second dimension on the same window, so it costs
       one query and the whole table. */
    canAnalytics
      ? query(
          channelToken,
          {
            ids,
            startDate: window.start,
            endDate: window.end,
            dimensions: 'playlist',
            metrics: 'views,estimatedMinutesWatched',
            sort: '-views',
            maxResults: 25,
          },
          calls,
          'reports.query · playlists',
        )
      : null,
    /* Revenue is deliberately its own request: a grant without the monetary scope
       must cost the revenue tile and nothing else. */
    canAnalytics
      ? query(
          channelToken,
          { ids, startDate: window.start, endDate: window.end, metrics: MONEY },
          calls,
          'reports.query · revenue',
        )
      : null,
    canAnalytics
      ? query(
          channelToken,
          { ids, startDate: window.prevStart, endDate: window.prevEnd, metrics: MONEY },
          calls,
          'reports.query · revenue, previous window',
        )
      : null,
  ])

  const totals = current ? totalsOf(current[0], money?.[0]) : null
  const before = previous ? totalsOf(previous[0], moneyBefore?.[0]) : null

  let videos = []
  let videoCount = null
  let lifetime = false
  let decay = null
  /* Every ranked id, joined to one batched `videos.list`: the rendered table is the
     top ten, but the decay block judges the tail too, and 50 ids cost the same single
     unit as 10. One map, reused below for the comment rows' titles. */
  const metaById = new Map()
  const ranked = (byVideo || [])
    .map((entry) => String(entry.video || ''))
    .filter((id) => ID_RE.test(id))
  if (byVideo) videoCount = byVideo.length

  /* **Four independent reads, one latency.** These were four `await`s in a row, and
     together they are most of a cold read: the ranked videos' metadata, the whole
     catalogue the decay panel judges, the unreplied comments and the playlists inside
     the ranking answer four different questions and none of them needs another's
     answer. `pool` keeps Google's own concurrency ceiling inside each one. */
  const [meta, catalogue, threadsRead, rankedPlaylists] = await Promise.all([
    byVideo ? videoMeta(channelToken, ranked, calls) : null,
    byVideo ? catalogueOf(channelToken, picked, decayWindow, calls) : null,
    canComments ? unreplied(channelToken, picked, calls) : null,
    playlistsOf(channelToken, picked, byPlaylist, calls),
  ])
  for (const [id, item] of meta || []) metaById.set(id, item)
  let threads = threadsRead || { comments: null, unreplied: null }
  const playlists = rankedPlaylists

  if (byVideo) {
    videos = byVideo
      .map((entry) => {
        const id = String(entry.video || '')
        if (!ID_RE.test(id)) return null
        const item = meta.get(id)
        return {
          id,
          title: String(item?.snippet?.title || id),
          privacy: String(item?.status?.privacyStatus || ''),
          views: num(entry.views),
          minutes: num(entry.estimatedMinutesWatched),
          likes: num(entry.likes),
          comments: num(entry.comments),
          durationSeconds: secondsOf(item?.contentDetails?.duration),
          published: String(item?.snippet?.publishedAt || '').slice(0, 10),
          /* Lifetime views per video, from the same call: the window's count is what a
             decay ratio is measured against, and it is the one number Analytics does
             not give. `null` when Google did not return it, never `0`. */
          lifetimeViews: num(item?.statistics?.viewCount),
        }
      })
      .filter(Boolean)
      .slice(0, 10)
    /* The Decay panel judges the catalogue, not the ten rows the table draws: an upload
       nobody has watched since 2024 is only reachable from here. The window is the
       decay window (`DECAY_DAYS`), not the period chip's, and it travels in the block. */
    if (catalogue?.length) {
      decay = decayOf({
        videos: catalogue.map((video) => ({
          id: video.id,
          title: video.title,
          published: video.publishedAt,
          privacy: video.privacy,
          lifetimeViews: video.lifetimeViews,
          windowViews: video.windowViews,
        })),
        windowDays: decayWindow.days,
        windowStart: decayWindow.start,
        windowEnd: decayWindow.end,
      })
    }
  } else {
    const fallback = await fallbackVideos(channelToken, picked, calls)
    videos = fallback.videos
    videoCount = fallback.videoCount
    lifetime = fallback.lifetime
  }

  /* Titles for the videos the comment rows point at, so the second table's
     "Video" column is a title and not a `UC…` id. Free when the id already came back
     in the ranked batch above — the tail of it is in `metaById` too, so a comment on
     video #37 costs no second call. */
  const missing = (threads.comments || [])
    .map((entry) => entry.videoId)
    .filter((id) => ID_RE.test(id) && !metaById.has(id) && !videos.some((video) => video.id === id))
  if (missing.length) {
    const rest = await videoMeta(channelToken, [...new Set(missing)], calls)
    for (const [id, item] of rest) metaById.set(id, item)
  }
  threads.comments = (threads.comments || []).map((entry) => ({
    ...entry,
    videoTitle: String(
      metaById.get(entry.videoId)?.snippet?.title ||
        videos.find((video) => video.id === entry.videoId)?.title ||
        entry.videoId,
    ),
  }))

  const quota = quotaWhy(calls)
  /* The metrics query **is** the answer: without it every tile is a dash and the rest
     of this payload is furniture. A refused one is a read that did not happen, which
     is a different fact from "nothing happened in the window" — so it is neither
     painted over good numbers nor stored. A rate limit arrives without the word
     "quota", and a stored refusal would serve an empty dashboard from the file,
     instantly, until another read succeeded. This is the one place the whole page
     goes blank, so it is the one place both rules have to hold. */
  const refused = canAnalytics && current === null
  const answer = keptAnswer({ kept: stored?.[key], calls, refused, quota })
  if (answer) return answer

  const value = {
    key,
    readAt: new Date().toISOString(),
    cached: false,
    /* How long a stored answer stays good, so the page can print the rule rather
       than hardcoding a number that drifts from this constant. */
    cacheTtlMs: CACHE_MS,
    channel: {
      id: String(picked.id),
      title: String(picked.title || picked.id),
      handle: String(picked.handle || ''),
      url: String(picked.url || `https://studio.youtube.com/channel/${picked.id}`),
      subscribers: num(picked.subscribers),
      videos: num(picked.videos),
      /* Lifetime views for the whole channel. It rides a `channels.list` this read
         already made, so it costs nothing and gives the window's views something
         to be a fraction of. */
      lifetimeViews: num(picked.views),
      /* Whether this channel is one Google enumerated or one bound by name: the
         page prints the second kind's provenance rather than pretending both are
         the same thing. */
      bound: picked.bound === true,
    },
    window: {
      days: span,
      start: window.start,
      end: window.end,
      prevStart: window.prevStart,
      prevEnd: window.prevEnd,
    },
    scopes: {
      analytics: canAnalytics,
      revenue: canAnalytics && money !== null,
      comments: canComments,
    },
    totals,
    previous: before,
    series: series
      ? seriesWithDays(
          series.map((entry) => ({ day: String(entry.day || ''), views: num(entry.views) || 0 })),
          window.start,
          window.end,
        )
      : null,
    videos,
    videoCount,
    /* Every upload with the decay window's views: the Decay panel's input, and the only
       reader of that window. `null` when the uploads playlist could not be listed, which
       is not the same as an empty channel. */
    catalogue,
    /* `null` without Analytics: a window view count is the "now" half of every ratio,
       and a card that printed today's lifetime pace as zero decay would be inventing
       the one number it cannot compute. */
    decay,
    channelVideos: num(picked.videos),
    lifetime,
    playlists,
    /* The `Demand · N playlists` band of the Playlists card: arithmetic on the rows above,
       never a model's answer. */
    playlistDemand: playlistDemand(playlists || []),
    traffic: trafficOf(traffic),
    comments: threads.comments,
    unreplied: threads.unreplied,
    calls,
    /* Analytics is not unit-metered; the Data API is, at 10,000 units a day, and
       every `.list` above is one unit. The channel pick is the read the connector
       helper made before this list existed, so it is counted here rather than
       vanished. Print what this read actually spent. */
    quotaUnits: 1 + calls.filter((entry) => /\.list/.test(entry.call)).length,
  }
  /* A refused scope is a stable fact of the grant and worth storing; a refused
     metrics query is not, and neither is any answer a quota touched, because both
     would come back refused for as long as the file holds them. The store is re-read
     here so a write that landed during this read is merged, not lost. */
  if (!quota && !refused) cache.store(key, value)
  return value
}

/* ── adding a channel Google does not enumerate ───────────────────── */

/**
 * Bind one channel to the account that manages it.
 *
 * The gap this closes: `channels.list?mine=true` answers the login's own channel
 * and nothing else, so a brand account — the channel a person actually came to
 * read — is unreachable from this tab even though the grant may read it. Three
 * steps, in this order, and **nothing is written until all three are done**:
 *
 *   1. **Resolve** the reference (a Studio link, `@handle`, bare handle or `UC…`
 *      id) into a channel, from public data. First, so the answer names the channel
 *      instead of echoing the id a person pasted — "Artis Studio, 12 videos" is a
 *      confirmation, "added" is not.
 *   2. **Check the grant** with one Analytics probe. A refusal is a refusal and
 *      writes nothing; "could not check" (a spent quota, a refused token) still
 *      binds, because a clock is not a fact about the channel.
 *   3. **Record** the binding on the account row (`oauth-accounts.json`), which is
 *      where every reader — the roster, the mention, the composer — already looks.
 *
 * Idempotent by construction: a channel that is already live or already bound is
 * answered `already`, with no second row and no probe spent on it.
 */
async function addChannel({ account = '', channel = '' } = {}) {
  const rows = accountsOf(CONNECTOR).filter(
    (row) => row.hasToken === true && row.status === 'connected',
  )
  const wanted = String(account || '')
  const row = wanted
    ? rows.find((entry) => entry.localpart === wanted || entry.email === wanted)
    : rows[0]
  if (!row) {
    throw new Error(
      wanted
        ? `No YouTube Studio account called ${wanted} is signed in on this machine, so nothing was added.`
        : 'No YouTube Studio account on this machine is answering. Sign in on this page first, then add a channel.',
    )
  }

  const parsed = parseChannelRef(channel)
  if (!parsed) throw new Error(`${NOT_A_REFERENCE} Nothing was added.`)

  const token = await accessToken(CONNECTOR, row.localpart)
  const resolved = await resolveChannel(token, parsed)
  const live = await ytChannels(token)
  const bound = Array.isArray(row.channels) ? row.channels : []
  const existing = (await channelsOf(token, { live, bound })).find((entry) => entry.id === resolved.id)
  if (existing) {
    return {
      ok: true,
      already: true,
      account: row.localpart,
      channel: { ...existing, ...resolved, bound: existing.bound },
      verified: true,
      detail: `${resolved.title} is already on @${row.localpart} — nothing changed.`,
    }
  }

  const verdict = await verifyRead(await accessToken(CONNECTOR, row.localpart, resolved.id), resolved.id)
  if (verdict.readable === false) {
    return {
      ok: false,
      code: 'not_readable',
      already: false,
      account: row.localpart,
      channel: resolved,
      /* The way out is named, and it is the one that works: a Google grant signs in
         **as one channel**, so a brand account of the same login is added by signing
         in again for it, not by pasting its link. Both halves are in the sentence
         because both are true of different people. */
      detail: `${resolved.title} was found, but this grant cannot read it — ${verdict.why} Nothing was added. A Google sign-in covers one channel at a time, so a channel under another grant of this login is added by signing in again and choosing it.`,
    }
  }

  rosterCache = null
  accountStore.addChannel({
    connector: CONNECTOR,
    account: row.localpart,
    channel: { id: resolved.id, title: resolved.title, handle: resolved.handle },
  })

  return {
    ok: true,
    already: false,
    account: row.localpart,
    channel: { ...resolved, bound: true },
    verified: verdict.readable,
    detail:
      verdict.readable === true
        ? `${resolved.title} is added and readable.`
        : `${resolved.title} is added, but the grant could not be checked just now — ${verdict.why}. The tab says what it sees on its next read.`,
  }
}

/**
 * Drop a binding.
 *
 * Only a bound channel can go: a live one is answered by Google on every visit, so
 * removing it here would be undone by the next roster read — the page offers the
 * verb on the rows the token did not enumerate, and this is the half that writes.
 */
function removeChannel({ account = '', channel = '' } = {}) {
  const id = String(channel?.id ?? channel ?? '')
  rosterCache = null
  const row = accountStore.removeChannel({ connector: CONNECTOR, account, channel: id })
  return { ok: true, account: row.localpart, channel: id, detail: `${id} is no longer on @${row.localpart}.` }
}

module.exports = {
  CACHE_MS,
  CACHE_FILE,
  keptAnswer,
  viewsByUpload,
  DEFAULT_DAYS,
  roster,
  dashboard,
  addChannel,
  removeChannel,
}
