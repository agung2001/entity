<script setup>
/**
 * The month (§2.13) — the list, transposed.
 *
 * Every `.cev` is an `<a>` to the same `#/automations/:id` the row links to, so a
 * chip and its row cannot disagree. There is no second store and no second
 * projection: the firings are `runsBetween(trigger, …)` over the same one trigger
 * object the row, the dialog and the page read.
 *
 * What the grid shows that the table hides: a weekday brief fires five times a
 * fortnight, and the two webhook deliveries sit on the day they arrived, because a
 * delivery has a date and a row does not.
 *
 * Paused and archived automations do not appear at all — a month of a thing that
 * will not fire is a month of nothing. A blocked one does, in red text: it is
 * scheduled and it will not run, which is exactly the thing to see coming.
 *
 * State is weight and lightness first, colour second: an upcoming name is `--ink`,
 * a fired one `--muted`, and blocked — the single place colour carries meaning — is
 * red text, not a dot, so it survives a monochrome print and a protanope.
 */
import { computed } from 'vue'
import NavIcon from '@/components/NavIcon.vue'
import { clockOf, monthLabel, runsBetween } from '@/lib/schedule'

const props = defineProps({
  automations: { type: Array, default: () => [] },
  month: { type: String, required: true },
  workspace: { type: String, default: '' },
  now: { type: Date, default: () => new Date() },
})

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const pad = (value) => String(value).padStart(2, '0')
const keyOf = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

const year = computed(() => Number(props.month.slice(0, 4)))
const monthIndex = computed(() => Number(props.month.slice(5, 7)) - 1)
const title = computed(() => monthLabel(year.value, monthIndex.value))

/** Monday-first, six rows of seven, including the days either side. */
const cells = computed(() => {
  const first = new Date(year.value, monthIndex.value, 1)
  const lead = (first.getDay() + 6) % 7
  const start = new Date(year.value, monthIndex.value, 1 - lead)
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index)
    return {
      date,
      key: keyOf(date),
      day: date.getDate(),
      outside: date.getMonth() !== monthIndex.value,
      today: keyOf(date) === keyOf(props.now),
      first: index === 0,
    }
  })
})

/** One entry per firing: the same automation appears twice on a day it fires twice. */
const byDay = computed(() => {
  const from = new Date(year.value, monthIndex.value, 1)
  const to = new Date(year.value, monthIndex.value + 1, 1)
  const map = new Map()
  for (const record of props.automations) {
    /* paused and archived are in the list, not the month */
    if (record.status !== 'active' && !record.blocked) continue
    if (record.trigger?.kind === 'webhook') {
      /* a delivery has a date; the row does not */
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
})

function push(map, key, entry) {
  if (!map.has(key)) map.set(key, [])
  map.get(key).push(entry)
}

const eventsOf = (cell) => byDay.value.get(cell.key) || []

const linkTo = (record) => ({ name: 'automation', params: { workspace: props.workspace, id: record.id } })
const tone = (entry) => (entry.record.blocked ? 'is-blocked' : entry.when >= props.now ? 'is-up' : '')
</script>

<template>
  <div class="cal-wrap">
    <div class="cal" role="table" :aria-label="`${title} — scheduled runs`">
      <div class="cal-h" role="row">
        <span v-for="day in WEEK" :key="day" role="columnheader">{{ day }}</span>
      </div>
      <div class="cal-g" role="rowgroup">
        <div
          v-for="cell in cells"
          :key="cell.key"
          class="cday"
          role="cell"
          :class="{ 'is-out': cell.outside, 'is-today': cell.today }"
        >
          <span class="dnum">
            <b v-if="cell.today">{{ cell.day }}</b>
            <template v-else>{{ cell.day }}</template>
            <span v-if="cell.first" class="wk">Mon</span>
          </span>
          <router-link
            v-for="entry in eventsOf(cell).slice(0, 3)"
            :key="`${entry.record.id}-${entry.when.toISOString()}`"
            class="cev"
            :class="tone(entry)"
            :to="linkTo(entry.record)"
            :title="`${clockOf(entry.when)} — ${entry.record.name}`"
          >
            <span class="ico ico--xs" aria-hidden="true"><NavIcon :name="entry.record.icon" /></span>
            <span class="cn">{{ entry.record.name }}</span>
          </router-link>
          <span
            v-if="eventsOf(cell).length > 3"
            class="cmore"
            :title="eventsOf(cell).slice(3).map((entry) => entry.record.name).join(', ')"
          >
            +{{ eventsOf(cell).length - 3 }} more
          </span>
        </div>
      </div>
    </div>

    <div class="clegend">
      <span><i style="background: var(--accent)"></i>Today</span>
      <span><i style="background: var(--border-strong)"></i>Outside {{ title.split(' ')[0] }}</span>
      <span><i style="background: var(--danger)"></i>Blocked</span>
      <span>Fired entries recede to muted; a blocked one says so in words, not only in red.</span>
    </div>
  </div>
</template>
