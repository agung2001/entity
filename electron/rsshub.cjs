/**
 * RSSHub's own catalogue, read only while somebody is picking a route.
 *
 * One endpoint: `GET <instance>/api/namespace/<namespace>` — about 21 kB, each route
 * with its path, example, parameters and feature flags. `/api/namespace` without a name
 * is the whole registry (**3.3 MB measured** on a public instance, 4.1 MB at the author's
 * count), so it is never fetched: a picker that costs three megabytes to open is a
 * picker nobody opens twice, and it is the one call that can hang a tab.
 *
 * That is why the namespace column is the **cache**, not a list endpoint: RSSHub has no
 * cheap "name every namespace" call, so the names this workspace has read are the ones
 * the picker offers, with the count each answer carried. A name nobody has read is a
 * search field away — type it, read its 21 kB, and it joins the column. Every answer is
 * cached for a day in the workspace, keyed by instance + namespace.
 *
 * Two things are refused before any request, both in a sentence rather than a throw:
 *
 *   - `rsshub.app` sits behind Cloudflare and answers an HTML challenge. The reader
 *     already refuses that with `answered HTML, not a feed`, so the instance is refused
 *     by name instead of saving a source that can never read.
 *   - an instance too old to answer these endpoints (or simply down) **degrades**: the
 *     picker says so and the plain Feed URL field is the way through. A catalogue is a
 *     convenience, and a convenience that throws at the page is a page that cannot be
 *     used to add a feed.
 */
const fs = require('node:fs')
const path = require('node:path')
const workspaces = require('./workspace-store.cjs')
const newsSources = require('./news-sources.cjs')
const { UA } = require('./news-store.cjs')

const FILE = 'rsshub-cache.json'
const DAY = 24 * 60 * 60 * 1000
const TIMEOUT_MS = 15_000
const CAP = 1024 * 1024
/* The whole registry is 3.1 MB on a public instance (1,589 namespaces, 3,288 routes)
   and is only fetched when somebody asks for it — so it gets its own cap and a longer
   ceiling than one namespace's 21 kB answer. */
const REGISTRY_TIMEOUT_MS = 30_000
const REGISTRY_CAP = 8 * 1024 * 1024
/* The cache key the compact namespace list lives under. `\u0001` cannot occur in a
   namespace, so this can never collide with a real one. */
const REGISTRY = '\u0001registry'
const REFUSED_HOST = 'rsshub.app'
/* The namespace `Check instance` asks for: small, stable, and the one a person tries. */
const PROBE_NAMESPACE = 'github'
/*
 * The names the picker can show before this workspace has read anything.
 *
 * RSSHub has no cheap "name every namespace" endpoint — the one that lists them all is
 * the 3.1 MB registry — so the column opens with a **cache** of what has been read plus
 * this shortlist, and the registry is one explicit press away (`Load all namespaces…`).
 * Every entry here is a real namespace on the public API (verified against a live
 * instance); clicking one reads its own ~21 kB answer. The shortlist is deliberately
 * short: a picker that pretends to be the whole catalogue on every open is worse than
 * one that offers the names a person is most likely to start from.
 */
const POPULAR = [
  { namespace: 'twitter', label: 'X', icon: 'https://icons.folo.is/x.com' },
  { namespace: 'youtube', label: 'YouTube', icon: 'https://icons.folo.is/youtube.com' },
  { namespace: 'instagram', label: 'Instagram', icon: 'https://icons.folo.is/instagram.com' },
  { namespace: 'telegram', label: 'Telegram', icon: 'https://icons.folo.is/t.me' },
  { namespace: 'github', label: 'GitHub', icon: 'https://icons.folo.is/github.com' },
  { namespace: 'threads', label: 'Threads', icon: 'https://icons.folo.is/threads.net' },
  { namespace: 'bloomberg', label: 'Bloomberg', icon: 'https://icons.folo.is/bloomberg.com' },
  { namespace: 'huggingface', label: 'Huggingface', icon: 'https://icons.folo.is/huggingface.co' },
  { namespace: 'economist', label: 'The Economist', icon: 'https://icons.folo.is/economist.com' },
  {
    namespace: 'natgeo',
    label: 'National Geographic',
    icon: 'https://icons.folo.is/nationalgeographic.com',
  },
  { namespace: 'theverge', label: 'The Verge', icon: 'https://icons.folo.is/theverge.com' },
  { namespace: 'steam', label: 'Steam', icon: 'https://icons.folo.is/steampowered.com' },
  { namespace: 'pinterest', label: 'Pinterest', icon: 'https://icons.folo.is/pinterest.com' },
  { namespace: 'tiktok', label: 'TikTok', icon: 'https://icons.folo.is/tiktok.com' },
  { namespace: 'daily', label: 'DailyDev', icon: 'https://icons.folo.is/daily.dev' },
]
/* The order above is the order the picker shows: a curator's list, not an alphabet.
   The same table is the icon source — each mark is fetched by the renderer from
   `icons.folo.is`, the service Folo uses for the same brand set. An icon that fails to
   load simply leaves the slot empty; the name is always printed beside it. */
/* Alphabetical by the name a person reads: the shortlist's label where there is one,
   the namespace id otherwise. The curated order this table is written in is the
   *content* order, not the display order — the picker is a list to scan, and a list
   whose order a person cannot predict is a list they search instead of scan. */
const POPULAR_META = new Map(POPULAR.map((entry) => [entry.namespace, entry]))
const sortNameOf = (entry) => String(entry.label || entry.namespace).toLowerCase()
const byAlpha = (a, b) =>
  sortNameOf(a).localeCompare(sortNameOf(b)) || a.namespace.localeCompare(b.namespace)
const decorate = (entry) => ({
  ...entry,
  label: POPULAR_META.get(entry.namespace)?.label || '',
  icon: POPULAR_META.get(entry.namespace)?.icon || '',
})

const fileOf = (record) => path.join(record.path, FILE)

const readCache = (file) => {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  } catch {
    return {}
  }
}

/** One small file per workspace; expired entries are dropped on the way out, so a
 *  changed instance does not leave last month's catalogue on disk for ever. */
function writeCache(file, cache) {
  const now = Date.now()
  const live = {}
  for (const [key, value] of Object.entries(cache)) {
    if (value && now - Number(value.at) < DAY) live[key] = value
  }
  const staged = `${file}.${process.pid}.tmp`
  fs.writeFileSync(staged, `${JSON.stringify(live, null, 2)}\n`, 'utf8')
  fs.renameSync(staged, file)
}

const keyOf = (base, namespace) => `${base}\u0000${namespace}`

function cached(record, base, namespace) {
  const hit = readCache(fileOf(record))[keyOf(base, namespace)]
  if (!hit || !hit.body || Date.now() - Number(hit.at) > DAY) return null
  return hit
}

function remember(record, base, namespace, body) {
  const file = fileOf(record)
  const cache = readCache(file)
  cache[keyOf(base, namespace)] = { at: Date.now(), body }
  try {
    writeCache(file, cache)
  } catch {
    /* a cache that cannot be written is not a failed read */
  }
}

/** The cached shortlist of **every** namespace (name + route count), or null. */
function cachedRegistry(record, base) {
  const hit = readCache(fileOf(record))[keyOf(base, REGISTRY)]
  if (!Array.isArray(hit?.body) || Date.now() - Number(hit.at) > DAY) return null
  return hit.body
}

function rememberRegistry(record, base, list) {
  const file = fileOf(record)
  const cache = readCache(file)
  cache[keyOf(base, REGISTRY)] = { at: Date.now(), body: list }
  try {
    writeCache(file, cache)
  } catch {
    /* a cache that cannot be written is not a failed read */
  }
}

/** The namespaces this workspace has read from one instance — a Set, for the
 *  `read` flag the picker prints beside a name. */
function readSet(record, base) {
  const prefix = `${base}\u0000`
  const now = Date.now()
  const registryKey = keyOf(base, REGISTRY)
  return new Set(
    Object.entries(readCache(fileOf(record)))
      .filter(
        ([key, value]) =>
          key !== registryKey && key.startsWith(prefix) && value?.body && now - Number(value.at) < DAY,
      )
      .map(([key]) => key.slice(prefix.length)),
  )
}

/** The same sentences the reader gives a feed, so one failure reads one way. */
const said = (error) => {
  const reason = String(error?.message || error)
  if (/timeout|abort/i.test(reason)) return 'timed out after 15s'
  if (/fetch failed|ENOTFOUND|ECONN|EAI_AGAIN|network|redirect/i.test(reason)) {
    return `could not be reached (${reason})`
  }
  return reason
}

/** Refused by name, before any request: Cloudflare answers this host with HTML. */
function refusalOf(base) {
  if (!base) return ''
  const host = newsSources.hostnameOf(base)
  if (host === REFUSED_HOST || host.endsWith(`.${REFUSED_HOST}`)) {
    return `${REFUSED_HOST} answers behind Cloudflare with an HTML challenge, which this reader refuses — point the workspace at your own instance or another public one.`
  }
  return ''
}

/** The workspace's instance and record, or a sentence saying which is missing. */
function addressOf(workspace) {
  const record = workspaces.open(workspace)
  const base = newsSources.instanceOf(record)
  return { record, base }
}

async function capped(response, cap = CAP) {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > cap) {
      try {
        await reader.cancel()
      } catch {
        /* the body is already gone; the refusal stands */
      }
      throw new Error(`larger than ${Math.round(cap / 1024)} kB`)
    }
    chunks.push(Buffer.from(value))
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function getJson(url, timeoutMs = TIMEOUT_MS, cap = CAP) {
  const started = Date.now()
  const response = await fetch(url, {
    redirect: 'follow',
    headers: { 'user-agent': UA, accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  /* Re-checked on the URL that answered: `follow` would happily leave http(s), and the
     check before the request cannot see that. */
  if (!/^https?:\/\//i.test(String(response.url || url))) {
    throw new Error('redirected away from http or https')
  }
  if (!response.ok) throw new Error(`answered ${response.status} ${response.statusText}`.trim())
  const type = String(response.headers.get('content-type') || '')
  if (/text\/html/i.test(type)) throw new Error('answered HTML, not the RSSHub API')
  return { body: JSON.parse(await capped(response, cap)), ms: Date.now() - started }
}

const seconds = (ms) => `${(ms / 1000).toFixed(2)} s`

/** Every namespace this workspace has read from one instance, plus the shipped
 *  shortlist. The cache answers the count; the shortlist answers "where do I start". */
function knownNamespaces(record, base) {
  const prefix = `${base}\u0000`
  const registryKey = keyOf(base, REGISTRY)
  const now = Date.now()
  const cached = Object.entries(readCache(fileOf(record)))
    .filter(
      ([key, value]) =>
        key !== registryKey && key.startsWith(prefix) && key !== prefix && value?.body && now - Number(value.at) < DAY,
    )
    .map(([key, value]) => ({
      namespace: key.slice(prefix.length),
      count: Object.keys(value.body?.routes || {}).length,
    }))
    .filter((entry) => entry.namespace)
  /* The column is the shipped shortlist, never "everything this workspace has ever
     opened": a cache of past picks is not a catalogue, and it made the list different
     for every person and every day. A count still says the namespace has been read. */
  const counts = new Map(cached.map((entry) => [entry.namespace, entry.count]))
  return POPULAR.map((entry) =>
    decorate({ namespace: entry.namespace, count: counts.get(entry.namespace) || 0, read: counts.has(entry.namespace) }),
  ).sort(byAlpha)
}

/** The parameter names a path declares, in order. */
const paramNames = (route) => [...String(route || '').matchAll(/:([A-Za-z0-9_]+)\??/g)].map((m) => m[1])

/** The example path, as values for the parameters it lines up with. */
function exampleValues(example, route) {
  const path = String(route).split('/')
  const sample = String(example || '').split('/')
  if (!example || path.length !== sample.length) return {}
  const values = {}
  path.forEach((segment, index) => {
    const hit = segment.match(/^:([A-Za-z0-9_]+)\??$/)
    if (!hit || !sample[index]) return
    try {
      values[hit[1]] = decodeURIComponent(sample[index])
    } catch {
      values[hit[1]] = sample[index]
    }
  })
  return values
}

/**
 * Does this route need the instance's own configuration?
 *
 * RSSHub sends `requireConfig` three ways: `false`, a boolean `true`, and the shape it
 * actually uses — an **array of the config items** the route reads
 * (`[{ name: 'GITHUB_ACCESS_TOKEN', description: '…' }]`). An item marked `optional` is
 * not a reason to refuse the route, so only a required one blocks it. Read as
 * `=== true`, the array was truthy but not `true`, so the flag never fired and
 * `/github/stars/:user/:repo` was pickable — and answered 503.
 */
const requiresConfig = (value) =>
  value === true || (Array.isArray(value) && value.some((item) => item?.optional !== true))

/**
 * One namespace's routes, in the instance's own order.
 *
 * `requireConfig` and `requirePuppeteer` are reported, never filtered out: a route this
 * instance cannot serve is still a route the picker lists, with the reason beside it, so
 * a person learns why instead of wondering where `/github/search/:query` went.
 */
function routesOf(body, namespace) {
  const table = body?.routes && typeof body.routes === 'object' ? body.routes : {}
  return Object.entries(table).map(([key, route]) => {
    /* The API's `path` is **namespace-relative** — `/activity/:user` — while `example`
       is the full path. So the address is built here, once, and the example lines up
       with it. */
    const path = String(route?.path || key || '')
    const full = `/${namespace}${path.startsWith('/') ? '' : '/'}${path}`
    const features = route?.features && typeof route.features === 'object' ? route.features : {}
    const example = exampleValues(route?.example, full)
    const parameters = route?.parameters && typeof route.parameters === 'object' ? route.parameters : {}
    return {
      key,
      name: String(route?.name || key),
      path: full,
      params: paramNames(full).map((name) => ({
        name,
        optional: new RegExp(`/:${name}\\?`).test(full),
        description:
          typeof parameters[name] === 'string' ? parameters[name] : String(parameters[name]?.description || ''),
        value: String(example[name] || ''),
      })),
      needConfig: requiresConfig(features.requireConfig),
      needBrowser: features.requirePuppeteer === true,
      antiCrawler: features.antiCrawler === true,
    }
  })
}

/**
 * “Does this instance answer the catalogue API?” — the block's verdict, one sentence.
 *
 * It asks for **one** namespace (`github`, the smallest useful proof) rather than the
 * separate list endpoint RSSHub does not have: 21 kB proves the API answers and warms
 * the namespace a person is most likely to pick first.
 */
async function check({ workspace } = {}) {
  const { record, base } = addressOf(workspace)
  const refused = refusalOf(base)
  if (refused) return { ok: false, refused: true, ms: 0, detail: refused }
  if (!base) return { ok: false, ms: 0, detail: 'No instance is saved, so there is nothing to answer.' }
  try {
    const answer = await getJson(`${base}/api/namespace/${PROBE_NAMESPACE}`)
    remember(record, base, PROBE_NAMESPACE, answer.body)
    return { ok: true, ms: answer.ms, detail: `answered in ${seconds(answer.ms)}` }
  } catch (error) {
    return { ok: false, ms: 0, detail: `${newsSources.hostnameOf(base)} ${said(error)}` }
  }
}

/** The namespaces already read from this instance — no request, no list endpoint. */
async function namespaces({ workspace } = {}) {
  const { record, base } = addressOf(workspace)
  const refused = refusalOf(base)
  if (refused) return { ok: false, degraded: true, refused: true, detail: refused, namespaces: [] }
  if (!base) {
    return {
      ok: false,
      degraded: true,
      detail: 'No RSSHub instance is saved yet, so there is no catalogue to browse.',
      namespaces: [],
    }
  }
  return {
    ok: true,
    cached: true,
    ms: 0,
    detail: '',
    namespaces: knownNamespaces(record, base),
  }
}

/**
 * Every namespace the instance knows, in one answer.
 *
 * This is the **3.1 MB registry** measured against a public instance (1,589
 * namespaces, 3,288 routes), so it is never fetched while the picker opens: the column
 * starts with the shortlist plus what has been read. It is one explicit press, cached a
 * day as a compact `{name, count}` list (~60 kB) so the second open is free and no
 * 3 MB body is kept on disk.
 */
async function all({ workspace } = {}) {
  const { record, base } = addressOf(workspace)
  const refused = refusalOf(base)
  if (refused) return { ok: false, degraded: true, refused: true, detail: refused, namespaces: [] }
  if (!base) {
    return {
      ok: false,
      degraded: true,
      detail: 'No RSSHub instance is saved yet, so there is no catalogue to browse.',
      namespaces: [],
    }
  }
  const read = readSet(record, base)
  const cachedList = cachedRegistry(record, base)
  if (cachedList) {
    return {
      ok: true,
      cached: true,
      ms: 0,
      detail: '',
      namespaces: cachedList
        .map((entry) => decorate({ ...entry, read: read.has(entry.namespace) }))
        .sort(byAlpha),
    }
  }
  try {
    const answer = await getJson(`${base}/api/namespace`, REGISTRY_TIMEOUT_MS, REGISTRY_CAP)
    /* Cached raw — a name and a count. Labels and icon URLs are this build's, not the
       instance's, so they are applied on the way out and a new build does not wait for
       the day-long cache to expire to show its own marks. */
    const list = Object.entries(answer.body || {})
      .map(([namespace, value]) => ({
        namespace,
        count: Object.keys(value?.routes || {}).length,
      }))
      .filter((entry) => entry.namespace)
      .sort((a, b) => a.namespace.localeCompare(b.namespace))
    rememberRegistry(record, base, list)
    return {
      ok: true,
      ms: answer.ms,
      detail: '',
      namespaces: list
        .map((entry) => decorate({ ...entry, read: read.has(entry.namespace) }))
        .sort(byAlpha),
    }
  } catch (error) {
    return {
      ok: false,
      degraded: true,
      detail: `${said(error)} — the full catalogue is unavailable; the shortlist and a typed name still work.`,
      namespaces: [],
    }
  }
}

async function routes({ workspace, namespace } = {}) {
  const { record, base } = addressOf(workspace)
  /* The namespace is a path segment on somebody's server, so it is restricted to the
     shape RSSHub namespaces have — never `../` or a full URL. */
  const name = String(namespace || '').trim().replace(/[^A-Za-z0-9._-]/g, '')
  if (!name) return { ok: false, degraded: true, detail: 'Pick a namespace first.', routes: [] }
  const refused = refusalOf(base)
  if (refused) return { ok: false, degraded: true, refused: true, detail: refused, routes: [] }
  if (!base) return { ok: false, degraded: true, detail: 'No RSSHub instance is saved yet.', routes: [] }
  const hit = cached(record, base, name)
  if (hit) return { ok: true, cached: true, ms: 0, namespace: name, routes: routesOf(hit.body, name) }
  try {
    const answer = await getJson(`${base}/api/namespace/${name}`)
    remember(record, base, name, answer.body)
    return { ok: true, ms: answer.ms, namespace: name, routes: routesOf(answer.body, name) }
  } catch (error) {
    return {
      ok: false,
      degraded: true,
      detail: `${said(error)} — the route list is unavailable, so paste a feed URL instead.`,
      routes: [],
    }
  }
}

/** The address a preview would fetch, or the sentence saying what is missing. */
function urlFor({ workspace, route, params } = {}) {
  const { base } = addressOf(workspace)
  const refused = refusalOf(base)
  if (refused) return { url: '', detail: refused }
  if (!base) return { url: '', detail: 'No RSSHub instance is saved yet — set one in Settings → News.' }
  const url = newsSources.buildUrl({ route, params }, base)
  if (!url) return { url: '', detail: 'Fill in every parameter this route names, then preview it again.' }
  return { url, detail: '' }
}

module.exports = { FILE, check, namespaces, all, routes, urlFor, REFUSED_HOST }
