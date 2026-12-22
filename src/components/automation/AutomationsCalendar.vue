<script setup>
/**
 * The automations calendar (ENTITY-119) — one box, two ranges, one rail.
 *
 * The week is a time grid: 06:00–20:00 at 46 px an hour, with the night before
 * and after collapsed to one 24 px line each so no empty hour sits inside the
 * box. A firing is a 42 px card at its clock time, wearing its automation's hue
 * and the state as a word. Month is the same records on a seven-column grid with
 * five firings a day and the day's total on its number row.
 *
 * Paused and archived automations stay in the rail and off the grid: a month (or
 * week) of a thing that will not fire is a period of nothing.
 */
import { computed } from 'vue'
import { clockOf, whenText } from '@/lib/schedule'
import { hueStyle } from '@/lib/automationHue'
import { draftWord } from '@/lib/outbox'
import { AUTO_RAIL_MAX, AUTO_RAIL_MIN, useAutomationsRail } from '@/composables/useAutomationsRail'

const props = defineProps({
  automations: { type: Array, default: () => [] },
  view: { type: String, default: 'week' },
  week: { type: String, required: true },
  month: { type: String, required: true },
  entries: { type: Array, default: () => [] },
  workspace: { type: String, default: '' },
  now: { type: Date, default: () => new Date() },
  /* What every Post to Threads automation posted or is waiting to post
     (ENTITY-107): the month reads as a posting plan, not only a firing list. */
  posts: { type: Array, default: () => [] },
})
defineEmits(['step', 'view'])

const {
  width: railWidth,
  resizing: railResizing,
  startResize,
  nudgeResize,
  resetWidth,
} = useAutomationsRail()

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]
const pad = (value) => String(value).padStart(2, '0')
const keyOf = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const parseDay = (value) => {
  const [y, m, d] = String(value).split('-').map(Number)
  return new Date(y, m - 1, d)
}
const dayAdd = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n)

/* ── the range being drawn ─────────────────────────────────────────── */
const year = computed(() => Number(props.month.slice(0, 4)))
const monthIndex = computed(() => Number(props.month.slice(5, 7)) - 1)

const weekStart = computed(() => {
  const anchor = parseDay(props.week)
  return dayAdd(anchor, -((anchor.getDay() + 6) % 7))
})

const weekDays = computed(() =>
  Array.from({ length: 7 }, (_, index) => {
    const date = dayAdd(weekStart.value, index)
    return { date, key: keyOf(date), day: date.getDate(), dow: WEEK[index], today: keyOf(date) === keyOf(props.now) }
  }),
)

const title = computed(() => {
  if (props.view === 'month') return `${MONTHS_LONG[monthIndex.value]} ${year.value}`
  const a = weekDays.value[0].date
  const b = weekDays.value[6].date
  if (a.getMonth() === b.getMonth()) {
    return `${a.getDate()} – ${b.getDate()} ${MONTHS_LONG[a.getMonth()]} ${a.getFullYear()}`
  }
  return `${a.getDate()} ${MONTHS_LONG[a.getMonth()]} – ${b.getDate()} ${MONTHS_LONG[b.getMonth()]} ${b.getFullYear()}`
})

const stepLabel = computed(() => (props.view === 'month' ? 'month' : 'week'))

/* ── the mini-month: the anchor month, always ──────────────────────── */
const mini = computed(() => {
  const first = new Date(year.value, monthIndex.value, 1)
  const lead = (first.getDay() + 6) % 7
  const start = new Date(year.value, monthIndex.value, 1 - lead)
  const weekKeys = new Set(weekDays.value.map((day) => day.key))
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index)
    const key = keyOf(date)
    return {
      key,
      day: date.getDate(),
      outside: date.getMonth() !== monthIndex.value,
      today: key === keyOf(props.now),
      inWeek: props.view === 'week' && weekKeys.has(key),
    }
  })
})

/* ── month cells ───────────────────────────────────────────────────── */
const cells = computed(() => {
  const first = new Date(year.value, monthIndex.value, 1)
  const lead = (first.getDay() + 6) % 7
  const start = new Date(year.value, monthIndex.value, 1 - lead)
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index)
    const key = keyOf(date)
    return {
      key,
      date,
      day: date.getDate(),
      outside: date.getMonth() !== monthIndex.value,
      today: key === keyOf(props.now),
    }
  })
})

/* ── entries on the grid ───────────────────────────────────────────── */
const byDay = computed(() => {
  const map = new Map()
  for (const entry of props.entries) {
    const key = keyOf(new Date(entry.when))
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(entry)
  }
  for (const list of map.values()) list.sort((a, b) => new Date(a.when) - new Date(b.when))
  return map
})

const entriesOf = (day) => byDay.value.get(day.key) || []

/** One posting-plan entry per Outbox draft, on the day it went out or was run. */
const postsByDay = computed(() => {
  const map = new Map()
  for (const entry of props.posts) {
    const stamp =
      entry.state === 'published'
        ? entry.parts?.find((part) => part.postedAt)?.postedAt || entry.publishedAt
        : ''
    const when = new Date(stamp || entry.runStartedAt || entry.createdAt)
    if (!Number.isFinite(when.getTime())) continue
    const key = keyOf(when)
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(entry)
  }
  for (const list of map.values()) {
    list.sort((a, b) =>
      String(a.parts?.[0]?.postedAt || a.runStartedAt || a.createdAt).localeCompare(
        String(b.parts?.[0]?.postedAt || b.runStartedAt || b.createdAt),
      ),
    )
  }
  return map
})
const postsOf = (cell) => postsByDay.value.get(cell.key) || []
const postText = (entry) => {
  const first = entry.parts?.[0]?.text || ''
  const many = entry.parts?.length > 1 ? ` +${entry.parts.length - 1}` : ''
  return `${first}${many}`
}
const postTitle = (entry) => `${draftWord(entry)} — ${entry.parts?.map((part) => part.text).join('\n\n') || ''}`

const linkTo = (record) => ({ name: 'automation', params: { workspace: props.workspace, id: record.id } })

/** The state as a word, plus the visual key the card wears. */
function stateOf(entry) {
  const record = entry.record
  const clock = clockOf(entry.when)
  if (record.blocked) return { key: 'blocked', word: `Blocked · ${clock}` }
  if (entry.kind === 'delivery') {
    const code = Number(entry.status)
    if (!Number.isFinite(code) || code <= 0 || code >= 400) {
      return { key: 'failed', word: `${code > 0 ? code : 'Error'} · ${clock}` }
    }
    return { key: 'fired', word: `${code} · ${clock}` }
  }
  if (new Date(entry.when).getTime() < new Date(props.now).getTime()) {
    const last = record.lastRun
    if (last?.at && last.ok === false) {
      const diff = new Date(last.at).getTime() - new Date(entry.when).getTime()
      if (diff >= -60_000 && diff < 6 * 3_600_000) return { key: 'failed', word: `Failed · ${clock}` }
    }
    return { key: 'fired', word: `Fired · ${clock}` }
  }
  return { key: 'upcoming', word: `Upcoming · ${clock}` }
}

const minutesOf = (entry) => {
  const at = new Date(entry.when)
  return at.getHours() * 60 + at.getMinutes()
}
const isNight = (entry) => minutesOf(entry) < 360 || minutesOf(entry) >= 1200
const cardStyle = (entry) => ({
  ...hueStyle(entry.record),
  top: `${(((minutesOf(entry) - 360) / 60) * 46).toFixed(2)}px`,
})
const entryKey = (entry) => `${entry.record.id}-${new Date(entry.when).toISOString()}-${entry.kind || 'run'}`

/* ── the rail: one row per automation, hue + cadence + state ───────── */
const railRows = computed(() =>
  props.automations.map((record) => {
    const cadence = whenText(record.trigger)
    const words = [cadence.when, cadence.time].filter(Boolean).join(' ')
    let state = ''
    if (record.blocked) state = '· blocked'
    else if (record.status === 'paused') state = '· paused'
    else if (record.status === 'archived') state = '· archived'
    return { record, cadence: words, state, style: hueStyle(record) }
  }),
)

const hourLabels = Array.from({ length: 14 }, (_, index) => {
  const hour = index + 6
  return { hour, label: `${pad(hour)}:00`, top: `${index * 46}px` }
})
</script>

<template>
  <div class="calbox">
    <div class="calbar2">
      <div class="calnav2">
        <button type="button" :aria-label="`Previous ${stepLabel}`" @click="$emit('step', -1)">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M10 3.4L5.4 8l4.6 4.6" />
          </svg>
        </button>
        <button type="button" :aria-label="`Next ${stepLabel}`" @click="$emit('step', 1)">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M6 3.4L10.6 8 6 12.6" />
          </svg>
        </button>
      </div>
      <span class="cal-title">{{ title }}</span>
      <div class="calrange" role="group" aria-label="Calendar range">
        <button type="button" :aria-pressed="view === 'week' ? 'true' : 'false'" @click="$emit('view', 'week')">Week</button>
        <button type="button" :aria-pressed="view === 'month' ? 'true' : 'false'" @click="$emit('view', 'month')">Month</button>
      </div>
    </div>

    <div class="calbody">
      <aside class="calrail" aria-label="Calendar key">
        <div class="minimonth" aria-hidden="true">
          <div class="mini-h">{{ MONTHS_LONG[monthIndex] }} {{ year }}</div>
          <div class="mini-grid">
            <span v-for="day in ['M', 'T', 'W', 'T', 'F', 'S', 'S']" :key="day" class="mini-dow">{{ day }}</span>
            <span
              v-for="cell in mini"
              :key="cell.key"
              class="mini-day"
              :class="{ 'is-out': cell.outside, 'is-today': cell.today, 'is-week': cell.inWeek }"
            >{{ cell.day }}</span>
          </div>
        </div>

        <div class="calrail-rows">
          <router-link
            v-for="row in railRows"
            :key="row.record.id"
            class="calrow"
            :class="{ 'is-off': row.record.status !== 'active' && !row.record.blocked }"
            :style="row.style"
            :to="linkTo(row.record)"
            :title="row.record.name"
          >
            <span class="calrow-n">{{ row.record.name }}</span>
            <span class="calrow-c">{{ row.cadence }}</span>
            <span v-if="row.state" class="calrow-s">{{ row.state }}</span>
          </router-link>
          <p v-if="!railRows.length" class="calrail-empty">No automations yet.</p>
        </div>
      </aside>
      <button
        class="auto-rail-resize"
        type="button"
        role="separator"
        aria-orientation="vertical"
        :aria-label="`Resize the calendar sidebar, ${railWidth} pixels`"
        :aria-valuemin="AUTO_RAIL_MIN"
        :aria-valuemax="AUTO_RAIL_MAX"
        :aria-valuenow="railWidth"
        :data-resizing="railResizing ? '1' : '0'"
        title="Drag to resize the sidebar · double-click to reset"
        @pointerdown="startResize"
        @keydown="nudgeResize"
        @dblclick="resetWidth"
      ></button>

      <div class="calmain">
        <div v-if="!automations.length" class="cal-empty">
          <p class="cal-empty-b">No automations yet.</p>
          <p class="cal-empty-p">Create one in the Automations list and its firings appear on this calendar.</p>
          <router-link class="btn btn-sm" :to="{ name: 'automations', params: { workspace } }">Go to Automations</router-link>
        </div>

        <template v-else-if="view === 'week'">
          <div class="wgrid" role="table" :aria-label="`${title} — scheduled runs`">
            <div class="wcorner" role="columnheader"></div>
            <div
              v-for="day in weekDays"
              :key="day.key"
              class="wheadcell"
              :class="{ 'is-today': day.today }"
              role="columnheader"
            >
              <span class="wdow">{{ day.dow }}</span>
              <b class="wnum">{{ day.day }}</b>
            </div>

            <div class="wtime-night" aria-hidden="true">00–06</div>
            <div v-for="day in weekDays" :key="`${day.key}-nt`" class="wnight-cell" :class="{ 'is-today': day.today }">
              <router-link
                v-for="entry in entriesOf(day).filter((e) => isNight(e) && minutesOf(e) < 360)"
                :key="entryKey(entry)"
                class="wcard is-night"
                :class="`is-${stateOf(entry).key}`"
                :style="hueStyle(entry.record)"
                :to="linkTo(entry.record)"
                :title="`${stateOf(entry).word} — ${entry.record.name}`"
              >
                <span class="wc-n">{{ entry.record.name }}</span>
                <span class="wc-s">{{ stateOf(entry).word }}</span>
              </router-link>
              <span
                v-if="entriesOf(day).filter((e) => isNight(e) && minutesOf(e) < 360).length > 1"
                class="wnight-more"
              >+{{ entriesOf(day).filter((e) => isNight(e) && minutesOf(e) < 360).length - 1 }}</span>
            </div>

            <div class="wtime-hours" aria-hidden="true">
              <span v-for="h in hourLabels" :key="h.hour" class="wtime-label" :style="{ top: h.top }">{{ h.label }}</span>
            </div>
            <div
              v-for="day in weekDays"
              :key="`${day.key}-hrs`"
              class="wcol"
              :class="{ 'is-today': day.today }"
              role="cell"
            >
              <div v-for="n in 14" :key="n" class="whour-line"></div>
              <router-link
                v-for="entry in entriesOf(day).filter((e) => !isNight(e))"
                :key="entryKey(entry)"
                class="wcard"
                :class="`is-${stateOf(entry).key}`"
                :style="cardStyle(entry)"
                :to="linkTo(entry.record)"
                :title="`${stateOf(entry).word} — ${entry.record.name}`"
              >
                <span class="wc-n">{{ entry.record.name }}</span>
                <span class="wc-s">{{ stateOf(entry).word }}</span>
              </router-link>
              <p v-if="day.key === weekDays[0].key && entries.length === 0" class="whours-empty">
                Nothing fires this week.
              </p>
            </div>

            <div class="wtime-night" aria-hidden="true">20–24</div>
            <div v-for="day in weekDays" :key="`${day.key}-nb`" class="wnight-cell" :class="{ 'is-today': day.today }">
              <router-link
                v-for="entry in entriesOf(day).filter((e) => isNight(e) && minutesOf(e) >= 1200)"
                :key="entryKey(entry)"
                class="wcard is-night"
                :class="`is-${stateOf(entry).key}`"
                :style="hueStyle(entry.record)"
                :to="linkTo(entry.record)"
                :title="`${stateOf(entry).word} — ${entry.record.name}`"
              >
                <span class="wc-n">{{ entry.record.name }}</span>
                <span class="wc-s">{{ stateOf(entry).word }}</span>
              </router-link>
              <span
                v-if="entriesOf(day).filter((e) => isNight(e) && minutesOf(e) >= 1200).length > 1"
                class="wnight-more"
              >+{{ entriesOf(day).filter((e) => isNight(e) && minutesOf(e) >= 1200).length - 1 }}</span>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="mgrid" role="table" :aria-label="`${title} — scheduled runs`">
            <div class="mhead" role="row">
              <span v-for="day in WEEK" :key="day" role="columnheader">{{ day }}</span>
            </div>
            <div class="mbody" role="rowgroup">
              <div
                v-for="cell in cells"
                :key="cell.key"
                class="mday"
                :class="{ 'is-out': cell.outside, 'is-today': cell.today }"
                role="cell"
              >
                <div class="mnum">
                  <b>{{ cell.day }}</b>
                  <span v-if="entriesOf(cell).length" class="mtotal">{{ entriesOf(cell).length }}</span>
                </div>
                <router-link
                  v-for="entry in entriesOf(cell).slice(0, 5)"
                  :key="entryKey(entry)"
                  class="mfire"
                  :class="`is-${stateOf(entry).key}`"
                  :style="hueStyle(entry.record)"
                  :to="linkTo(entry.record)"
                  :title="`${stateOf(entry).word} — ${entry.record.name}`"
                >
                  <span class="mf-n">{{ ['blocked', 'failed'].includes(stateOf(entry).key) ? stateOf(entry).word : `${clockOf(entry.when)} ${entry.record.name}` }}</span>
                </router-link>
                <span
                  v-if="entriesOf(cell).length > 5"
                  class="mmore"
                  :title="entriesOf(cell).slice(5).map((entry) => entry.record.name).join(', ')"
                >+{{ entriesOf(cell).length - 5 }}</span>
                <router-link
                  v-for="entry in postsOf(cell).slice(0, 2)"
                  :key="entry.id"
                  class="cpost"
                  :class="`is-${entry.state}`"
                  :to="{ name: 'automation', params: { workspace: props.workspace, id: entry.automation } }"
                  :title="postTitle(entry)"
                >
                  <span class="cpw">{{ draftWord(entry) }}</span>
                  <span class="cn">{{ postText(entry) }}</span>
                </router-link>
                <span
                  v-if="postsOf(cell).length > 2"
                  class="mmore"
                  :title="postsOf(cell).slice(2).map(postText).join(' · ')"
                >+{{ postsOf(cell).length - 2 }} more posts</span>
              </div>
            </div>
          </div>
          <p v-if="entries.length === 0" class="month-empty">
            Nothing fires in {{ title }}. A paused automation keeps its trigger and reappears here the moment it is resumed.
          </p>
        </template>
      </div>
    </div>
  </div>
</template>
