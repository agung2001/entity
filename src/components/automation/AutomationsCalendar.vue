<script setup>
/**
 * The calendar's range surface: one week time grid (06:00–20:00 at 46 px/hour,
 * the night collapsed to 24 px lines) and the month as the second range on the
 * same colour key. Paused and archived automations are absent from the grid;
 * blocked ones are dashed red and say `Blocked · <clock>`.
 */
import { computed } from 'vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import { clockOf, runsBetween } from '@/lib/schedule'

const props = defineProps({
  automations: { type: Array, default: () => [] },
  workspace: { type: String, default: '' },
  now: { type: Date, default: () => new Date() },
  range: { type: String, default: 'week' },
  weekStart: { type: String, required: true },
  month: { type: String, default: '' },
  colors: { type: Object, default: () => ({}) },
})

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const HOURS = Array.from({ length: 15 }, (_, index) => index + 6)
const START_HOUR = 6
const END_HOUR = 20
const HOUR_PX = 46
const NIGHT_PX = 24
const pad = (value) => String(value).padStart(2, '0')
const keyOf = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const parseDate = (value) => {
  const [year, month, day] = String(value || '').split('-').map(Number)
  return new Date(year, (month || 1) - 1, day || 1)
}
const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())

const weekFrom = computed(() => startOfDay(parseDate(props.weekStart)))
const weekTo = computed(() => addDays(weekFrom.value, 7))
const todayKey = computed(() => keyOf(props.now))

const weekDays = computed(() =>
  Array.from({ length: 7 }, (_, index) => {
    const date = addDays(weekFrom.value, index)
    return {
      key: keyOf(date),
      date,
      dow: WEEK[index],
      day: date.getDate(),
      today: keyOf(date) === todayKey.value,
    }
  }),
)

function collect(from, to) {
  const map = new Map()
  for (const record of props.automations) {
    /* paused and archived are in the list, not the grid */
    if (record.status !== 'active' && !record.blocked) continue
    if (record.trigger?.kind === 'webhook') {
      for (const delivery of record.deliveries || []) {
        const when = new Date(delivery.at)
        if (!(when >= from && when < to)) continue
        push(map, keyOf(when), { record, when })
      }
      continue
    }
    for (const when of runsBetween(record.trigger, from, to)) push(map, keyOf(when), { record, when })
  }
  for (const list of map.values()) list.sort((a, b) => a.when - b.when)
  return map
}

function push(map, key, entry) {
  if (!map.has(key)) map.set(key, [])
  map.get(key).push(entry)
}

const byDay = computed(() =>
  props.range === 'week' ? collect(weekFrom.value, weekTo.value) : collect(monthFrom.value, monthTo.value),
)

function topOf(when) {
  const minutes = when.getHours() * 60 + when.getMinutes()
  const dayStart = START_HOUR * 60
  const dayEnd = END_HOUR * 60
  if (minutes < dayStart) return 0
  const maxTop = ((dayEnd - dayStart) / 60) * HOUR_PX - 42
  if (minutes > dayEnd) return maxTop
  return Math.max(0, Math.min(maxTop, ((minutes - dayStart) / 60) * HOUR_PX))
}

function laneLayout(entries) {
  const lanesEnd = []
  for (const entry of entries) {
    entry.top = topOf(entry.when)
    let lane = lanesEnd.findIndex((end) => end <= entry.top)
    if (lane < 0) {
      lane = lanesEnd.length
      lanesEnd.push(0)
    }
    lanesEnd[lane] = entry.top + 42
    entry.lane = lane
  }
  const lanes = Math.max(1, lanesEnd.length)
  for (const entry of entries) entry.lanes = lanes
  return entries
}

const entriesOf = (key) => laneLayout(byDay.value.get(key) || [])

const cardStyle = (entry) => ({
  top: `${entry.top}px`,
  left: `calc(${entry.lane} * (100% / ${entry.lanes}) + 4px)`,
  width: `calc(100% / ${entry.lanes} - 8px)`,
  '--cal-color': props.colors[entry.record.id] || 'var(--accent)',
})

const linkTo = (record) => ({ name: 'automation', params: { workspace: props.workspace, id: record.id } })

/* ── the month range ──────────────────────────────────────────────────── */
const monthYear = computed(() => Number((props.month || '').slice(0, 4)) || props.now.getFullYear())
const monthIndex = computed(() => (Number((props.month || '').slice(5, 7)) || props.now.getMonth() + 1) - 1)
const monthFrom = computed(() => new Date(monthYear.value, monthIndex.value, 1))
const monthTo = computed(() => new Date(monthYear.value, monthIndex.value + 1, 1))
const monthTitle = computed(() =>
  new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(monthFrom.value),
)
const monthCells = computed(() => {
  const first = monthFrom.value
  const lead = (first.getDay() + 6) % 7
  const start = addDays(first, -lead)
  return Array.from({ length: 42 }, (_, index) => {
    const date = addDays(start, index)
    return {
      key: keyOf(date),
      date,
      day: date.getDate(),
      outside: date.getMonth() !== monthIndex.value,
      today: keyOf(date) === todayKey.value,
    }
  })
})
const eventsOf = (cell) => byDay.value.get(cell.key) || []
const toneClass = (entry) => (entry.record.blocked ? 'is-blocked' : '')
</script>

<template>
  <div v-if="range === 'week'" class="cal-time" role="table" aria-label="Week schedule">
    <div class="cal-dayhead cal-gutter-head" role="columnheader"></div>
    <div
      v-for="day in weekDays"
      :key="day.key"
      class="cal-dayhead"
      :class="{ 'is-today': day.today }"
      role="columnheader"
    >
      <span class="cal-dow">{{ day.dow }}</span>
      <span class="cal-date">{{ day.day }}</span>
    </div>

    <div class="cal-week-body" role="rowgroup">
      <div class="cal-times" aria-hidden="true">
        <span class="cal-night-lab cal-night-top">night</span>
        <span
          v-for="hour in HOURS"
          :key="hour"
          class="cal-hour-lab"
          :data-hour="hour"
          :style="{ top: `${NIGHT_PX + ((hour - START_HOUR) / 1) * HOUR_PX}px` }"
        >
          {{ pad(hour) }}:00
        </span>
        <span class="cal-night-lab cal-night-bottom">night</span>
      </div>

      <div
        v-for="day in weekDays"
        :key="day.key"
        class="cal-daycol"
        :class="{ 'is-today': day.today }"
        role="cell"
        :aria-label="`${day.dow} ${day.day}`"
      >
        <div class="cal-nightband" aria-hidden="true"></div>
        <div class="cal-dayfield">
          <div
            v-for="hour in HOURS"
            :key="hour"
            class="cal-line"
            :data-hour="hour"
            :style="{ top: `${((hour - START_HOUR) / 1) * HOUR_PX}px` }"
            aria-hidden="true"
          ></div>
          <router-link
            v-for="entry in entriesOf(day.key)"
            :key="`${entry.record.id}-${entry.when.toISOString()}`"
            class="cal-card"
            :class="{ 'is-blocked': entry.record.blocked }"
            :style="cardStyle(entry)"
            :to="linkTo(entry.record)"
            :title="`${clockOf(entry.when)} — ${entry.record.name}`"
          >
            <AutomationIcon :icon="entry.record.icon" xs />
            <span class="cal-card-b">
              <b>{{ entry.record.name }}</b>
              <span class="cal-card-time">
                {{ entry.record.blocked ? `Blocked · ${clockOf(entry.when)}` : clockOf(entry.when) }}
              </span>
            </span>
          </router-link>
        </div>
        <div class="cal-nightband" aria-hidden="true"></div>
      </div>
    </div>
  </div>

  <div v-else class="cal-month" role="table" :aria-label="`${monthTitle} — scheduled runs`">
    <div class="cal-month-head" role="row">
      <span class="cal-gutter-head" aria-hidden="true"></span>
      <span v-for="day in WEEK" :key="day" role="columnheader">{{ day }}</span>
    </div>
    <div class="cal-month-grid" role="rowgroup">
      <div
        v-for="cell in monthCells"
        :key="cell.key"
        class="cal-daycell"
        :class="{ 'is-out': cell.outside, 'is-today': cell.today }"
        role="cell"
      >
        <span class="cal-date">{{ cell.day }}</span>
        <router-link
          v-for="entry in eventsOf(cell).slice(0, 3)"
          :key="`${entry.record.id}-${entry.when.toISOString()}`"
          class="cal-chip"
          :class="toneClass(entry)"
          :style="{ '--cal-color': colors[entry.record.id] || 'var(--accent)' }"
          :to="linkTo(entry.record)"
          :title="`${clockOf(entry.when)} — ${entry.record.name}`"
        >
          <span class="cal-chip-time">{{ entry.record.blocked ? `Blocked · ${clockOf(entry.when)}` : clockOf(entry.when) }}</span>
          <span class="cal-chip-nm">{{ entry.record.name }}</span>
        </router-link>
        <span v-if="eventsOf(cell).length > 3" class="cal-more">+{{ eventsOf(cell).length - 3 }} more</span>
      </div>
    </div>
  </div>
</template>
