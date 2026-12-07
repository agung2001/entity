<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import FeedMark from '@/components/FeedMark.vue'
import IntegrationMark from '@/components/IntegrationMark.vue'
import PixelBackdrop from '@/components/PixelBackdrop.vue'
import { heroColorFor } from '@/composables/entityMark'
import { call } from '@/composables/localBridge'
import { useDialogDismiss } from '@/composables/useDialog'
import { plural } from '@/lib/transfer'
import { ago, hub, toast } from '@/stores/hub'

/**
 * Workspace settings → News.
 *
 * The tab that takes feeds **out** of Connectors. A feed is a URL and nothing else —
 * no token, no probe, no account, no binding — so every `kind === 'rss'` branch on the
 * connector surfaces existed to say "this is not really a connector". Sources live in
 * the workspace's own `news-sources.json` and are read and written here; News
 * (`<ws>/news`) stays a reader and this page owns every verb.
 *
 * Three blocks on the list, in the order a person meets them: **what is read** (the
 * sources, and what each one last answered), **what it is read through** (the hubs, as
 * a list of their own), and **when it was read last** (the read window and `Read now`).
 * The hubs live on a second pane of this tab (`?pane=hub`), drawn in the connector
 * **Built-in** table's grammar: one row per hub, one verb, one page. RSSHub is the
 * first, and a second is a catalog row in `news-sources.cjs` rather than a new section
 * here. No tabs inside the tab beyond that pair: Connectors already proved that a
 * nested pane set costs a click and a state.
 *
 * A source and the instance each have a page of their own (`?source=<id>`, `?rsshub=1`),
 * drawn in the connector page's shell — the same bar, hero, pixel field and two-column
 * split — because a feed and a connector are read the same way: what it is, then the few
 * fields it owns. The instance's configuration lives there and nowhere else: the list
 * carries a row that says whether it answers, not a field that asks for an address.
 *
 * One action per source row. `Open` is the row's name and its one button; **Remove**
 * lives on the source's own page, because a destructive verb in a scannable list is a
 * mis-click waiting to happen.
 *
 * The instance is workspace state, never per source: every `rsshub` row holds a route
 * and its parameters, and `news-sources.buildUrl` resolves it through this one URL — so
 * moving the instance is one field and every source follows.
 */
const route = useRoute()
const router = useRouter()

const workspace = computed(() => String(hub.workspace || ''))
const doc = ref(null)
const snapshot = ref(null)
const loading = ref(false)
const loadError = ref('')
const busy = ref('')
const error = ref('')
const filter = ref('all')
const dismissed = ref(false)

const sources = computed(() => doc.value?.sources || [])
const presets = computed(() => doc.value?.presets || [])
const instance = computed(() => doc.value?.instance || '')
const readWindow = computed(() => doc.value?.readWindowHours || 6)
const moved = computed(() => Number(doc.value?.moved) || 0)
const movedLabels = computed(() => doc.value?.labels || [])

/* ── marks — one drawing per source, and none invented ──────────────────
   A `rsshub` source wears RSSHub's mark, unless its route's namespace is a brand this
   app already draws (`/twitter/user/:id` is X, `/github/…` is GitHub). A plain feed with
   no brand of its own wears the feed glyph — there is no letter tile: a two-letter
   square is a placeholder for a mark that does not exist. */
const NAMESPACE_MARKS = {
  twitter: 'x',
  x: 'x',
  youtube: 'youtube',
  github: 'github',
  reddit: 'reddit',
  threads: 'threads',
}
const namespaceOf = (path) => String(path || '').split('/').filter(Boolean)[0] || ''

const markOf = (source) => {
  if (!source) return ''
  if (source.kind === 'rsshub') return NAMESPACE_MARKS[namespaceOf(source.route)] || 'rsshub'
  const url = String(source.url || '')
  if (/^https?:\/\/trends\.google\./i.test(url)) return 'google-trends'
  if (/reddit\.com/i.test(`${url} ${source.label}`)) return 'reddit'
  if (/^https?:\/\/github\.com/i.test(url)) return 'entity-releases'
  return ''
}

/** A URL as the one line a row has room for: no scheme, no `www.`. */
const shortUrl = (url) =>
  String(url || '')
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
const hostOf = (url) => {
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return String(url || '').replace(/^https?:\/\//i, '').split('/')[0]
  }
}

const lineOf = (source) =>
  source.kind === 'rsshub'
    ? `${source.route} · ${hostOf(instance.value)}`
    : shortUrl(source.url)

/* ── what each source last answered, from the page's own read ─────────── */
const readOf = (id) => (snapshot.value?.feeds || []).find((feed) => feed.id === id) || null
const stateOf = (source) => readOf(source.id)?.status || 'never'
const answered = computed(() => (snapshot.value?.feeds || []).filter((feed) => feed.status === 'ok').length)
const answeredPct = computed(() =>
  sources.value.length ? Math.round((answered.value / sources.value.length) * 100) : 0,
)
const failed = computed(() => sources.value.filter((source) => stateOf(source) === 'failed'))
const visible = computed(() =>
  filter.value === 'failed' ? sources.value.filter((source) => stateOf(source) === 'failed') : sources.value,
)
const toneOf = (source) => {
  const state = stateOf(source)
  if (state === 'failed') return 'fail'
  if (state === 'ok') return 'on'
  return 'off'
}
/* The hero's chip tones are the MCP page's (`mcpp-chip`): four words, one dot each,
   and the same reading on every page. */
const chipToneOf = (source) => (toneOf(source) === 'fail' ? 'bad' : toneOf(source) === 'on' ? 'ok' : 'mute')
const wordOf = (source) => {
  const read = readOf(source.id)
  if (!read) return 'never read'
  if (read.status === 'failed') return 'failed'
  if (read.status === 'removed') return 'leaving'
  return plural(read.count, 'item')
}
const detailOf = (source) => {
  const read = readOf(source.id)
  if (read?.status === 'failed') return read.error || 'did not answer'
  if (!read) return `added ${ago(source.addedAt)}`
  return `${ago(snapshot.value?.readAt)} · limit ${source.limit}`
}

/* ── reads ─────────────────────────────────────────────────────────────── */

const apply = (answer) => {
  if (!answer) return
  doc.value = answer
}

async function loadRead({ refresh = false } = {}) {
  try {
    snapshot.value = await call('news.read', { workspace: workspace.value, refresh })
  } catch (problem) {
    /* The sources block is still the page: a read that failed is one verdict, not a
       page that cannot say what is installed. */
    loadError.value = String(problem?.message || problem)
  }
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    /* `notice: true` claims the migration notice: this tab is the surface that reads
       it, so the claim is what makes it appear once rather than on every open. */
    apply(await call('news.sources.read', { workspace: workspace.value, notice: true }))
    instanceDraft.value = instance.value
    syncChoice()
    await loadRead()
  } catch (problem) {
    loadError.value = String(problem?.message || problem)
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  await load()
  /* The hub row's verdict is a fact about the saved instance, so it is asked once
     when the tab opens — that is the one request this page makes unasked, and it
     also warms the route catalogue. */
  if (instance.value) runCheck()
})

/* ── the instance ─────────────────────────────────────────────────────── */

const instanceDraft = ref('')
/* The picker's own state. `instanceChoice` is either a public instance's URL, `custom`
   for a self-hosted address, or `''` for none; `customInstance` decides whether the URL
   field is on screen. The value that is saved is always `instance` — the choice is a
   way to fill the field, never a second place the address lives. */
const instanceChoice = ref('')
const customInstance = ref(false)
const instanceError = ref('')
const checking = ref(false)
const check = ref(null)

const trimSlash = (value) => String(value || '').replace(/\/+$/, '')
const chosenInstance = computed(
  () => instances.value.find((entry) => trimSlash(entry.url) === trimSlash(instance.value)) || null,
)

/** The saved address, read back as one of the offered choices. */
function syncChoice() {
  const saved = trimSlash(instance.value)
  if (!saved) {
    instanceChoice.value = ''
    customInstance.value = false
    return
  }
  const known = instances.value.find((entry) => trimSlash(entry.url) === saved)
  instanceChoice.value = known ? known.url : 'custom'
  customInstance.value = !known
}

/*
 * One control, two shapes: a public instance is a pick and `custom` is a field.
 * Picking a public one **saves and checks it** in one press — the list exists so a
 * person never has to type a hostname to get started — while `custom` only reveals the
 * field, because a self-host is an address only that person knows.
 */
async function chooseInstance() {
  if (checking.value) return
  if (instanceChoice.value === 'custom') {
    customInstance.value = true
    instanceDraft.value = instance.value
    return
  }
  customInstance.value = false
  instanceDraft.value = instanceChoice.value
  if (!(await saveInstance())) return
  await runCheck()
}


/* A route pane is offered only where it can work: a route reads through the one
   instance, and an instance that does not answer cannot list a namespace, so the pane
   would be a form whose only outcome is an error. `null` is "saved, not asked yet" and
   still counts — the address is there, and the check is how it is proven. */
const hubReady = computed(() => Boolean(instance.value) && (!check.value || check.value.ok === true))
const hubWord = computed(() => {
  if (!instance.value) return 'no instance'
  if (checking.value) return 'checking…'
  if (!check.value) return 'saved · unproven'
  return check.value.ok ? check.value.detail : 'did not answer'
})
const hubChipTone = computed(() => {
  if (!instance.value) return 'mute'
  if (checking.value || !check.value) return 'warn'
  if (check.value.ok) return 'ok'
  return check.value.refused ? 'bad' : 'warn'
})

async function runCheck() {
  if (!instance.value) {
    check.value = null
    return
  }
  checking.value = true
  try {
    check.value = await call('news.rsshub.check', { workspace: workspace.value })
  } catch (problem) {
    check.value = { ok: false, detail: String(problem?.message || problem) }
  } finally {
    checking.value = false
  }
}

/** Saved before it is proven — a self-host that is down is a fact about the host. */
async function saveInstance() {
  const next = instanceDraft.value.trim()
  if (next === instance.value) return true
  instanceError.value = ''
  try {
    apply(await call('news.sources.instance', { workspace: workspace.value, instance: next }))
    instanceDraft.value = instance.value
    check.value = null
    syncChoice()
    return true
  } catch (problem) {
    instanceError.value = String(problem?.message || problem)
    instanceDraft.value = instance.value
    syncChoice()
    return false
  }
}

async function checkInstance() {
  if (checking.value) return
  if (!(await saveInstance())) return
  await runCheck()
}

/* ── the read window and the clock ────────────────────────────────────── */

const READING = [1, 6, 24]

async function setWindow(hours) {
  if (busy.value || readWindow.value === hours) return
  busy.value = 'window'
  error.value = ''
  try {
    apply(await call('news.sources.window', { workspace: workspace.value, hours }))
  } catch (problem) {
    error.value = String(problem?.message || problem)
  } finally {
    busy.value = ''
  }
}

const reading = ref(false)
async function readNow() {
  if (reading.value) return
  reading.value = true
  error.value = ''
  try {
    await loadRead({ refresh: true })
    toast('Read again — every source was asked.')
  } catch (problem) {
    error.value = String(problem?.message || problem)
  } finally {
    reading.value = false
  }
}

/* ── one source's own page, and one hub's ──────────────────────────────── */

const openId = computed(() => String(route.query.source || ''))
const open = computed(() => sources.value.find((source) => source.id === openId.value) || null)
/* Two addresses on one route, the way the connector page and the roster share a path:
   Back, a deep link and the row all land on something a person can return to. A source
   always wins — it is the more specific address.

   The hub key is `?hub=<id>` and not one key per hub: `?rsshub=1` is still accepted so
   the address this page shipped with keeps working, but a second hub is a catalog row,
   not a second query key. */
const hubId = computed(() => {
  const raw = String(route.query.hub || '')
  if (raw) return raw
  return String(route.query.rsshub || '') === '1' ? 'rsshub' : ''
})
const hubOpen = computed(() => hubId.value === 'rsshub')
/* Which list the Sources tab is showing: the sources themselves, or the hubs they read
   through. In the address, so a reload and a shared link land on the same pane. */
const listPane = computed(() => (String(route.query.pane || '') === 'hub' ? 'hub' : 'sources'))
const workspaceLabel = computed(() => hub.workspaceLabel || hub.workspace || workspace.value)
const rsshubSources = computed(() => sources.value.filter((source) => source.kind === 'rsshub'))
/* Shipped catalogs travel with the read (`news-sources.cjs`), the same way `presets`
   does: a hub or a public instance is a fact about this build, not about the file. */
const hubs = computed(() => doc.value?.hubs || [])
const instances = computed(() => doc.value?.instances || [])
const instancesSource = computed(() => doc.value?.instancesSource || '')
/* A source's hero tint: the mark's own brand where this app already carries one, and
   the derived colour everywhere else — the rule the connector page keeps. */
const BRANDS = { 'google-trends': '#4285f4', reddit: '#ff4500', rsshub: '#ff2900' }
const openHero = computed(
  () => BRANDS[markOf(open.value)] || heroColorFor(markOf(open.value) || open.value?.id || 'feed'),
)
const hubHero = BRANDS.rsshub
const openInNews = computed(() => {
  const source = open.value
  if (!source) return { name: 'news', params: { workspace: workspace.value } }
  /* A Trends source's rows live on News's Trends tab, so its own page links there
     rather than to a list that would look empty. */
  const trends = /^https?:\/\/trends\.google\./i.test(source.url || '')
  return {
    name: 'news',
    params: { workspace: workspace.value },
    query: { ...(trends ? { tab: 'trends' } : {}), feed: source.id },
  }
})
const draft = reactive({ label: '', url: '', route: '', limit: 100, params: {} })
const confirming = ref(false)
const sourceError = ref('')

const paramNames = (path) => [...String(path || '').matchAll(/:([A-Za-z0-9_]+)\??/g)].map((match) => match[1])

watch(
  open,
  (source) => {
    confirming.value = false
    sourceError.value = ''
    if (!source) return
    draft.label = source.label
    draft.url = source.url || ''
    draft.route = source.route || ''
    draft.limit = source.limit
    draft.params = { ...(source.params || {}) }
  },
  { immediate: true },
)

/* The rail is the page's definition, in the connector page's grammar: the facts that
   do not change while a person is on the page. Everything a person edits is a field in
   the wide column, so the right column never holds a control. */
const openFields = computed(() => {
  const source = open.value
  if (!source) return []
  const read = readOf(source.id)
  const rows = [
    { k: 'kind', v: source.kind },
    { k: 'added', v: ago(source.addedAt) },
    { k: 'limit', v: `${source.limit} items per read` },
  ]
  if (source.kind === 'rsshub') {
    rows.push({ k: 'route', v: source.route, mono: true })
    rows.push({ k: 'instance', v: hostOf(instance.value) || 'none saved', mono: true })
  }
  rows.push({
    k: 'address',
    v: read?.url || (source.kind === 'rsshub' ? 'resolved on the next read' : source.url),
    mono: true,
  })
  rows.push({ k: 'status', v: wordOf(source) })
  rows.push({ k: 'stored in', v: 'news-sources.json · this workspace' })
  rows.push({ k: 'read window', v: `every ${readWindow.value} h` })
  return rows
})

function openSource(source) {
  router.push({ name: 'workspace', params: { workspace: workspace.value }, query: { tab: 'news', source: source.id } })
}

function closeSource() {
  router.push({ name: 'workspace', params: { workspace: workspace.value }, query: { tab: 'news' } })
}

/* Which of the two lists the News tab is showing. `replace`, like the connector tabs:
   choosing a pane is not a step a person wants to walk back through one press at a time. */
function setPane(next) {
  router.replace({
    name: 'workspace',
    params: { workspace: workspace.value },
    query: next === 'hub' ? { tab: 'news', pane: 'hub' } : { tab: 'news' },
  })
}

/* A hub's page, reached from its row in the Hub pane and from `Set up RSSHub` in the
   Add dialog. `?rsshub=1` keeps resolving for a link that predates `?hub=`.
   Back returns to the pane the row lives on, not to the sources list. */
function openHub(id = 'rsshub') {
  router.push({ name: 'workspace', params: { workspace: workspace.value }, query: { tab: 'news', hub: id } })
}

function closeHub() {
  router.push({ name: 'workspace', params: { workspace: workspace.value }, query: { tab: 'news', pane: 'hub' } })
}

/* What the Hub pane says about one row. RSSHub's verdict is the one the instance page
   reads (`runCheck`), not a second probe: two asks would let the row and the page
   disagree about the same address. */
function hubState(hub) {
  if (hub.id !== 'rsshub') return { tone: 'off', word: 'not set up', detail: hub.setting }
  if (!instance.value) return { tone: 'off', word: 'not set up', detail: hub.setting }
  if (checking.value) return { tone: 'off', word: 'checking…', detail: hostOf(instance.value) }
  if (!check.value) return { tone: 'off', word: 'saved · unproven', detail: hostOf(instance.value) }
  return check.value.ok
    ? { tone: 'on', word: 'answering', detail: check.value.detail }
    : { tone: 'fail', word: 'not answering', detail: hostOf(instance.value) }
}

async function saveSource() {
  if (!open.value || busy.value) return
  busy.value = 'save'
  sourceError.value = ''
  try {
    apply(
      await call('news.sources.update', {
        workspace: workspace.value,
        id: open.value.id,
        label: draft.label,
        limit: Number(draft.limit),
        ...(open.value.kind === 'rsshub'
          ? { route: draft.route, params: draft.params }
          : { url: draft.url }),
      }),
    )
    toast('Source saved')
    loadRead()
  } catch (problem) {
    sourceError.value = String(problem?.message || problem)
  } finally {
    busy.value = ''
  }
}

async function removeSource() {
  if (!open.value || busy.value) return
  if (!confirming.value) {
    confirming.value = true
    return
  }
  busy.value = 'remove'
  sourceError.value = ''
  try {
    const label = open.value.label
    apply(await call('news.sources.remove', { workspace: workspace.value, id: open.value.id }))
    toast(`${label} removed. Its rows stay until the next read replaces the snapshot.`)
    closeSource()
    loadRead()
  } catch (problem) {
    sourceError.value = String(problem?.message || problem)
  } finally {
    busy.value = ''
  }
}

/* ── Add source ───────────────────────────────────────────────────────────
   Three panes: a preset (the three shipped feeds), a feed URL, or a route from the
   instance's own catalogue. The route pane is the only one that needs the network, and
   it degrades to the Feed URL field with a sentence when the instance cannot list its
   routes. `Add source` stays disabled until a read has answered, so nothing is saved on
   a promise. */
const addOpen = ref(false)
const pane = ref('preset')
const addError = ref('')
const form = reactive({ preset: '', url: '', limit: 100, route: '', params: {}, label: '' })
const preview = ref(null)
const previewing = ref(false)
const namespaces = ref([])
/* The whole catalogue, once somebody asks for it. Kept across dialog opens: it is a
   day-long cache in the main process, and re-reading it on every open would undo the
   point of the button. */
const allNamespaces = ref([])
const allLoaded = ref(false)
const loadingAll = ref(false)
const allError = ref('')
const namespaceError = ref('')
const loadingNamespaces = ref(false)
const namespace = ref('')
const routes = ref([])
const loadingRoutes = ref(false)
const routeSearch = ref('')

const PANES = [
  { id: 'preset', label: 'Preset' },
  { id: 'feed', label: 'Feed URL' },
  { id: 'hub', label: 'RSSHub route' },
]
/* The third pane exists only where it can work. A feed URL needs no instance; a route
   needs one that answers, because the pane's whole value is the catalogue read from it.
   Hidden, not disabled: the RSSHub page is the missing half, and a greyed tab with no
   line beside it is a question with no answer. */
const panes = computed(() => PANES.filter((entry) => entry.id !== 'hub' || hubReady.value))

const presetTaken = (preset) => sources.value.some((source) => source.id === preset.id)

/* `start` is the pane a caller comes for: the instance page's `Add route source` opens
   the picker directly, and the list's `Add source` opens the presets. */
function openAdd(start = 'preset') {
  pane.value = panes.value[0]?.id || 'preset'
  addError.value = ''
  namespaceError.value = ''
  form.preset = ''
  form.url = ''
  form.limit = 100
  form.route = ''
  form.params = {}
  form.label = ''
  preview.value = null
  namespace.value = ''
  routes.value = []
  routeSearch.value = ''
  addOpen.value = true
  if (start !== pane.value) choosePane(start)
}

/* The dialog's way out of a missing instance: it closes first (the page is about to
   change, and a dialog floating over it would claim the change did not happen) and
   lands on the one page that can fix it. */
function setUpInstance() {
  if (busy.value === 'add') return
  addOpen.value = false
  openHub('rsshub')
}

function closeAdd() {
  if (busy.value === 'add') return
  addOpen.value = false
}

useDialogDismiss({ active: () => addOpen.value, close: closeAdd, guard: () => busy.value === 'add' })

const chosenRoute = computed(() => routes.value.find((entry) => entry.path === form.route) || null)
const blocked = computed(() => {
  const entry = chosenRoute.value
  if (!entry) return ''
  return [entry.needConfig ? 'instance token' : '', entry.needBrowser ? 'browser' : ''].filter(Boolean).join(' · ')
})

const canAdd = computed(() => {
  if (busy.value === 'add') return false
  if (pane.value === 'preset') return Boolean(form.preset)
  return Boolean(preview.value?.ok)
})

/* Every change to what would be fetched drops the preview: a read of the *previous*
   address is not a preview of this one. */
watch(
  () => [form.url, form.limit, form.route, JSON.stringify(form.params)],
  () => {
    preview.value = null
  },
)

function setPreset(preset) {
  if (presetTaken(preset)) return
  form.preset = preset.id
  form.label = preset.label
}

async function choosePane(id) {
  if (pane.value === id) return
  pane.value = id
  addError.value = ''
  preview.value = null
  if (id === 'hub' && !namespaces.value.length) await loadNamespaces()
}

async function loadNamespaces() {
  loadingNamespaces.value = true
  namespaceError.value = ''
  try {
    const answer = await call('news.rsshub.namespaces', { workspace: workspace.value })
    namespaces.value = Array.isArray(answer?.namespaces) ? answer.namespaces : []
    if (!answer?.ok) namespaceError.value = answer?.detail || 'The instance could not list its routes.'
  } catch (problem) {
    namespaceError.value = String(problem?.message || problem)
  } finally {
    loadingNamespaces.value = false
  }
}

/**
 * The whole registry, on one press.
 *
 * RSSHub's `/api/namespace` without a name is 3.1 MB (1,589 namespaces on a public
 * instance), so it is never part of opening the picker — the shortlist costs nothing and
 * is enough to start. This is the escape hatch for a person looking for a name nobody
 * shipped, and the main process caches it a day as a compact name+count list.
 */
async function loadAllNamespaces() {
  if (loadingAll.value || allLoaded.value) return
  loadingAll.value = true
  allError.value = ''
  try {
    const answer = await call('news.rsshub.all', { workspace: workspace.value })
    const list = Array.isArray(answer?.namespaces) ? answer.namespaces : []
    allNamespaces.value = list
    allLoaded.value = list.length > 0
    if (!answer?.ok) allError.value = answer?.detail || 'The full catalogue could not be read.'
  } catch (problem) {
    allError.value = String(problem?.message || problem)
  } finally {
    loadingAll.value = false
  }
}

const namespaceSource = computed(() => (allLoaded.value ? allNamespaces.value : namespaces.value))
const namespaceList = computed(() => {
  const needle = routeSearch.value.trim().toLowerCase()
  if (!needle) return namespaceSource.value
  return namespaceSource.value.filter(
    (entry) =>
      entry.namespace.toLowerCase().includes(needle) ||
      String(entry.label || '').toLowerCase().includes(needle),
  )
})

const typedNamespace = computed(() => routeSearch.value.trim().toLowerCase().replace(/[^a-z0-9._-]/g, ''))
const namespaceKnown = computed(() => namespaceSource.value.some((entry) => entry.namespace === typedNamespace.value))

/**
 * Read one namespace's routes. RSSHub has no cheap "name every namespace" call — the
 * only one that lists them is the 3.3 MB registry — so the column is what this
 * workspace has already read, and a name heard elsewhere is one search away.
 */
async function chooseNamespace(name) {
  const target = String(name || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '')
  if (!target) return
  namespace.value = target
  routes.value = []
  loadingRoutes.value = true
  namespaceError.value = ''
  try {
    const answer = await call('news.rsshub.routes', { workspace: workspace.value, namespace: target })
    routes.value = Array.isArray(answer?.routes) ? answer.routes : []
    if (!answer?.ok) namespaceError.value = answer?.detail || 'The routes could not be read.'
    else {
      /* The shortlist keeps its 15 rows. A namespace read from a search is not added to
         it: the routes column is showing it, and a list that grows with every past pick
         is the list this card was just fixed away from. A shortlist entry that was read
         simply gains its count. */
      namespaces.value = namespaces.value.map((entry) =>
        entry.namespace === target ? { ...entry, count: routes.value.length, read: true } : entry,
      )
      if (allLoaded.value) {
        allNamespaces.value = allNamespaces.value.map((entry) =>
          entry.namespace === target ? { ...entry, count: routes.value.length, read: true } : entry,
        )
      }
      routeSearch.value = ''
    }
  } catch (problem) {
    namespaceError.value = String(problem?.message || problem)
  } finally {
    loadingRoutes.value = false
  }
}

function chooseRoute(entry) {
  if (entry.needConfig || entry.needBrowser) return
  form.route = entry.path
  form.params = Object.fromEntries(entry.params.map((param) => [param.name, param.value || '']))
  form.label = `RSSHub · ${entry.name}`
}

function goFeedPane() {
  pane.value = 'feed'
  addError.value = ''
  preview.value = null
}

async function runPreview() {
  if (previewing.value) return
  previewing.value = true
  preview.value = null
  addError.value = ''
  try {
    if (pane.value === 'hub') {
      preview.value = await call('news.rsshub.probe', {
        workspace: workspace.value,
        route: form.route,
        params: form.params,
      })
    } else {
      preview.value = await call('news.probe', { workspace: workspace.value, url: form.url })
    }
  } catch (problem) {
    addError.value = String(problem?.message || problem)
  } finally {
    previewing.value = false
  }
}

async function addSource() {
  if (!canAdd.value) return
  busy.value = 'add'
  addError.value = ''
  try {
    if (pane.value === 'preset') {
      apply(await call('news.sources.add', { workspace: workspace.value, preset: form.preset }))
    } else if (pane.value === 'hub') {
      apply(
        await call('news.sources.add', {
          workspace: workspace.value,
          kind: 'rsshub',
          id: form.label || form.route,
          label: form.label || form.route,
          route: form.route,
          params: form.params,
          limit: Number(form.limit),
        }),
      )
    } else {
      const label = form.label.trim() || shortUrl(form.url)
      apply(
        await call('news.sources.add', {
          workspace: workspace.value,
          kind: 'feed',
          id: label,
          label,
          url: form.url,
          limit: Number(form.limit),
        }),
      )
    }
    addOpen.value = false
    toast('Source added — News reads it on the next read.')
    loadRead()
  } catch (problem) {
    addError.value = String(problem?.message || problem)
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <!-- One settings tab, three addresses. `?tab=news` is the list; `&source=<id>` is one
       source's page; `&rsshub=1` is the instance's. The two detail pages wear the
       connector page's shell — the same bar, hero, pixel field and two-column split —
       because a feed and a connector are read the same way: what it is, then the few
       fields it owns. Nothing is duplicated between them: the list carries a row that
       says whether the instance answers, and the instance's fields live on its page. -->
  <div v-if="loading && !doc" class="cxn-page">
    <p class="cxn-empty">Reading this workspace's sources…</p>
  </div>

  <!-- ── one source ───────────────────────────────────────────────────── -->
  <template v-else-if="open">
    <header class="entp-bar nsrc-bar">
      <button class="back" type="button" title="Back to News sources" @click="closeSource">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M13 8H3.4M7.4 3.4L3 8l4.4 4.6" />
        </svg>
        News
      </button>
      <span class="entp-crumb">{{ workspaceLabel }} · source</span>
      <span class="spacer"></span>
      <div class="entp-actions">
        <router-link class="btn btn-sm" :to="openInNews">Open in News</router-link>
      </div>
    </header>

    <section class="entp-hero cxn-hero nsrc-hero" :style="{ '--hero': openHero }">
      <PixelBackdrop variant="hero" :color="openHero" :count="18" />
      <div class="entp-hero-inner">
        <header class="entp-idhead">
          <span class="cxn-hero-mark" aria-hidden="true">
            <IntegrationMark v-if="markOf(open)" :name="markOf(open)" :size="34" />
            <span v-else class="nsrc-feedmark"><FeedMark /></span>
          </span>          <div class="entp-title">
            <p class="eyebrow">{{ open.kind }} <span class="sep">·</span> {{ workspaceLabel }}</p>
            <h1>{{ open.label }}</h1>
            <p class="entp-desc" :title="lineOf(open)">{{ lineOf(open) }}</p>
            <div class="entp-chips">
              <span class="mcpp-chip" :data-tone="chipToneOf(open)" role="status">
                <i aria-hidden="true"></i>{{ wordOf(open)
                }}<span v-if="snapshot?.readAt" class="mcpp-chip-note">{{ ago(snapshot.readAt) }}</span>
              </span>
              <span class="entp-chip">{{ open.kind }}</span>
              <span class="entp-chip">limit {{ open.limit }}</span>
              <span class="entp-chip">every entity</span>
            </div>
          </div>
        </header>

        <!-- The entity page's panel, asked of one source: what the last read carried,
             how much of the ceiling that is, and whether it answered. A source that has
             never been read says so instead of drawing a zero. -->
        <aside
          class="entp-xp"
          :title="`${wordOf(open)} · limit ${open.limit} per read`"
          :aria-label="`${open.label}: ${wordOf(open)}, limit ${open.limit} per read`"
        >
          <div class="entp-lv">
            <span>ITEMS</span>
            <b>{{ stateOf(open) === 'ok' ? readOf(open.id).count : '—' }}</b>
          </div>
          <div class="entp-xp-main">
            <div class="entp-xp-head">
              <span>last read</span>
              <b>{{ snapshot?.readAt ? ago(snapshot.readAt) : 'never' }}</b>
            </div>
            <div class="entp-xp-track">
              <i :style="{ width: stateOf(open) === 'ok' ? '100%' : '0%' }"></i>
            </div>
            <div class="entp-xp-foot">
              <span>limit {{ open.limit }}</span>
              <span>
                {{ stateOf(open) === 'ok' ? 'answering' : stateOf(open) === 'failed' ? 'not answering' : 'never read' }}
              </span>
            </div>
          </div>
        </aside>
      </div>
    </section>

    <div class="cxn-page">
      <div class="cxn-split">
        <div class="cxn-main">
          <section class="cxn-card">
            <div class="cxn-card-head">
              <h2>What it reads</h2>
              <span class="spacer"></span>
              <span class="nsrc-word">{{ open.kind === 'rsshub' ? 'a route' : 'a URL' }}</span>
            </div>
            <p class="cxn-work-lead">
              {{
                open.kind === 'rsshub'
                  ? 'The route and its parameters, resolved through the workspace’s one instance.'
                  : 'The address and the ceiling. The URL is the whole source — there is no credential to hold.'
              }}
            </p>

            <div class="cxn-fields nsrc-form">
              <label>
                label
                <input v-model="draft.label" type="text" autocomplete="off" :disabled="busy === 'save'" />
              </label>
              <label v-if="open.kind === 'rsshub'">
                route
                <input v-model="draft.route" class="mono" type="text" autocomplete="off" spellcheck="false" />
              </label>
              <label v-else>
                feed URL
                <input v-model="draft.url" class="mono" type="url" autocomplete="off" spellcheck="false" />
              </label>
              <label>
                items per read
                <input v-model.number="draft.limit" type="number" min="1" max="500" step="1" inputmode="numeric" />
              </label>
              <label v-for="name in open.kind === 'rsshub' ? paramNames(draft.route) : []" :key="name">
                {{ name }}
                <input v-model="draft.params[name]" class="mono" type="text" autocomplete="off" spellcheck="false" />
              </label>
            </div>

            <div v-if="sourceError" class="cxn-error" role="alert">{{ sourceError }}</div>

            <div class="cxn-acts">
              <button class="btn btn-sm btn-ink" type="button" :disabled="busy === 'save'" @click="saveSource">
                {{ busy === 'save' ? 'Saving…' : 'Save source' }}
              </button>
            </div>

            <p class="cxn-note">
              A source is workspace state, written to <code class="mono">news-sources.json</code>
              <template v-if="open.kind === 'rsshub'">
                as a route and its parameters — the instance's address is not copied into the
                row, so moving the instance moves every route with it.
              </template>
              <template v-else>
                as the URL itself. Nothing here is a secret, so nothing here is stored on one
                machine only.
              </template>
            </p>
          </section>

          <section class="cxn-card">
            <div class="cxn-card-head">
              <h2>Last read</h2>
              <span class="spacer"></span>
              <p class="nsrc-verdict" :data-tone="toneOf(open) === 'fail' ? 'fail' : 'ok'">
                <span class="dot" aria-hidden="true"></span>{{ stateOf(open) === 'ok' ? 'answered' : stateOf(open) === 'failed' ? 'did not answer' : 'never read' }}
              </p>
            </div>
            <dl class="cxn-facts">
              <dt>when</dt>
              <dd>{{ snapshot?.readAt ? ago(snapshot.readAt) : 'never' }}</dd>
              <dt>carried</dt>
              <dd>{{ readOf(open.id) ? plural(readOf(open.id).count, 'item') : '—' }}</dd>
              <dt>ceiling</dt>
              <dd>{{ plural(open.limit, 'item') }} per read</dd>
              <dt>address</dt>
              <dd class="mono" :title="readOf(open.id)?.url || lineOf(open)">
                {{ readOf(open.id)?.url || lineOf(open) }}
              </dd>
            </dl>

            <!-- A refusal is quoted, not summarised: it is the feed's own sentence about
                 what came back, and the only thing that can be acted on. -->
            <div v-if="readOf(open.id)?.status === 'failed'" class="cxn-error" role="alert">
              {{ readOf(open.id).error || 'The source did not answer.' }}
            </div>

            <p class="cxn-note">
              Reads happen in the main process, credentialless, and land in one snapshot per
              workspace. The rows this source already contributed stay there until the next
              read replaces it — removing a source is not an erase.
            </p>
          </section>

          <section class="cxn-card cxn-danger">
            <h2>Remove</h2>
            <p class="cxn-note">
              Takes this source out of the workspace. The rows it already contributed stay in
              the snapshot until the next read replaces it.
            </p>
            <button class="btn btn-sm btn-danger" type="button" :disabled="busy === 'remove'" @click="removeSource">
              {{ confirming ? 'Remove for good?' : 'Remove source' }}
            </button>
          </section>
        </div>

        <section class="cxn-card cxn-rail cxn-def">
          <h2>Definition</h2>
          <dl class="cxn-facts">
            <template v-for="field in openFields" :key="field.k">
              <dt>{{ field.k }}</dt>
              <dd :class="{ mono: field.mono }" :title="String(field.v)">{{ field.v }}</dd>
            </template>
          </dl>
        </section>
      </div>
    </div>
  </template>

  <!-- ── the one instance every route reads through ───────────────────── -->
  <template v-else-if="hubOpen">
    <header class="entp-bar nsrc-bar">
      <button class="back" type="button" title="Back to News hubs" @click="closeHub">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M13 8H3.4M7.4 3.4L3 8l4.4 4.6" />
        </svg>
        News
      </button>
      <span class="entp-crumb">{{ workspaceLabel }} · hub</span>
      <span class="spacer"></span>
      <div class="entp-actions">
        <button v-if="hubReady" class="btn btn-sm" type="button" @click="openAdd('hub')">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
            <path d="M8 3v10M3 8h10" />
          </svg>
          Add route source
        </button>
      </div>
    </header>

    <section class="entp-hero cxn-hero nsrc-hero" :style="{ '--hero': hubHero }">
      <PixelBackdrop variant="hero" :color="hubHero" :count="18" />
      <div class="entp-hero-inner">
        <header class="entp-idhead">
          <span class="cxn-hero-mark" aria-hidden="true">
            <span class="nsrc-hubmark"><IntegrationMark name="rsshub" :size="34" /></span>
          </span>
          <div class="entp-title">
            <p class="eyebrow">instance <span class="sep">·</span> {{ workspaceLabel }}</p>
            <h1>RSSHub</h1>
            <p class="entp-desc">
              {{
                instance
                  ? `${hostOf(instance)} serves every rsshub route in this workspace.`
                  : 'No instance yet. Every rsshub source reads through one, so a route cannot be added until this page has an address.'
              }}
            </p>
            <div class="entp-chips">
              <span class="mcpp-chip" :data-tone="hubChipTone" role="status">
                <i aria-hidden="true"></i>{{ hubWord }}
              </span>
              <span class="entp-chip">optional</span>
              <span class="entp-chip">{{ plural(rsshubSources.length, 'route source') }}</span>
              <span class="entp-chip">catalogue cached a day</span>
            </div>
          </div>
        </header>

        <aside
          class="entp-xp"
          :title="`${instance ? hostOf(instance) : 'no instance'} · ${plural(rsshubSources.length, 'route source')}`"
          :aria-label="`${instance ? hostOf(instance) : 'no instance'}, ${plural(rsshubSources.length, 'route source')}`"
        >
          <div class="entp-lv">
            <span>ROUTES</span>
            <b>{{ rsshubSources.length }}</b>
          </div>
          <div class="entp-xp-main">
            <div class="entp-xp-head">
              <span>instance</span>
              <b>{{ instance ? hostOf(instance) : '—' }}</b>
            </div>
            <div class="entp-xp-track">
              <i :style="{ width: check?.ok ? '100%' : '0%' }"></i>
            </div>
            <div class="entp-xp-foot">
              <span>{{ instance ? 'workspace-wide' : 'not configured' }}</span>
              <span>{{ check?.ok ? 'answering' : 'not answering' }}</span>
            </div>
          </div>
        </aside>
      </div>
    </section>

    <div class="cxn-page">
      <div class="cxn-split">
        <div class="cxn-main">
          <section class="cxn-card">
            <div class="cxn-card-head">
              <h2>Instance</h2>
              <span class="spacer"></span>
              <span class="nsrc-word">one for the workspace</span>
            </div>
            <p class="cxn-work-lead">
              Pick a public instance from the RSSHub docs' own list, or paste the address of one
              you host. The address is saved before it is proven — a self-host that is down is a
              fact about the host, not a typo — and <b>Check instance</b> is what turns “saved”
              into “answering”.
            </p>

            <div class="nsrc-pair">
              <div class="fld">
                <label class="lbl" for="nsrc-instance">Instance</label>
                <select id="nsrc-instance" v-model="instanceChoice" class="acct-input" @change="chooseInstance">
                  <option value="">No instance</option>
                  <optgroup :label="`Public · ${instances.length}`">
                    <option v-for="entry in instances" :key="entry.url" :value="entry.url">
                      {{ hostOf(entry.url) }} · {{ entry.maintainer }}
                    </option>
                  </optgroup>
                  <option value="custom">Custom / self-hosted…</option>
                </select>
              </div>
              <button class="btn btn-sm" type="button" :disabled="checking || busy === 'instance'" @click="checkInstance">
                {{ checking ? 'Checking…' : check && !check.ok ? 'Test again' : 'Check instance' }}
              </button>
            </div>

            <!-- A self-host is the one address nobody can offer: the field appears only
                 when `custom` is picked, so the picker never pretends to know a hostname. -->
            <div v-if="customInstance" class="fld nsrc-custom">
              <label class="lbl" for="nsrc-instance-url">Self-hosted address</label>
              <input
                id="nsrc-instance-url"
                v-model="instanceDraft"
                class="acct-input mono"
                type="url"
                spellcheck="false"
                placeholder="https://rsshub.example.com"
                @change="saveInstance"
              />
              <p class="mnote">
                Any RSSHub 2 deployment. Its catalogue is read from
                <code class="mono">/api/namespace</code>, and the address stays in this
                workspace's <code class="mono">news-sources.json</code>.
              </p>
            </div>

            <p v-if="instancesSource" class="nsrc-src">
              <template v-if="chosenInstance">
                {{ chosenInstance.location }} maintained by {{ chosenInstance.maintainer }} ·
              </template>
              <a :href="instancesSource" target="_blank" rel="noreferrer noopener">
                public list from the RSSHub docs
              </a>
            </p>

            <div v-if="instanceError" class="cxn-error" role="alert">{{ instanceError }}</div>
            <p v-else-if="check && !check.ok" class="cxn-note">
              The instance is still saved: a host that is down is a fact about the host, not a
              typo. Change the field above to move it, or test again when it is back.
            </p>

            <p class="cxn-note">
              <b>rsshub.app is not one of them</b> — it sits behind Cloudflare and answers this
              app with an HTML challenge, which the reader refuses by name instead of storing a
              source that never reads.
            </p>
            <p class="cxn-note">
              <b>Browse routes</b> makes Add source a picker, read from
              <code class="mono">/api/namespace</code> on this instance and cached a day. An
              instance too old to answer it keeps the <b>Feed URL</b> field as the only way in,
              so the pane is hidden rather than drawn broken.
            </p>
            <p class="cxn-note">
              The first <b>Preview</b> of a route this instance has never built can take 20–30 s:
              RSSHub fetches the upstream on that first request and serves it from its own cache
              afterwards. A timeout therefore says “try again”, not “this route is broken”.
            </p>
          </section>

          <section class="cxn-card">
            <div class="cxn-card-head">
              <h2>Sources through this instance</h2>
              <span class="spacer"></span>
              <span class="n">{{ rsshubSources.length }}</span>
            </div>

            <!-- The card answers one question: what would move if this address
                 changed. That is why every row is an `rsshub` source and nothing
                 else — a feed URL never touches the instance. -->
            <p class="cxn-work-lead">
              Every <code class="mono">rsshub</code> source in this workspace reads through the
              instance above. A row is one of those sources, and opening it shows what it reads
              and when it last answered.
            </p>

            <div v-if="rsshubSources.length" class="nsrc-routelist">
              <router-link
                v-for="source in rsshubSources"
                :key="source.id"
                class="nsrc-route-row"
                :to="{ name: 'workspace', params: { workspace }, query: { tab: 'news', source: source.id } }"
              >
                <span class="ct-copy">
                  <span class="ct-name">{{ source.label }}</span>
                  <span class="ct-line">{{ source.route }}</span>
                </span>
                <span class="nsrc-verdict" :data-tone="toneOf(source) === 'fail' ? 'fail' : 'ok'">
                  <span class="dot" aria-hidden="true"></span>{{ wordOf(source) }}
                </span>
              </router-link>
            </div>
            <p v-else class="cxn-empty">
              No source reads through this instance yet.
              <template v-if="hubReady"><b>Add route source</b> opens this instance's catalogue.</template>
              <template v-else>Check the instance above — routes appear once it answers.</template>
            </p>

            <p class="cxn-note">
              Changing the instance above moves every one of them at once; none of them keeps a
              copy of the address.
            </p>
          </section>
        </div>

        <section class="cxn-card cxn-rail cxn-def">
          <h2>Definition</h2>
          <dl class="cxn-facts">
            <dt>instance</dt>
            <dd class="mono" :title="instance || '—'">{{ instance || '—' }}</dd>
            <dt>host</dt>
            <dd class="mono">{{ instance ? hostOf(instance) : '—' }}</dd>
            <dt>route sources</dt>
            <dd>{{ rsshubSources.length }}</dd>
            <dt>catalogue</dt>
            <dd><code class="mono">/api/namespace</code> · cached a day</dd>
            <dt>fetcher</dt>
            <dd>30 s timeout · 512 kB cap · no credential</dd>
            <dt>stored in</dt>
            <dd>news-sources.json · this workspace</dd>
          </dl>
        </section>
      </div>
    </div>
  </template>

  <!-- ── the list ─────────────────────────────────────────────────────── -->
  <div v-else class="cxn-page">
    <!-- The entities index's shell, on a settings tab: the cabinet (`ent-hero`), a
         facts strip, then the two panes and their one toolbar. `.ent-band` is the
         container `.ent-hero` folds in, the same way `EntitiesView` gives it one. -->
    <div class="ent-band">
      <section class="ent-hero" aria-labelledby="news-title">
        <div class="ent-hero-id">
          <span class="ent-crest" aria-hidden="true">
            <svg class="vx" viewBox="0 0 16 16">
              <rect x="2" y="3" width="12" height="10" rx="1" fill="#f8b956" />
              <rect x="2" y="3" width="12" height="2.2" rx="1" fill="#fdd79a" />
              <rect x="4" y="7" width="5" height="1.4" rx=".7" fill="#7a5005" />
              <rect x="4" y="10" width="8" height="1.4" rx=".7" fill="#c98f22" />
              <rect x="10.6" y="6.6" width="2" height="2" rx=".4" fill="#7a5005" />
            </svg>
          </span>
          <div class="ent-hero-main">
            <p class="eyebrow">Workspace · News</p>
            <h1 id="news-title">News</h1>
            <p class="ent-lede">
              What this workspace reads, what it reads through, and what it read last.
              Sources live in <code class="mono">news-sources.json</code>; a hub is
              shared by every source that reads through it.
            </p>
          </div>
        </div>

        <aside
          class="ent-meter"
          role="group"
          :aria-label="`${answered} of ${sources.length} sources answered on the last read`"
        >
          <div class="ent-meter-lv"><span>FEEDS</span><b>{{ sources.length }}</b></div>
          <div class="ent-meter-main">
            <div class="ent-meter-head">
              <span>Sources answered</span>
              <b>{{ answered }} / {{ sources.length }}</b>
            </div>
            <div
              class="ent-meter-track"
              role="progressbar"
              :aria-valuemin="0"
              :aria-valuemax="Math.max(sources.length, 1)"
              :aria-valuenow="answered"
              :aria-valuetext="`${answered} of ${sources.length} sources answered`"
            >
              <i :style="{ width: `${answeredPct}%` }"></i>
            </div>
            <div class="ent-meter-foot">
              <span>{{ snapshot?.readAt ? ago(snapshot.readAt) : 'never read' }}</span>
              <span>{{ failed.length ? plural(failed.length, 'failure') : 'none failed' }}</span>
            </div>
          </div>
        </aside>
      </section>

      <!-- Facts, in the entities and machines grammar: a key and a value, never a
           sentence. Every value here is a read this page already made. -->
      <section class="ent-strip" aria-label="This workspace's news">
        <dl class="ent-facts">
          <div>
            <dt>Sources</dt>
            <dd><b>{{ sources.length }}</b> · {{ failed.length }} failed</dd>
          </div>
          <div>
            <dt>Hub</dt>
            <dd>{{ instance ? hostOf(instance) : 'none set up' }}</dd>
          </div>
          <div>
            <dt>Last read</dt>
            <dd>{{ snapshot?.readAt ? ago(snapshot.readAt) : 'never' }}</dd>
          </div>
          <div>
            <dt>Window</dt>
            <dd>every {{ readWindow }} h</dd>
          </div>
          <div>
            <dt>Stored in</dt>
            <dd class="mono">news-sources.json</dd>
          </div>
        </dl>
      </section>

      <div v-if="loadError" class="cxn-error" role="alert">{{ loadError }}</div>
      <div v-if="error" class="cxn-error" role="alert">{{ error }}</div>

      <!-- the migration, once: rows moved out of Connectors read the same URLs, so
           nothing on News changed and there is nothing to re-do -->
      <div v-if="moved && !dismissed && listPane === 'sources'" class="cxn-ok nsrc-moved" role="status">
        <span>
          <b>{{ plural(moved, 'source') }} moved from Connectors</b> · {{ movedLabels.join(', ') }}.
          They read the same URLs as before, so nothing on News changes.
        </span>
        <span class="spacer"></span>
        <button class="btn btn-sm" type="button" @click="dismissed = true">Dismiss</button>
      </div>

      <!-- Two lists, one tab: the sources themselves, and the hubs they read through.
           The strip is `connectors.css`'s own (`.cxn-panes`), so the News tab wears the
           same control the Connectors tab does. A source's own page and a hub's own
           page are addresses, not panes, and both come back to the pane they left. -->
      <div class="cxn-panes" role="tablist" aria-label="News lists">
        <button
          type="button"
          role="tab"
          :aria-selected="listPane === 'sources' ? 'true' : 'false'"
          @click="setPane('sources')"
        >
          Sources <span class="n">{{ sources.length }}</span>
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="listPane === 'hub' ? 'true' : 'false'"
          @click="setPane('hub')"
        >
          Hub <span class="n">{{ hubs.length }}</span>
        </button>
      </div>

      <!-- The toolbar the entities page puts under its strip: the filter on the
           left, the count after it, and the pane's one verb at the far right. -->
      <!-- The toolbar belongs to the Sources pane. The Hub pane is a catalog of hubs
           and needs no verb of its own: the one page a hub has carries its actions,
           and an empty "1 hub" row counted a list nobody filters. -->
      <div v-if="listPane === 'sources'" class="ent-tool nsrc-tool">
        <div class="ent-seg" role="group" aria-label="Source filter">
          <button type="button" :aria-pressed="filter === 'all' ? 'true' : 'false'" @click="filter = 'all'">
            All <b>{{ sources.length }}</b>
          </button>
          <button type="button" :aria-pressed="filter === 'failed' ? 'true' : 'false'" @click="filter = 'failed'">
            Failed <b>{{ failed.length }}</b>
          </button>
        </div>
        <span class="ent-count">{{ answered }} of {{ sources.length }} answered</span>
        <button class="btn btn-sm btn-primary" type="button" @click="openAdd()">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
            <path d="M8 3v10M3 8h10" />
          </svg>
          Add source
        </button>
      </div>

    <section v-if="listPane === 'sources'" class="nsrc-blk">
      <!-- No `h2` here: the pane strip above already says `Sources 3`, and the
           filter is the toolbar's — a second copy in the section is the same
           control twice. -->

      <div v-if="visible.length" class="ct-box">
        <div class="ct nsrc-ct" role="table" aria-label="News sources">
          <div class="ct-head" role="row">
            <span role="columnheader">Source</span>
            <span role="columnheader" data-col="kind">Family</span>
            <span role="columnheader">Read</span>
            <span role="columnheader">Action</span>
          </div>
          <div v-for="source in visible" :key="source.id" class="ct-row" role="row">
            <!-- The name is the link, the row is not: the row holds a button, so
                 wrapping it in an anchor would nest two interactive elements. -->
            <router-link
              class="ct-who"
              role="cell"
              :to="{ name: 'workspace', params: { workspace }, query: { tab: 'news', source: source.id } }"
              :title="lineOf(source)"
            >
              <span class="ct-mk" :data-mk="markOf(source) || undefined" :data-brand="markOf(source) ? '1' : undefined" aria-hidden="true">
                <IntegrationMark v-if="markOf(source)" :name="markOf(source)" :size="18" />
                <FeedMark v-else />
              </span>
              <span class="ct-copy">
                <span class="ct-name">{{ source.label }}</span>
                <span class="ct-line">{{ lineOf(source) }}</span>
              </span>
            </router-link>
            <span class="ct-kind" role="cell" :title="source.kind === 'preset' ? 'shipped with the app' : undefined">
              {{ source.kind }}
            </span>
            <span class="ct-status" role="cell" :data-s="toneOf(source)">
              <span class="ct-s1"><span class="dot" aria-hidden="true"></span><span class="ct-word">{{ wordOf(source) }}</span></span>
              <small>{{ detailOf(source) }}</small>
            </span>
            <span class="ct-act" role="cell">
              <button class="btn btn-sm" type="button" @click="openSource(source)">
                {{ stateOf(source) === 'failed' ? 'Fix' : 'Open' }}
              </button>
            </span>
          </div>
        </div>
      </div>

      <p v-else-if="sources.length" class="cxn-empty">
        Nothing failed.
        <button class="empty-link" type="button" @click="filter = 'all'">Show every source</button>
      </p>
      <p v-else class="cxn-empty">
        No sources yet. <b>Add source</b> reads a preset, a feed URL or an RSSHub route.
      </p>

      <p class="cxn-note">
        A source keeps its rows when it fails and prints the sentence why. <b>Remove</b> is on
        the source's own page, not in the row — one action per row, and it is the one a
        person means.
      </p>
    </section>

    <!-- The hubs: services this workspace reads *through*, in the connector Built-in
         tab's own grammar — one table, one bounded box, one verb per row. RSSHub is the
         first row; a second hub is a catalog row (`news-sources.cjs`) and a page of its
         own, never a third block on the sources list. -->
    <section v-else class="nsrc-blk">
      <p class="nsrc-hublead">
        One instance serves many sources, which is what makes it a hub and not a source. Its
        row says whether it answers; its page is where the address and the check live.
      </p>

      <div v-if="hubs.length" class="ct-box">
        <div class="ct nsrc-hubct" role="table" aria-label="News hubs">
          <div class="ct-head" role="row">
            <span role="columnheader">Hub</span>
            <span role="columnheader" data-col="kind">Kind</span>
            <span role="columnheader" data-col="scope">Scope</span>
            <span role="columnheader">Status</span>
            <span role="columnheader">Action</span>
          </div>
          <router-link
            v-for="entry in hubs"
            :key="entry.id"
            class="ct-row ct-row-link"
            role="row"
            :to="{ name: 'workspace', params: { workspace }, query: { tab: 'news', hub: entry.id } }"
            :title="`What ${entry.label} gives you`"
          >
            <span class="ct-who" role="cell">
              <span class="ct-mk" data-brand="1" :data-mk="entry.id" aria-hidden="true">
                <IntegrationMark v-if="entry.id === 'rsshub'" name="rsshub" :size="18" />
                <FeedMark v-else />
              </span>
              <span class="ct-copy">
                <span class="ct-name" :title="entry.label">{{ entry.label }}</span>
                <span class="ct-line" :title="entry.summary">{{ entry.summary }}</span>
              </span>
            </span>
            <span class="ct-kind" role="cell">{{ entry.kind }}</span>
            <span class="ct-scope" role="cell">{{ entry.scope }}</span>
            <span class="ct-status" role="cell" :data-s="hubState(entry).tone">
              <span class="ct-s1">
                <span class="dot" aria-hidden="true"></span>
                <span class="ct-word">{{ hubState(entry).word }}</span>
              </span>
              <small :title="hubState(entry).detail">{{ hubState(entry).detail }}</small>
            </span>
            <span class="ct-act" role="cell"><span class="btn btn-sm">Open</span></span>
          </router-link>
        </div>
      </div>
      <p v-else class="cxn-empty">This build ships no hub for News.</p>

      <p class="cxn-note">
        A hub's address and its check are on its own page. Add source offers a
        <code class="mono">rsshub</code> route only once its instance answers — there is no
        half-saved route that can only fail.
      </p>
    </section>

    <section v-if="listPane === 'sources'" class="nsrc-blk">
      <div class="nsrc-h">
        <h2>Read</h2>
        <p class="nsrc-verdict" :data-tone="failed.length ? 'late' : 'ok'">
          <span class="dot" aria-hidden="true"></span>{{ answered }} of {{ sources.length }} answered
        </p>
      </div>

      <dl class="nsrc-facts">
        <div><dt>last read</dt><dd><b>{{ snapshot?.readAt ? ago(snapshot.readAt) : 'never' }}</b></dd></div>
        <div><dt>snapshot</dt><dd>kept · replaced only when a source answers</dd></div>
        <div><dt>fetcher</dt><dd>30 s timeout · 512 kB cap · no credential</dd></div>
      </dl>

      <div class="nsrc-h nsrc-readrow">
        <div class="seg" role="group" aria-label="Refresh window">
          <button
            v-for="hours in READING"
            :key="hours"
            type="button"
            :aria-pressed="readWindow === hours ? 'true' : 'false'"
            @click="setWindow(hours)"
          >
            {{ hours }} h
          </button>
        </div>
        <span class="spacer"></span>
        <button class="btn btn-sm" type="button" :disabled="reading" @click="readNow">
          {{ reading ? 'Reading…' : 'Read now' }}
        </button>
      </div>

      <p class="cxn-note">
        Reads happen in the main process, credentialless, and land in one snapshot per
        workspace. Changing the window changes when the next read is allowed — never what a
        source has already read.
      </p>
    </section>

    <p v-if="listPane === 'sources'" class="cxn-note">
      Everyone in the workspace reads News. Sources and the hubs they read through are set
      here, by whoever may change workspace settings.
    </p>
    </div>
  </div>

  <!-- ── Add source ────────────────────────────────────────────────────── -->
  <Teleport to="body">
    <div v-if="addOpen" class="cxn-scrim" @click.self="closeAdd">
      <div class="cxn-dialog nsrc-dialog" role="dialog" aria-labelledby="nsrc-add-h">
        <h2 id="nsrc-add-h">Add a source</h2>
        <p class="sub">
          {{
            pane === 'hub'
              ? 'Pick a route, fill its parameters, and look at what it actually carries before it is saved.'
              : 'Pick a preset or paste a feed URL, and look at what it actually carries before it is saved.'
          }}
        </p>

        <div class="cxn-panes" role="tablist" aria-label="Kind of source">
          <button
            v-for="entry in panes"
            :key="entry.id"
            type="button"
            role="tab"
            :aria-selected="pane === entry.id ? 'true' : 'false'"
            @click="choosePane(entry.id)"
          >
            {{ entry.label }}
            <span v-if="entry.id === 'preset'" class="n">{{ presets.length }}</span>
          </button>
        </div>

        <!-- The third pane is absent until the instance can answer, and the sentence
             says where the missing half is set up. A disabled tab with no line beside it
             would leave a person guessing. -->
        <p v-if="!hubReady" class="cxn-note nsrc-hubgate">
          {{
            instance
              ? 'The saved instance does not answer, so it cannot list a route.'
              : 'An RSSHub route reads through the workspace’s one instance, and none is saved.'
          }}
          <button class="empty-link" type="button" @click="setUpInstance">Set up RSSHub</button>
        </p>

        <!-- Preset: the three shipped feeds, written as normal source rows so nothing
             downstream special-cases them. -->
        <div v-if="pane === 'preset'" class="nsrc-presets">
          <button
            v-for="preset in presets"
            :key="preset.id"
            class="nsrc-preset"
            type="button"
            :aria-pressed="form.preset === preset.id ? 'true' : 'false'"
            :aria-disabled="presetTaken(preset) ? 'true' : undefined"
            @click="setPreset(preset)"
          >
            <span class="ct-mk" :data-mk="markOf(preset) || undefined" :data-brand="markOf(preset) ? '1' : undefined" aria-hidden="true">
              <IntegrationMark v-if="markOf(preset)" :name="markOf(preset)" :size="18" />
              <FeedMark v-else />
            </span>
            <span class="nm">
              <b>{{ preset.label }}</b>
              <span>{{ shortUrl(preset.url) }}</span>
            </span>
            <span class="why">{{ presetTaken(preset) ? 'already added' : 'preset' }}</span>
          </button>
        </div>

        <!-- Feed URL: the plain field, with the reader's own probe behind it. -->
        <div v-if="pane === 'feed'" class="cxn-fields">
          <label>
            label
            <input v-model="form.label" type="text" placeholder="what a person reads" autocomplete="off" />
          </label>
          <label>
            any RSS or Atom URL
            <input
              v-model="form.url"
              class="mono"
              type="url"
              placeholder="https://example.org/feed.xml"
              autocomplete="off"
              spellcheck="false"
            />
          </label>
          <label>
            items per read
            <input v-model.number="form.limit" type="number" min="1" max="500" step="1" inputmode="numeric" />
          </label>
        </div>

        <!-- RSSHub: namespaces, routes, parameters, then a real read. -->
        <div v-if="pane === 'hub'" class="nsrc-picker">
          <div class="nsrc-nav">
            <!-- The header states the list and how many rows the search left. -->
            <div class="nsrc-nav-head">
              <span class="nsrc-nav-k">Namespaces <b>{{ namespaceList.length }}</b></span>
            </div>
            <label class="cxn-search">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <circle cx="7" cy="7" r="4.5" />
                <path d="M10.4 10.4L14 14" />
              </svg>
              <input v-model="routeSearch" type="search" placeholder="Search namespaces" aria-label="Search namespaces" />
            </label>
            <div class="nsrc-nav-list">
              <button
                v-for="entry in namespaceList"
                :key="entry.namespace"
                class="nsrc-nav-row"
                type="button"
                :aria-selected="namespace === entry.namespace ? 'true' : 'false'"
                :title="entry.label ? `${entry.label} · ${entry.namespace}` : entry.namespace"
                @click="chooseNamespace(entry.namespace)"
              >
                <!-- The mark of the brand whose namespace this is. A row without one
                     (the long tail behind `Load all`) keeps the same small indent and
                     no invented tile: the name is the whole label. -->
                <span class="nsrc-brand" aria-hidden="true">
                  <img
                    v-if="entry.icon"
                    :src="entry.icon"
                    alt=""
                    loading="lazy"
                    decoding="async"
                    referrerpolicy="no-referrer"
                  />
                </span>
                <span class="nsrc-ns">{{ entry.label || entry.namespace }}</span>
                <span v-if="entry.count" class="n">{{ entry.count }}</span>
              </button>
              <!-- A namespace this workspace has never read: RSSHub has no cheap list of
                   them, so the field is the list's other half. -->
              <button
                v-if="typedNamespace && !namespaceKnown"
                class="nsrc-nav-row"
                type="button"
                @click="chooseNamespace(typedNamespace)"
              >
                <span class="nsrc-brand" aria-hidden="true"></span>
                Open “{{ typedNamespace }}”…
              </button>
            </div>
            <!-- The catalogue action lives in a footer, not as a fake first row: it is
                 an action, and it reads the instance's whole 3 MB registry once. -->
            <div class="nsrc-nav-foot">
              <button
                v-if="!allLoaded"
                class="nsrc-loadall"
                type="button"
                :disabled="loadingAll"
                @click="loadAllNamespaces()"
              >
                {{ loadingAll ? 'Reading the catalogue…' : 'Load the full catalogue' }}
                <span v-if="!loadingAll" class="n">≈ 3 MB</span>
              </button>
              <p v-else class="nsrc-nav-allok">All {{ allNamespaces.length }} namespaces · A–Z</p>
              <p v-if="allError" class="nsrc-legend nsrc-allerr">{{ allError }}</p>
              <p v-else class="nsrc-legend">
                {{
                  loadingAll
                    ? 'reading the catalogue…'
                    : allLoaded
                      ? 'search to narrow'
                      : loadingNamespaces
                        ? 'reading what this workspace knows…'
                        : namespaces.length
                          ? 'A–Z · a count means already read'
                          : 'type a namespace — github, youtube, twitter…'
                }}
              </p>
            </div>
          </div>

          <!-- Three columns at the dialog's measure: namespaces | routes | the
               route's own parameters and its read. Each scrolls on its own, so a
               long route list never squeezes the form and a long preview never
               squeezes the list. -->
          <div class="nsrc-routes">
            <p v-if="loadingRoutes" class="cxn-empty">Reading {{ namespace }}…</p>
            <p v-else-if="!routes.length" class="cxn-empty">
              {{ namespace ? 'This namespace listed no route.' : 'Pick a namespace.' }}
            </p>
            <button
              v-for="entry in routes"
              :key="entry.path"
              class="nsrc-route"
              type="button"
              :aria-selected="form.route === entry.path ? 'true' : 'false'"
              :aria-disabled="entry.needConfig || entry.needBrowser ? 'true' : undefined"
              @click="chooseRoute(entry)"
            >
              <span class="rn">{{ entry.name }}</span>
              <span class="rt">
                <span v-if="entry.needConfig" class="nsrc-flag" data-tone="late">instance token</span>
                <span v-if="entry.needBrowser" class="nsrc-flag" data-tone="fail">browser</span>
                <span v-if="entry.antiCrawler" class="nsrc-flag">anti-bot</span>
                <span v-if="entry.params.length" class="nsrc-flag">
                  {{ plural(entry.params.length, 'param') }}
                </span>
              </span>
              <span class="rp">{{ entry.path }}</span>
            </button>
          </div>

          <div class="nsrc-foot">
            <!-- A parameter is a field, and a disabled route says why it cannot be
                 picked — it is listed, never hidden. -->
            <p v-if="blocked" class="cxn-note">
              This route needs the instance's own configuration ({{ blocked }}), so it is
              listed here and cannot be added: it would answer an error, not a feed.
            </p>
            <div v-if="chosenRoute && !blocked" class="cxn-fields">
              <label v-for="param in chosenRoute.params" :key="param.name" :title="param.description">
                {{ param.name }}{{ param.optional ? ' (optional)' : '' }}
                <input v-model="form.params[param.name]" class="mono" type="text" autocomplete="off" spellcheck="false" />
              </label>
            </div>

            <div v-if="preview?.ok" class="nsrc-preview">
              <span class="ph">read · {{ preview.url ? shortUrl(preview.url) : 'answered' }}</span>
              <span class="pv">{{ preview.detail }}</span>
              <ul v-if="preview.samples?.length">
                <li v-for="sample in preview.samples" :key="sample">{{ sample }}</li>
              </ul>
            </div>
            <div v-else-if="preview && !preview.ok" class="cxn-error" role="alert">{{ preview.detail }}</div>
          </div>
        </div>

        <div v-if="namespaceError" class="cxn-error" role="alert">
          {{ namespaceError }}
          <button class="empty-link" type="button" @click="goFeedPane">Use the Feed URL field</button>
        </div>

        <div v-if="addError" class="cxn-error" role="alert">{{ addError }}</div>

        <div class="cxn-acts">
          <button
            v-if="pane !== 'preset'"
            class="btn btn-sm"
            type="button"
            :disabled="previewing || (pane === 'hub' ? !form.route : !form.url.trim())"
            @click="runPreview"
          >
            {{ previewing ? 'Previewing…' : 'Preview' }}
          </button>
          <span class="spacer"></span>
          <button class="btn btn-sm" type="button" :disabled="busy === 'add'" @click="closeAdd">Cancel</button>
          <button class="btn btn-sm btn-ink" type="button" :disabled="!canAdd" @click="addSource">
            {{ busy === 'add' ? 'Adding…' : 'Add source' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
