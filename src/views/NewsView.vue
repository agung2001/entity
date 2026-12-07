<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import UiIcon from '@/components/UiIcon.vue'
import FeedMark from '@/components/FeedMark.vue'
import ViewToggle from '@/components/ViewToggle.vue'
import { call } from '@/composables/localBridge'
import { matchesQuery } from '@/composables/search'
import { dialogDepth } from '@/composables/useDialog'
import { cachedUntil } from '@/connectors/parts/readClock'
import { isEditable } from '@/lib/dom'
import { feedFamily } from '@/lib/newsFeed'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { plural } from '@/lib/transfer'
import { ago, hub, toast } from '@/stores/hub'

/**
 * News — what this workspace's feeds last said (ENTITY-76).
 *
 * This page is a **reader**. A source is set in Configurations → News, and nothing
 * here creates, edits or removes one: there is no route from this file to a write,
 * which is why every member can open it and why the snapshot is written by the main
 * process alone. `news.read` is its one call.
 *
 * The two tabs read **disjoint** source sets — General every installed news feed,
 * Trends the Google Trends connector and nothing else — so the tab is a source
 * boundary, not a sort. That is why the tab is the filter, and why the source
 * rows inside it are only the feeds the tab actually reads.
 *
 * The word *shared* is load-bearing: the feeds are the workspace's, read once,
 * identical for everyone in it.
 *
 * The page is a **lead band + a row list** in `list` mode and a card grid in
 * `grid` mode: the newest visible item gets the page's one feed-level `h2`, and
 * everything after it is a scannable row. Both drawings are built from `paged`
 * and both get their element from `cardIs`/`cardLink`, so they can never disagree
 * about what exists or where a click goes.
 *
 * The filters are the entities index's toolbar, under the tab strip: the search
 * field takes the room, the feed segments say which sources are in the read, and
 * the count and the view switch sit at the right edge. There is no rail — the
 * reader gets the band's whole width, the way Entities and Skills read.
 *
 * `ponytail:` what the mockup drew and this file deliberately does not. The hero
 * banner stays: it is the app's own material, and the lead band sits *below* it
 * rather than replacing it. There is no dek and no image — the store carries
 * neither (`electron/news-store.cjs:133-148`) and this task adds no field, so the
 * lead is kicker + headline + meta and nothing else. General has no sort control:
 * the store's order is publish time, and a toggle that changed nothing would be a
 * control that lies. There are no numbered page buttons — the shipped
 * `Previous`/`Next` and its label are the pager. And there is no `⋯` button in the
 * bar: a menu with nothing in it is a control that lies about what exists, and the
 * shell's own top bar already carries the palette and the shortcut guide.
 */
const route = useRoute()
const router = useRouter()

const TABS = ['general', 'trends']
const PAGE = 25

const tab = ref(TABS.includes(String(route.query.tab)) ? String(route.query.tab) : 'general')
const reading = ref(false)
const loaded = ref(false)
const loadError = ref('')
const readAt = ref('')
const cacheTtlMs = ref(0)
const stale = ref(false)
const feeds = ref([])
const items = ref([])

const query = ref('')
const chip = ref('')
const sort = ref('rising')
/* The mode is the drawing, not the data: one `paged` array, two renderings. A
   plain ref, like `ManageWorkspacesView.vue` — nothing here is stored, and no
   handler resets it, because a mode change narrows nothing. */
const view = ref('grid')
const page = ref(1)
const searchField = ref(null)
/* A picture a feed sent is only worth drawing if it loads. A dead URL puts a broken
   glyph in the middle of a card, so a failed image is remembered by its row and that
   row falls back to the feed's mark — the same shape it had before the picture. */
const deadImages = ref(new Set())
const hasImage = (row) =>
  Boolean(row?.image) && !deadImages.value.has(`${row.feedId}-${row.rank}`)
const dropImage = (row) => {
  const next = new Set(deadImages.value)
  next.add(`${row.feedId}-${row.rank}`)
  deadImages.value = next
}
const searchKey = shortcutLabel('inventory-search')

const workspace = computed(() => String(route.params.workspace || hub.workspace || ''))
const workspaceLabel = computed(() => hub.workspaceLabel || hub.workspace || '')

/* ── the URL ─────────────────────────────────────────────────────────────────
   The tab, the filter and the page live in the query string, so a reloaded tab,
   a shared link and Back all land on the same rows. The tab is the only key the
   mockup names, and it is the only one a person would ever type. */
const sameQuery = (a, b) => {
  const left = Object.keys(a).sort()
  const right = Object.keys(b).sort()
  return left.length === right.length && left.every((key, i) => key === right[i] && String(a[key]) === String(b[key]))
}

function readQuery(source) {
  tab.value = TABS.includes(String(source.tab)) ? String(source.tab) : 'general'
  query.value = typeof source.q === 'string' ? source.q : ''
  chip.value = typeof source.feed === 'string' ? source.feed : ''
  sort.value = source.sort === 'newest' ? 'newest' : 'rising'
  const at = Number.parseInt(String(source.page || '1'), 10)
  page.value = Number.isFinite(at) && at > 0 ? at : 1
}

function writeQuery() {
  const next = {}
  if (tab.value !== 'general') next.tab = tab.value
  if (query.value) next.q = query.value
  if (chip.value) next.feed = chip.value
  if (tab.value === 'trends' && sort.value !== 'rising') next.sort = sort.value
  if (page.value > 1) next.page = String(page.value)
  if (sameQuery(next, route.query)) return
  router.replace({ name: 'news', params: { workspace: route.params.workspace }, query: next })
}

readQuery(route.query)

/* ── the read ────────────────────────────────────────────────────────────────
   One call, on mount and on Refresh. `refresh` skips the store's window so the
   verb means what it says; every other open is answered from the snapshot. */
async function load(again = false) {
  if (reading.value) return
  reading.value = true
  loadError.value = ''
  try {
    const answer = await call('news.read', { workspace: workspace.value, refresh: again })
    readAt.value = String(answer?.readAt || '')
    feeds.value = Array.isArray(answer?.feeds) ? answer.feeds : []
    items.value = Array.isArray(answer?.items) ? answer.items : []
    /* The clock is the main process's: the page prints `next read …` from this
       number and never types a duration of its own. */
    cacheTtlMs.value = Number(answer?.cacheTtlMs) || 0
    stale.value = Boolean(answer?.stale)
    /* A read that came back stale is a read that failed, and the app has one
       place that tells a person about a failure: the toast, with the retry on
       it. The page keeps its own note as well — a toast is gone in three
       seconds and the state it announced is not. */
    if (stale.value && feeds.value.length) {
      announce(feeds.value.find((feed) => feed.error)?.error || 'The feeds did not answer.')
    }
  } catch (problem) {
    loadError.value = problem?.message || 'The feeds could not be read.'
    announce(loadError.value)
  } finally {
    reading.value = false
    loaded.value = true
  }
}

/** The app's notification: one sentence, and the verb that answers it. */
function announce(reason) {
  toast(`News could not read its feeds — ${reason}`, {
    actionLabel: 'Read it again',
    onAction: () => load(true),
  })
}

/* ── what the tabs read ──────────────────────────────────────────────────────
   Split on the *feed entry's* `trend` flag, which the store derives from the
   URL: an item carries no opinion about which tab wants it. A feed that was
   removed elsewhere keeps its entry (`status: 'removed'`) so its rows stay one
   read longer, exactly as a failed feed keeps its chip. */
const newsFeeds = computed(() => feeds.value.filter((feed) => !feed.trend))
const trendFeeds = computed(() => feeds.value.filter((feed) => feed.trend))
const failing = computed(() => feeds.value.filter((feed) => feed.status === 'failed'))
const leaving = computed(() => feeds.value.filter((feed) => feed.status === 'removed'))
/* The meter's one ratio: feeds that answered on the last read, over the feeds
   installed. A feed removed elsewhere is counted neither way — it is leaving, and
   "not answering" would be a different sentence. */
const answeredFeeds = computed(() => feeds.value.filter((feed) => feed.status === 'ok').length)
const feedPct = computed(() =>
  feeds.value.length ? Math.round((answeredFeeds.value / feeds.value.length) * 100) : 0,
)

const feedChips = computed(() => newsFeeds.value.filter((feed) => feed.status !== 'failed'))

const feedIndex = computed(() => new Map(feeds.value.map((feed) => [feed.id, feed])))

const idsOf = (list) => new Set(list.map((feed) => feed.id))
const generalItems = computed(() => {
  const ids = idsOf(newsFeeds.value)
  return items.value.filter((item) => ids.has(item.feedId))
})
const trendItems = computed(() => {
  const ids = idsOf(trendFeeds.value)
  return items.value.filter((item) => ids.has(item.feedId))
})

const counts = computed(() => {
  const map = new Map()
  for (const item of items.value) map.set(item.feedId, (map.get(item.feedId) || 0) + 1)
  return map
})
const countOf = (id) => counts.value.get(id) || 0

/* ── state ───────────────────────────────────────────────────────────────────
   `dead` is the one page that has nothing behind it: the call refused, or every
   feed failed on a workspace that had never read well. A stale read is *not*
   dead — it has rows, and the note says how old they are. */
const skel = computed(() => !loaded.value)
const nothingInstalled = computed(() => loaded.value && !loadError.value && !feeds.value.length)
const dead = computed(
  () => Boolean(loadError.value) || (stale.value && !readAt.value && !nothingInstalled.value),
)

/* Nothing installed is answered **before** "dead": a workspace with no feed
   answers `{ readAt: '', stale: true, feeds: [] }`, which read as a failed read and
   put a note saying `0 feeds failed` over a page that had simply never been given a
   feed to read. A count of zero failures is not a failure — it is the empty state,
   and that state already names where a feed comes from. */
const shape = computed(() => {
  if (skel.value) return 'cold'
  if (nothingInstalled.value) return 'none'
  if (dead.value) return 'dead'
  if (tab.value === 'trends' && !trendFeeds.value.length) return 'notrend'
  return 'list'
})

/* ── order ───────────────────────────────────────────────────────────────────
   General's order is the store's (publish time, newest first). Trends has two,
   and Rising is the default: Google's figure leads, and a tie falls back to the
   feed's own order so a re-render never reshuffles equal rows. */
const leading = (volume) => {
  const digits = Number.parseFloat(String(volume || ''))
  return Number.isFinite(digits) ? digits : -1
}

const ordered = computed(() => {
  if (tab.value === 'general') return generalItems.value
  const list = [...trendItems.value]
  if (sort.value === 'rising') list.sort((a, b) => leading(b.volume) - leading(a.volume) || a.rank - b.rank)
  else list.sort((a, b) => String(b.published).localeCompare(String(a.published)) || a.rank - b.rank)
  return list
})

/* The search reads the title and the provenance line — never the article body,
   which is not fetched, so a match is always a match on something on screen. */
const filtered = computed(() =>
  ordered.value.filter(
    (item) =>
      (!chip.value || item.feedId === chip.value) &&
      matchesQuery(`${item.title} ${item.provenance}`, query.value),
  ),
)

const word = computed(() => (tab.value === 'trends' ? 'trends' : 'items'))
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / PAGE)))
/* A URL can name a page the current filter no longer has — narrowing keeps the
   page in the handlers, but a link can still arrive one read out of date. */
const atPage = computed(() => Math.min(Math.max(1, page.value), pages.value))
const paged = computed(() => filtered.value.slice((atPage.value - 1) * PAGE, atPage.value * PAGE))

/* The volume bar has to be scaled to this page, not to Google's own maximum —
   the store prints `10000+` as often as `100`, so the bar measures an item
   against the largest figure the visible page carries. Same read, drawn. */
const volumeTop = computed(() => Math.max(1, ...paged.value.map((row) => leading(row.volume))))
const volumeWidth = (row) => {
  const figure = leading(row.volume)
  return figure > 0 ? `${Math.max(4, Math.round((figure / volumeTop.value) * 100))}%` : '0%'
}

const pagerLabel = computed(() => {
  if (skel.value) return `Page — of — · — ${word.value}`
  if (!filtered.value.length) {
    const inScope = chip.value ? countOf(chip.value) : ordered.value.length
    return `Page 0 of 0 · 0 of ${inScope} ${word.value}`
  }
  const first = (atPage.value - 1) * PAGE + 1
  const last = first + paged.value.length - 1
  return `Page ${atPage.value} of ${pages.value} · ${first}–${last} of ${filtered.value.length} ${word.value}`
})

/*
 * ── copy ────────────────────────────────────────────────────────────────
 * The hero is the page's, not the tab's: `News` stays the title on both tabs, and
 * the strip's facts carry the read. The tab strip says what the open tab orders by.
 */
const until = computed(() => cachedUntil(readAt.value, cacheTtlMs.value))
const absolute = (iso) => {
  const at = Date.parse(iso || '')
  if (!Number.isFinite(at)) return ''
  return new Date(at).toLocaleString('en-gb', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

const ownLabels = computed(() => newsFeeds.value.map((feed) => feed.label).join(' and '))
const onlyNewsFeed = computed(() => newsFeeds.value.length === 1)
/* The dead note's key names what failed, and "could not read" is what a call that
   never answered has to say — `0 feeds` is not a sentence about a failure. */
const deadKey = computed(() =>
  failing.value.length ? `${plural(failing.value.length, 'feed')} failed` : 'could not read',
)
const chipLabel = computed(() => feedIndex.value.get(chip.value)?.label || 'This feed')

/* The word a person installed — the failing feed's own sentence is the store's
   (`<label> returned 429 Too Many Requests`), so it is printed, not rebuilt. */
const failLine = computed(() => failing.value.map((feed) => `${feed.error}.`).join(' '))

const leavingLine = computed(() =>
  leaving.value
    .map(
      (feed) =>
        `${feed.label} is no longer a source in Settings → News. Its ${plural(
          countOf(feed.id),
          'item',
        )} stay until the next read replaces the snapshot — this page has no control to remove them, and no button to bring the feed back.`,
    )
    .join(' '),
)

const headCount = computed(() => {
  if (skel.value) return '—'
  if (tab.value === 'trends') {
    return trendItems.value.length
      ? `${plural(trendItems.value.length, 'trend')} · every row carries a figure`
      : 'no trend feed'
  }
  if (!newsFeeds.value.length) return 'no feed installed'
  return `${plural(generalItems.value.length, 'item')} from ${plural(newsFeeds.value.length, 'feed')}`
})

const foot = computed(() => {
  if (skel.value || shape.value === 'notrend') return ''
  if (!filtered.value.length) {
    return 'The search runs over the feed’s title and its provenance line, not the article body — the body is never fetched, so a match here is a match on something the list already shows.'
  }
  if (leaving.value.length) {
    return 'A removal is a fact about the snapshot, not an edit to it. Nothing is deleted early and nothing is re-read just because a membership changed.'
  }
  if (tab.value === 'trends') {
    return 'Rising sorts by the leading digits of the figure Google prints, then by when the item appeared in the feed — a tie never reshuffles between renders. There is exactly one feed here, so there is nothing to filter by.'
  }
  return 'Ordered by when the feed published the item. The number is the feed’s own position, which is why it is not a sequence — these feeds are interleaved, not ranked. Nothing here is scored.'
})

/* What orders the open tab, in words. The strip's note and the item set's own
   heading say the same thing, so both read it off one computed. */
const orderLabel = computed(() =>
  tab.value === 'trends' && sort.value === 'rising' ? 'most rising first' : 'newest first',
)
/* The item set's heading, for the screen reader: how many, in what order, drawn
   how. A mode change re-announces the same rows, never new ones. */
const itemsHead = computed(
  () =>
    `${skel.value ? '—' : filtered.value.length} ${tab.value === 'trends' ? 'trends' : 'headlines'}, ${orderLabel.value}, ${view.value} view`,
)

const feedMark = (item) => feedFamily(feedIndex.value.get(item.feedId))

/* ── the card's own link ─────────────────────────────────────────────────────
   A trend is a search, not a story: a Google Trends item's `<link>` is the feed's
   own XML, so a Trends card is a link into this page's detail view. A headline
   still goes straight to the story, which is the one thing a reader wants from
   it. One pair of helpers, used by both drawings, so the card and the row can
   never disagree about where a click goes. */
const cardIs = (row) => (tab.value === 'trends' ? RouterLink : row.url ? 'a' : 'div')
const cardLink = (row) => {
  if (tab.value === 'trends') {
    return {
      to: {
        name: 'news-item',
        params: { workspace: workspace.value, feedId: row.feedId, rank: row.rank },
      },
    }
  }
  return row.url ? { href: row.url, target: '_blank', rel: 'noopener noreferrer' } : {}
}

/* ── acting ──────────────────────────────────────────────────────────────────
   Three verbs, and not one of them writes a feed: read again, narrow the list,
   or leave for the page that owns the list. */
const filtering = computed(() => Boolean(query.value || chip.value || sort.value !== 'rising'))
/* How many of the three filters are on, for the one button that clears them. */
const filterCount = computed(
  () => (query.value ? 1 : 0) + (chip.value ? 1 : 0) + (sort.value !== 'rising' ? 1 : 0),
)

function reset() {
  query.value = ''
  chip.value = ''
  sort.value = 'rising'
  page.value = 1
}

/* Where a source is set, and the only place one is: this page never offers a form. */
function openNewsSettings() {
  router.push({
    name: 'workspace',
    params: { workspace: workspace.value },
    query: { tab: 'news' },
  })
}

/* The bar's chevron goes home, like the entities index's: News is a destination,
   not a drill-down, and the arrow is the same one on every index page. */
function goOverview() {
  router.push({ name: 'overview', params: { workspace: workspace.value } })
}

function selectTab(next) {
  if (next === tab.value || !TABS.includes(next)) return
  tab.value = next
  /* A feed chip belongs to General: Trends reads one feed and draws no chip, so
     carrying one across the tab would filter the new list by an invisible
     control and empty it. The search is kept — it is about the words, not a feed. */
  chip.value = ''
  page.value = 1
}

/* Trends is a lie until a read has landed — a tab you can open that has nothing
   behind it says a feed exists that does not. It is `aria-disabled`, never
   `disabled`: a disabled tab is unreachable by the arrow keys that move inside
   the strip, so the roving model would strand the reader on General. */
const canOpen = (id) => (id === 'general' ? true : loaded.value)

function focusTab(id) {
  document.getElementById(`news-tab-${id}`)?.focus()
}

function onTabKey(event) {
  if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault()
    const edge = event.key === 'Home' ? TABS[0] : TABS[TABS.length - 1]
    if (canOpen(edge)) selectTab(edge)
    focusTab(edge)
    return
  }
  const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (!delta) return
  event.preventDefault()
  const at = TABS.indexOf(tab.value)
  const next = TABS[(at + delta + TABS.length) % TABS.length]
  if (!canOpen(next)) {
    focusTab(next)
    return
  }
  selectTab(next)
  focusTab(next)
}

/* ── keys and scroll ─────────────────────────────────────────────────────────
   The list-search key focuses this page's field, and Escape leaves the field
   before it leaves the page. Nothing on `/news` is a dialog, so the shared
   Escape stack is consulted rather than fed. */
function focusSearch() {
  const field = searchField.value
  if (!(field instanceof HTMLInputElement)) return
  field.focus()
  field.select()
}

function back() {
  router.push({ name: 'overview', params: { workspace: workspace.value } })
}

function onKey(event) {
  if (event.key === 'Escape') {
    if (document.activeElement === searchField.value) {
      event.preventDefault()
      searchField.value.blur()
      return
    }
    if (isEditable(event.target)) return
    if (dialogDepth()) return
    back()
    return
  }
  if (!matchesShortcut('inventory-search', event)) return
  if (isEditable(event.target)) return
  event.preventDefault()
  focusSearch()
}

/* A tab or a page swap changes the dataset under a scroll position that belonged
   to the previous one, and the app scrolls in `.main-scroll`, not the window. */
function toTop() {
  document.querySelector('.main-scroll')?.scrollTo({ top: 0 })
}

/* Narrowing the set always returns to its first page: page 3 of a filter that
   now has four rows is not a place. It is done in the handlers rather than in a
   watcher so that a page arriving *from* the URL is not reset by its own
   arrival. */
function narrow() {
  page.value = 1
}

watch([tab, query, chip, sort, page], writeQuery)
watch(tab, toTop)
watch(
  () => route.query,
  (value) => readQuery(value),
  { deep: true },
)

onMounted(() => {
  window.addEventListener('keydown', onKey)
  load()
})

onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="view detail-view">
    <!-- `.entp-bar` and `.news-band` are siblings under `.detail-view`: the sheet
         hands every other child the reading measure and a 20px margin, so wrapping
         the page in one element would inset the bar from the window's edge. -->
    <div class="entp-bar">
      <button class="back back-icon" type="button" aria-label="Back to the overview" @click="goOverview">
        <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
          <path d="M7.5 2.5L4 6l3.5 3.5" />
        </svg>
      </button>
      <span class="entp-crumb">
        News<span v-if="workspaceLabel" class="crumb-n">/ {{ workspaceLabel }}</span>
      </span>
      <span class="spacer"></span>
      <div class="entp-actions">
        <button
          class="btn btn-sm btn-ghost"
          type="button"
          :disabled="reading"
          title="Read every installed feed again"
          @click="load(true)"
        >
          <UiIcon name="refresh" />
          {{ reading ? 'Reading…' : 'Refresh' }}
        </button>
      </div>
    </div>

    <div class="news-band">
      <!-- The entities index's cabinet and facts strip, not a second hero
           material: the page opens the way every index page opens, then the
           read is stated in keys. The crest is the app's own News glyph, moved
           from the old banner's mark slot into `.ent-crest`. -->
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
              <template v-if="tab === 'trends' && trendFeeds.length">
                The <b>{{ trendFeeds[0].label }}</b> feed only — what is being searched right now,
                ordered by the volume it prints. Every other feed is in <b>General</b>.
              </template>
              <template v-else-if="tab === 'trends'">
                Trends reads exactly one source — <b>Google trends</b> — and this workspace does not
                read it.
              </template>
              <template v-else>
                Every news source in this workspace, newest first. The sources are set in
                <b>Settings → News</b> and read once for the whole workspace, so this page is
                identical for every member.
              </template>
            </p>
          </div>
        </div>

        <aside
          class="ent-meter"
          :aria-label="
            feeds.length
              ? `${answeredFeeds} of ${feeds.length} feeds answered on the last read`
              : 'no feed is installed in this workspace'
          "
        >
          <div class="ent-meter-lv"><span>FEEDS</span><b>{{ feeds.length }}</b></div>
          <div class="ent-meter-main">
            <div class="ent-meter-head">
              <span>Answered</span>
              <b>{{ answeredFeeds }} / {{ feeds.length }}</b>
            </div>
            <div
              class="ent-meter-track"
              role="progressbar"
              :aria-valuemin="0"
              :aria-valuemax="Math.max(feeds.length, 1)"
              :aria-valuenow="answeredFeeds"
              :aria-valuetext="`${answeredFeeds} of ${feeds.length} feeds answered`"
            >
              <i :style="{ width: `${feedPct}%` }"></i>
            </div>
            <div class="ent-meter-foot">
              <span>
                {{
                  reading
                    ? 'reading…'
                    : !readAt
                      ? 'never read'
                      : stale
                        ? `last readable ${ago(readAt)}`
                        : `read ${ago(readAt)}`
                }}
              </span>
              <span>{{ failing.length ? `${failing.length} unreadable` : 'all readable' }}</span>
            </div>
          </div>
        </aside>
      </section>

      <section class="ent-strip" aria-label="This read">
        <dl class="ent-facts">
          <div>
            <dt>Feeds</dt>
            <dd><b>{{ feeds.length }}</b> · {{ newsFeeds.length }} news, {{ trendFeeds.length }} trend</dd>
          </div>
          <div>
            <dt>Items</dt>
            <dd><b>{{ items.length }}</b> read</dd>
          </div>
          <div>
            <dt>Read</dt>
            <dd class="mono">{{ readAt ? absolute(readAt) : 'never' }}</dd>
          </div>
          <div>
            <dt>Next read</dt>
            <dd>{{ until || '—' }}</dd>
          </div>
          <div>
            <dt>Sources</dt>
            <dd>
              <!-- A real link, not a button with a router call: the fact is a place,
                   so it can be copied, opened in a new tab and reached by keyboard. -->
              <router-link
                class="nv-factlink"
                :to="{ name: 'workspace', params: { workspace }, query: { tab: 'news' } }"
              >
                set in Settings → News
              </router-link>
            </dd>
          </div>
        </dl>
      </section>

      <div class="sk-tabs" role="tablist" aria-label="News sections" @keydown="onTabKey">
        <button
          v-for="id in TABS"
          :id="`news-tab-${id}`"
          :key="id"
          type="button"
          role="tab"
          :aria-selected="tab === id ? 'true' : 'false'"
          :aria-controls="`news-panel-${id}`"
          :aria-disabled="canOpen(id) ? undefined : 'true'"
          :tabindex="tab === id ? 0 : -1"
          @click="canOpen(id) && selectTab(id)"
        >
          {{ id === 'trends' ? 'Trends' : 'General' }}
          <span class="n">{{ skel ? '—' : id === 'trends' ? trendItems.length : generalItems.length }}</span>
        </button>
        <span class="tab-why">
          {{ skel ? 'reading the feeds…' : orderLabel }}
        </span>
      </div>

      <div
        :id="`news-panel-${tab}`"
        role="tabpanel"
        :aria-labelledby="`news-tab-${tab}`"
      >
        <!-- One feed could not be read: named, quoted, and never counted for. -->
        <div v-if="failing.length && !stale" class="dsh-wait" data-tone="bad" role="status">
          <span class="k">{{ plural(failing.length, 'feed') }} failed</span>
          <!-- The failing feed's sentence is the store's; the half after it is the
               page's, and it says which way the page is wrong. -->
          <p>
            {{ failLine }}
            <template v-if="onlyNewsFeed">There is no other feed in this workspace to show.</template>
            <template v-else>The rows below are the other feeds — the page is <b>partial</b>, not broken.</template>
          </p>
          <span class="spacer"></span>
          <button class="dsh-jump" type="button" :disabled="reading" @click="load(true)">Read it again</button>
        </div>

        <!-- Every feed failed, but a good read exists: the old rows are the answer. -->
        <div v-else-if="stale && readAt" class="dsh-wait" role="status">
          <span class="k">every feed failed</span>
          <p>
            Nothing answered on the last attempt. These rows are the last read that did —
            <b>last readable {{ ago(readAt) }}</b>.
          </p>
          <span class="spacer"></span>
          <button class="dsh-jump" type="button" :disabled="reading" @click="load(true)">Read it again</button>
        </div>

        <!-- Every feed failed and nothing was ever stored. -->
        <div v-if="shape === 'dead'" class="dsh-wait" data-tone="bad" role="status">
          <span class="k">{{ deadKey }}</span>
          <p>{{ loadError || failLine }}</p>
          <span class="spacer"></span>
          <button class="dsh-jump" type="button" :disabled="reading" @click="load(true)">Read it again</button>
        </div>

        <!-- A feed removed elsewhere: the rows stay one read, the chip says leaving. -->
        <div v-if="leaving.length && shape === 'list'" class="dsh-wait" role="status">
          <span class="k">feed removed</span>
          <p>{{ leavingLine }}</p>
          <span class="spacer"></span>
          <button class="dsh-jump" type="button" @click="openNewsSettings">Open News settings</button>
        </div>

        <!-- Nothing set: no table, no skeleton, one verb that routes. -->
        <template v-if="shape === 'none'">
          <div class="news-none">
            <b>This workspace reads no source.</b>
            <p>
              A source is an RSS or Atom URL — a preset such as <b>entity releases</b>, <b>Google trends</b> or
              <b>r/indonesia</b>, a URL of your own, or a route from this workspace's RSSHub instance — and it
              is added in <b>Settings → News</b>. Once one is set it is read for the whole workspace and appears
              here, for every member, not only the person who added it.
            </p>
            <button class="btn btn-sm" type="button" @click="openNewsSettings">Open News settings</button>
          </div>
          <p class="dsh-foot">
            An empty page is not a broken page. There is no skeleton and no spinner: nothing is being read,
            because there is nothing to read. <b>Open News settings</b> routes; it does not add anything by
            itself.
          </p>
        </template>

        <!-- The other tab's feed is missing: the tab is open and explains itself. -->
        <template v-else-if="shape === 'notrend'">
          <div class="news-none">
            <b>No trend source.</b>
            <p v-if="generalItems.length">
              General has {{ plural(generalItems.length, 'item') }} from <b>{{ ownLabels }}</b>. This tab stays
              empty until <b>Google trends</b> is added in <b>Settings → News</b>; no other source can fill it,
              by design.
            </p>
            <p v-else>
              This tab stays empty until <b>Google trends</b> is added in <b>Settings → News</b>; no other
              source can fill it, by design.
            </p>
            <button class="btn btn-sm" type="button" @click="openNewsSettings">Open News settings</button>
          </div>
        </template>

        <template v-else-if="shape !== 'dead'">
          <!-- The toolbar, in the entities index's grammar: the search field takes
               the room, the segments say which sources are in this read, the count
               and the view switch sit at the right edge. No aside, so the reader
               gets the band's whole width. -->
          <div class="ent-tool nv-tool">
            <label class="ent-search">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
                <circle cx="7" cy="7" r="4.2" />
                <path d="M10.2 10.2L14 14" />
              </svg>
              <input
                id="news-search"
                ref="searchField"
                v-model="query"
                type="search"
                :placeholder="tab === 'trends' ? 'Search topics…' : 'Search headlines…'"
                :aria-label="tab === 'trends' ? 'Search the Trend column' : 'Search the headlines'"
                @input="narrow"
              />
              <kbd class="search-kbd" aria-hidden="true">{{ searchKey }}</kbd>
            </label>

            <!-- One control at every feed count: two feeds read fine as a segment,
                 forty are a wall. A select is the same size either way, and each
                 option carries its own count instead of a column of numbers. -->
            <label v-if="tab === 'general' && feedChips.length" class="nv-feedsel">
              <span class="sr-only">Filter by feed</span>
              <select :value="chip" @change="chip = $event.target.value; narrow()">
                <option value="">All feeds ({{ generalItems.length }})</option>
                <option v-for="feed in feedChips" :key="feed.id" :value="feed.id">
                  {{ feed.label }} ({{ feed.status === 'removed' ? 'leaving' : countOf(feed.id) }})
                </option>
              </select>
            </label>

            <!-- General has no sort control: the store's order is publish time and
                 the page states it instead of offering a toggle that does nothing. -->
            <div v-else-if="tab === 'trends'" class="ent-seg" role="group" aria-label="Sort">
              <button type="button" :aria-pressed="sort === 'rising' ? 'true' : 'false'" @click="sort = 'rising'; narrow()">
                Rising
              </button>
              <button type="button" :aria-pressed="sort === 'newest' ? 'true' : 'false'" @click="sort = 'newest'; narrow()">
                Newest
              </button>
            </div>

            <button v-if="filtering" class="btn btn-sm nv-clear" type="button" @click="reset">
              Clear filters <span class="n">{{ filterCount }}</span>
            </button>

            <span class="ent-count">{{ skel ? '—' : `${filtered.length} shown` }}</span>
            <ViewToggle :view="view" :aria-disabled="skel" class="nv-seg" @update:view="view = $event" />
          </div>

          <div class="body">
            <div class="feed">
              <!-- Zero rows after a filter is not an empty feed, and it names what is
                   empty and which filter emptied it. The verb is in the aside. -->
              <div v-if="!skel && !filtered.length" class="cxn-empty">
                <template v-if="query && chip">
                  No {{ tab === 'trends' ? 'topic' : 'headline' }} matches “{{ query }}” in {{ chipLabel }}.
                </template>
                <template v-else-if="query">
                  No {{ tab === 'trends' ? 'topic' : 'headline' }} matches “{{ query }}”.
                </template>
                <template v-else-if="chip">{{ chipLabel }} has no item in this read.</template>
                <template v-else>This read answered with no item.</template>
              </div>

              <section aria-labelledby="news-items-head">
                <h2 id="news-items-head" class="sr-only">{{ itemsHead }}</h2>

                <!-- One set, two drawings. `paged` is the same slice in both: the
                     mode changes what a row becomes, never what it says. Cold is
                     always the list's shape — one lead block and five rows is what
                     the read is about to draw, whichever mode is selected. -->
                <ul v-if="view === 'grid' && !skel" class="nv-grid">
                  <li v-for="row in paged" :key="`${row.feedId}-${row.rank}`">
                    <component :is="cardIs(row)" class="nv-card" v-bind="cardLink(row)" :title="row.title">
                      <!-- A feed's own picture, where it sent one. It bleeds to the
                           card's edge so the card reads as a card with a photograph,
                           not a tile with an icon in the corner. -->
                      <span v-if="hasImage(row)" class="nv-thumb" aria-hidden="true">
                        <img
                          :src="row.image"
                          alt=""
                          loading="lazy"
                          decoding="async"
                          referrerpolicy="no-referrer"
                          @error="dropImage(row)"
                        />
                      </span>
                      <p class="nv-top">
                        <i class="nv-gl" :data-s="feedMark(row)" aria-hidden="true"><FeedMark :family="feedMark(row)" /></i>
                        <span class="fl">{{ row.feed }}</span>
                        <span class="tm">{{ ago(row.published) }}</span>
                      </p>
                      <h3>{{ row.title }}</h3>
                      <!-- The rank and the figure are already printed below; this is
                           the same volume, drawn, so rising rows read as a shape. -->
                      <span v-if="tab === 'trends'" class="nv-meter" aria-hidden="true"><i :style="{ width: volumeWidth(row) }"></i></span>
                      <p class="foot">
                        <template v-if="tab === 'trends'">
                          rank {{ row.rank }} · volume
                          <span class="vol" :data-none="row.volume ? undefined : '1'">{{ row.volume || '—' }}</span>
                        </template>
                        <!-- The store's `provenance` is the feed's own label on an RSS
                             row, so printing both read `BBC World · BBC World`. The
                             kind is what the second slot is for (spec §5). -->
                        <template v-else>{{ row.feed }} · rss</template>
                      </p>
                    </component>
                  </li>
                </ul>

              <!-- The list: one lead band for the newest item, then one row per
                   item. Both are drawn by `cardIs`/`cardLink`, so the lead and the
                   rows can never disagree about where a click goes. Zero rows draw
                   neither — the `.cxn-empty` line above already said why. -->
              <template v-else-if="skel || paged.length">
                <!-- Cold is the same shape as warm: one lead block, five rows. -->
                <div v-if="skel" class="lead" aria-hidden="true">
                  <p class="lead-kicker">
                    <span class="dsh-skel" style="width: 68px; height: 9px"></span>
                    <span class="dsh-skel" style="width: 112px; height: 9px"></span>
                  </p>
                  <span class="dsh-skel" style="display: block; width: 84%; height: 16px"></span>
                  <span class="dsh-skel" style="display: block; width: 132px; height: 9px; margin-top: 16px"></span>
                </div>

                <component
                  v-else-if="paged.length"
                  :is="cardIs(paged[0])"
                  class="lead"
                  :data-thumb="hasImage(paged[0]) ? '1' : undefined"
                  v-bind="cardLink(paged[0])"
                  :title="paged[0].title"
                >
                  <div class="lead-id">
                    <p class="lead-kicker">
                      <span class="pin">Latest</span>
                      <span>{{ paged[0].feed }}</span>
                      <span class="dot" aria-hidden="true"></span>
                      <span>{{ ago(paged[0].published) }}</span>
                    </p>
                    <h2 class="lead-title">{{ paged[0].title }}</h2>
                    <p class="lead-meta">
                      <span class="who">{{ paged[0].feed }}</span>
                      <span class="dot" aria-hidden="true"></span>
                      <template v-if="tab === 'trends'">
                        <span>rank {{ paged[0].rank }}</span>
                        <span class="dot" aria-hidden="true"></span>
                        <span>
                          volume
                          <span class="vol" :data-none="paged[0].volume ? undefined : '1'">{{ paged[0].volume || '—' }}</span>
                        </span>
                      </template>
                      <template v-else><span>rss</span></template>
                    </p>
                  </div>
                  <span v-if="hasImage(paged[0])" class="lead-thumb" aria-hidden="true">
                    <img
                      :src="paged[0].image"
                      alt=""
                      loading="lazy"
                      decoding="async"
                      referrerpolicy="no-referrer"
                      @error="dropImage(paged[0])"
                    />
                  </span>
                </component>

                <!-- One item is a lead and nothing else: an empty `<ul>` would put
                     a rule and an empty list in the DOM over it. -->
                <ul v-if="skel || paged.length > 1" class="rows">
                  <template v-if="skel">
                    <li v-for="n in 5" :key="`skr${n}`" class="row" aria-hidden="true">
                      <span class="dsh-skel" style="width: 34px; height: 34px"></span>
                      <span class="row-id">
                        <span class="dsh-skel" style="display: block; width: 78%; height: 13px"></span>
                        <span class="dsh-skel" style="display: block; width: 96px; height: 9px; margin-top: 6px"></span>
                      </span>
                      <span class="row-age"><span class="dsh-skel" style="width: 44px; height: 9px"></span></span>
                    </li>
                  </template>
                  <li v-for="row in skel ? [] : paged.slice(1)" :key="`${row.feedId}-${row.rank}`">
                    <component
                      :is="cardIs(row)"
                      class="row"
                      :data-thumb="hasImage(row) ? '1' : undefined"
                      v-bind="cardLink(row)"
                      :title="row.title"
                    >
                      <!-- The picture takes the mark's slot when there is one: the
                           row's first column is the one place a reader looks for
                           "which story", and a photograph answers it better than a
                           16 px glyph. Without one, the mark is unchanged. -->
                      <span v-if="hasImage(row)" class="src src-thumb" aria-hidden="true">
                        <img
                          :src="row.image"
                          alt=""
                          loading="lazy"
                          decoding="async"
                          referrerpolicy="no-referrer"
                          @error="dropImage(row)"
                        />
                      </span>
                      <span v-else class="src" :data-s="feedMark(row)" aria-hidden="true"><FeedMark :family="feedMark(row)" /></span>
                      <span class="row-id">
                        <span class="row-title">{{ row.title }}</span>
                        <span class="row-meta">
                          <span class="fl">{{ row.feed }}</span>
                          <span class="dot" aria-hidden="true"></span>
                          <template v-if="tab === 'trends'">
                            <span>rank {{ row.rank }}</span>
                            <span class="dot" aria-hidden="true"></span>
                            <span>
                              volume
                              <span class="vol" :data-none="row.volume ? undefined : '1'">{{ row.volume || '—' }}</span>
                            </span>
                          </template>
                          <template v-else><span>rss</span></template>
                        </span>
                      </span>
                      <span class="row-age">{{ ago(row.published) }}</span>
                    </component>
                  </li>
                </ul>
              </template>

              <!-- The scope line: the same `headCount` data the old count line
                   carried, plus what a chip narrowed it to and what orders it. -->
              <p v-if="!skel" class="scope">
                <b>{{ headCount }}</b>
                <template v-if="chip">
                  <span class="sep">·</span>filtered to <b>{{ chipLabel }}</b> ({{ filtered.length }})
                </template>
                <span class="sep">·</span>{{ orderLabel }}
              </p>

              <div class="nv-foot">
                <span class="lab" aria-live="polite">{{ pagerLabel }}</span>
                <span class="btns">
                  <button class="btn btn-sm" type="button" :disabled="skel || atPage <= 1" @click="page -= 1">
                    Previous
                  </button>
                  <button class="btn btn-sm" type="button" :disabled="skel || atPage >= pages" @click="page += 1">
                    Next
                  </button>
                </span>
              </div>
            </section>
          </div>
        </div>

          <p v-if="foot" class="dsh-foot">{{ foot }}</p>
        </template>
      </div>
    </div>
  </div>
</template>
