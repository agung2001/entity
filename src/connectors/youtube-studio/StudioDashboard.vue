<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { ago, hub } from '@/stores/hub'
import { call } from '@/composables/localBridge'
import { cacheNote as cacheNoteOf, ttlWords } from '@/connectors/parts/readClock'
import { heroColorFor } from '@/composables/entityMark'
import { useDialogDismiss } from '@/composables/useDialog'
import {
  addChannel,
  pick as pickStudio,
  readDashboard,
  readRoster,
  removeChannel,
  studio,
  studioBoundChannels,
  studioChannels,
} from '@/connectors/youtube-studio/useStudio'

/**
 * The YouTube Studio connector's Dashboard tab: what one channel did over a
 * window that ends where Analytics ends.
 *
 * The subject is a **channel**, not an account, so the first chip row is channels
 * (`@localpart · title`) and the second is the window. Both are answered from a
 * roster read the page already ran, so a chip costs no request; only Refresh and
 * a changed chip reach Google.
 *
 * **Google lists one channel per login** — the login's own — so a brand account the
 * person manages is not in that row until it is added: the last chip opens a field
 * for its Studio link, `@handle` or `UC…` id, and the binding is remembered on the
 * account (`useStudio.js`). Adding is a write, so it is owner-only, like every other
 * verb on the connector's page.
 *
 * **Two different `—`.** A metric the grant cannot read is `null` and prints a
 * dash with the scope that would fill it, because a `0` there would claim the
 * window was empty. A zero that *is* zero prints `0`, and the empty window has its
 * own sentence. `scopes` reports what the grant can do; `calls` reports what Google
 * said. A refused scope is therefore a dash plus a banner, never a "no permission"
 * guess about a grant that has the permission and a failing call.
 *
 * Nothing here signs anything in. The account card owns consent — this tab links
 * to it, because a second consent surface would be a second place a token lives.
 */
const emit = defineEmits(['overview'])

/* The panels inside the Dashboard tab: One's report has five, and only the two the
   payload can fill are here. Audience, Content Gap and Trendjacking are not hidden
   for decoration — each needs something this machine does not hold (an agent run, a
   sales ledger, a national trends feed), and a tab that prints dashes in their place
   would claim more than the grant does. */
const PANES = [
  { id: 'overview', label: 'Overview' },
  { id: 'audience', label: 'Audience' },
  { id: 'content-gap', label: 'Content Gap' },
  { id: 'trendjacking', label: 'Trendjacking' },
  { id: 'decay', label: 'Decay' },
]
const pane = ref('overview')

/* The three panels a model writes. Each is one harness turn over the report already on
   this page (`reading.cjs`): nothing here counts anything, and a panel with no reading
   says so rather than filling three blank cards. */
const READING_KINDS = ['audience', 'content-gap', 'trendjacking', 'playlists']
/* The pane ids are the page's; the kinds are the store's. One map, so a rename cannot
   leave one of them reading an entry nothing writes. */
const KIND_OF = { audience: 'audience', 'content-gap': 'gap', trendjacking: 'trendjacking', playlists: 'playlists' }
const readings = reactive({})
const readingError = reactive({})
const readingBusy = ref('')
/* The same agent the Ask rail answers with: the workspace's first entity, whose harness
   and model are the person's own choice under Account → Harnesses. */
const agent = computed(() => (hub.agents || [])[0] || null)

async function loadReading(id) {
  const kind = KIND_OF[id]
  if (readings[id] || !payload.value) return
  try {
    readings[id] = (await call('youtube.reading', { kind, payload: payload.value })) || null
  } catch (problem) {
    readingError[id] = String(problem?.message || problem)
  }
}

async function runReading(id) {
  if (readingBusy.value) return
  const kind = KIND_OF[id]
  readingError[id] = ''
  if (!agent.value?.harness) {
    readingError[id] = 'No entity in this workspace has a harness to write this with. Set one under Account → Harnesses.'
    return
  }
  readingBusy.value = id
  /* The report this turn is being written about. A channel switch while the model
     writes is a different report, and its paragraph must not land under it. */
  const sent = payload.value
  try {
    const answer = await call('youtube.analyse', {
      kind,
      payload: sent,
      harness: agent.value.harness,
      model: agent.value.model || '',
      workspace: hub.workspace,
      force: Boolean(readings[id]),
    })
    if (payload.value !== sent) return
    readings[id] = answer
  } catch (problem) {
    readingError[id] = String(problem?.message || problem)
  } finally {
    readingBusy.value = ''
  }
}


/* The strip is a roving tabindex, exactly like the page's own tabs: the arrow key
   moves the selection and the focus together, so the next Tab does not skip the strip. */
function onPaneKey(event) {
  const delta = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
  if (delta === undefined) return
  event.preventDefault()
  const next = PANES[(PANES.findIndex((entry) => entry.id === pane.value) + delta + PANES.length) % PANES.length]
  pane.value = next.id
  document.getElementById(`dsh-tab-${next.id}`)?.focus?.()
}

/* The chart and the traffic bars are the only coloured furniture on the page, and
   the colour is the connector's own hero mark rather than a hue picked here. */
const hero = heroColorFor('youtube-studio')

const payload = computed(() => studio.payload)

/* Both watchers sit below `payload`, the computed they read: at the top of this file they
   ran during setup while `payload` was still in its temporal dead zone, which is a blank
   page and a `ReferenceError` rather than a slow one. */
/* A pane is opened, not preloaded: three readings are three turns, and a person who
   never opens the Trendjacking tab should never pay for one. */
/* `immediate`: the pane the page opens on is already selected, so a change-only watcher
   would never load *its* reading — the first pane a person sees was always empty. */
watch(
  pane,
  (id) => {
    if (READING_KINDS.includes(id)) loadReading(id)
  },
  { immediate: true },
)
/* The playlist review lives inside the Overview pane, so it is not a pane of its own:
   it loads when a report lands, and a stored verdict is on screen before any click.

   **A reading belongs to the report it read.** A new answer makes every stored
   paragraph somebody else's, so they go with the numbers — and the pane already on
   screen fills again from the new report, because a channel switch never reopens it
   and it would otherwise sit empty until the person left the pane and came back. */
watch(payload, (value) => {
  for (const id of READING_KINDS) {
    delete readings[id]
    delete readingError[id]
  }
  if (!value) return
  loadReading('playlists')
  if (READING_KINDS.includes(pane.value)) loadReading(pane.value)
})
const totals = computed(() => payload.value?.totals || null)
const previous = computed(() => payload.value?.previous || null)
const windowInfo = computed(() => payload.value?.window || null)
const channel = computed(() => payload.value?.channel || null)
const scopes = computed(() => payload.value?.scopes || null)
const quota = computed(() => payload.value?.quota || null)
/* Google counts again at a fixed wall time in a zone the reader may not live in,
   so the sentence names both clocks. The offset is measured from the two clocks
   at the moment of the read rather than assumed — daylight saving is a fact about
   the machine, not about this page. */
const quotaReset = computed(() => {
  if (!quota.value) return null
  const at = new Date()
  const minutesIn = (zone) => {
    const parts = new Intl.DateTimeFormat('en-gb', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(at)
    const pick = (type) => Number(parts.find((part) => part.type === type)?.value) || 0
    return pick('hour') * 60 + pick('minute')
  }
  const local = minutesIn(Intl.DateTimeFormat().resolvedOptions().timeZone)
  /* Midnight Pacific is the moment the Pacific clock rolls over, wherever the
     reader is sitting: local midnight minus the distance between the two. */
  const shift = (1440 + local - minutesIn('America/Los_Angeles')) % 1440
  if (shift < 60) return null
  const hh = String(Math.floor(shift / 60)).padStart(2, '0')
  const mm = String(shift % 60).padStart(2, '0')
  return `${hh}:${mm} your time`
})
const failed = computed(() => (payload.value?.calls || []).filter((entry) => !entry.ok))
/* A lost permission is a fact of the grant; a failed call is a fact of the read.
   The banner quotes Google's own sentence when there is one. */
const analyticsRefusal = computed(
  () =>
    failed.value[0]?.why || 'yt-analytics.readonly is not in this grant, so Analytics refuses',
)

const nFmt = new Intl.NumberFormat('en-gb')
/* Two decimals, grouped like every other number on the page: `$1842.60` next to
   `412,806` reads as a second dialect. Only the fraction digits differ from
   `nFmt`, so the grouping rule is the same one, not a second opinion. */
const moneyFmt = new Intl.NumberFormat('en-gb', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
/* `null` is "the grant cannot read it" and must never reach `Number()` — that
   returns `0`, which is the one value this page is careful not to invent. */
const N = (value) => {
  if (value === null || value === undefined || value === '') return Number.NaN
  return Number(value)
}
const num = (value) => (Number.isFinite(N(value)) ? nFmt.format(N(value)) : null)
const hours = (minutes) => (Number.isFinite(N(minutes)) ? `${nFmt.format(Math.round(N(minutes) / 60))} h` : null)
/* Revenue carries Google's own number and the `$` the connector already prints
   (`youtube-studio.cjs` hardcodes it too): matching that is honest, while a
   currency this page inferred from the channel would be an invention with a
   decimal point on it. */
const money = (value) => (Number.isFinite(N(value)) ? `$${moneyFmt.format(N(value))}` : null)
const signed = (value) => {
  const n = N(value)
  if (!Number.isFinite(n)) return null
  return `${n < 0 ? '-' : '+'}${nFmt.format(Math.abs(n))}`
}
/* `m:ss`, for an average view duration — never a decimal of a minute. */
const mmss = (value) => {
  const n = N(value)
  if (!Number.isFinite(n)) return null
  const seconds = Math.round(n)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
/* `+12.4%` against the previous window. A percentage against zero is not a
   movement, so two empty windows report nothing rather than `no change` — the
   second empty window is the interesting fact, and `0%` would bury it. */
function change(now, then) {
  const current = N(now)
  const prior = N(then)
  if (!Number.isFinite(current) || !Number.isFinite(prior)) return null
  if (!prior) return current ? '+100%' : null
  const ratio = ((current - prior) / prior) * 100
  return `${ratio > 0 ? '+' : ''}${ratio.toFixed(1)}%`
}
const dayText = (iso, year) => {
  /* The first ten characters, always: `videos.list` answers a full timestamp and the
     old form built `…ZT12:00:00` out of it, which is not a date — so a real channel's
     `Newest` column printed a dash on every row while the demo's date-only fixtures
     looked right. */
  const date = new Date(`${String(iso || '').slice(0, 10)}T12:00:00`)
  if (!Number.isFinite(date.getTime())) return '—'
  return date.toLocaleDateString('en-gb', {
    day: 'numeric',
    month: 'short',
    ...(year ? { year: 'numeric' } : {}),
  })
}

/* ── the chips ─────────────────────────────────────────────────────── */
const channels = computed(() => studioChannels())
/* The lead channel is the first one of *its own* account: the chip says which
   channel a grant leads with, so a second account's channel is not decorated with
   the first account's `main`. */
const leadIds = computed(
  () => new Set(studio.accounts.map((account) => account.channels?.[0]?.id).filter(Boolean)),
)
const chosen = computed(() => studio.picked.channel || '')
const days = computed(() => Number(studio.picked.days) || 28)
const WINDOWS = [
  { days: 7, label: '7 d' },
  { days: 28, label: '28 d' },
  { days: 90, label: '90 d' },
  /* The two long chips are One's own period set, and they matter because a
     channel's playlists move over a quarter, not a month: without them the
     playlist table is a ranking of four weeks and reads like a ranking of all
     time. Analytics itself caps at 730 days, well past the longest chip. */
  { days: 180, label: '6 mo' },
  { days: 365, label: '1 yr' },
]

async function chooseChannel(entry) {
  if (chosen.value === entry.id) return
  pickStudio({ account: entry.account, channel: entry.id })
  await readDashboard()
}
async function chooseDays(span) {
  if (days.value === span) return
  pickStudio({ days: span })
  await readDashboard()
}
function refresh() {
  readDashboard({ force: true })
}

/* ── adding a channel ───────────────────────────────────────────────
   Revealed by the last chip rather than always taking a line: most visits read a
   channel that is already there. The field is a `<form>`, so Enter submits without
   a second key handler, and the strip registers with the dismiss stack — Escape
   closes it like any other surface (`DESIGN.md` §1). */
const bindOpen = ref(false)
const bindRef = ref('')
const bindInput = ref(null)
const boundChannels = computed(() => studioBoundChannels())
/* The credential is the point: a viewer sees the row and no verb, exactly as the
   accounts card does. */
const canBind = computed(() => hub.session?.role === 'owner')

function openBind() {
  bindRef.value = ''
  studio.bindError = ''
  studio.bindNotice = ''
  bindOpen.value = true
  nextTick(() => bindInput.value?.focus?.())
}
function closeBind() {
  if (studio.binding) return
  bindOpen.value = false
}
useDialogDismiss({ active: () => bindOpen.value, close: closeBind, guard: () => studio.binding })

async function submitBind() {
  const value = bindRef.value.trim()
  if (!value || studio.binding) return
  const answer = await addChannel({
    account: pickedAccount.value?.localpart || studio.picked.account,
    channel: value,
  })
  /* A new channel closes the strip — it is a chip now, and selected. "Already on
     this account" keeps it open with the sentence, because nothing on the page
     changed and a person who closed it would think the paste failed. */
  if (answer?.ok && !answer.already) bindOpen.value = false
}

async function drop(entry) {
  await removeChannel({ account: entry.account, channel: entry.id })
}

/* ── the six counts ────────────────────────────────────────────────── */
const kpis = computed(() => {
  const t = totals.value
  const p = previous.value
  const span = windowInfo.value?.days || days.value
  const noAnalytics = scopes.value?.analytics === false
  const views = N(t?.views)
  const answered = payload.value !== null && !noAnalytics
  const per100 =
    answered && Number.isFinite(views) && views > 0 && Number.isFinite(N(t?.likes))
      ? `${((N(t.likes) / views) * 100).toFixed(1)} per 100 views`
      : null
  const avg = N(t?.avgViewSeconds) > 0 ? mmss(t.avgViewSeconds) : null
  const subscribers = num(channel.value?.subscribers)
  /* Both of these already arrived — the percentage on the same Analytics row as the
     watch time, the subscriber total on the `channels.list` the chip row made — and both
     only ever lived in a `title` tooltip. A number that needs a hover is a number nobody
     quotes, so they take the note line their neighbours already use. */
  const watched = Number.isFinite(N(t?.avgViewPercent))
    ? `${Math.round(N(t.avgViewPercent))}% watched`
    : null
  const subscriberNote = subscribers ? `${subscribers} subscribers` : null
  const gainedLost =
    Number.isFinite(N(t?.gained)) && Number.isFinite(N(t?.lost))
      ? `${num(t.gained)} gained · ${num(t.lost)} lost`
      : null
  /* Lifetime views, so the window's number has a denominator the channel already
     knows. `channels.list` hands it over; when it did not, the tile says only what
     it measured. */
  const lifetimeViews = num(channel.value?.lifetimeViews)
  const adRevenue = N(t?.adRevenue) > 0 ? money(t.adRevenue) : null
  const viewsDelta = change(t?.views, p?.views)
  const watchDelta = change(t?.minutes, p?.minutes)
  return [
    {
      key: 'views',
      k: 'Views',
      value: num(t?.views) ?? '—',
      delta: viewsDelta,
      note: viewsDelta
        ? `vs prev ${span} d`
        : lifetimeViews
          ? `${num(lifetimeViews)} lifetime`
          : null,
      unread: noAnalytics ? 'no analytics scope' : null,
      title: noAnalytics
        ? 'views — needs yt-analytics.readonly'
        : answered && views === 0
          ? 'views · 0 in this window'
          : `views · reports.query metrics=views${lifetimeViews ? ` · ${num(lifetimeViews)} lifetime` : ''}`,
    },
    {
      key: 'watch',
      k: 'Watch time',
      value: hours(t?.minutes) ?? '—',
      delta: watchDelta,
      note: avg ? `avg ${avg} per view` : watchDelta ? `vs prev ${span} d` : null,
      unread: noAnalytics ? 'no analytics scope' : null,
      title: noAnalytics
        ? 'estimatedMinutesWatched — needs analytics'
        : `estimatedMinutesWatched · averageViewDuration ${Number.isFinite(N(t?.avgViewSeconds)) ? Math.round(N(t.avgViewSeconds)) : '—'} s${Number.isFinite(N(t?.avgViewPercent)) ? `, ${Math.round(N(t.avgViewPercent))}% of the video` : ''}`,
    },
    {
      key: 'likes',
      k: 'Likes',
      value: num(t?.likes) ?? '—',
      delta: change(t?.likes, p?.likes),
      note: per100,
      unread: noAnalytics ? 'no analytics scope' : null,
      title: noAnalytics ? 'likes — needs analytics' : 'likes · reports.query metrics=likes',
    },
    {
      key: 'comments',
      k: 'Comments',
      value: num(t?.comments) ?? '—',
      delta: change(t?.comments, p?.comments),
      note: N(payload.value?.unreplied) > 0 ? `${num(payload.value.unreplied)} with no reply` : null,
      unread: noAnalytics ? 'no analytics scope' : null,
      title: noAnalytics ? 'comments — needs analytics' : 'comments · reports.query metrics=comments',
    },
    {
      key: 'subs',
      k: 'Net subscribers',
      value: signed(t?.net) ?? '—',
      delta: change(t?.net, p?.net),
      note: [subscriberNote, gainedLost].filter(Boolean).join(' · ') || null,
      unread: noAnalytics ? 'no analytics scope' : null,
      title: noAnalytics
        ? 'subscribersGained − subscribersLost — needs analytics'
        : `subscribersGained − subscribersLost · channel has ${subscribers || '—'}`,
    },
    {
      /* The one tile that is a duration rather than a count, and the one that carries
         the percentage watched: `averageViewPercentage` is about the *video*, so it sits
         under the row that says how long a view lasts, not under the watch time. */
      key: 'duration',
      k: 'Avg view duration',
      value: avg ?? '—',
      delta: null,
      note: watched,
      unread: noAnalytics ? 'no analytics scope' : null,
      title: noAnalytics
        ? 'averageViewDuration — needs analytics'
        : `averageViewDuration ${Number.isFinite(N(t?.avgViewSeconds)) ? Math.round(N(t.avgViewSeconds)) : '—'} s · averageViewPercentage ${Number.isFinite(N(t?.avgViewPercent)) ? Math.round(N(t.avgViewPercent)) : '—'}%${adRevenue ? ` · estimated revenue ${money(t.revenue)} (ads ${adRevenue})` : ''}`,
    },
  ]
})

/* The band's note is the page's most important sentence: the window is not
   today's, and a reader who thinks it is will read the last two days as a
   collapse rather than as a settlement lag. */
const windowNote = computed(() => {
  const w = windowInfo.value
  if (!w?.end) return null
  return {
    end: dayText(w.end, true),
    span: `${w.days} days · ${dayText(w.start)} – ${dayText(w.end)}`,
    before: `${dayText(w.prevStart)} – ${dayText(w.prevEnd)}`,
  }
})
const waiting = computed(() => {
  const unreplied = N(payload.value?.unreplied)
  const rows = payload.value?.videos || []
  const unlisted = rows.filter((video) => video.privacy === 'unlisted').length
  if (!(unreplied > 0) && !unlisted) return null
  const oldest = (payload.value?.comments || []).reduce(
    (most, entry) => Math.max(most, Number(entry.waitingDays) || 0),
    0,
  )
  return {
    unreplied: Number.isFinite(unreplied) ? unreplied : null,
    unlisted,
    oldest,
    oldestText: oldest ? `${oldest} ${oldest === 1 ? 'day' : 'days'}` : null,
  }
})

/* ── the chart ─────────────────────────────────────────────────────── */
const W = 640
/* One's plot is 900×160 and it is the taller box that makes a month of bars readable;
   640 keeps the page's width and 150 gives every bar the same headroom. */
const BASE = 150
const TOP = 10
/* A week of days is the shortest run with a shape rather than a day's noise. */
const AVG_DAYS = 7
/* The bar chart's geometry: one slot per day on a 640×120 grid, the same box the line
   used. Bars read a month of days better than a polyline does — a quiet Sunday is a
   short bar you can see, not a dip you have to infer — and the two averages ride over
   them so the shape under the noise stays legible. */
const chart = computed(() => {
  const rows = payload.value?.series
  if (!Array.isArray(rows) || !rows.length) return null
  const views = rows.map((row) => N(row.views) || 0)
  const peak = Math.max(...views)
  const slot = W / views.length
  const heightOf = (value) => (peak > 0 ? (value / peak) * (BASE - TOP) : 0)
  const yOf = (value) => Number((BASE - heightOf(value)).toFixed(1))
  const bars = views.map((value, index) => ({
    x: Number((index * slot).toFixed(1)),
    y: yOf(value),
    w: Number(Math.max(1, slot - 1).toFixed(1)),
    h: Number(heightOf(value).toFixed(1)),
  }))
  /* The 7-day mean of the same series, computed here because it is arithmetic on
     numbers already on screen: no second query, no second field in the payload. A window
     shorter than a week has no mean to draw, so none is drawn — a mean of four days is
     not a 7-day average, and faking one would be a line the data never had. */
  const means =
    views.length >= AVG_DAYS && peak > 0
      ? views.map((_, index) => {
          const run = views.slice(Math.max(0, index - (AVG_DAYS - 1)), index + 1)
          return run.reduce((sum, value) => sum + value, 0) / run.length
        })
      : null
  const mean = means
    ? means
        .map(
          (value, index) =>
            `${index ? 'L' : 'M'}${Number(((index + 0.5) * slot).toFixed(1))},${yOf(value)}`,
        )
        .join(' ')
    : null
  const total = views.reduce((sum, value) => sum + value, 0)
  const average = Number((total / views.length).toFixed(1))
  const index = views.indexOf(peak)
  return {
    bars,
    mean,
    means,
    peak,
    peakDay: rows[index]?.day || '',
    average,
    avgY: yOf(average),
    slot,
    empty: peak === 0,
  }
})
/* Which day the pointer is on, or `null`. One reads the chart day by day — the bar
   alone says "some day was low", the readout says which one — and a keyboard gets the
   same answer through the arrow keys, because a tooltip that only answers a mouse is
   half a chart. */
const hovered = ref(null)
const hoverTip = computed(() => {
  const rows = payload.value?.series
  const index = hovered.value
  if (!Array.isArray(rows) || index === null || !rows[index]) return null
  const means = chart.value?.means
  return {
    day: rows[index].day,
    views: N(rows[index].views) || 0,
    mean: means ? means[index] : null,
    left: ((index + 0.5) / rows.length) * 100,
  }
})
const hoverAt = (event) => {
  const rows = payload.value?.series
  const box = event.currentTarget?.getBoundingClientRect?.()
  if (!Array.isArray(rows) || !rows.length || !box?.width) return
  const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
  hovered.value = Math.min(rows.length - 1, Math.floor(ratio * rows.length))
}
const hoverKey = (event) => {
  const rows = payload.value?.series
  if (!Array.isArray(rows) || !rows.length) return
  const delta = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
  if (delta === undefined) return
  event.preventDefault()
  const current = hovered.value ?? rows.length - 1
  hovered.value = Math.min(rows.length - 1, Math.max(0, current + delta))
}
/* A tap keeps its readout until the next one: a phone has no pointerleave. */
const hoverClear = (event) => {
  if (event?.pointerType === 'mouse') hovered.value = null
}

/* One prints total, average and peak over the daily chart; a reader asking "was
   this a bad month" wants all three, and none of them is a second read. */
const dailyStats = computed(() => {
  const rows = payload.value?.series
  if (!Array.isArray(rows) || !rows.length) return null
  const views = rows.map((row) => N(row.views) || 0)
  const total = views.reduce((sum, value) => sum + value, 0)
  const peak = Math.max(...views)
  const index = views.indexOf(peak)
  return {
    total,
    average: Number((total / views.length).toFixed(1)),
    peak,
    peakDay: rows[index]?.day || '',
    days: views.length,
  }
})
const chartLabel = computed(() => {
  const w = windowInfo.value
  if (!w?.start) return `Views per day, with the ${AVG_DAYS}-day moving average.`
  const span = `${dayText(w.start)} to ${dayText(w.end, true)}`
  if (!chart.value) return `Views per day, ${span}. This grant cannot read Analytics.`
  if (chart.value.empty) return `Views per day, ${span}. No views recorded in this window.`
  /* All three series are named, and the one that is missing says why: a reader who
     hears only "views per day" from a screen reader has half the chart. */
  const second = chart.value.mean
    ? `Two quieter lines ride over the bars: the ${AVG_DAYS}-day moving average and the window mean of ${chart.value.average} views a day.`
    : `No moving average is drawn: the window is shorter than ${AVG_DAYS} days. The window mean is ${chart.value.average} views a day.`
  return `Views per day as bars, ${span}. Highest day ${num(chart.value.peak)} views on ${dayText(chart.value.peakDay)}. ${second}`
})
/* No series is not an empty series: one is a scope to grant, the other is a quiet
   month, and the two sentences are not interchangeable. */
const chartNote = computed(() => {
  if (payload.value && scopes.value?.analytics === false) {
    return 'This grant has no analytics scope, so there is no daily series to draw.'
  }
  if (chart.value?.empty) {
    return 'No views recorded in this window. Analytics settles two days late, so the last two days are always empty.'
  }
  return ''
})

/* ── the tables ────────────────────────────────────────────────────── */
const videos = computed(() => payload.value?.videos || [])
/* The median of the rows on screen, and how far each one sits from it. Studio
   calls that an outlier; the number is only readable against a stated median, so
   both are printed and neither is coloured as the only signal. */
const viewsMedian = computed(() => {
  const counts = videos.value.map((video) => N(video.views)).filter((n) => Number.isFinite(n))
  if (!counts.length) return null
  const sorted = [...counts].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const value = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
  return value > 0 ? value : null
})
const outlierOf = (video) => {
  const centre = viewsMedian.value
  const views = N(video?.views)
  return centre && Number.isFinite(views) ? views / centre : null
}
const lifetime = computed(() => payload.value?.lifetime === true)
const videoCount = computed(() => num(payload.value?.videoCount))
/* The decay block the main process judged over the whole catalogue, not the ten rows
   above it. `null` is "no window view count to compare against", which is a grant
   without Analytics and not a channel with nothing decaying. It carries its own window:
   One's fixed 90 days, which is deliberately not the period chip's span. */
const decay = computed(() => payload.value?.decay || null)
/* One's two component-state choices, kept as component state: which privacy selection is
   on screen, and which page of 50 rows. No `?privacy=`, no request. */
const DECAY_PAGES = [
  { id: 'public', label: 'Public', hint: 'public uploads only — the selection One opens on' },
  { id: 'unlisted', label: 'Unlisted', hint: 'unlisted uploads only' },
  { id: 'both', label: 'Both', hint: 'public and unlisted, never private' },
]
const decayPrivacy = ref('public')
const decayPage = ref(0)
const DECAY_PAGE_SIZE = 50
const decayIn = (row) =>
  decayPrivacy.value === 'both'
    ? row.privacy === 'public' || row.privacy === 'unlisted'
    : row.privacy === decayPrivacy.value
const decayRows = computed(() => (decay.value?.rows || []).filter(decayIn))
/* The chip's own block, counted by the engine over exactly the rows the chip shows —
   `visible` is the M of `N of M` (every catalogue row in the selection, young uploads
   included, like One), and `bands` is counted over this selection's decaying rows, so
   the header can never out-count the table beneath it. */
const decaySelection = computed(() => decay.value?.selections?.[decayPrivacy.value] || null)
const decayVisible = computed(() => decaySelection.value?.visible ?? 0)
const decayBands = computed(() => decaySelection.value?.bands || { dead: 0, fading: 0, slipping: 0 })
/* Everything the catalogue holds that the selection does not — the rows the chip hides,
   not the young ones the engine never judged. */
const decayHidden = computed(() => decaySelection.value?.hidden ?? null)
/* The block's own window, which is One's fixed 90 days and **not** the period chip above:
   `dead` means no views in those days, so the card has to name them. */
const decayWindowDays = computed(() => decay.value?.window?.days ?? 90)
const decayWindowText = computed(() => {
  const w = decay.value?.window
  if (!w?.start || !w?.end) return `${decayWindowDays.value} days`
  return `${w.days} days · ${dayText(w.start)} – ${dayText(w.end, true)}`
})
/* What could not be judged at all, so an empty list is never read as an answer: a
   window view count nobody could read would otherwise put every upload in `live`. */
const decayMissing = computed(() => decay.value?.missing || {})
const decayPageCount = computed(() => Math.max(1, Math.ceil(decayRows.value.length / DECAY_PAGE_SIZE)))
const decaySafePage = computed(() => Math.min(decayPage.value, decayPageCount.value - 1))
const decayShown = computed(() =>
  decayRows.value.slice(decaySafePage.value * DECAY_PAGE_SIZE, (decaySafePage.value + 1) * DECAY_PAGE_SIZE),
)
const decayChoice = computed(() => decayPrivacy.value === 'both' ? 'public or unlisted' : decayPrivacy.value)
/* A new selection is a new list, so it starts at its own first page. */
const setDecayPrivacy = (id) => {
  decayPrivacy.value = id
  decayPage.value = 0
}
const decayFloor = computed(() => decay.value?.thresholds?.minAgeDays ?? 60)
const decayFading = computed(() => Math.round((decay.value?.thresholds?.fading ?? 0.1) * 100))
const decaySlipping = computed(() => Math.round((decay.value?.thresholds?.slipping ?? 0.35) * 100))
/* One's decimals, kept: 0.04× is a 96% fall, so the digits stay while the drop is under
   a few percent rather than rounding the finding away to `0%`. */
const decayPercent = (value) => {
  const n = N(value)
  if (!Number.isFinite(n)) return '—'
  const points = n * 100
  return `${points.toFixed(points < 1 ? 2 : points < 10 ? 1 : 0)}%`
}
/* A pace of 8.4 views a day is a pace; 1,204 is a count. Two decimals below ten, then
   grouped, exactly like One's `perDay`. */
const perDay = (value) => {
  const n = N(value)
  if (!Number.isFinite(n)) return '—'
  return n >= 10 ? nFmt.format(Math.round(n)) : n.toFixed(2)
}
const commentsReadable = computed(() => payload.value !== null && scopes.value?.comments !== false)
const comments = computed(() => payload.value?.comments || [])
const oldestWait = computed(() =>
  comments.value.reduce((most, entry) => Math.max(most, Number(entry.waitingDays) || 0), 0),
)
const watchUrl = (id) => `https://www.youtube.com/watch?v=${encodeURIComponent(String(id))}`
/* i.ytimg is YouTube's own thumbnail host and needs no key; `mqdefault` is the
   320×180 every upload has, where `maxres` is missing on older videos. */
const thumbUrl = (id) => `https://i.ytimg.com/vi/${encodeURIComponent(String(id))}/mqdefault.jpg`
const studioUrl = computed(() => channel.value?.url || 'https://studio.youtube.com')
/* The three per-item Studio surfaces, spelled the way One's report spells them so
   a link that works there works here. Each is one click from a row to the screen
   behind its number: analytics for the video, its edit form, the playlist's own
   analytics, and the comment inbox filtered to one video. */
const videoAnalyticsUrl = (id) =>
  `https://studio.youtube.com/video/${encodeURIComponent(String(id))}/analytics/tab-overview`
const videoEditUrl = (id) => `https://studio.youtube.com/video/${encodeURIComponent(String(id))}/edit`
const videoCommentsUrl = (id) =>
  `https://studio.youtube.com/video/${encodeURIComponent(String(id))}/comments`
const playlistUrl = (id) =>
  `https://studio.youtube.com/playlist/${encodeURIComponent(String(id))}/analytics/tab-overview/period-default`
/* One's own rule, kept: a video under a minute is a Short, and the rule lives here
   rather than on the payload because it is a reading of the length, not a datum
   Analytics gave. */
const isShort = (video) => Number(video?.durationSeconds) > 0 && Number(video.durationSeconds) < 60
const uploadsUrl = computed(() =>  channel.value?.id
    ? `https://studio.youtube.com/channel/${encodeURIComponent(String(channel.value.id))}/videos/upload`
    : null,
)

/* ── the rail ──────────────────────────────────────────────────────── */
const traffic = computed(() => payload.value?.traffic || null)
const playlists = computed(() => payload.value?.playlists || null)

/* The playlist card's own overview line: the table's aggregates, not the channel's.
   `growing` counts the rows whose newest third out-earns the rest — the ones whose
   `growth` is a number at all, so `5 of 8 growing` cannot quietly mean `5 of 3`. */
const playlistOverview = computed(() => {
  const rows = playlists.value || []
  const judged = rows.filter((row) => typeof row.growth === 'number')
  return {
    playlists: rows.length,
    videos: rows.reduce((sum, row) => sum + (Number(row.videoCount) || 0), 0),
    lifetimeViews: rows.reduce((sum, row) => sum + (Number(row.lifetimeViews) || 0), 0),
    medianViews: rows.length
      ? Math.round(
          rows.map((row) => Number(row.medianViews) || 0).sort((a, b) => a - b)[
            Math.floor(rows.length / 2)
          ],
        )
      : null,
    growing: judged.length ? judged.filter((row) => row.growth >= 1).length : null,
    judged: judged.length,
  }
})

/* The channel's upload count, for the playlist card's lifetime line. */
const channelVideos = computed(() => channel.value?.videos)

/* A demand row's review, when the reading has one: the id is what the model was given,
   so a review of a row that is no longer on screen simply does not appear. */
const reviewOf = (id) =>
  (readings.playlists?.reading?.reviews || []).find((entry) => entry.id === id) || null
/* `mm:ss` / `h:mm:ss`: a length column, not a duration in prose. A null length
   (a grant without `contentDetails`) is a dash, never `0:00`. */
const clock = (value) => {
  const n = N(value)
  if (!Number.isFinite(n) || n <= 0) return null
  const seconds = Math.round(n)
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = String(seconds % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}
const calls = computed(() => payload.value?.calls || [])
const totalMs = computed(() => calls.value.reduce((sum, entry) => sum + (Number(entry.ms) || 0), 0))
/* `reports.query ×5` rather than five identical rows: the count is the fact, the
   name is the call. */
const callSummary = computed(() => {
  const counts = new Map()
  for (const entry of calls.value) {
    const name = String(entry.call || '').split(' · ')[0]
    counts.set(name, (counts.get(name) || 0) + 1)
  }
  return [...counts].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name))
})
const quotaUnits = computed(() => Number(payload.value?.quotaUnits) || 0)
const quotaWidth = computed(() => `${Math.min(100, Math.max(0.4, (quotaUnits.value / 10_000) * 100))}%`)
/* How long a stored answer stays good, in the words the panel prints — the shared
   rule in `parts/readClock.js`, because a hardcoded "15 min" that outlived the
   constant is how a cache came to look shorter than it is. */
const ttlText = computed(() => ttlWords(studio.cacheTtlMs))
const cacheNote = computed(() => cacheNoteOf({ cached: studio.cached, ttlMs: studio.cacheTtlMs }))
const stamp = computed(() => {
  if (studio.loading) return 'reading…'
  if (!studio.readAt) return 'not read yet'
  const read = `read ${ago(studio.readAt)}`
  if (quota.value) return `${read} · held until the quota resets`
  /* A stored answer past its day is painted first and re-read at once — saying so is
     the difference between a stale number and a wrong one. */
  if (studio.stale) return `${read} · ${studio.reading ? 'refreshing…' : 'stale'}`
  return `${read} · ${cacheNote.value}`
})
const spanText = computed(() => {
  const w = windowInfo.value
  if (!w?.start) return `${days.value} days`
  return `${w.days} days · ${dayText(w.start)} – ${dayText(w.end, true)}`
})

/* The roster knows which account broke; the numbers belong to the one that
   answers. Naming the broken one is the whole point of the banner. */
const broken = computed(() => studio.accounts.filter((entry) => entry.error))
const pickedAccount = computed(
  () => studio.accounts.find((entry) => entry.localpart === studio.picked.account) || null,
)

onMounted(async () => {
  /* Together, not one after the other. The numbers come from the stored read and need no
     roster; waiting for the chip row first put a Google round trip in front of a file
     that was already on disk, which is exactly the delay the sibling app does not have. */
  await Promise.all([
    studio.loaded ? null : readRoster(),
    studio.readAt || studio.error ? null : readDashboard(),
  ])
})
</script>

<template>
  <div class="dsh-band" :style="{ '--hero': hero }">
    <!-- A spent quota is a clock, not a failure: the numbers on screen are real
         and stale, and the sentence that says so is the only useful thing on the
         page. They are never replaced with a spinner. -->
    <div v-if="quota" class="dsh-wait" data-tone="bad">
      <span class="k">Quota</span>
      <p>
        The Analytics quota for <b>{{ channel?.handle || channel?.title || 'this channel' }}</b> is
        exhausted. These numbers were read <b>{{ ago(quota.readAt || studio.readAt) }}</b> and will
        not move until <b>00:00 Pacific</b>{{ quotaReset ? ` (${quotaReset})` : '' }}, when Google
        counts again.
      </p>
      <span class="spacer"></span>
      <button class="btn btn-sm" type="button" :disabled="studio.reading" @click="refresh">
        Try again
      </button>
    </div>

    <!-- One account's token was rejected while another still answers: the tab
         keeps its numbers and this banner names which row broke. It never becomes
         a sign-in form — the account card is where a consent lives. -->
    <div v-if="broken.length" class="dsh-err" role="alert">
      <b>The grant for {{ broken[0].email || broken[0].localpart }} is not answering.</b>
      <p>
        <code class="mono">{{ broken[0].error }}</code>
        {{ studio.accounts.length > broken.length ? 'Another account still answers, so this tab keeps the numbers it has.' : 'Nothing on this machine can read the channel until it is signed in again.' }}
      </p>
      <div class="dsh-err-act">
        <button class="btn btn-sm btn-primary" type="button" @click="emit('overview')">
          Sign in again
        </button>
        <a
          class="btn btn-sm"
          href="https://myaccount.google.com/permissions"
          target="_blank"
          rel="noreferrer noopener"
        >Review the grant</a>
      </div>
    </div>

    <!-- The tab is not locked here: the Data API lists videos, so the page shows
         the half the grant can read and a dash where a number would be. Locking it
         would hide the videos somebody came for. Two red banners would be a wall,
         so the broken grant speaks first: it is the one that explains the other. -->
    <div v-if="payload && !broken.length && scopes?.analytics === false" class="dsh-err" role="alert">
      <b>This grant can list videos, not measure them.</b>
      <p>
        <code class="mono">{{ analyticsRefusal }}</code>
        Entity prints the videos it can read and a dash where a number would be —
        never <code class="mono">0</code>, which would claim the window was empty.
      </p>
      <div class="dsh-err-act">
        <button class="btn btn-sm btn-primary" type="button" @click="emit('overview')">
          Re-consent with analytics
        </button>
        <a
          class="btn btn-sm"
          href="https://myaccount.google.com/permissions"
          target="_blank"
          rel="noreferrer noopener"
        >Open the account</a>
      </div>
    </div>

    <!-- Read failed and there is nothing to show: Google's sentence, verbatim, and
         the one control that tries again. -->
    <div v-if="studio.error && !payload" class="dsh-err" role="alert">
      <b>The channel could not be read.</b>
      <p><code class="mono">{{ studio.error }}</code> Entity reads the consent this machine holds; it cannot repair a token it never sees.</p>
      <div class="dsh-err-act">
        <button class="btn btn-sm" type="button" :disabled="studio.reading" @click="refresh">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 3v6h-6" /></svg>
          Try again
        </button>
        <button class="btn btn-sm btn-ghost" type="button" @click="emit('overview')">
          Open the account
        </button>
      </div>
    </div>

    <div class="dsh-bar">
      <div class="dsh-chips" role="group" aria-label="Which channel and window to read">
        <button
          v-for="entry in channels"
          :key="entry.id"
          type="button"
          class="dsh-chip"
          :aria-pressed="chosen === entry.id"
          :title="`${entry.email} · ${entry.title}`"
          @click="chooseChannel(entry)"
        ><i class="dot" :data-on="chosen === entry.id ? '1' : '0'" aria-hidden="true"></i>@{{ entry.account }} · {{ entry.title }}
          <span v-if="leadIds.has(entry.id)" class="n">main</span>
          <span v-else-if="entry.bound" class="n">added</span>
        </button>
        <!-- Google enumerates the login's own channel and stops, so the brand
             account a person came to read has to be named once. Owner-only: it
             writes the account row. -->
        <button
          v-if="canBind"
          type="button"
          class="dsh-chip dsh-chip-add"
          :aria-expanded="bindOpen ? 'true' : 'false'"
          :aria-controls="bindOpen ? 'studio-bind' : undefined"
          title="Add a channel this login manages but Google does not list"
          @click="bindOpen ? closeBind() : openBind()"
        >+ Add channel</button>
        <span class="dsh-sep" aria-hidden="true"></span>
        <button
          v-for="chip in WINDOWS"
          :key="`w${chip.days}`"
          type="button"
          class="dsh-chip"
          :aria-pressed="days === chip.days"
          @click="chooseDays(chip.days)"
        >{{ chip.label }}</button>
      </div>
      <div class="dsh-when">
        <span>{{ spanText }}</span>
        <span class="sep" aria-hidden="true">·</span>
        <span>{{ stamp }}</span>
        <button class="btn btn-sm" type="button" :disabled="studio.reading" @click="refresh">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 3v6h-6" /></svg>
          {{ studio.reading ? 'Reading…' : 'Refresh' }}
        </button>
      </div>
    </div>

    <!-- A brand account is not in the chip row until it is named: Google's
         enumeration returns the login's own channel only. One field, one probe, one
         binding on the account row — and the same strip is where a hand-added
         channel is taken off again, because adding and removing are one decision. -->
    <form
      v-if="bindOpen"
      id="studio-bind"
      class="dsh-bind"
      @submit.prevent="submitBind"
    >
      <label for="studio-bind-ref">Add a channel this login manages</label>
      <input
        id="studio-bind-ref"
        ref="bindInput"
        v-model="bindRef"
        type="text"
        inputmode="url"
        autocomplete="off"
        spellcheck="false"
        :disabled="studio.binding"
        placeholder="studio.youtube.com/channel/UC… · @handle · UC…"
      />
      <button
        class="btn btn-sm btn-primary"
        type="submit"
        :disabled="studio.binding || !bindRef.trim()"
      >{{ studio.binding ? 'Checking…' : 'Add' }}</button>
      <button class="btn btn-sm btn-ghost" type="button" :disabled="studio.binding" @click="closeBind">
        Cancel
      </button>
      <p v-if="studio.bindError" class="dsh-bind-note" data-tone="bad">{{ studio.bindError }}</p>
      <p v-else-if="studio.bindNotice" class="dsh-bind-note" :data-tone="studio.bindBad ? 'bad' : null">
        {{ studio.bindNotice }}
      </p>
      <p v-else class="dsh-bind-note">
        A brand account, a network's channel, a client's — read once by this grant,
        then remembered on the account. A channel this grant <b>cannot</b> read is added
        by signing in again: Google signs a token in as one channel, not as a login.
      </p>
      <button
        v-if="canBind"
        class="btn btn-sm btn-ghost"
        type="button"
        :disabled="studio.binding"
        @click="emit('overview')"
      >Sign in again for another channel</button>
      <div v-if="boundChannels.length" class="dsh-bind-list">
        <span class="lbl">Added by hand</span>
        <span v-for="entry in boundChannels" :key="entry.id" class="dsh-bind-tag">
          {{ entry.title }}
          <button
            type="button"
            class="dsh-bind-drop"
            :disabled="studio.binding"
            :title="`Remove ${entry.title} from @${entry.account}`"
            :aria-label="`Remove ${entry.title} from @${entry.account}`"
            @click="drop(entry)"
          >×</button>
        </span>
      </div>
    </form>

    <!-- The skeleton keeps the settled grid's boxes, so nothing jumps when the
         numbers land. -->
    <div class="dsh-kpis" role="list" :aria-busy="studio.loading ? 'true' : 'false'">
      <a
        v-for="kpi in kpis"
        :key="kpi.key"
        class="dsh-kpi"
        role="listitem"
        :href="`${studioUrl}/analytics`"
        target="_blank"
        rel="noreferrer noopener"
        :data-unread="kpi.unread ? '1' : null"
        :title="kpi.title"
      >
        <span class="k">{{ kpi.k }}</span>
        <span v-if="studio.loading" class="dsh-skel" style="width: 46%; height: 22px; margin-top: 6px"></span>
        <b v-else class="v">{{ kpi.value }}</b>
        <span v-if="!studio.loading" class="d">
          <template v-if="kpi.unread"><b>{{ kpi.unread }}</b></template>
          <template v-else-if="kpi.delta"><b>{{ kpi.delta }}</b><template v-if="kpi.note"> <em>{{ kpi.note }}</em></template></template>
          <template v-else-if="kpi.note"><em>{{ kpi.note }}</em></template>
          <template v-else><em>&nbsp;</em></template>
        </span>
      </a>
    </div>

    <p v-if="windowNote && !chart?.empty" class="dsh-note">
      The window ends <b>{{ windowNote.end }}</b>, not today: the Analytics API settles two
      days late and a partial day reads as a collapse.
      <code class="mono">{{ windowNote.span }}</code>, change measured against
      <span class="mono">{{ windowNote.before }}</span>.
    </p>

    <div v-if="waiting" class="dsh-wait" data-tone="warn">
      <span class="k">Waiting on you</span>
      <p>
        <template v-if="waiting.unreplied">
          <b>{{ num(waiting.unreplied) }}</b>
          {{ waiting.unreplied === 1 ? 'comment has' : 'comments have' }} no reply
          <template v-if="waiting.oldestText">· oldest <b>{{ waiting.oldestText }}</b></template>
        </template>
        <template v-if="waiting.unreplied && waiting.unlisted"> · </template>
        <!-- Bounded to the rows this page actually read: a count taken from the
             top ten is a count of the top ten, and calling it the channel's
             would be the same invention as a `0` for a metric nobody read. -->
        <template v-if="waiting.unlisted">
          <b>{{ waiting.unlisted }}</b> of the videos below
          {{ waiting.unlisted === 1 ? 'is' : 'are' }} unlisted and still earning views
        </template>
      </p>
      <span class="spacer"></span>
      <a class="dsh-jump" :href="`${studioUrl}/comments`" target="_blank" rel="noreferrer noopener">Reply in Studio ↗</a>
    </div>

    <!-- A failed read with nothing behind it: the grid would spend the whole page
         saying "nothing was published" about a window nobody managed to read. The
         banner above already carries Google's sentence, so one line says the rest. -->
    <p v-if="studio.error && !payload" class="dsh-none">No numbers to show.</p>
    <template v-else>
      <!-- The pane strip One puts under the report's header: the same five ideas, of
           which three need a source this machine does not have (a sales ledger, a
           national trends feed, an agent run), so only the two the payload can fill
           are here. `?pane=` is deliberately not in the address: the page's tab is the
           bookmark, and a second query parameter for a strip inside it is noise. -->
      <div class="dsh-tabs" role="tablist" aria-label="Which panel of this dashboard" @keydown="onPaneKey">
        <button
          v-for="entry in PANES"
          :id="`dsh-tab-${entry.id}`"
          :key="entry.id"
          type="button"
          role="tab"
          :aria-selected="pane === entry.id"
          :tabindex="pane === entry.id ? 0 : -1"
          :aria-controls="`dsh-pane-${entry.id}`"
          @click="pane = entry.id"
        >{{ entry.label }}</button>
      </div>
      <div
        v-if="pane === 'overview'"
        id="dsh-pane-overview"
        role="tabpanel"
        aria-labelledby="dsh-tab-overview"
        class="dsh"
      >
      <div class="dsh-main">
        <section class="dsh-card" aria-labelledby="dsh-chart-head">
          <div class="hd">
            <h3 id="dsh-chart-head">Views, day by day</h3>
            <span class="n">{{ days }} days</span>
            <span class="spacer"></span>
            <span class="hd-when">reports.query · dimension date</span>
          </div>
          <p v-if="chartNote" class="dsh-note dsh-note-in">{{ chartNote }}</p>
          <!-- One `<svg>` rather than a chart library: the series is one line and
               the axis is three labels, and a canvas would need a resize observer
               to say what these four elements already say at any width. -->
          <div v-if="chart" class="yt-plot">
          <svg
            class="yt-chart"
            viewBox="0 0 640 160"
            role="img"
            tabindex="0"
            :aria-label="chartLabel"
            @pointermove="hoverAt"
            @pointerleave="hoverClear"
            @keydown="hoverKey"
          >
            <line class="grid" x1="0" y1="150" x2="640" y2="150" />
            <!-- The day the pointer or the arrow key is on, marked rather than tinted:
                 a highlighted bar changes the shape being read. -->
            <line
              v-if="hovered !== null"
              class="cross"
              :x1="(hovered + 0.5) * chart.slot"
              :x2="(hovered + 0.5) * chart.slot"
              y1="8"
              y2="150"
            />
            <rect
              v-for="(bar, index) in chart.bars"
              :key="index"
              class="bar"
              :x="bar.x"
              :y="bar.y"
              :width="bar.w"
              :height="bar.h"
            />
            <!-- The mean last, over the bars and in the muted ink: it is the trend under
                 the noise, not a second measurement to read against the first. -->
            <path v-if="chart.mean" class="line mean" :d="chart.mean" />
            <line
              v-if="!chart.empty"
              class="avg"
              x1="0"
              :y1="chart.avgY"
              x2="640"
              :y2="chart.avgY"
            />
          </svg>
          <!-- The readout floats over the bar it describes, pinned to the near edge so it
               never leaves the card, and the same sentence is mirrored for a screen
               reader: one tooltip, two audiences. -->
          <div
            v-if="hoverTip"
            class="yt-tip"
            :style="{
              left: `${hoverTip.left}%`,
              transform: hoverTip.left < 20 ? 'none' : hoverTip.left > 80 ? 'translateX(-100%)' : 'translateX(-50%)',
            }"
          >
            <b>{{ dayText(hoverTip.day) }}</b>
            <span>{{ num(hoverTip.views) }} views</span>
            <span v-if="hoverTip.mean !== null" class="m">7d {{ num(hoverTip.mean) }}</span>
          </div>
          <p class="sr-only" aria-live="polite">
            <template v-if="hoverTip">
              {{ dayText(hoverTip.day) }}: {{ num(hoverTip.views) }} views<template v-if="hoverTip.mean !== null">, 7-day average {{ num(hoverTip.mean) }}</template>.
            </template>
          </p>
          </div>
          <div v-else-if="studio.loading" class="dsh-skel" style="width: 100%; height: 120px"></div>
          <!-- Nothing read and nothing being read: the banner above already says
               why, so the card states the absence instead of drawing an empty
               chart that would read as a flat month. -->
          <p v-else-if="!chartNote" class="dsh-none">
            {{ payload ? 'No daily series came back for this window.' : 'Nothing has been read yet.' }}
          </p>
          <div v-if="windowInfo?.start" class="yt-axis">
            <span>{{ dayText(windowInfo.start) }}</span>
            <span class="pk">
              <template v-if="chart?.empty">nothing recorded</template>
              <template v-else-if="chart && dailyStats">
                total {{ num(dailyStats.total) }} · avg {{ dailyStats.average }}/day ·
                peak {{ num(dailyStats.peak) }} · {{ dayText(dailyStats.peakDay) }}
              </template>
              <template v-else>not readable</template>
            </span>
            <span>{{ dayText(windowInfo.end, true) }}</span>
          </div>
          <!-- One legend for the three marks, because a bar chart with two lines on it
               needs to say which is which and the axis has no room. -->
          <p v-if="chart && !chart.empty" class="yt-legend">
            <span><i aria-hidden="true">▪</i> daily views</span>
            <span v-if="chart.mean"><i aria-hidden="true">—</i> {{ AVG_DAYS }}-day average</span>
            <span><i aria-hidden="true">┄</i> window mean {{ num(chart.average) }}/day</span>
          </p>
        </section>

        <section class="dsh-card dsh-tblcard" aria-labelledby="dsh-vid-head">
          <div class="hd">
            <h3 id="dsh-vid-head">Top videos in the window</h3>
            <span class="n">
              {{ studio.loading ? '—' : lifetime ? num(videos.length) : `${videos.length} of ${num(payload?.channelVideos) ?? '—'}` }}
            </span>
            <span class="spacer"></span>
            <span class="hd-when">{{ lifetime ? 'lifetime counts' : 'sorted by views' }}</span>
          </div>
          <div class="dsh-tblscroll" tabindex="0" role="group" aria-labelledby="dsh-vid-head">
            <table class="dsh-tbl">
              <thead>
                <tr>
                  <th scope="col">Video</th>
                  <th scope="col" class="upd">Published</th>
                  <th scope="col" class="num">Length</th>
                  <th scope="col" class="num">Views</th>
                  <th scope="col" class="num">Likes</th>
                  <th scope="col" class="num">Comments</th>
                  <th scope="col" class="num">Outlier</th>
                  <th scope="col" class="num">Watch</th>
                </tr>
              </thead>
              <tbody>
                <template v-if="studio.loading">
                  <tr v-for="n in 4" :key="`vsk${n}`" class="skrow">
                    <td>
                      <span class="dsh-skel" style="width: 76%; height: 9px"></span>
                      <span class="dsh-skel" style="width: 96%; height: 12px; margin-top: 7px"></span>
                    </td>
                    <td class="upd"><span class="dsh-skel" style="width: 34px; height: 9px"></span></td>
                    <td class="num"><span class="dsh-skel" style="width: 32px; height: 9px"></span></td>
                    <td class="num"><span class="dsh-skel" style="width: 42px; height: 9px"></span></td>
                    <td class="num"><span class="dsh-skel" style="width: 30px; height: 9px"></span></td>
                    <td class="num"><span class="dsh-skel" style="width: 24px; height: 9px"></span></td>
                    <td class="num"><span class="dsh-skel" style="width: 28px; height: 9px"></span></td>
                    <td class="num"><span class="dsh-skel" style="width: 38px; height: 9px"></span></td>
                  </tr>
                </template>
                <tr v-else-if="!videos.length" class="emptyrow">
                  <td colspan="8">
                    <template v-if="lifetime">
                      <b>Nothing to list.</b>
                      <span>This grant has no analytics scope and the uploads playlist answered empty, so there is no video to name.</span>
                    </template>
                    <template v-else>
                      <b>Nothing was published in these {{ days }} days.</b>
                      <span>The channel has {{ num(payload?.channelVideos) ?? 'an unknown number of' }} videos; none published or earning views between
                        {{ dayText(windowInfo?.start) }} and {{ dayText(windowInfo?.end, true) }}.</span>
                    </template>
                    <a :href="studioUrl" target="_blank" rel="noreferrer noopener">Open Studio ↗</a>
                  </td>
                </tr>
                <template v-else>
                  <tr v-for="video in videos" :key="video.id">
                    <td>
                      <div class="dsh-pr">
                        <span class="repo">{{ video.id }} · <span class="who">{{ video.privacy || 'unknown' }}</span></span>
                        <a class="yt-rowmain" :href="videoAnalyticsUrl(video.id)" target="_blank" rel="noreferrer noopener" :title="`${video.title} — opens YouTube Studio analytics`">
                          <img
                            class="yt-thumb"
                            :src="thumbUrl(video.id)"
                            :alt="`Thumbnail for ${video.title}`"
                            width="56"
                            height="32"
                            loading="lazy"
                            decoding="async"
                          />
                          <span>{{ video.title }}</span>
                          <!-- A Short is a different format with a different
                               ceiling, and the length column alone does not say
                               so to someone reading a 0:54 row. -->
                          <span v-if="isShort(video)" class="yt-tag" title="Under 60 seconds — a Short">Short</span>
                        </a>
                        <span class="yt-rowlinks">
                          <a :href="watchUrl(video.id)" target="_blank" rel="noreferrer noopener" title="Watch on YouTube">watch ↗</a>
                          <a :href="videoEditUrl(video.id)" target="_blank" rel="noreferrer noopener" title="Edit this video in Studio">edit ↗</a>
                          <a :href="videoCommentsUrl(video.id)" target="_blank" rel="noreferrer noopener" title="This video's comments in Studio">comments ↗</a>
                        </span>
                      </div>
                    </td>
                    <td class="upd" data-l="published">{{ dayText(video.published) }}</td>
                    <td class="num" data-l="length">{{ clock(video.durationSeconds) ?? '—' }}</td>
                    <td class="num" data-l="views">{{ num(video.views) ?? '—' }}</td>
                    <td class="num" data-l="likes">{{ num(video.likes) ?? '—' }}</td>
                    <td class="num" data-l="comments">{{ num(video.comments) ?? '—' }}</td>
                    <td class="num" data-l="outlier">
                      <span
                        v-if="outlierOf(video) !== null"
                        :title="`${outlierOf(video).toFixed(1)}× the median ${num(viewsMedian)} views in this window`"
                      >{{ outlierOf(video).toFixed(1) }}×</span>
                      <template v-else>—</template>
                    </td>
                    <td class="num" data-l="watch">{{ hours(video.minutes) ?? '—' }}</td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
          <p class="dsh-foot">
            <template v-if="lifetime">
              No analytics scope, so these are lifetime counts from
              <code class="mono">playlistItems.list</code> and <code class="mono">videos.list</code> —
              not the window · <a :href="studioUrl" target="_blank" rel="noreferrer noopener">open in Studio ↗</a>
            </template>
            <template v-else>
              One <code class="mono">reports.query</code> per window, dimension <code class="mono">video</code>,
              metrics <code class="mono">views, likes, comments</code>, top 10 ·
              <b>{{ videoCount ?? '—' }}</b> videos in the window ·
              <span v-if="viewsMedian">median <b>{{ num(viewsMedian) }}</b> views, so <b>Outlier</b> is
                this row's views against those of the rows on this page</span> ·
              <a :href="studioUrl" target="_blank" rel="noreferrer noopener">open in Studio ↗</a> ·
              <a v-if="uploadsUrl" :href="uploadsUrl" target="_blank" rel="noreferrer noopener">uploads ↗</a>
            </template>
          </p>
        </section>

        <section class="dsh-card dsh-tblcard" aria-labelledby="dsh-pl-head">
          <!-- One page of each of the top eight playlists, plus batched `videos.list`
               calls, is what the median, the growth ratio, the shorts split and the total
               runtime are computed from. `Views` and `Watch` are the window's figures;
               `Lifetime`, `Median`, `Length` and `Sh / Lg` are the playlist's own. -->
          <div class="hd">
            <h3 id="dsh-pl-head">Playlists · lifetime</h3>
            <span class="n">
              {{ studio.loading ? '—' : playlists ? `${playlists.length}` : '—' }}
            </span>
            <span class="spacer"></span>
            <span class="hd-when">
              {{ playlists ? `${playlists.length} public · ${num(channelVideos)} uploads · lifetime · not per period` : '' }}
            </span>
            <button
              class="btn btn-sm"
              type="button"
              :disabled="readingBusy !== '' || !payload"
              @click="runReading('playlists')"
            >{{ readingBusy === 'playlists' ? 'writing…' : readings.playlists ? 'Review again' : 'Review playlists' }}</button>
          </div>
          <!-- Band 2 · The reading: one paragraph from the harness, and the arithmetic it
               was given stays in band 3 where no person has to trust a sentence for it. -->
          <div v-if="readings.playlists?.reading?.verdict || readingError.playlists" class="pl-read">
            <template v-if="readings.playlists?.reading?.verdict">
              <p class="eyebrow">The reading</p>
              <p class="pl-verdict">{{ readings.playlists.reading.verdict }}</p>
              <p class="dsh-foot pl-attr">
                {{ readings.playlists.agent }}{{ readings.playlists.model ? ` · ${readings.playlists.model}` : '' }} ·
                {{ ago(new Date(readings.playlists.at).toISOString()) }} ·
                {{ readings.playlists.reading.reviews.length }} of
                {{ payload?.playlistDemand?.rows?.length ?? 0 }} demand rows reviewed
              </p>
            </template>
            <p v-else class="dsh-none" data-tone="bad">{{ readingError.playlists }}</p>
          </div>
          <!-- Band 3 · Demand: the rows the arithmetic picked, whether or not a reading ran. -->
          <div v-if="payload?.playlistDemand?.rows?.length" class="pl-demand">
            <p class="eyebrow">
              Demand · {{ payload.playlistDemand.rows.length }}
              playlist{{ payload.playlistDemand.rows.length === 1 ? '' : 's' }}
            </p>
            <ul>
              <li v-for="row in payload.playlistDemand.rows" :key="row.id" :data-signal="row.signal">
                <div class="pl-row">
                  <a :href="playlistUrl(row.playlistId)" target="_blank" rel="noreferrer noopener">{{ row.topic }}</a>
                  <span class="pl-badge">{{ row.ratio.toFixed(1) }}×</span>
                  <span class="pl-badge" data-tone="warn">{{ row.signal === 'thin-playlist' ? 'thin' : 'stale' }}</span>
                </div>
                <p class="pl-detail">{{ row.detail }}</p>
                <p v-if="reviewOf(row.id)" class="pl-detail">{{ reviewOf(row.id).why }}</p>
                <p v-if="reviewOf(row.id)?.firstStep" class="pl-detail">
                  First step — {{ reviewOf(row.id).firstStep }}
                </p>
              </li>
            </ul>
          </div>
          <!-- The overview on top: one line of the whole table, so the four questions a
               person opens this card with are answered before the rows start. -->
          <p v-if="playlists?.length" class="dsh-note dsh-note-in pl-over">
            <span><b>{{ playlistOverview.playlists }}</b> playlists</span>
            <span><b>{{ num(playlistOverview.videos) }}</b> videos</span>
            <span><b>{{ num(playlistOverview.lifetimeViews) }}</b> lifetime views</span>
            <span>median <b>{{ num(playlistOverview.medianViews) }}</b> views per video</span>
            <span v-if="playlistOverview.growing !== null">
              <b>{{ playlistOverview.growing }}</b> of {{ playlistOverview.judged }} growing
            </span>
          </p>
          <div class="dsh-tblscroll" tabindex="0" role="group" aria-labelledby="dsh-pl-head">
            <table class="dsh-tbl numtight">
              <thead>
                <tr>
                  <th scope="col">Playlist</th>
                  <th scope="col" class="num">Videos</th>
                  <th scope="col" class="num">Views</th>
                  <th scope="col" class="num">Avg</th>
                  <th scope="col" class="num">Median</th>
                  <th scope="col" class="num">Growth</th>
                  <th scope="col" class="num">Length</th>
                  <th scope="col" class="num">Sh / Lg</th>
                  <th scope="col" class="upd">Newest</th>
                </tr>
              </thead>
              <tbody>
                <tr v-if="studio.loading" class="skrow">
                  <td><span class="dsh-skel" style="width: 62%; height: 12px"></span></td>
                  <td class="num"><span class="dsh-skel" style="width: 22px; height: 9px"></span></td>
                  <td class="num"><span class="dsh-skel" style="width: 38px; height: 9px"></span></td>
                  <td class="num"><span class="dsh-skel" style="width: 34px; height: 9px"></span></td>
                  <td class="num"><span class="dsh-skel" style="width: 34px; height: 9px"></span></td>
                  <td class="num"><span class="dsh-skel" style="width: 30px; height: 9px"></span></td>
                  <td class="num"><span class="dsh-skel" style="width: 38px; height: 9px"></span></td>
                  <td class="num"><span class="dsh-skel" style="width: 32px; height: 9px"></span></td>
                  <td class="upd"><span class="dsh-skel" style="width: 34px; height: 9px"></span></td>
                </tr>
                <!-- Three different absences, three sentences: a grant that cannot
                     read Analytics never asked, a window where nothing landed has
                     no rows, and a channel that keeps no playlists has none. -->
                <tr v-else-if="!playlists?.length" class="emptyrow">
                  <td colspan="9">
                    <template v-if="scopes?.analytics === false">
                      <b>Playlists need Analytics.</b>
                      <span>Which playlists earned the window's views is a <code class="mono">reports.query</code>
                        dimension (<code class="mono">playlist</code>), which needs
                        <code class="mono">yt-analytics.readonly</code>.</span>
                      <button class="dsh-linkbtn" type="button" @click="emit('overview')">Re-consent with analytics ↗</button>
                    </template>
                    <template v-else-if="!payload">
                      <b>Nothing has been read yet.</b>
                    </template>
                    <template v-else>
                      <b>No playlist earned a view in this window.</b>
                      <span>Videos that are in no playlist still earn views; the table above
                        ranks them individually. A channel with no public playlist has nothing here.</span>
                    </template>
                  </td>
                </tr>
                <template v-else>
                  <tr v-for="row in playlists" :key="row.id">
                    <td>
                      <div class="dsh-pr">
                        <span class="repo">{{ row.id }}</span>
                        <a
                          :href="playlistUrl(row.id)"
                          target="_blank"
                          rel="noreferrer noopener"
                          :title="`${row.title || row.id} — opens YouTube Studio analytics`"
                        >{{ row.title || row.id }}</a>
                      </div>
                    </td>
                    <td class="num" data-l="videos">{{ num(row.videoCount) ?? '—' }}</td>
                    <td class="num" data-l="views">{{ num(row.totalViews) ?? '—' }}</td>
                    <td class="num" data-l="avg">
                      {{ row.totalViews !== null && row.videoCount ? num(Math.round(row.totalViews / row.videoCount)) : '—' }}
                    </td>
                    <td class="num" data-l="median">{{ num(row.medianViews) ?? '—' }}</td>
                    <td class="num" data-l="growth">
                      <span
                        v-if="row.growth !== null && row.growth !== undefined"
                        :title="`median views of the newest third against the rest — above 1× the playlist is growing`"
                      >{{ row.growth.toFixed(1) }}×</span>
                      <template v-else>—</template>
                    </td>
                    <td class="num" data-l="length">{{ clock(row.totalDurationSeconds) ?? '—' }}</td>
                    <td class="num" data-l="split">
                      <template v-if="row.shorts === null || row.shorts === undefined">—</template>
                      <span
                        v-else
                        :title="row.counted !== null && row.counted !== row.videoCount
                          ? `counted ${row.counted} of the playlist's ${row.videoCount} videos`
                          : `all ${row.counted} videos counted`"
                      >{{ row.shorts }} / {{ row.longform }}</span>
                    </td>
                    <!-- The newest *video* is the column One shows: a playlist with no
                         upload since March is the stale one. -->
                    <td class="upd" data-l="newest">{{ row.newestPublishedAt ? dayText(row.newestPublishedAt) : '—' }}</td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
          <p class="dsh-foot">
            <template v-if="playlists?.length">
              <code class="mono">reports.query</code> dimension <code class="mono">playlist</code>
              for <b>Views</b> and <b>Watch</b> (the window's figures) · one
              <code class="mono">playlists.list</code> for the titles and counts · one
              <code class="mono">playlistItems.list</code> page of 50 plus batched
              <code class="mono">videos.list</code> calls for the top eight, which is where
              <b>Median</b>, <b>Length</b>, <b>Sh / Lg</b> and <b>Growth</b> come from ·
              <b>Lifetime</b> and the rest of that half are the playlist's own videos, so a
              28-day window and a three-year playlist are never added together · growth is the
              median views of the newest third against the rest, <b>1.0×</b> flat and
              <b>—</b> when either side is too thin to compare.
            </template>
            <template v-else>Analytics dimension <code class="mono">playlist</code>.</template>
          </p>
        </section>

        <section class="dsh-card dsh-tblcard" aria-labelledby="dsh-cmt-head">
          <div class="hd">
            <h3 id="dsh-cmt-head">Comments with no reply</h3>
            <span class="n">
              {{ studio.loading || !commentsReadable ? '' : `${num(payload?.unreplied) ?? '—'} waiting` }}
            </span>
            <span class="spacer"></span>
            <span class="hd-when">{{ commentsReadable && oldestWait ? `oldest ${oldestWait} d` : '' }}</span>
          </div>
          <div class="dsh-tblscroll" tabindex="0" role="group" aria-labelledby="dsh-cmt-head">
            <table class="dsh-tbl">
              <thead>
                <tr>
                  <th scope="col">Comment</th>
                  <th scope="col">Video</th>
                  <th scope="col" class="num">Likes</th>
                  <th scope="col" class="upd">Waiting</th>
                </tr>
              </thead>
              <tbody>
                <!-- Loading wins over "cannot read": a first paint has no payload
                     yet, and painting the refusal while the request is in flight
                     would accuse a grant that is about to answer. -->
                <tr v-if="studio.loading">
                  <td><span class="dsh-skel" style="width: 88%; height: 12px"></span></td>
                  <td class="vd"><span class="dsh-skel" style="width: 70%; height: 9px"></span></td>
                  <td class="num"><span class="dsh-skel" style="width: 20px; height: 9px"></span></td>
                  <td class="upd"><span class="dsh-skel" style="width: 22px; height: 9px"></span></td>
                </tr>
                <tr v-else-if="!commentsReadable" class="emptyrow">
                  <td colspan="4">
                    <b>This grant cannot read comments either.</b>
                    <span><code class="mono">commentThreads.list</code> needs <code class="mono">youtube.force-ssl</code>,
                      which the account never granted. 0 waiting here would be a claim it cannot make.</span>
                    <button class="dsh-linkbtn" type="button" @click="emit('overview')">Re-consent with comments ↗</button>
                  </td>
                </tr>
                <tr v-else-if="!comments.length" class="emptyrow">
                  <td colspan="4">
                    <b>Nothing is waiting for a reply.</b>
                    <span>Every comment on this channel already has an answer from the owner.</span>
                    <a :href="`${studioUrl}/comments`" target="_blank" rel="noreferrer noopener">Read the comment inbox ↗</a>
                  </td>
                </tr>
                <template v-else>
                  <tr v-for="entry in comments" :key="entry.id">
                    <td>
                      <div class="dsh-cmt">
                        <span class="who">@{{ entry.author || 'unknown' }}</span>
                        <a :href="videoCommentsUrl(entry.videoId)" target="_blank" rel="noreferrer noopener" :title="`${entry.videoTitle} — this thread in Studio`">{{ entry.text }}</a>
                      </div>
                    </td>
                    <td class="vd" data-l="video">
                      <a :href="videoAnalyticsUrl(entry.videoId)" target="_blank" rel="noreferrer noopener" :title="`${entry.videoTitle} — analytics in Studio`">{{ entry.videoTitle }}</a>
                    </td>
                    <td class="num" data-l="likes">{{ num(entry.likes) ?? '—' }}</td>
                    <td class="upd" data-l="waiting">{{ entry.waitingDays === null ? '—' : `${entry.waitingDays} d` }}</td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
          <p class="dsh-foot">
            <template v-if="commentsReadable">
              <code class="mono">commentThreads.list</code> · <code class="mono">allThreadsRelatedToChannelId</code>
              · newest 100 threads, kept those with <b>0 replies</b> ·
              <b>{{ num(payload?.unreplied) ?? '—' }} kept</b>,
              {{ num(comments.length) }} shown ·
              <a :href="`${studioUrl}/comments`" target="_blank" rel="noreferrer noopener">reply in Studio ↗</a>
            </template>
            <template v-else>
              <code class="mono">commentThreads.list</code> not called:
              <code class="mono">youtube.force-ssl</code> is not in this grant ·
              <button class="dsh-linkbtn" type="button" @click="emit('overview')">Re-consent with comments ↗</button>
            </template>
          </p>
        </section>
      </div>

      <div class="dsh-rail">
        <section class="dsh-card" aria-labelledby="dsh-traffic-head">
          <div class="hd">
            <h3 id="dsh-traffic-head">Where the views came from</h3>
            <span class="n">{{ days }} days</span>
          </div>
          <ul v-if="traffic?.length" class="yt-bars">
            <li v-for="(row, index) in traffic" :key="row.name">
              <span class="nm" :title="row.name">{{ row.name }}</span>
              <span class="pc">{{ row.share }}%</span>
              <span class="bar"><i :data-dim="index === traffic.length - 1 ? '1' : '0'" :style="{ width: `${Math.max(2, row.share)}%` }"></i></span>
            </li>
          </ul>
          <p v-else-if="studio.loading" class="dsh-none">reading…</p>
          <!-- A share of zero views is not zero percent of nothing: there is no
               denominator, so the rail says so instead of printing `0%`. -->
          <p v-else class="dsh-none">
            {{ !payload ? 'Nothing has been read yet.' : scopes?.analytics === false ? 'No analytics scope, so traffic sources were not read.' : 'No views recorded in this window, so there is no share to report.' }}
          </p>
          <p class="dsh-foot">Dimension <code class="mono">insightTrafficSourceType</code>, share of views.
            Impressions and click-through rate are <b>not</b> in this report: the Analytics v2 API
            exposes no `impressions` metric, so this page does not claim one.</p>
        </section>

        <section class="dsh-card" aria-labelledby="dsh-read-head">
          <div class="hd">
            <h3 id="dsh-read-head">What this page read</h3>
            <span class="n">{{ calls.length ? `${calls.length} calls` : '—' }}</span>
          </div>
          <dl class="cxn-facts tight">
            <dt>calls</dt>
            <dd>{{ calls.length }} · {{ (totalMs / 1000).toFixed(1) }} s</dd>
            <dt>cache</dt>
            <dd>{{ ttlText ? `${ttlText}, Refresh forces` : 'Refresh forces' }}</dd>
            <dt>quota</dt>
            <dd>{{ num(quotaUnits) }} of 10,000 units</dd>
          </dl>
          <div
            class="dsh-meter"
            role="img"
            :aria-label="`Data API quota: ${quotaUnits} of 10,000 units used`"
          ><i :style="{ width: quotaWidth }"></i></div>
          <p class="dsh-foot">
            <span v-for="(name, index) in callSummary" :key="name">
              <code class="mono">{{ name }}</code>{{ index === callSummary.length - 1 ? '' : ' · ' }}
            </span>
            <template v-if="!callSummary.length">nothing read yet</template>.
            Analytics counts requests against its own daily budget; the Data API is
            the one metered at 10,000 units a day.
          </p>
          <!-- A call that failed is the one thing here a person can act on, so it
               is quoted rather than folded into a lower count. -->
          <p v-if="failed.length" class="dsh-foot">
            Refused: <code class="mono">{{ failed[0].call }}</code> —
            {{ failed[0].why || 'Google gave no reason' }}
          </p>
          <p v-if="pickedAccount" class="dsh-foot">
            Read as {{ pickedAccount.email }}.
          </p>
        </section>
      </div>
      </div>
      <!-- ── Audience: the model's reading of who is watching, from the videos and the
           comments already on this page. Not a measurement, so every sentence carries
           the harness that wrote it and the week it was written. ─────────────────── -->
      <div
        v-else-if="pane === 'audience'"
        id="dsh-pane-audience"
        role="tabpanel"
        aria-labelledby="dsh-tab-audience"
        class="dsh-main"
      >
        <section class="dsh-card" aria-labelledby="dsh-aud-head">
          <div class="hd">
            <h3 id="dsh-aud-head">Audience</h3>
            <span class="n">
              {{ readings.audience ? `${readings.audience.sources.videos} videos · ${readings.audience.sources.comments} comments` : '' }}
            </span>
            <span class="spacer"></span>
            <button
              class="btn btn-sm"
              type="button"
              :disabled="readingBusy !== '' || !payload"
              @click="runReading('audience')"
            >{{ readingBusy === 'audience' ? 'Writing…' : readings.audience ? 'Rewrite' : 'Generate' }}</button>
          </div>
          <p v-if="readingError.audience" class="dsh-none" data-tone="bad">{{ readingError.audience }}</p>
          <p v-else-if="readingBusy === 'audience'" class="dsh-none">Writing the audience profile with {{ agent?.name || 'the local agent' }}…</p>
          <p v-else-if="!readings.audience" class="dsh-none">
            No reading yet — Generate asks {{ agent?.name || 'the workspace agent' }} once, over the videos and
            comments above.
          </p>
          <template v-else>
            <p class="aud-sum">{{ readings.audience.reading.summary }}</p>
            <ul v-if="readings.audience.reading.segments.length" class="rd-rows">
              <li v-for="segment in readings.audience.reading.segments" :key="segment.name">
                <p class="rd-name">{{ segment.name }}</p>
                <p class="rd-why">{{ segment.why }}</p>
              </li>
            </ul>
            <p v-if="readings.audience.reading.wants.length" class="aud-wants">
              <span class="lbl">They ask for</span>
              <span v-for="want in readings.audience.reading.wants" :key="want" class="aud-want">{{ want }}</span>
            </p>
            <template v-if="readings.audience.reading.makeNext.length">
              <p class="rd-head">Make next</p>
              <ul class="rd-rows">
                <li v-for="idea in readings.audience.reading.makeNext" :key="idea.title">
                  <p class="rd-name">{{ idea.title }}</p>
                  <p class="rd-why">
                    {{ idea.angle }}
                    <a v-if="idea.videoId" :href="videoAnalyticsUrl(idea.videoId)" target="_blank" rel="noreferrer noopener">cites ↗</a>
                  </p>
                </li>
              </ul>
            </template>
          </template>
          <p class="dsh-foot">
            <template v-if="readings.audience">
              Written by <b>{{ readings.audience.agent }}</b>{{ readings.audience.model ? ` · ${readings.audience.model}` : '' }},
              {{ ago(new Date(readings.audience.at).toISOString()) }} ·
              <b>{{ readings.audience.sources.videos }}</b> videos and
              <b>{{ readings.audience.sources.comments }}</b> comments sent, window
              {{ readings.audience.sources.windowStart }} – {{ readings.audience.sources.windowEnd }} ·
              a reading, not a measurement: the numbers above are the report's.
            </template>
            <template v-else>
              One turn over the report this page already holds. Nothing is posted, and a
              profile nobody generated is not shown.
            </template>
          </p>
        </section>
      </div>

      <!-- ── Content Gap: what the channel is missing, earned by its own uploads. The
           sales side of One's tab is deliberately absent — this machine has no ledger. ── -->
      <div
        v-else-if="pane === 'content-gap'"
        id="dsh-pane-content-gap"
        role="tabpanel"
        aria-labelledby="dsh-tab-content-gap"
        class="dsh-main"
      >
        <section class="dsh-card" aria-labelledby="dsh-gap-head">
          <div class="hd">
            <h3 id="dsh-gap-head">Content Gap</h3>
            <span class="n">{{ readings['content-gap'] ? `${readings['content-gap'].reading.ideas.length} ideas` : '' }}</span>
            <span class="spacer"></span>
            <button
              class="btn btn-sm"
              type="button"
              :disabled="readingBusy !== '' || !payload"
              @click="runReading('content-gap')"
            >{{ readingBusy === 'content-gap' ? 'Writing…' : readings['content-gap'] ? 'Rewrite' : 'Analyse' }}</button>
          </div>
          <p v-if="readingError['content-gap']" class="dsh-none" data-tone="bad">{{ readingError['content-gap'] }}</p>
          <p v-else-if="readingBusy === 'content-gap'" class="dsh-none">Reading the videos and the comments…</p>
          <p v-else-if="!readings['content-gap']" class="dsh-none">
            No reading yet — Analyse reads this window's videos and the comments waiting on them.
          </p>
          <ul v-else class="rd-rows">
            <li v-for="idea in readings['content-gap'].reading.ideas" :key="idea.topic">
              <p class="rd-name">{{ idea.topic }}</p>
              <p class="rd-why">{{ idea.why }}</p>
              <p class="rd-step">First step — {{ idea.firstStep }}</p>
              <p v-if="idea.videoId" class="rd-cite">
                <a :href="videoAnalyticsUrl(idea.videoId)" target="_blank" rel="noreferrer noopener">{{ idea.videoTitle }} ↗</a>
              </p>
            </li>
          </ul>
          <p class="dsh-foot">
            <template v-if="readings['content-gap']">
              Written by <b>{{ readings['content-gap'].agent }}</b>{{ readings['content-gap'].model ? ` · ${readings['content-gap'].model}` : '' }},
              {{ ago(new Date(readings['content-gap'].at).toISOString()) }} · every idea cites a video that was
              in the prompt, or it was dropped before this list ·
              <b>no sales figures</b>: this connector has no ledger, so demand here is the
              channel's own, never a revenue.
            </template>
            <template v-else>
              One turn over the report this page already holds. Sales and products are not
              part of it: no ledger is connected to this workspace.
            </template>
          </p>
        </section>
      </div>

      <!-- ── Trendjacking: this workspace's own news feeds crossed with the channel's
           uploads. A trend the person is not already reading here cannot be cited. ────── -->
      <div
        v-else-if="pane === 'trendjacking'"
        id="dsh-pane-trendjacking"
        role="tabpanel"
        aria-labelledby="dsh-tab-trendjacking"
        class="dsh-main"
      >
        <section class="dsh-card" aria-labelledby="dsh-tj-head">
          <div class="hd">
            <h3 id="dsh-tj-head">Trendjacking</h3>
            <span class="n">{{ readings.trendjacking ? `${readings.trendjacking.sources.trends} trends · ${readings.trendjacking.reading.ideas.length} ideas` : '' }}</span>
            <span class="spacer"></span>
            <button
              class="btn btn-sm"
              type="button"
              :disabled="readingBusy !== '' || !payload"
              @click="runReading('trendjacking')"
            >{{ readingBusy === 'trendjacking' ? 'Writing…' : readings.trendjacking ? 'Rewrite' : 'Analyse' }}</button>
          </div>
          <p v-if="readingError.trendjacking" class="dsh-none" data-tone="bad">{{ readingError.trendjacking }}</p>
          <p v-else-if="readingBusy === 'trendjacking'" class="dsh-none">Reading this workspace's feeds…</p>
          <p v-else-if="!readings.trendjacking" class="dsh-none">
            No reading yet — Analyse crosses today's feed with the videos above.
          </p>
          <ul v-else class="rd-rows">
            <li v-for="idea in readings.trendjacking.reading.ideas" :key="idea.topic">
              <p class="rd-name">{{ idea.topic }}</p>
              <p class="rd-why">{{ idea.why }}</p>
              <p class="rd-step">First step — {{ idea.firstStep }}</p>
              <p class="rd-cite">
                <a v-if="idea.trendUrl" :href="idea.trendUrl" target="_blank" rel="noreferrer noopener">{{ idea.trend }} ↗</a>
                <span v-else>{{ idea.trend }}</span>
                <span class="who"> · {{ idea.source }}</span>
              </p>
            </li>
          </ul>
          <p class="dsh-foot">
            <template v-if="readings.trendjacking">
              Written by <b>{{ readings.trendjacking.agent }}</b>{{ readings.trendjacking.model ? ` · ${readings.trendjacking.model}` : '' }},
              {{ ago(new Date(readings.trendjacking.at).toISOString()) }} ·
              <b>{{ readings.trendjacking.sources.trends }}</b> headlines from this workspace's news feeds were
              sent, and every idea cites one of them · the feeds answer for today and are never
              sliced; the report beside them is the window above.
            </template>
            <template v-else>
              One turn over today's headlines and this window's videos. The headlines come from
              the feeds installed in this workspace — the same ones the News page shows.
            </template>
          </p>
        </section>
      </div>

      <div
        v-else
        id="dsh-pane-decay"
        role="tabpanel"
        aria-labelledby="dsh-tab-decay"
        class="dsh-main"
      >
        <section class="dsh-card dsh-tblcard" aria-labelledby="dsh-decay-head">
          <div class="hd">
            <h3 id="dsh-decay-head">Uploads in decay</h3>
            <span class="n">
              {{ studio.loading ? '—' : decay ? `${decayRows.length} of ${decayVisible} ${decayChoice} uploads in decay` : '—' }}
            </span>
            <span class="spacer"></span>
            <span class="hd-when">
              {{ !studio.loading && decay ? `${decayBands.dead} dead · ${decayBands.fading} fading · ${decayBands.slipping} slipping · ${decayHidden ?? '—'} hidden` : '' }}
            </span>
            <a v-if="uploadsUrl" class="btn btn-sm" :href="uploadsUrl" target="_blank" rel="noreferrer noopener">Content list ↗</a>
          </div>
          <!-- One's privacy chips, component state: a selection is a filter on the report
               already in hand, never a second read. -->
          <div class="dsh-chips dsh-chips-in" role="group" aria-label="Which privacy status to judge">
            <button
              v-for="entry in DECAY_PAGES"
              :key="entry.id"
              type="button"
              class="dsh-chip"
              :aria-pressed="decayPrivacy === entry.id"
              :title="entry.hint"
              @click="setDecayPrivacy(entry.id)"
            >{{ entry.label }}</button>
          </div>
          <div class="dsh-tblscroll" tabindex="0" role="group" aria-labelledby="dsh-decay-head">
            <table class="dsh-tbl">
              <thead>
                <tr>
                  <th scope="col">Video</th>
                  <th scope="col" class="num">Age</th>
                  <th scope="col" class="num">Lifetime</th>
                  <th scope="col" class="num">{{ decayWindowDays }} d</th>
                  <th scope="col" class="num">Was /day</th>
                  <th scope="col" class="num">Now /day</th>
                  <th scope="col" class="num">Decay</th>
                  <th scope="col" class="upd">Band</th>
                </tr>
              </thead>
              <tbody>
                <tr v-if="studio.loading" class="skrow">
                  <td>
                    <span class="dsh-skel" style="width: 76%; height: 9px"></span>
                    <span class="dsh-skel" style="width: 96%; height: 12px; margin-top: 7px"></span>
                  </td>
                  <td class="num"><span class="dsh-skel" style="width: 24px; height: 9px"></span></td>
                  <td class="num"><span class="dsh-skel" style="width: 40px; height: 9px"></span></td>
                  <td class="num"><span class="dsh-skel" style="width: 34px; height: 9px"></span></td>
                  <td class="num"><span class="dsh-skel" style="width: 32px; height: 9px"></span></td>
                  <td class="num"><span class="dsh-skel" style="width: 32px; height: 9px"></span></td>
                  <td class="num"><span class="dsh-skel" style="width: 30px; height: 9px"></span></td>
                  <td class="upd"><span class="dsh-skel" style="width: 38px; height: 9px"></span></td>
                </tr>
                <!-- Four different absences, four sentences: a grant that cannot read
                     Analytics has no window view count to divide, a read whose window query
                     failed has rows but no "now" half, a read with no privacy status can
                     select nothing, and a channel still earning at its own pace has an
                     empty set that is an answer rather than a failure. -->
                <tr v-else-if="scopes?.analytics === false" class="emptyrow">
                  <td colspan="8">
                    <b>Decay needs Analytics.</b>
                    <span>A pace is this window's views against the video's own lifetime
                      count, and the window half is a <code class="mono">reports.query</code>
                      that needs <code class="mono">yt-analytics.readonly</code>.</span>
                    <button class="dsh-linkbtn" type="button" @click="emit('overview')">Re-consent with analytics ↗</button>
                  </td>
                </tr>
                <tr v-else-if="!decay" class="emptyrow">
                  <td colspan="8">
                    <b>Nothing has been read yet.</b>
                  </td>
                </tr>
                <tr v-else-if="decayMissing.privacy" class="emptyrow">
                  <td colspan="8">
                    <b>No upload carries a privacy status.</b>
                    <span>This answer was read before each video's visibility was asked for, so
                      Public/Unlisted/Both cannot pick anything. Refresh to rebuild it.</span>
                  </td>
                </tr>
                <tr v-else-if="!decayRows.length && decayMissing.windowViews" class="emptyrow">
                  <td colspan="8">
                    <b>This window's views were not read.</b>
                    <span>A pace is the {{ decayWindowDays }} days' views against the video's own
                      lifetime count, and that query did not answer — so nothing can be called
                      decayed. Refresh to ask again.</span>
                  </td>
                </tr>
                <tr v-else-if="!decayRows.length" class="emptyrow">
                  <td colspan="8">
                    <b>No upload is in decay.</b>
                    <span>Every upload aged {{ decayFloor }} days or more is still earning at its
                      own pace — or there are none that old to judge.</span>
                    <a :href="studioUrl" target="_blank" rel="noreferrer noopener">Open Studio ↗</a>
                  </td>
                </tr>
                <template v-else>
                  <tr v-for="row in decayShown" :key="row.id">
                    <td>
                      <div class="dsh-pr">
                        <span class="repo">{{ row.id }} · <span class="who">{{ row.band }}</span></span>
                        <a class="yt-rowmain" :href="videoAnalyticsUrl(row.id)" target="_blank" rel="noreferrer noopener" :title="`${row.title} — opens YouTube Studio analytics`">
                          <img
                            class="yt-thumb"
                            :src="thumbUrl(row.id)"
                            :alt="`Thumbnail for ${row.title}`"
                            width="56"
                            height="32"
                            loading="lazy"
                            decoding="async"
                          />
                          <span>{{ row.title }}</span>
                        </a>
                        <span class="yt-rowlinks">
                          <a :href="videoEditUrl(row.id)" target="_blank" rel="noreferrer noopener" title="Edit this video in Studio">edit ↗</a>
                          <a :href="videoCommentsUrl(row.id)" target="_blank" rel="noreferrer noopener" title="This video's comments in Studio">comments ↗</a>
                        </span>
                      </div>
                    </td>
                    <td class="num" data-l="age">{{ row.ageDays === null ? '—' : `${Math.round(row.ageDays)} d` }}</td>
                    <td class="num" data-l="lifetime">{{ num(row.lifetimeViews) ?? '—' }}</td>
                    <td class="num" data-l="window">{{ num(row.windowViews) ?? '—' }}</td>
                    <td class="num" data-l="was">{{ perDay(row.wasPerDay) }}</td>
                    <td class="num" data-l="now">{{ perDay(row.nowPerDay) }}</td>
                    <td class="num" data-l="decay">{{ decayPercent(row.ratio) }}</td>
                  <td class="upd" data-l="band">
                    <span class="pl-badge" :title="`now ${perDay(row.nowPerDay)}/day against its own lifetime ${perDay(row.wasPerDay)}/day`">{{ row.band }}</span>
                    <a :href="videoEditUrl(row.id)" target="_blank" rel="noreferrer noopener" title="Change this video's visibility in Studio">visibility ↗</a>
                  </td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
          <nav v-if="decayRows.length > DECAY_PAGE_SIZE" class="dsh-pager" aria-label="Decay pages">
            <p>
              <span aria-live="polite">Page {{ decaySafePage + 1 }} of {{ decayPageCount }}</span>
              · {{ decaySafePage * DECAY_PAGE_SIZE + 1 }}–{{ Math.min(decayRows.length, (decaySafePage + 1) * DECAY_PAGE_SIZE) }}
              of {{ decayRows.length }}
            </p>
            <div>
              <button class="btn btn-sm" type="button" :disabled="decaySafePage === 0" @click="decayPage = decaySafePage - 1">Previous</button>
              <button class="btn btn-sm" type="button" :disabled="decaySafePage >= decayPageCount - 1" @click="decayPage = decaySafePage + 1">Next</button>
            </div>
          </nav>
          <p class="dsh-foot">
            Every upload aged <b>{{ decayFloor }} days</b> or more is judged, worst first — a younger
            upload has had no life to decay from, so it is never counted.
            <code class="mono">dead</code> is no views at all across <b>{{ decayWindowText }}</b> — this
            panel's own window, not the chip's —
            <code class="mono">fading</code> is now under <b>{{ decayFading }}%</b> of the video's own
            lifetime pace, <code class="mono">slipping</code> under <b>{{ decaySlipping }}%</b>.
            <b>Was</b> is lifetime views ÷ days since publication, <b>Now</b> is that window's views ÷
            the days it was exposed; both were read for the whole catalogue, not the ten rows above.
            This panel keeps its own window — the chips above slice the daily series and the KPI
            tiles, never this table ·
            <a :href="studioUrl" target="_blank" rel="noreferrer noopener">open in Studio ↗</a>
          </p>
        </section>


      </div>
    </template>
  </div>
</template>
