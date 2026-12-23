<script setup>
/**
 * Automations calendar — the key and mini-month in the shell's second-tier rail.
 *
 * The calendar grid in the page keeps the week/month toolbar and the firings;
 * this rail gives the destination the same full-height column Chat, Entities
 * and Artifacts use, and links each automation to its record page.
 */
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { hueStyle } from '@/lib/automationHue'
import { whenText } from '@/lib/schedule'
import { automations } from '@/stores/automations'

const route = useRoute()
const workspace = computed(() => String(route.params.workspace || ''))

const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]
const pad = (value) => String(value).padStart(2, '0')
const keyOf = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const monthKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}`
const parseDay = (value) => {
  const [y, m, d] = String(value).split('-').map(Number)
  return new Date(y, m - 1, d)
}
const dayAdd = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n)
const validDay = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false
  const [y, m, d] = String(value).split('-').map(Number)
  const date = new Date(y, m - 1, d)
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d
}
const validMonth = (value) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || ''))

const now = new Date()
const todayKey = keyOf(now)
const thisMonth = monthKey(now)

const view = computed(() => {
  const asked = String(route.query.view || '')
  if (asked === 'week' || asked === 'month') return asked
  return route.query.month && !route.query.week ? 'month' : 'week'
})
const week = computed(() => (validDay(route.query.week) ? String(route.query.week) : todayKey))
const monthAt = computed(() => {
  const asked = String(route.query.month || '')
  if (validMonth(asked)) return asked
  if (validDay(route.query.week)) return String(route.query.week).slice(0, 7)
  return thisMonth
})

const year = computed(() => Number(monthAt.value.slice(0, 4)))
const monthIndex = computed(() => Number(monthAt.value.slice(5, 7)) - 1)

const weekKeys = computed(() => {
  const anchor = parseDay(week.value)
  const start = dayAdd(anchor, -((anchor.getDay() + 6) % 7))
  return new Set(Array.from({ length: 7 }, (_, index) => keyOf(dayAdd(start, index))))
})

const mini = computed(() => {
  const first = new Date(year.value, monthIndex.value, 1)
  const lead = (first.getDay() + 6) % 7
  const start = new Date(year.value, monthIndex.value, 1 - lead)
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index)
    const key = keyOf(date)
    return {
      key,
      day: date.getDate(),
      outside: date.getMonth() !== monthIndex.value,
      today: key === todayKey,
      inWeek: view.value === 'week' && weekKeys.value.has(key),
    }
  })
})

const railRows = computed(() =>
  automations.items.map((record) => {
    const cadence = whenText(record.trigger)
    const words = [cadence.when, cadence.time].filter(Boolean).join(' ')
    let state = ''
    if (record.blocked) state = '· blocked'
    else if (record.status === 'paused') state = '· paused'
    else if (record.status === 'archived') state = '· archived'
    return { record, cadence: words, state, style: hueStyle(record) }
  }),
)

const linkTo = (record) => ({
  name: 'automation',
  params: { workspace: workspace.value, id: record.id },
})
</script>

<template>
  <div class="calrail-body">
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
  </div>
</template>
