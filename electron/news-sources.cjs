/**
 * News sources: what this workspace reads, and the one instance it reads through.
 *
 * A feed used to be a **connector row** — `connectors.json` held it, and every one of
 * the twelve `kind === 'rss'` branches in `connector-store` existed to say "this is
 * not really a connector": no token, no probe, no account, no binding. So the rows
 * live here instead, their own file and their own verbs, and Connectors is back to
 * what it is good at — a definition with a credential behind it.
 *
 * `news-sources.json` is workspace state, like `goals.json`: it travels with the
 * workspace, it holds no secret (a feed URL *is* the whole feed), and one read answers
 * the whole document so a page never keeps a copy it has to guess about.
 *
 * The instance is **one URL for the workspace**, never one per source: an `rsshub` row
 * holds a route and its parameters, so moving the instance is one field and every
 * source follows it. `buildUrl` is the only place a route becomes an address.
 */
const fs = require('node:fs')
const path = require('node:path')
const workspaces = require('./workspace-store.cjs')
const connectorStore = require('./connector-store.cjs')

const FILE = 'news-sources.json'
const SCHEMA = 1
const KINDS = ['feed', 'rsshub', 'preset']
/* The three a person can add without typing a URL. They are **presets inside Add
   source**, not connector rows: a feed has no credential, so it was never a connector,
   and a preset is only a starting address — a different country is the same source
   pointed elsewhere, which the Feed URL field is for. */
const PRESETS = [
  {
    id: 'google-trends',
    label: 'Google trends · Indonesia',
    url: 'https://trends.google.com/trending/rss?geo=ID',
  },
  { id: 'reddit', label: 'r/indonesia', url: 'https://www.reddit.com/r/indonesia/hot.rss' },
  {
    id: 'entity-releases',
    label: 'entity releases',
    url: 'https://github.com/agung2001/entity/releases.atom',
  },
]
const READ_WINDOWS = [1, 6, 24]
const DEFAULT_READ_WINDOW = 6
const DEFAULT_LIMIT = 100
const LIMIT_MAX = 500
/* A host that answers every request with a Cloudflare challenge. Refused by name,
   before it is saved and before any request: the reader's own sentence for what comes
   back is `answered HTML, not a feed`. */
const REFUSED_HOST = 'rsshub.app'

/**
 * The public RSSHub instances, copied from the RSSHub docs' own list
 * (`docs.rsshub.app/guide/instances`, `InstanceList.vue`) — a snapshot, never a
 * fetch, because this page has to offer an address on a machine with no network.
 *
 * `rsshub.app` is **absent on purpose**: the docs now call it testing-only, and this
 * reader refuses it by name (`REFUSED_HOST`), so listing it would offer a choice the
 * save would reject. A person who wants it can still paste it as a custom address and
 * read the refusal.
 */
const INSTANCES = [
  { url: 'https://rsshub.rssforever.com', location: '🇦🇪', maintainer: 'Stille' },
  { url: 'https://hub.slarker.me', location: '🇺🇸', maintainer: 'Slarker' },
  { url: 'https://rsshub.pseudoyu.com', location: '🇫🇷', maintainer: 'pseudoyu' },
  { url: 'https://rsshub.rss.tips', location: '🇺🇸', maintainer: 'AboutRSS' },
  { url: 'https://rsshub.ktachibana.party', location: '🇺🇸', maintainer: 'KTachibanaM' },
  { url: 'https://rss.owo.nz', location: '🇩🇪', maintainer: 'Vincent Yang' },
  { url: 'https://rss.wudifeixue.com', location: '🇨🇦', maintainer: 'wudifeixue' },
  { url: 'https://rss.littlebaby.life/rsshub', location: '🇺🇸', maintainer: 'yuanhong' },
  { url: 'https://rsshub.henry.wang', location: '🇬🇧', maintainer: 'HenryQW' },
  { url: 'https://holoxx.f5.si', location: '🇯🇵', maintainer: 'Vania' },
  { url: 'https://rsshub.umzzz.com', location: '🇭🇰', maintainer: 'nesay' },
  { url: 'https://rsshub.isrss.com', location: '🇺🇸', maintainer: 'isRSS' },
  { url: 'https://rsshub.email-once.com', location: '🇭🇰', maintainer: 'EmailOnce' },
  { url: 'https://rss.datuan.dev', location: '🇻🇳', maintainer: 'Tuấn Dev' },
  { url: 'https://rss.4040940.xyz', location: '🇩🇪', maintainer: 'TingyuShare' },
  { url: 'https://rsshub.cups.moe', location: '🇺🇸', maintainer: 'FunnyCups' },
  { url: 'https://rss.spriple.org', location: '🇨🇳', maintainer: 'Spriple' },
  { url: 'https://rsshub-balancer.virworks.moe', location: '🇺🇳', maintainer: 'chesha1' },
]
/* Where that snapshot came from, printed beside the picker so the list never reads
   as this app's own opinion. */
const INSTANCES_SOURCE = 'https://docs.rsshub.app/guide/instances'

/**
 * What this workspace can read **through**, as opposed to what it reads.
 *
 * A hub is shared infrastructure: one instance of it serves many sources, which is
 * exactly what makes it not a source. RSSHub is the first row, and a second one is a
 * row in this table and a page of its own — never a new section on the list.
 */
const HUBS = [
  {
    id: 'rsshub',
    label: 'RSSHub',
    kind: 'remote',
    scope: 'workspace',
    summary:
      'One instance turns a route into a feed for every rsshub source in this workspace.',
    setting: 'one instance address, saved per workspace',
    website: 'https://docs.rsshub.app',
  },
]

const text = (value, max = 200) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

const fileOf = (record) => path.join(record.path, FILE)

const readFile = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

const hostnameOf = (url) => {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/** An http(s) address, or a refusal — the one scheme the reader fetches. */
function httpUrl(value, max = 400) {
  const raw = text(value, max)
  if (!raw) return ''
  if (!/^https?:\/\//i.test(raw)) {
    throw new Error('A source reads an http or https URL — that is the only scheme News fetches, so it was not saved.')
  }
  try {
    new URL(raw)
  } catch {
    throw new Error(`“${raw}” is not a URL, so it was not saved.`)
  }
  return raw
}

/**
 * The workspace's instance, or a refusal.
 *
 * A URL is saved **before** it is proven: a self-host that is down is a fact about the
 * host, not a typo, so the check is `Check instance`'s job and never this one's. What
 * is refused here is what can never work — a non-http scheme, and `rsshub.app`.
 */
function instanceAddress(value) {
  const raw = text(value, 400).replace(/\/+$/, '')
  if (!raw) return ''
  const url = httpUrl(raw, 400)
  const host = hostnameOf(url)
  if (host === REFUSED_HOST || host.endsWith(`.${REFUSED_HOST}`)) {
    throw new Error(
      `${REFUSED_HOST} answers behind Cloudflare with an HTML challenge, which this reader refuses by name — use your own instance or another public one.`,
    )
  }
  return url
}

const readWindowOf = (value) => {
  const hours = Number(value)
  return READ_WINDOWS.includes(hours) ? hours : DEFAULT_READ_WINDOW
}

/* Read-side, like `connector-store`'s `itemLimitOf`: a stored value outside the range
   is clamped here rather than refused, because a read answers a page and a page that
   cannot read its own ceiling should show the default, not fail to render. The refusal
   belongs to `add`/`update`, which is the moment somebody can still fix it. */
const limitOf = (value) => {
  const limit = Number(value)
  if (!Number.isFinite(limit)) return DEFAULT_LIMIT
  return Math.min(LIMIT_MAX, Math.max(1, Math.round(limit)))
}

/** A stored route, or '' — it is a path on the instance, so it starts with `/`. */
const routeOf = (value) => {
  const raw = text(value, 300)
  return /^\/\S*$/.test(raw) ? raw : ''
}

/** The names a route's path declares, in order: `/github/repos/:user/:repo`. */
const paramNames = (route) =>
  [...String(route || '').matchAll(/:([A-Za-z0-9_]+)\??/g)].map((match) => match[1])

/** Only the parameters the route actually names are kept; the rest are dropped. */
function paramsOf(raw, route) {
  const names = paramNames(route)
  const params = {}
  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw)) {
      const filled = text(value, 200)
      if (names.includes(key) && filled) params[key] = filled
    }
  }
  return params
}

/**
 * One route, on the workspace's instance.
 *
 * `:name?` is optional — an empty value drops the segment rather than leaving a
 * `/undefined` the instance would read as a route nobody ships — and a *required*
 * parameter that is empty answers `''`, so a caller can ask "is this address ready?"
 * before it fetches anything.
 */
function buildUrl(row, instance) {
  const base = String(instance || '').replace(/\/+$/, '')
  const route = String(row?.route || '')
  if (!base || !route) return ''
  const params = row?.params && typeof row.params === 'object' ? row.params : {}
  let missing = false
  const filled = route
    .replace(/\/:([A-Za-z0-9_]+)\?/g, (whole, key) => {
      const value = text(params[key], 200)
      return value ? `/${encodeURIComponent(value)}` : ''
    })
    .replace(/:([A-Za-z0-9_]+)/g, (whole, key) => {
      const value = text(params[key], 200)
      if (!value) missing = true
      return value ? encodeURIComponent(value) : whole
    })
  return missing ? '' : `${base}${filled.startsWith('/') ? '' : '/'}${filled}`
}

/** The names a route still needs, for a refusal a person can act on. */
const missingOf = (route, params) =>
  paramNames(route).filter((name) => !text(params?.[name], 200))

/** The document as it stands on disk, missing or unreadable keys tolerated. */
function documentOf(record) {
  const raw = readFile(fileOf(record)) || {}
  const seen = new Set()
  const sources = []
  for (const entry of Array.isArray(raw.sources) ? raw.sources : []) {
    const id = text(entry?.id, 60).replace(/[^A-Za-z0-9._-]+/g, '-')
    if (!id || seen.has(id)) continue
    seen.add(id)
    const source = normalise(id, entry)
    if (source) sources.push(source)
  }
  return {
    schema: SCHEMA,
    readWindowHours: readWindowOf(raw.readWindowHours),
    instance: storedInstance(raw.instance),
    sources,
  }
}

/** A stored instance that no longer parses reads as "none": a page that cannot read
 *  its own instance should offer the field, not fail to render. */
function storedInstance(value) {
  try {
    return instanceAddress(value)
  } catch {
    return ''
  }
}

function normalise(id, raw) {
  const kind = KINDS.includes(raw?.kind) ? raw.kind : 'feed'
  const row = {
    id,
    label: text(raw.label, 80) || id,
    kind,
    limit: limitOf(raw.limit),
    addedAt: text(raw.addedAt, 40) || new Date().toISOString(),
  }
  if (kind === 'rsshub') {
    const route = routeOf(raw.route)
    return route ? { ...row, route, params: paramsOf(raw.params, route) } : null
  }
  const url = text(raw.url, 400)
  return url ? { ...row, url } : null
}

/** Staged temp + rename, exactly `news-store`'s `writeSnapshot`: a crash cannot
 *  truncate the file. The pending migration notice survives a read only until the
 *  read that reports it, so it is written only when the caller passes one. */
function write(record, document, notice = null) {
  const file = fileOf(record)
  const staged = `${file}.${process.pid}.tmp`
  const body = {
    schema: SCHEMA,
    readWindowHours: document.readWindowHours,
    instance: document.instance,
    sources: document.sources,
    ...(notice ? { notice } : {}),
  }
  fs.writeFileSync(staged, `${JSON.stringify(body, null, 2)}\n`, 'utf8')
  fs.renameSync(staged, file)
  return document
}

const noticeOf = (record) => {
  const raw = readFile(fileOf(record))
  const moved = Number(raw?.notice?.moved)
  if (!Number.isInteger(moved) || moved < 1) return { moved: 0, labels: [] }
  return {
    moved,
    labels: Array.isArray(raw.notice.labels) ? raw.notice.labels.map((label) => text(label, 80)) : [],
  }
}

/**
 * One free id. A migration that wrote the file and then failed on the index is retried
 * on the next open, so the second pass must not collide with the first — it suffixes
 * instead of refusing, because the row it is moving already exists.
 */
function freeId(base, taken) {
  const slug = text(base, 60).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'source'
  if (!taken.has(slug)) return slug
  let n = 2
  while (taken.has(`${slug}-${n}`)) n += 1
  return `${slug}-${n}`
}

/**
 * Move every `rss` row out of `connectors.json`, once.
 *
 * The index is the connector store's file, so the shrunken index is written back
 * through its own `writeIndex` rather than a second copy of its shape here. The count
 * is stamped in the document as a pending notice: whichever surface opens first
 * migrates, and Settings → News is the one that reports it (and clears it).
 */
function migrate({ workspace } = {}) {
  const record = workspaces.open(workspace)
  const index = connectorStore.readIndex(record)
  const rows = index.rows || {}
  const moving = Object.entries(rows).filter(([, row]) => row?.kind === 'rss')
  if (!moving.length) return { moved: 0, labels: [] }
  const document = documentOf(record)
  const taken = new Set(document.sources.map((source) => source.id))
  const labels = []
  for (const [id, row] of moving) {
    const name = freeId(id, taken)
    taken.add(name)
    const label = text(row.label, 80) || name
    document.sources.push({
      id: name,
      label,
      /* The three shipped feeds keep their own kind so the table can say `preset`;
         anything else was a URL somebody pasted. */
      kind: PRESETS.some((preset) => preset.id === id) ? 'preset' : 'feed',
      url: text(row.url, 400),
      limit: connectorStore.itemLimitOf(row),
      addedAt: text(row.createdAt, 40) || new Date().toISOString(),
    })
    labels.push(label)
  }
  write(record, document, { moved: moving.length, labels })
  const next = { ...rows }
  for (const [id] of moving) delete next[id]
  connectorStore.writeIndex(record, { ...index, rows: next })
  return { moved: moving.length, labels }
}

/** The document as the reader needs it: migration applied, the notice left in place. */
function sources({ workspace } = {}) {
  const record = workspaces.open(workspace)
  migrate({ workspace: record.id })
  return documentOf(record)
}

/**
 * The settings tab's read: the whole document, the presets Add source offers, and the
 * migration count — once. Reporting it is what consumes it, so a second open answers
 * `moved: 0` and the notice cannot appear twice.
 *
 * `notice: false` reports without claiming: one other surface asks this question (the
 * connector page, resolving an id that moved here), and a redirect must not eat the
 * notice the settings tab is meant to show.
 */
function read({ workspace, notice = true } = {}) {
  const record = workspaces.open(workspace)
  const document = sources({ workspace: record.id })
  const pending = noticeOf(record)
  const claimed = notice === false ? false : pending.moved > 0
  if (claimed) write(record, document)
  return { ...document, presets: PRESETS, hubs: HUBS, instances: INSTANCES, instancesSource: INSTANCES_SOURCE, moved: pending.moved, labels: pending.labels }
}

const answer = (document) => ({
  ...document,
  presets: PRESETS,
  hubs: HUBS,
  instances: INSTANCES,
  instancesSource: INSTANCES_SOURCE,
  moved: 0,
  labels: [],
})

function add({ workspace, id, label, kind, url, route, params, limit, preset } = {}) {
  const record = workspaces.open(workspace)
  const document = documentOf(record)
  /* Only an explicit `preset` key picks a shipped feed: an id that happens to read
     `reddit` is a URL somebody pasted, not the preset's address. */
  const shipped = preset ? PRESETS.find((entry) => entry.id === String(preset)) : null
  const next = shipped ? 'preset' : KINDS.includes(kind) ? kind : ''
  if (!next) throw new Error('A source is a preset, a feed URL or an RSSHub route.')
  const taken = new Set(document.sources.map((source) => source.id))
  const base = text(id, 60) || shipped?.id || label
  /* Ids are addresses (`?source=<id>`), so a run of separators is one dash. */
  const name = text(base, 60).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  if (!name) throw new Error('A source needs an id.')
  if (taken.has(name)) throw new Error(`This workspace already reads a source called “${name}”.`)
  const row = {
    id: name,
    label: text(label, 80) || shipped?.label || name,
    kind: next,
    limit: limitOf(limit),
    addedAt: new Date().toISOString(),
  }
  if (next === 'rsshub') {
    /* Every rsshub row resolves through the workspace's instance, so one that is not
       saved yet would be a row that can never read. It is refused with the field it
       needs named, not saved and left broken. */
    if (!document.instance) {
      throw new Error('Save the RSSHub instance first — every rsshub source reads through it.')
    }
    const path = routeOf(route)
    if (!path) throw new Error('An RSSHub source is a route, and a route starts with “/”.')
    row.route = path
    row.params = paramsOf(params, path)
    if (!buildUrl(row, document.instance)) {
      throw new Error(`This route still needs ${missingOf(path, row.params).join(', ')}, so it was not saved.`)
    }
  } else {
    const address = httpUrl(shipped?.url || url, 400)
    if (!address) throw new Error('A feed source needs its URL — that is the whole source.')
    row.url = address
  }
  document.sources.push(row)
  return answer(write(record, document))
}

/**
 * Change one source. The address and the ceiling are the two things a person owns; the
 * kind is not one of them — a feed is not silently turned into a route.
 */
function update({ workspace, id, label, url, route, params, limit } = {}) {
  const record = workspaces.open(workspace)
  const document = documentOf(record)
  const source = document.sources.find((entry) => entry.id === String(id || ''))
  if (!source) throw new Error('That source is not in this workspace.')
  if (label !== undefined) {
    const next = text(label, 80)
    if (!next) throw new Error('A source needs a label.')
    source.label = next
  }
  /* Refused rather than clamped: a ceiling silently rounded to 500 is a number nobody
     chose, shown back as if they had. */
  if (limit !== undefined) {
    const value = Number(limit)
    if (!Number.isInteger(value) || value < 1 || value > LIMIT_MAX) {
      throw new Error(`A source carries between 1 and ${LIMIT_MAX} items per read, so it was not saved.`)
    }
    source.limit = value
  }
  if (source.kind === 'rsshub') {
    if (route !== undefined) {
      const next = routeOf(route)
      if (!next) throw new Error('An RSSHub source is a route, and a route starts with “/”.')
      source.route = next
      source.params = {}
    }
    if (params !== undefined) source.params = paramsOf(params, source.route)
    if (!buildUrl(source, document.instance)) {
      throw new Error(`This route still needs ${missingOf(source.route, source.params).join(', ')}, so it was not saved.`)
    }
  } else if (url !== undefined) {
    const address = httpUrl(url, 400)
    if (!address) throw new Error('A feed source needs its URL — that is the whole source.')
    source.url = address
  }
  return answer(write(record, document))
}

function remove({ workspace, id } = {}) {
  const record = workspaces.open(workspace)
  const document = documentOf(record)
  const kept = document.sources.filter((entry) => entry.id !== String(id || ''))
  if (kept.length === document.sources.length) throw new Error('That source is not in this workspace.')
  document.sources = kept
  return answer(write(record, document))
}

/** The instance, saved before it is proven — a host that is down is not a typo. */
function setInstance({ workspace, instance } = {}) {
  const record = workspaces.open(workspace)
  const document = documentOf(record)
  document.instance = instanceAddress(instance)
  return answer(write(record, document))
}

/** The read window: only the three the segment offers, and a refusal for anything else. */
function setWindow({ workspace, hours } = {}) {
  const record = workspaces.open(workspace)
  const document = documentOf(record)
  const value = Number(hours)
  if (!READ_WINDOWS.includes(value)) {
    throw new Error(`The read window is ${READ_WINDOWS.join(', ')} hours, so ${hours} was not saved.`)
  }
  document.readWindowHours = value
  return answer(write(record, document))
}

/** The workspace's saved instance, from a record the caller already opened. */
function instanceOf(record) {
  return storedInstance(readFile(fileOf(record))?.instance)
}

/** How long a read stays fresh in this workspace — the reader's TTL, from the file. */
function readWindowHours(record) {
  return readWindowOf(readFile(fileOf(record))?.readWindowHours)
}

module.exports = {
  FILE,
  SCHEMA,
  PRESETS,
  HUBS,
  INSTANCES,
  INSTANCES_SOURCE,
  READ_WINDOWS,
  DEFAULT_READ_WINDOW,
  DEFAULT_LIMIT,
  LIMIT_MAX,
  sources,
  read,
  add,
  update,
  remove,
  setInstance,
  setWindow,
  migrate,
  readWindowHours,
  buildUrl,
  instanceOf,
  hostnameOf,
}
