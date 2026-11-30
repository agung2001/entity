/**
 * The three panels a model writes: **Audience**, **Content Gap** and **Trendjacking**.
 *
 * One shape for all three, because they are the same kind of thing: a person presses a
 * button, one harness turn reads the report this page already holds, and the answer is
 * stored as a *reading* — never as a number. Two rules follow from that and both are
 * load-bearing:
 *
 *   1. **A reading is never counted as a measurement.** Every figure a panel prints is
 *      either arithmetic on the cached report or the model's sentence, and the footer
 *      names which harness wrote it and when. The page's `—`/`0` rule stops here: a
 *      panel with no reading says so instead of inventing a profile.
 *   2. **A citation has to exist in what was sent.** An idea that names a video id (or
 *      a trend row) the prompt did not contain is dropped before the panel sees it, so
 *      the model cannot invent an upload or a headline and have it printed as one.
 *
 * The prompt input is bounded in `digestOf`, so a month of a channel's comments cannot
 * turn one press into a megabyte of context. The ceiling is named there.
 *
 * `ponytail:` one turn per press, no streaming and no tool use — upgrade: stream the
 * answer into the panel once a harness that can answer in chunks is worth the plumbing.
 * A reading is kept for a week and keyed by the window it was written for, so pressing
 * the button twice on one afternoon is free.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { runOneShot, lastJson } = require('../../oneshot.cjs')

/* `ENTITY_HOME` first, exactly like every other store: a test must never write the
   developer's real `~/.entity`. */
const ROOT = process.env.ENTITY_HOME
  ? path.resolve(process.env.ENTITY_HOME)
  : path.join(os.homedir(), '.entity')
const FILE = path.join(ROOT, 'youtube-studio-reading.json')
const SCHEMA = 1
/* A reading is about a month of uploads and a week of comments; a week out of date is
   an old reading of a new channel, which the panel names rather than hides. */
const KEEP_MS = 7 * 24 * 60 * 60_000
const TIMEOUT_MS = 120_000

/* What each kind may answer. Every list is capped and every string clipped, so a model
   that ignores the brief produces a shorter panel rather than a broken page. */
const KINDS = {
  audience: { lists: ['segments', 'wants', 'makeNext'], max: 5 },
  gap: { lists: ['ideas'], max: 6 },
  trendjacking: { lists: ['ideas'], max: 5 },
  playlists: { lists: ['reviews'], max: 6 },
}

const clip = (value, limit) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit)
const list = (value) => (Array.isArray(value) ? value : [])

/**
 * The part of the report a panel may read.
 *
 * Bounded on purpose: the twelve best videos, the ten waiting comments, the playlist
 * rows and the decay bands. A prompt carrying all fifty videos and three hundred
 * comments is slower, dearer and no better — the panel is about the shape of a
 * channel, not about every row of it.
 */
function digestOf(payload = {}) {
  const videos = list(payload.videos).slice(0, 12).map((video) => ({
    id: clip(video.id, 32),
    title: clip(video.title, 120),
    views: video.views,
    lifetimeViews: video.lifetimeViews,
    published: clip(video.published, 10),
    durationSeconds: video.durationSeconds,
    likes: video.likes,
    comments: video.comments,
  }))
  const comments = list(payload.comments).slice(0, 10).map((entry) => ({
    videoId: clip(entry.videoId, 32),
    text: clip(entry.text, 240),
    likes: entry.likes,
    waitingDays: entry.waitingDays,
  }))
  const playlists = list(payload.playlists).slice(0, 8).map((row) => ({
    title: clip(row.title, 80),
    videoCount: row.videoCount,
    lifetimeViews: row.lifetimeViews,
    medianViews: row.medianViews,
    growth: row.growth,
    newestPublishedAt: clip(row.newestPublishedAt, 10),
  }))
  return {
    channel: {
      title: clip(payload.channel?.title, 80),
      handle: clip(payload.channel?.handle, 40),
      subscribers: payload.channel?.subscribers,
      lifetimeViews: payload.channel?.lifetimeViews,
      videoCount: payload.channel?.videos,
    },
    window: payload.window || null,
    totals: payload.totals || null,
    previous: payload.previous || null,
    videos,
    comments,
    playlists,
    decay: payload.decay
      ? {
          judged: payload.decay.judged,
          decaying: payload.decay.decaying,
          bands: payload.decay.bands,
          titles: list(payload.decay.rows).slice(0, 6).map((row) => clip(row.title, 90)),
        }
      : null,
    traffic: list(payload.traffic).slice(0, 6),
    demand: payload.playlistDemand
      ? { baseline: payload.playlistDemand.baseline, rows: list(payload.playlistDemand.rows) }
      : null,
  }
}

const COMMON = [
  'You are writing one panel of a YouTube Studio report for the channel described',
  'below. The data is everything you get: use its numbers and titles exactly.',
  '',
  'Rules:',
  '- Answer ONLY with one JSON object, no prose before or after, no code fence.',
  '- Never invent a video id, a title, a headline, a product or a number.',
  '- Cite a video only by an id that appears in the data below, and a trend only by',
  '  the exact title and source given.',
  '- Write short sentences a channel owner can act on this week.',
].join('\n')

const JSON_SHAPES = {
  audience: [
    '{"summary": string, "segments": [{"name": string, "why": string}],',
    ' "wants": [string], "makeNext": [{"title": string, "angle": string}]}',
  ].join('\n'),
  gap: '{"ideas": [{"topic": string, "why": string, "firstStep": string, "videoId": string, "videoTitle": string}]}',
  trendjacking:
    '{"ideas": [{"topic": string, "why": string, "firstStep": string, "trend": string, "source": string}]}',
  playlists: '{"verdict": string, "reviews": [{"id": string, "why": string, "firstStep": string}]}',
}

const LIMITS = {
  audience:
    'At most 4 segments, 5 wants and 5 ideas. `name` under 60 chars, `why` and `angle` under 160. A segment is a group of viewers, not a topic.',
  gap:
    'At most 6 ideas. `topic` under 90 chars, `why` and `firstStep` under 160. `videoId` must be one of the ids in the data; `videoTitle` must be that id\'s title.',
  trendjacking:
    'At most 5 ideas. `topic` under 90 chars, `why` and `firstStep` under 160. `trend` must be one of the trend titles given (exactly) and `source` that trend\'s source.',
  playlists:
    'One verdict paragraph under 600 chars — what these playlists add up to and which one to fix first. Then at most 6 reviews; `id` must be one of the demand ids given, `why` and `firstStep` under 160.',
}

function promptFor(kind, digest, trends) {
  const lines = [
    `The panel: ${kind === 'gap' ? 'Content Gap' : kind === 'audience' ? 'Audience' : 'Trendjacking'}.`,
    '',
    COMMON,
    '',
    `Answer with this shape:\n${JSON_SHAPES[kind]}`,
    '',
    LIMITS[kind],
    '',
    'The channel report:',
    '```json',
    JSON.stringify(digest),
    '```',
  ]
  if (kind === 'trendjacking') {
    lines.push(
      '',
      'Today\'s trends from this workspace\'s news feeds (title · source):',
      '```json',
      JSON.stringify(trends),
      '```',
    )
  }
  if (kind === 'playlists') {
    lines.push(
      '',
      'The playlists are lifetime figures: `medianViews` is per video across the playlist\'s\nwhole life, and the demand rows above are the ones the arithmetic picked out.',
    )
  }
  if (kind === 'gap') {
    lines.push(
      '',
      'There is no sales data here on purpose: an idea has to be earned by the',
      'channel\'s own uploads and what its comments ask for.',
    )
  }
  return lines.join('\n')
}

/* ── validating one answer ──────────────────────────────────────────────────
   The model's object is turned into the panel's own shape here, and anything that
   cannot be checked is dropped. A shape with none of its lists is a failure, not an
   empty panel: the sentence says the answer was unusable so the person can press
   again instead of reading three blank cards. */

function audienceOf(answer, digest) {
  const segments = list(answer.segments)
    .map((entry) => ({ name: clip(entry?.name, 60), why: clip(entry?.why, 160) }))
    .filter((entry) => entry.name && entry.why)
    .slice(0, 4)
  const wants = list(answer.wants)
    .map((entry) => clip(entry, 120))
    .filter(Boolean)
    .slice(0, 5)
  const ids = new Set(digest.videos.map((video) => video.id))
  const makeNext = list(answer.makeNext)
    .map((entry) => ({
      title: clip(entry?.title, 90),
      angle: clip(entry?.angle, 160),
      videoId: ids.has(clip(entry?.videoId, 32)) ? clip(entry.videoId, 32) : '',
    }))
    .filter((entry) => entry.title && entry.angle)
    .slice(0, 5)
  const summary = clip(answer.summary, 600)
  if (!summary || (!segments.length && !wants.length && !makeNext.length)) return null
  return { summary, segments, wants, makeNext }
}

function ideasOf(answer, digest) {
  const byId = new Map(digest.videos.map((video) => [video.id, video.title]))
  return list(answer.ideas)
    .map((entry) => {
      const id = clip(entry?.videoId, 32)
      return {
        topic: clip(entry?.topic, 90),
        why: clip(entry?.why, 160),
        firstStep: clip(entry?.firstStep, 160),
        videoId: byId.has(id) ? id : '',
        videoTitle: byId.has(id) ? byId.get(id) : '',
      }
    })
    .filter((entry) => entry.topic && entry.why && entry.firstStep)
    .filter((entry) => byId.size === 0 || entry.videoId)
    .slice(0, 6)
}

function trendjackingOf(answer, digest, trends) {
  const byTrend = new Map(trends.map((row) => [row.title, row]))
  return list(answer.ideas)
    .map((entry) => {
      const title = clip(entry?.trend, 160)
      const trend = byTrend.get(title)
      if (!trend) return null
      return {
        topic: clip(entry?.topic, 90),
        why: clip(entry?.why, 160),
        firstStep: clip(entry?.firstStep, 160),
        trend: trend.title,
        source: trend.source,
        trendUrl: trend.url || null,
      }
    })
    .filter((entry) => entry && entry.topic && entry.why && entry.firstStep)
    .slice(0, 5)
}

function playlistsOf(answer, digest) {
  const known = new Set((digest.demand?.rows || []).map((row) => row.id))
  const verdict = clip(answer.verdict, 600)
  const reviews = list(answer.reviews)
    .map((entry) => ({
      id: clip(entry?.id, 80),
      why: clip(entry?.why, 160),
      firstStep: clip(entry?.firstStep, 160),
    }))
    .filter((entry) => known.has(entry.id) && entry.why)
    .slice(0, 6)
  if (!verdict) return null
  return { verdict, reviews }
}

const validators = {
  audience: audienceOf,
  gap: ideasOf,
  trendjacking: trendjackingOf,
  playlists: playlistsOf,
}

/* ── the store ────────────────────────────────────────────────────────────── */

function readStore() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'))
    if (raw?.schema !== SCHEMA || typeof raw?.entries !== 'object') return {}
    return raw.entries || {}
  } catch {
    return {}
  }
}

function writeStore(entries) {
  const body = `${JSON.stringify({ schema: SCHEMA, entries }, null, 2)}\n`
  try {
    fs.mkdirSync(ROOT, { recursive: true })
    const staged = `${FILE}.${process.pid}.tmp`
    fs.writeFileSync(staged, body, 'utf8')
    fs.renameSync(staged, FILE)
  } catch {
    /* a read-only home: the reading is shown once and not remembered */
  }
}

/* A reading belongs to a channel and a window: the same channel read for another month
   is another answer, and swapping them would print last quarter's audience over this
   quarter's numbers. */
const keyOf = (kind, payload) =>
  [kind, payload?.channel?.id || '', payload?.window?.start || '', payload?.window?.end || ''].join('|')

/** The stored reading for this channel and window, or `null` when there is none. */
function readingOf({ kind, payload } = {}) {
  if (!KINDS[kind] || !payload) return null
  const entry = readStore()[keyOf(kind, payload)]
  if (!entry?.reading || !Number.isFinite(entry.at)) return null
  if (Date.now() - entry.at > KEEP_MS) return null
  return entry
}

/**
 * One press: run the harness once, validate, store, answer.
 *
 * A refused or unusable answer throws with the sentence the panel prints — it is never
 * stored, so a failure cannot come back as a reading on the next visit.
 */
async function analyse({
  kind = '',
  payload = null,
  harness = '',
  model = '',
  trends = [],
  force = false,
} = {}) {
  const id = String(kind || '')
  if (!KINDS[id]) throw new Error(`There is no ${id || 'unnamed'} panel on this page.`)
  if (!payload) throw new Error('Read the dashboard first: there is no report to read.')
  const spec = String(harness || '').trim()
  if (!spec) throw new Error('No entity in this workspace has a harness to write this with.')

  const stored = readingOf({ kind: id, payload })
  if (stored && !force) return stored

  const digest = digestOf(payload)
  /* Ten headlines is a snapshot, not a feed: a trend panel that lists the same trend
     twice wastes a row of the answer. */
  const snapshot = id === 'trendjacking'
    ? list(trends)
        .map((row) => ({
          title: clip(row.title, 160),
          source: clip(row.provenance || row.source, 80),
          url: /^https?:\/\//.test(String(row.url || '')) ? String(row.url) : '',
        }))
        .filter((row) => row.title)
        .slice(0, 10)
    : []
  if (id === 'trendjacking' && !snapshot.length) {
    throw new Error('No trend feed has anything for this workspace yet, so there is nothing to ride.')
  }

  const answer = await runOneShot({
    harness: spec,
    model: String(model || ''),
    instruction: promptFor(id, digest, snapshot),
    prompt: 'Write the panel now. One JSON object, nothing else.',
    timeoutMs: TIMEOUT_MS,
    label: `youtube ${id}`,
  })
  const parsed = lastJson(answer.text)
  if (!parsed) throw new Error(`${answer.harness || spec} answered no JSON, so nothing was written.`)
  /* A validator answers the panel's own shape, never a bare array: `gap` and
     `trendjacking` return lists, and returning the array itself made the panel read
     `reading.ideas` off an array — the turn ran, the answer was valid, and the panel
     still crashed. */
  const valid = validators[id](parsed, digest, snapshot)
  const reading = Array.isArray(valid) ? (valid.length ? { ideas: valid } : null) : valid
  if (!reading) {
    throw new Error(
      `${answer.harness || spec} answered something this panel cannot show — no usable rows after validation, so nothing was written.`,
    )
  }

  const entry = {
    at: Date.now(),
    kind: id,
    agent: String(answer.harness || spec),
    model: String(answer.model || model || ''),
    reading,
    sources: {
      videos: digest.videos.length,
      comments: digest.comments.length,
      trends: snapshot.length,
      windowStart: payload?.window?.start || '',
      windowEnd: payload?.window?.end || '',
    },
  }
  const entries = readStore()
  entries[keyOf(id, payload)] = entry
  writeStore(entries)
  return entry
}

module.exports = { FILE, KEEP_MS, readingOf, analyse, digestOf }
