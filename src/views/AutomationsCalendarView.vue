<script setup>
/**
 * The calendar page (ENTITY-129): the calendar *is* the page — flush under the
 * tab bar and to the content edges, one toolbar (`‹ › · range · Week | Month`)
 * and a 236 px rail holding the mini-month and the automation colour key.
 *
 * The range lives in the address (`?range=week|month`), the week's Monday in
 * `?week=YYYY-MM-DD`, and the month in `?month=YYYY-MM`; an unvalidated value
 * falls back to today rather than being sent anywhere.
 */
import { computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AutomationsCalendar from '@/components/automation/AutomationsCalendar.vue'
import AutomationsSubnav from '@/components/automation/AutomationsSubnav.vue'
import { monthLabel, runsBetween, whenText } from '@/lib/schedule'
import { automations, loadAutomations } from '@/stores/automations'
import { loadFleet } from '@/stores/fleet'

const route = useRoute()
const router = useRouter()
const workspace = computed(() => String(route.params.workspace || ''))
const now = new Date()

const pad = (value) => String(value).padStart(2, '0')
const keyOf = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const parseDate = (value) => {
  const [year, month, day] = String(value || '').split('-').map(Number)
  return new Date(year, (month || 1) - 1, day || 1)
}
const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
const mondayOf = (date) => addDays(date, -((date.getDay() + 6) % 7))

const range = computed(() => (String(route.query.range || '') === 'month' ? 'month' : 'week'))

const validDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return null
  const [year, month, day] = String(value).split('-').map(Number)
  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return date
}

const weekStart = computed(() => {
  const date = validDate(route.query.week) || now
  return keyOf(mondayOf(date))
})

const month = computed(() => {
  const asked = String(route.query.month || '')
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(asked)) return asked
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
})

const monthStart = computed(() => parseDate(`${month.value}-01`))

const title = computed(() => {
  if (range.value === 'month') {
    return monthLabel(monthStart.value.getFullYear(), monthStart.value.getMonth())
  }
  const from = parseDate(weekStart.value)
  const to = addDays(from, 6)
  const sameMonth = from.getMonth() === to.getMonth() && from.getFullYear() === to.getFullYear()
  const sameYear = from.getFullYear() === to.getFullYear()
  const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
  const dayMonthYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  if (sameMonth) {
    return `${from.getDate()} – ${dayMonthYear.format(to)}`
  }
  if (sameYear) {
    return `${dayMonth.format(from)} – ${dayMonthYear.format(to)}`
  }
  return `${dayMonthYear.format(from)} – ${dayMonthYear.format(to)}`
})

function setQuery(next) {
  router.replace({ name: 'automations-calendar', params: { workspace: workspace.value }, query: { ...route.query, ...next } })
}

function setRange(next) {
  if (next === range.value) return
  const patch = { range: next }
  if (next === 'month') patch.month = month.value
  else patch.week = weekStart.value
  setQuery(patch)
}

function step(direction) {
  if (range.value === 'month') {
    const next = new Date(monthStart.value.getFullYear(), monthStart.value.getMonth() + direction, 1)
    setQuery({ range: 'month', month: `${next.getFullYear()}-${pad(next.getMonth() + 1)}` })
    return
  }
  const next = addDays(parseDate(weekStart.value), direction * 7)
  setQuery({ range: 'week', week: keyOf(next) })
}

function goDay(date) {
  setQuery({ range: 'week', week: keyOf(mondayOf(date)) })
}

/* ── the rail's colour key and manifest ─────────────────────────────────── */
const PALETTE = [
  'var(--accent)',
  'var(--ok)',
  'var(--late)',
  'var(--accent-ink)',
  'var(--ink-2)',
  'var(--muted)',
  'color-mix(in oklab, var(--accent) 55%, var(--danger))',
]
const colors = computed(() => {
  const map = {}
  automations.items.forEach((row, index) => {
    map[row.id] = row.blocked ? 'var(--danger)' : PALETTE[index % PALETTE.length]
  })
  return map
})

const manifest = computed(() =>
  automations.items.map((row) => {
    const line = whenText(row.trigger)
    return {
      id: row.id,
      name: row.name,
      cadence: [line.when, line.time].filter(Boolean).join(' · '),
      state: row.blocked ? 'Blocked' : row.status === 'paused' ? 'Paused' : row.status === 'archived' ? 'Archived' : '',
      paused: row.status === 'paused',
      blocked: Boolean(row.blocked),
      color: colors.value[row.id] || 'var(--accent)',
    }
  }),
)

/* ── the mini-month in the rail ─────────────────────────────────────────── */
const miniMonth = computed(() => {
  const base =
    range.value === 'month'
      ? monthStart.value
      : new Date(parseDate(weekStart.value).getFullYear(), parseDate(weekStart.value).getMonth(), 1)
  const year = base.getFullYear()
  const index = base.getMonth()
  const first = new Date(year, index, 1)
  const lead = (first.getDay() + 6) % 7
  const start = addDays(first, -lead)
  const weekKeys = new Set(Array.from({ length: 7 }, (_, i) => keyOf(addDays(parseDate(weekStart.value), i))))
  return {
    title: monthLabel(year, index),
    days: Array.from({ length: 42 }, (_, i) => {
      const date = addDays(start, i)
      const key = keyOf(date)
      return {
        key,
        date,
        day: date.getDate(),
        outside: date.getMonth() !== index,
        today: key === keyOf(now),
        inWeek: range.value === 'week' && weekKeys.has(key),
      }
    }),
  }
})

const WEEK_SHORT = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

onMounted(() => {
  loadFleet().catch(() => {})
  if (!automations.loaded || automations.workspace !== workspace.value) loadAutomations(workspace.value)
})
</script>

<template>
  <div class="view detail-view automations-calendar-view" :data-range="range">
    <AutomationsSubnav />

    <div class="cal-shell automations-page automations-band">
      <div class="maus-toolbar">
        <div class="maus-nav">
          <button type="button" aria-label="Previous range" @click="step(-1)">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <path d="M10 3.4L5.4 8l4.6 4.6" />
            </svg>
          </button>
          <button type="button" aria-label="Next range" @click="step(1)">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <path d="M6 3.4L10.6 8 6 12.6" />
            </svg>
          </button>
        </div>
        <div class="maus-range" role="heading" aria-level="1">{{ title }}</div>
        <div class="maus-ranges" role="group" aria-label="Calendar range">
          <button
            type="button"
            :aria-pressed="range === 'week' ? 'true' : 'false'"
            @click="setRange('week')"
          >
            Week
          </button>
          <button
            type="button"
            :aria-pressed="range === 'month' ? 'true' : 'false'"
            @click="setRange('month')"
          >
            Month
          </button>
        </div>
      </div>

      <div class="maus-body">
        <aside class="maus-rail" aria-label="Calendar rail">
          <section class="maus-mini">
            <h2>{{ miniMonth.title }}</h2>
            <div class="mini-week" aria-hidden="true">
              <span v-for="(label, index) in WEEK_SHORT" :key="index">{{ label }}</span>
            </div>
            <div class="mini-grid">
              <button
                v-for="day in miniMonth.days"
                :key="day.key"
                type="button"
                class="mini-day"
                :class="{ 'is-out': day.outside, 'is-today': day.today, 'is-week': day.inWeek }"
                :aria-label="keyOf(day.date)"
                @click="goDay(day.date)"
              >
                {{ day.day }}
              </button>
            </div>
          </section>

          <section class="maus-key" aria-label="Automations">
            <router-link
              v-for="row in manifest"
              :key="row.id"
              class="maus-keyrow"
              :class="{ 'is-paused': row.paused, 'is-blocked': row.blocked }"
              :to="{ name: 'automation', params: { workspace, id: row.id } }"
              :style="{ '--cal-color': row.color }"
            >
              <span class="maus-rule" aria-hidden="true"></span>
              <span class="maus-keyb">
                <b>{{ row.name }}</b>
                <span>{{ row.cadence }}</span>
              </span>
              <em v-if="row.state">{{ row.state }}</em>
            </router-link>
          </section>
        </aside>

        <div class="maus-main">
          <div v-if="!automations.loaded" class="cal-loading" aria-busy="true" aria-label="Reading the calendar">
            <span class="skel"></span>
            <span class="skel"></span>
            <span class="skel"></span>
          </div>
          <AutomationsCalendar
            v-else
            :automations="automations.items"
            :workspace="workspace"
            :now="now"
            :range="range"
            :week-start="weekStart"
            :month="month"
            :colors="colors"
          />
        </div>
      </div>
    </div>
  </div>
</template>
