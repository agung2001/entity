<script setup>
/**
 * The month, as a page (§2.13).
 *
 * The list answers *what is set up*; it cannot answer *what will run on Thursday*,
 * which is the question people actually ask before a holiday. So the same records
 * are laid on a grid — a projection, not a second store.
 *
 * Below 720 the grid rotates into an agenda: seven columns in 360 px is a 51 px
 * cell, which holds a two-digit number and nothing else. Rather than shrink the type
 * or hide the events, the days become rows and the time becomes the first column.
 *
 * The month lives in the address (`?month=YYYY-MM`) and is validated against the
 * closed set, so a shared link opens the month it names.
 */
import { computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AutomationsCalendar from '@/components/automation/AutomationsCalendar.vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import GoalBackdrop from '@/components/goal/GoalBackdrop.vue'
import { clockOf, gap, monthDayOf, runsBetween } from '@/lib/schedule'
import { automations, loadAutomations } from '@/stores/automations'
import { loadFleet } from '@/stores/fleet'

const route = useRoute()
const router = useRouter()
const workspace = computed(() => String(route.params.workspace || ''))
const now = new Date()

const stamp = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`

const at = computed(() => {
  const asked = String(route.query.month || '')
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : stamp(now)
})

const title = computed(() =>
  new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(
    new Date(Number(at.value.slice(0, 4)), Number(at.value.slice(5, 7)) - 1, 1),
  ),
)

function go(value) {
  const [year, month] = value.split('-').map(Number)
  const next = new Date(year, month - 1, 1)
  router.replace({
    name: 'automations-calendar',
    params: { workspace: workspace.value },
    query: { ...route.query, month: stamp(next) },
  })
}

const step = (direction) => {
  const [year, month] = at.value.split('-').map(Number)
  go(stamp(new Date(year, month - 1 + direction, 1)))
}

/** The agenda is the same month in one column: days that have something in them. */
const agenda = computed(() => {
  const [year, month] = at.value.split('-').map(Number)
  const from = new Date(year, month - 1, 1)
  const to = new Date(year, month, 1)
  const days = new Map()
  for (const record of automations.items) {
    if (record.status !== 'active' && !record.blocked) continue
    const firings =
      record.trigger?.kind === 'webhook'
        ? (record.deliveries || []).map((delivery) => new Date(delivery.at)).filter((when) => when >= from && when < to)
        : runsBetween(record.trigger, from, to)
    for (const when of firings) {
      const key = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')}`
      if (!days.has(key)) days.set(key, [])
      days.get(key).push({ record, when })
    }
  }
  return [...days.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, rows]) => {
      const sorted = rows.sort((a, b) => a.when - b.when)
      /* the line beside the day is the wait until its *next* firing; a day that
         has already fired has nothing left to wait for and says nothing */
      const next = sorted.find((entry) => entry.when >= now)
      return {
        key,
        date: new Date(sorted[0].when),
        rows: sorted,
        today: key === stamp(now),
        wait: next ? gap(now, next.when) : '',
      }
    })
})

onMounted(() => {
  loadFleet().catch(() => {})
  if (!automations.loaded || automations.workspace !== workspace.value) loadAutomations(workspace.value)
})
</script>

<template>
  <div class="view detail-view automations-stage">
    <GoalBackdrop variant="sky" />
    <div class="automations-page">
      <header class="page-head">
        <div>
          <div class="board-eyebrow">Automations <b aria-hidden="true">·</b> {{ title }}</div>
          <h1>The month</h1>
          <p class="page-sub">
            Every firing the list's triggers add up to, on the day it lands. Paused and archived automations
            are in the list and nowhere here — a month of a thing that will not fire is a month of nothing.
          </p>
        </div>
        <div class="head-actions">
          <nav class="seg automations-seg" aria-label="View">
            <router-link :to="{ name: 'automations', params: { workspace } }">
              List <span class="n">{{ automations.items.length }}</span>
            </router-link>
            <router-link :to="{ name: 'automations-calendar', params: { workspace } }" aria-current="page">
              Month
            </router-link>
          </nav>
        </div>
      </header>

      <div class="calbar">
        <div class="calnav">
          <button type="button" aria-label="Previous month" @click="step(-1)">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <path d="M10 3.4L5.4 8l4.6 4.6" />
            </svg>
          </button>
          <span class="mo">{{ title }}</span>
          <button type="button" aria-label="Next month" @click="step(1)">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <path d="M6 3.4L10.6 8 6 12.6" />
            </svg>
          </button>
          <button class="btn btn-sm" type="button" @click="go(stamp(now))">Today</button>
        </div>
      </div>

      <div v-if="!automations.loaded" class="cal" aria-busy="true" aria-label="Reading the month">
        <div class="cal-h">
          <span v-for="day in ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']" :key="day">{{ day }}</span>
        </div>
        <div class="cal-g">
          <div v-for="n in 42" :key="n" class="cday">
            <span class="skel" :style="{ width: '14px', height: '10px' }"></span>
          </div>
        </div>
      </div>

      <template v-else>
        <AutomationsCalendar
          :automations="automations.items"
          :month="at"
          :workspace="workspace"
          :now="now"
        />

        <div class="agenda" :aria-label="`${title}, by day`">
          <div v-for="day in agenda" :key="day.key" class="aday">
            <div class="aday-h">
              <b>{{ monthDayOf(day.date) }}</b>
              <span v-if="day.today" class="wk">today</span>
              <span v-if="day.wait" class="now">{{ day.wait }}</span>
            </div>
            <router-link
              v-for="entry in day.rows"
              :key="`${entry.record.id}-${entry.when.toISOString()}`"
              class="aev"
              :class="entry.record.blocked ? 'is-blocked' : ''"
              :to="{ name: 'automation', params: { workspace, id: entry.record.id } }"
              :title="`${clockOf(entry.when)} — ${entry.record.name}`"
            >
              <span class="at">{{ clockOf(entry.when) }}</span>
              <AutomationIcon :icon="entry.record.icon" xs />
              <span class="an">{{ entry.record.name }}</span>
              <span class="tag" :data-st="entry.record.blocked ? 'blocked' : 'active'">
                {{ entry.record.blocked ? 'Blocked' : 'Active' }}
              </span>
            </router-link>
          </div>
          <p v-if="!agenda.length" class="pempty">
            Nothing fires in {{ title }}. A paused automation keeps its trigger and reappears here the moment
            it is resumed.
          </p>
        </div>

        <p class="ctx-note">
          Every entry links to the row it came from, so the month and the list cannot disagree. A name in ink
          is still to come; a muted one has fired. <b>Blocked</b> is the one state written in red.
        </p>
      </template>
    </div>
  </div>
</template>
