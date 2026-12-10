#!/usr/bin/env node
/**
 * One command for a README recording or a screenshot: seed the invented demo
 * profile, serve it, print where it is.
 *
 * Nothing here touches the real profile — the seeder writes `.tmp/demo/` and the
 * server is pointed at it with `ENTITY_HOME` **and** a scratch home (`HOME`, and
 * `USERPROFILE` on Windows — the ssh reader resolves `~` against it), so no real
 * host, account or path can
 * reach a frame. No caller sets an environment variable.
 *
 *   npm run demo                              # serve, stay in the foreground
 *   npm run demo -- --port 5299               # another port
 *   npm run demo -- --screenshot machines     # one settled still, then exit
 *   npm run demo -- --no-serve                # seed and print, no server
 *   npm run demo -- --keep                    # reuse what is already seeded
 *
 * Then, in another terminal, the README clips:
 *
 *   npm run media:record
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { DEMO, seedDemo } from './demo-profile.mjs'
import { homeEnv } from './demo-home.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/* The connector ids are the catalog's, not a second list: a connector added there
   gets a still here without this file being edited. */
const { INSTALLABLE } = createRequire(import.meta.url)('../electron/connector-catalog.cjs')
/* The decay card's own engine, so the invented uploads below are judged by the same
   arithmetic the page uses rather than by a second copy of it here. */
const { decayOf } = createRequire(import.meta.url)('../electron/connectors/youtube-studio/decay.cjs')
const args = process.argv.slice(2)
const argOf = (name, fallback = '') => {
  const at = args.indexOf(name)
  return at >= 0 ? args[at + 1] : fallback
}

const PORT = Number(argOf('--port', 5183))
const SHOT = argOf('--screenshot')
const SHOTS = path.join(ROOT, '.tmp', 'demo-shots')
const VIEW = { width: 1440, height: 1000 }
/* A connector page is the one still that is *the subject* rather than background:
   the document it illustrates explains that page, so cutting the card in half at
   the fold hides the half being explained. `--screenshot connector-*` therefore
   grows the frame to the page's own scroll height (never shrinks below `VIEW`).
   Every other route keeps the 16:10 frame the README's clips are cut from. */
const FITS_PAGE = Boolean(SHOT && SHOT.startsWith('connector-'))
const MAX_FIT = 2200
const wait = (page, ms) => page.waitForTimeout(ms)

/* Tailscale's page reads a daemon on *this* machine, and the tailnet name, IPv4
   and account it answers with are none of a document's business. So that one
   still answers the page's own two calls itself, with an invented tailnet: the
   link and the QR point at a name that resolves nowhere, and the code in the
   picture is a dummy. `100.101.102.103` is carrier-grade NAT space, so nothing
   there is reachable either. */
const TAILNET = {
  state: 'running',
  version: '1.86.2',
  dnsName: `${DEMO.hostname}.northwind-studio.ts.net`,
  ipv4: '100.101.102.103',
  magicdnsSuffix: 'northwind-studio.ts.net',
  magicdnsEnabled: true,
  hostName: DEMO.hostname,
  error: '',
  /* The still is of a checkout — that is what the docs describe and what the
     recording runs in — so the card says `npm run dev:lan`, not the packaged
     app's own-build wording. */
  mode: 'checkout',
}
const SERVING = {
  running: true,
  port: 5183,
  url: `http://${DEMO.hostname}.northwind-studio.ts.net:5183`,
  addressKind: 'magicdns',
  startedAt: new Date().toISOString(),
  pid: 4242,
}

/* YouTube Studio's page reads a channel's numbers from Google with the grant this
   machine holds, and the titles, view counts and commenters of a real upload list
   are none of a document's business. So this still answers the page's own two calls
   with an invented channel belonging to the demo profile's own `press@northwind.example`
   — and the decay block is computed by the page's **own engine** from the invented
   uploads below, so the card in the picture is the card that arithmetic really
   produces rather than a table drawn by hand.

   `// ponytail:` a fixed month, computed once at load, not a rolling read: a still is a
   picture of a page, and a date that moved between two runs would make the picture
   hard to diff. */
const YT_END = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)
/* Whole days back from the report's own window end, so an age and a publish date can
   never disagree about which day the window closed. */
const ytBack = (days) =>
  new Date(Date.parse(`${YT_END}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
const ytIso = (days) => `${ytBack(days)}T09:00:00.000Z`

/* A month of weekdays with one launch spike: the shape the chart exists to show, with
   a bump for the rolling average to smooth and a quiet week either side of it. */
const YT_DAILY = [
  9640, 11250, 12180, 10940, 13620, 15240, 8940,
  10120, 11860, 12440, 10980, 41200, 18760, 14220,
  11380, 10640, 12480, 13110, 11420, 8630, 7920,
  9870, 11460, 12010, 10540, 13980, 14870, 9410,
]
const YT_WINDOW_VIEWS = YT_DAILY.reduce((sum, value) => sum + value, 0)

/* Every count a tile reads, derived from the window's own views so the six tiles and
   the chart cannot print two different totals. Both windows go through this, which is
   why the deltas are believable instead of all zero. */
const ytTotals = (views) => {
  const gained = Math.round(views * 0.0016)
  const lost = Math.round(views * 0.0004)
  return {
    views,
    minutes: Math.round(views * 2.4),
    avgViewSeconds: 142,
    avgViewPercent: 38,
    gained,
    lost,
    net: gained - lost,
    likes: Math.round(views * 0.041),
    comments: Math.round(views * 0.0018),
    revenue: Number((views * 0.0071).toFixed(2)),
    adRevenue: Number((views * 0.0062).toFixed(2)),
  }
}

const YT_CHANNEL = {
  id: 'UCNwStud10pr3550aa1b',
  title: 'Northwind Studio',
  handle: '@northwindstudio',
  url: 'https://studio.youtube.com/channel/UCNwStud10pr3550aa1b',
  subscribers: 184_000,
  videos: 87,
  views: 26_400_000,
  uploads: 'UUNwStud10pr3550aa1b',
}

const YT_ROSTER = {
  accounts: [
    {
      localpart: 'press',
      email: 'press@northwind.example',
      status: 'connected',
      scopes: ['youtube.readonly', 'yt-analytics.readonly', 'youtube.force-ssl'],
      missing: [],
      hasToken: true,
      channels: [YT_CHANNEL],
      error: null,
    },
  ],
  readAt: new Date().toISOString(),
}

/* The uploads the window ranked, ten of them, one a Short and one unlisted so the
   table's tag and the "waiting on you" strip both have something to say. */
const YT_VIDEOS = [
  { id: 'nwShelf0001', title: 'The shelf that paid for itself', views: 21480, durationSeconds: 812, published: ytBack(18), privacy: 'public', lifetimeViews: 246_000 },
  { id: 'nwPress0002', title: 'Behind the press: a week in the studio', views: 14260, durationSeconds: 1044, published: ytBack(25), privacy: 'public', lifetimeViews: 188_400 },
  { id: 'nwZine00003', title: 'We reprinted our first zine', views: 11940, durationSeconds: 967, published: ytBack(33), privacy: 'public', lifetimeViews: 152_800 },
  { id: 'nwPrice0004', title: 'Pricing a run of 300', views: 9320, durationSeconds: 640, published: ytBack(41), privacy: 'public', lifetimeViews: 118_600 },
  { id: 'nwProof0005', title: 'A press, a plan, and a bad first print', views: 7860, durationSeconds: 1180, published: ytBack(52), privacy: 'public', lifetimeViews: 96_400 },
  { id: 'nwPaper0006', title: 'Paper weights, explained in 54 seconds', views: 6410, durationSeconds: 54, published: ytBack(9), privacy: 'public', lifetimeViews: 74_200 },
  { id: 'nwMail00007', title: 'Ask us anything: spring mailbag', views: 5220, durationSeconds: 1420, published: ytBack(63), privacy: 'public', lifetimeViews: 68_900 },
  { id: 'nwSmall0008', title: 'Our smallest print run yet', views: 4180, durationSeconds: 512, published: ytBack(74), privacy: 'unlisted', lifetimeViews: 52_400 },
  { id: 'nwRush00009', title: 'Why we stopped rushing the proofs', views: 3640, durationSeconds: 733, published: ytBack(96), privacy: 'public', lifetimeViews: 48_100 },
  { id: 'nwTour00010', title: 'Studio tour, take nine', views: 3110, durationSeconds: 886, published: ytBack(121), privacy: 'public', lifetimeViews: 44_600 },
].map((video) => ({
  ...video,
  likes: Math.round(video.views * 0.045),
  comments: Math.round(video.views * 0.0022),
  minutes: Math.round(video.views * 2.2),
}))

const YT_PLAYLISTS = [
  { id: 'PLnwStartPrint0', title: 'Start a print studio', videoCount: 12, totalViews: 84_200, minutes: 201_600, lifetimeViews: 612_400, medianViews: 41_800, growth: 1.4, shorts: 3, longform: 9, counted: 12, totalDurationSeconds: 9_260, averageDurationSeconds: 772, oldestPublishedAt: ytBack(690), newestPublishedAt: ytBack(18), newestPublished: ytBack(640) },
  { id: 'PLnwShelfEcon01', title: 'Shelf economics', videoCount: 8, totalViews: 61_400, minutes: 147_400, lifetimeViews: 388_100, medianViews: 44_200, growth: 0.8, shorts: 1, longform: 7, counted: 8, totalDurationSeconds: 6_180, averageDurationSeconds: 773, oldestPublishedAt: ytBack(540), newestPublishedAt: ytBack(33), newestPublished: ytBack(520) },
  { id: 'PLnwPressCare02', title: 'Press care and feeding', videoCount: 6, totalViews: 38_900, minutes: 93_400, lifetimeViews: 214_600, medianViews: 33_100, growth: null, shorts: 0, longform: 6, counted: 6, totalDurationSeconds: 5_040, averageDurationSeconds: 840, oldestPublishedAt: ytBack(610), newestPublishedAt: ytBack(52), newestPublished: ytBack(600) },
  { id: 'PLnwPaperTest03', title: 'Paper tests', videoCount: 5, totalViews: 24_600, minutes: 59_000, lifetimeViews: 96_800, medianViews: 18_400, growth: 2.1, shorts: 2, longform: 3, counted: 5, totalDurationSeconds: 2_760, averageDurationSeconds: 552, oldestPublishedAt: ytBack(380), newestPublishedAt: ytBack(9), newestPublished: ytBack(370) },
  { id: 'PLnwTours00004', title: 'Studio tours', videoCount: 4, totalViews: 17_300, minutes: 41_500, lifetimeViews: 74_200, medianViews: 17_100, growth: 0.6, shorts: 1, longform: 3, counted: 4, totalDurationSeconds: 3_480, averageDurationSeconds: 870, oldestPublishedAt: ytBack(300), newestPublishedAt: ytBack(121), newestPublished: ytBack(290) },
].map((row) => ({ ...row, channelId: YT_CHANNEL.id }))

const YT_TRAFFIC = [
  { name: 'YouTube search', share: 38.4 },
  { name: 'Suggested videos', share: 24.1 },
  { name: 'Subscriber feed', share: 13.8 },
  { name: 'Direct or unknown', share: 9.2 },
  { name: 'Playlists', share: 6.4 },
  { name: 'External links', share: 5 },
  { name: 'Other YouTube pages', share: 3.1 },
].map((row) => ({ ...row, views: Math.round((YT_WINDOW_VIEWS * row.share) / 100) }))

/* Three of the six waiting threads, named the way `commentThreads.list` names them. */
const YT_COMMENTS = [
  { id: 'UgxNw1', author: 'Avery', text: 'Did the second run sell through as fast as the first?', likes: 14, videoId: 'nwShelf0001', videoTitle: 'The shelf that paid for itself', publishedAt: ytIso(12), waitingDays: 12 },
  { id: 'UgxNw2', author: 'Blake', text: 'What paper weight is the zine cover? Asking for a reprint.', likes: 6, videoId: 'nwZine00003', videoTitle: 'We reprinted our first zine', publishedAt: ytIso(4), waitingDays: 4 },
  { id: 'UgxNw3', author: 'Casey', text: 'Is the studio open for visits in June?', likes: 2, videoId: 'nwTour00010', videoTitle: 'Studio tour, take nine', publishedAt: ytIso(2), waitingDays: 2 },
]

/* The catalogue *behind* the ranked table: the old uploads that still earn a little,
   which is the whole subject of the decay card. Their window views sit below the tenth
   ranked video on purpose, so the two tables do not contradict each other. */
const YT_DECAY = decayOf({
  videos: [
    { id: 'nwOldPr00001', title: 'Our first print run', ageDays: 540, lifetimeViews: 92_400, windowViews: 0, privacy: 'public' },
    { id: 'nwOldSh00002', title: 'The shelf nobody bought', ageDays: 240, lifetimeViews: 18_600, windowViews: 0, privacy: 'public' },
    { id: 'nwOldPr00003', title: 'How we chose our first press', ageDays: 610, lifetimeViews: 412_000, windowViews: 260, privacy: 'public' },
    { id: 'nwOldPa00004', title: 'Paper tests: eleven stocks', ageDays: 380, lifetimeViews: 268_400, windowViews: 1_240 },
    { id: 'nwOldGu00005', title: 'We bought the wrong guillotine', ageDays: 95, lifetimeViews: 42_000, windowViews: 640, privacy: 'public' },
    { id: 'nwOldLo00006', title: 'Pricing, the long version', ageDays: 690, lifetimeViews: 490_000, windowViews: 2_880 },
    { id: 'nwOldWe00007', title: 'A week of proofs', ageDays: 300, lifetimeViews: 168_000, windowViews: 2_410 },
    { id: 'nwOldIn00008', title: 'Ink, and the smell of it', ageDays: 210, lifetimeViews: 96_000, windowViews: 2_060 },
    { id: 'nwOldTo00009', title: 'Studio tour, take one', ageDays: 92, lifetimeViews: 2_300, windowViews: 1_180 },
    { id: 'nwOldBa00010', title: "Our landlord's basement", ageDays: 150, lifetimeViews: 6_400, windowViews: 1_540 },
    { id: 'nwYoun000011', title: 'Shelf economics, part two', ageDays: 45, lifetimeViews: 9_600, windowViews: 2_180 },
  ].map((video) => ({ ...video, published: ytBack(video.ageDays), privacy: 'public' })),
  windowDays: 28,
  windowEnd: YT_END,
})

/* Invented readings, so the three model panes have a shape in the still: the panel is
   what this image exists to show, and an empty state teaches nothing about it. Every
   sentence here is written by hand, not by a model, and says so in the panel's footer. */
const ytReading = (kind, reading, sources = { videos: 10, comments: 3, trends: 0 }) => ({
  at: Date.now() - 5 * 60_000,
  kind,
  agent: 'campaign-writer',
  model: 'demo',
  reading,
  sources: { windowStart: ytBack(27), windowEnd: YT_END, ...sources },
})

const YT_READINGS = {
  audience: ytReading('audience', {
    summary:
      'Mostly small studios and one-person print shops who found the channel through search while pricing their first run. They stay for the numbers, not the tours: the pricing videos are watched to the end and the studio tours are clicked away from.',
    segments: [
      { name: 'First-run buyers', why: 'They arrive from search on a pricing question and leave once the number is on screen.' },
      { name: 'Returning printers', why: 'They watch the paper tests twice and comment with follow-up questions about stock.' },
      { name: 'Shelf-curious retailers', why: 'They come from the shelf video and ask what sold, which is a question the channel never answers.' },
    ],
    wants: ['what a run actually costs', 'which paper lasts', 'whether the shelf sold out'],
    makeNext: [
      { title: 'What a 300-run costs, line by line', angle: 'The pricing video is the most-watched upload; this answers the question its comments keep asking.', videoId: 'nwPrice0004' },
      { title: 'The shelf, six months later', angle: 'Every comment on the shelf video asks what sold. Answer it on camera.', videoId: 'nwShelf0001' },
    ],
  }),
  gap: ytReading('gap', {
    ideas: [
      { topic: 'The cost breakdown nobody filmed', why: 'Pricing is the highest-viewed upload and its comments ask for the receipt.', firstStep: 'Film one run and read the invoice on camera.', videoId: 'nwPrice0004', videoTitle: 'Pricing a run of 300' },
      { topic: 'Paper, after a year on the shelf', why: 'The paper tests are watched twice by returning printers, and nothing covers ageing.', firstStep: 'Pull the year-old samples and shoot them side by side.', videoId: 'nwPaper0006', videoTitle: 'Paper weights, explained in 54 seconds' },
    ],
  }),
  trendjacking: ytReading('trendjacking', {
    ideas: [
      { topic: 'Small-run printing against the price story', why: 'A national price story is the week the pricing video is already being searched.', firstStep: 'Cut a two-minute answer to the headline using the 300-run numbers.', trend: 'Harga kertas naik lagi', source: 'news · national' },
    ],
  }, { videos: 10, comments: 3, trends: 7 }),
  playlists: ytReading('playlists', {
    verdict:
      'Two playlists earn far more per video than the channel average while holding almost nothing: PRODUK at 80× the median on four videos, and the writing playlist at 52× on one. The shelf economics playlist is the opposite — eight videos and a median that matches the channel. The first fix is a fifth video in PRODUK, not a new playlist.',
    reviews: [
      { id: 'stale-playlist:PLnwShelfEcon01', why: 'Earning 80× the channel median while nothing has been added since May.', firstStep: 'Add the six-month-later shelf video to this playlist when it is cut.' },
      { id: 'thin-playlist:PLnwPaperTest03', why: 'One video carrying 52× the median is a promise the playlist does not keep.', firstStep: 'Move the two paper-test videos already published into it.' },
    ],
  }, { videos: 10, comments: 0, trends: 0 }),
}

const YT_DASHBOARD = {
  account: 'press',
  readAt: YT_ROSTER.readAt,
  cached: false,
  cacheTtlMs: 86_400_000,
  channel: { ...YT_CHANNEL, bound: false },
  window: {
    days: 28,
    start: ytBack(27),
    end: YT_END,
    prevStart: ytBack(55),
    prevEnd: ytBack(28),
  },
  scopes: { analytics: true, revenue: true, comments: true },
  totals: ytTotals(YT_WINDOW_VIEWS),
  previous: ytTotals(Math.round(YT_WINDOW_VIEWS * 0.84)),
  series: YT_DAILY.map((views, index) => ({ day: ytBack(27 - index), views })),
  videos: YT_VIDEOS,
  videoCount: 50,
  decay: YT_DECAY,
  channelVideos: YT_CHANNEL.videos,
  lifetime: false,
  playlists: YT_PLAYLISTS,
  traffic: YT_TRAFFIC,
  comments: YT_COMMENTS,
  unreplied: 6,
  calls: [
    ['reports.query · totals', 412],
    ['reports.query · previous window', 388],
    ['reports.query · daily series', 336],
    ['reports.query · videos', 344],
    ['reports.query · traffic sources', 302],
    ['reports.query · playlists', 298],
    ['reports.query · revenue', 316],
    ['reports.query · revenue, previous window', 304],
    ['videos.list', 214],
    ['commentThreads.list', 268],
  ].map(([call, ms]) => ({ call, ok: true, ms })),
  /* One `channels.list` in the connector helper, plus the two `.list` calls above. */
  quotaUnits: 3,
}

/* The stills worth taking on the seeded profile: a route per name, so a typo is
   answered with the list instead of a picture of a 404. */
const ROUTES = {
  overview: (workspace) => `/${workspace}/overview`,
  workspaces: () => '/workspaces',
  chat: (workspace) => `/${workspace}/chat`,
  entity: (workspace) => `/${workspace}/entities/campaign-writer`,
  skills: (workspace) => `/${workspace}/skills`,
  mcp: (workspace) => `/${workspace}/mcp`,
  news: (workspace) => `/${workspace}/news`,
  'news-settings': (workspace) => `/${workspace}/settings?tab=news`,
  connectors: (workspace) => `/${workspace}/settings?tab=connectors`,
  'connector-accounts': (workspace) => `/${workspace}/connectors/gmail`,
  machines: (workspace) => `/${workspace}/settings?tab=machines`,
  activity: (workspace) => `/${workspace}/settings?tab=activity`,
  artifacts: (workspace) => `/${workspace}/artifacts/spring-poster.png`,
  sound: () => '/account/sound',
  /* The three automation surfaces: the list you scan, the page you read and the
     month the list transposes. The id is the one `demo-profile.mjs` seeds. */
  automations: (workspace) => `/${workspace}/automations`,
  automation: (workspace) => `/${workspace}/automations/aut_brief01`,
  'automations-calendar': (workspace) => `/${workspace}/automations/calendar`,
}

/* One still per connector page — `docs/connectors/<id>.md` each embeds its own. */
for (const id of INSTALLABLE) ROUTES[`connector-${id}`] = (workspace) => `/${workspace}/connectors/${id}`
/* Except the one whose subject is its second tab: the decay card lives on the
   Dashboard, and the bare address is the Overview pane — a still of the wrong tab is
   the same failure as a still of a locked one. */
ROUTES['connector-youtube-studio'] = (workspace) =>
  `/${workspace}/connectors/youtube-studio?tab=dashboard`

if (SHOT && !ROUTES[SHOT]) {
  console.error(`[demo] no route for --screenshot ${SHOT}. Seeded: ${Object.keys(ROUTES).join(', ')}`)
  process.exit(1)
}

/* ── the profile ───────────────────────────────────────────────────── */
if (args.includes('--keep')) {
  console.log('[demo] kept')
} else {
  await seedDemo({ force: true })
}

const url = `http://localhost:${PORT}/${DEMO.workspace}/settings?tab=machines`
console.log(`[demo] profile ${DEMO.profile}`)
console.log(`[demo] home ${DEMO.scratch}`)
console.log(`[demo] url ${url}`)
console.log(`[demo] email ${DEMO.email}`)
console.log(`[demo] password ${DEMO.password}`)
if (SHOT) console.log(`[demo] shot .tmp/demo-shots/${SHOT}.png`)

if (args.includes('--no-serve')) process.exit(0)

/* ── the server ────────────────────────────────────────────────────── */
const vite = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
if (!fs.existsSync(vite)) {
  console.error('[demo] vite is not installed. Run npm install first.')
  process.exit(1)
}

const child = spawn(
  process.execPath,
  [vite, '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  {
    cwd: ROOT,
    env: {
      ...process.env,
      /* both are needed: ENTITY_HOME is the app's profile, and the scratch home is
         what every `~` resolves against — the ssh reader, a profile path shown as
         `~\…`, an entity's working directory. HOME alone misses Windows, where
         os.homedir() reads USERPROFILE. */
      ENTITY_HOME: DEMO.profile,
      ...homeEnv(DEMO.scratch),
      /* the machine names itself in the hero's Local row and in the rail; a
         recording must not publish the machine it was taken on */
      ENTITY_HOSTNAME: DEMO.hostname,
      VITE_DEV_PORT: String(PORT),
    },
    stdio: 'inherit',
  },
)

const stop = (signal) => {
  try {
    child.kill(signal)
  } catch {
    /* already gone */
  }
}
process.on('SIGTERM', () => stop('SIGTERM'))
process.on('SIGINT', () => stop('SIGINT'))
process.on('exit', () => stop('SIGTERM'))

child.on('error', (error) => {
  console.error(`[demo] vite could not start: ${error.message}`)
  process.exit(1)
})

/* `--strictPort` makes a taken port an error instead of a silent move to the
   next free one, so the URL that was printed is the URL that is served. Vite's
   own message stays on screen; the hint is the part it does not say. */
child.on('exit', (code) => {
  if (code && code !== 0) {
    console.error(`[demo] vite exited with ${code} — if the port is taken, pass --port <n>`)
    process.exit(code)
  }
  if (!SHOT) process.exit(0)
})

if (SHOT) {
  const shot = await takeStill()
  stop('SIGTERM')
  process.exit(shot ? 0 : 1)
}

/**
 * One settled still, on the same profile the server is serving.
 *
 * `// ponytail:` the ceiling is `networkidle` plus a fixed settle — not a
 * readiness poll on the page's own first paint. If this starts catching a
 * half-drawn chart, the upgrade is a poll loop against the page's signal, not a
 * longer timeout.
 */
async function takeStill() {
  /* `127.0.0.1`, not the printed `localhost`: the child binds the IPv4 address,
     and on a machine where something else already owns `localhost` on the other
     address family the wheel would photograph that other thing — the real
     profile. The printed URL stays the friendly one. */
  const base = `http://127.0.0.1:${PORT}`
  /* The child is mid-boot when this runs, and a refused connection fails fast
     rather than waiting, so the first request is retried for a few seconds. */
  await listening(base)

  const { chromium } = await import('playwright')
  let browser
  try {
    browser = await chromium.launch()
  } catch (error) {
    const cache = process.env.PLAYWRIGHT_BROWSERS_PATH
    console.error(`[demo] no Chromium for the screenshot: ${error.message.split('\n')[0]}`)
    console.error('[demo] run: npx playwright install chromium')
    if (cache) console.error(`[demo] PLAYWRIGHT_BROWSERS_PATH is set to ${cache}`)
    /* the profile stays: it is the expensive part, and it is still correct */
    return false
  }

  try {
    const page = await browser.newPage({ viewport: VIEW })
    /* Sign in once: a profile that finished first run holds the account on disk
       and offers one click; a cold one asks for the form. */
    await page.goto(`${base}/login`, { waitUntil: 'networkidle' })
    const resume = page.getByRole('button', { name: /continue as owner/i })
    if (await resume.count()) {
      await resume.click()
      await page.waitForURL(/\/overview|\/workspaces/, { timeout: 20000 })
    } else {
      await page.fill('input[autocomplete="username"]', DEMO.email)
      await page.fill('input[autocomplete="current-password"]', DEMO.password)
      await Promise.all([
        page.waitForURL(/\/workspaces/, { timeout: 20000 }),
        page.click('button[type="submit"]'),
      ])
    }
    if (SHOT === 'connector-tailscale') await stubTailscale(page)
    if (SHOT === 'connector-youtube-studio') await stubYoutubeStudio(page)
    await page.goto(`${base}${ROUTES[SHOT](DEMO.workspace)}`, { waitUntil: 'networkidle' })
    /* News opens in the grid; the drawing the README describes is the list — one lead
       headline over its rows — so the still presses the page's own view switch rather
       than the route growing a query only a screenshot uses. */
    if (SHOT === 'news') {
      const list = page.getByRole('button', { name: 'List view' })
      if (await list.count()) await list.click()
    }
    await wait(page, 1200)
    if (FITS_PAGE) {
      const tall = await page.evaluate(() =>
        Math.ceil(document.querySelector('.main-scroll')?.scrollHeight || 0))
      if (tall > VIEW.height) {
        await page.setViewportSize({ width: VIEW.width, height: Math.min(tall, MAX_FIT) })
        await wait(page, 300)
      }
    }

    fs.mkdirSync(SHOTS, { recursive: true })
    const file = path.join(SHOTS, `${SHOT}.png`)
    await page.screenshot({ path: file })
    return true
  } finally {
    await browser.close()
  }
}

/** Answer the Tailscale page's own calls with the invented tailnet above, and
 *  let every other call through to the server.
 *
 *  `// ponytail:` interception at the network edge, not a stub daemon or an
 *  `ENTITY_*` seam in the product: the page under the picture is the real page,
 *  and only the one read it makes is replaced. If a second connector ever needs
 *  this, the shape to reach for is the same — never a fake binary in the repo.
 */
async function stubTailscale(page) {
  await page.route('**/__entity/call', (route) => {
    const fn = String(route.request().postDataJSON()?.fn || '')
    if (!fn.startsWith('tailscale.')) return route.continue()
    const data = fn === 'tailscale.serve' ? SERVING : TAILNET
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, data }),
    })
  })
}

/** Answer the YouTube Studio page's own two calls with the invented channel above,
 *  and let every other call through to the server.
 *
 *  The same interception the tailnet still uses, and for the same reason: the page
 *  under the picture is the real page, and only the reads that would leave this
 *  machine are replaced. Both answers are named explicitly — a third call falls
 *  through to the server rather than being handed a dashboard it did not ask for. */
async function stubYoutubeStudio(page) {
  const answers = { 'youtube.roster': YT_ROSTER, 'youtube.dashboard': YT_DASHBOARD }
  await page.route('**/__entity/call', (route) => {
    const body = route.request().postDataJSON() || {}
    const fn = String(body.fn || '')
    /* A reading is asked for by kind, so it is answered by kind: `youtube.reading` with
       `audience` is that panel, not a dashboard. */
    const data =
      fn === 'youtube.reading' || fn === 'youtube.analyse'
        ? YT_READINGS[String(body.args?.kind || '')] || null
        : answers[fn]
    if (!data) return route.continue()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, data }),
    })
  })
}

/** Resolve once the dev server answers, or give up after ~15 s. */
async function listening(base) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      await fetch(base)
      return
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }
  throw new Error(`the dev server never answered on ${base}`)
}
