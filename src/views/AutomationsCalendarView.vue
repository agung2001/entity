<script setup>
/**
 * Calendar (ENTITY-119) — the automations on a week time grid or a month,
 * flush under the tab bar and filling the content area.
 *
 * A projection, not a second store: the firings are `runsBetween(trigger, …)`
 * over the same records the list reads, and each entry links to the record it
 * came from. Paused and archived automations are in the list and nowhere here.
 *
 * The week lives in the address (`?view=week&week=YYYY-MM-DD`) and the month in
 * `?view=month&month=YYYY-MM`, validated against the shape so a shared link opens
 * the range it names.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AutomationsCalendar from '@/components/automation/AutomationsCalendar.vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import AutomationsSubnav from '@/components/automation/AutomationsSubnav.vue'
import { clockOf, gap, monthDayOf, runsBetween, statusOf } from '@/lib/schedule'
import { automations, loadAutomations, loadPostingPlan } from '@/stores/automations'
import { loadFleet } from '@/stores/fleet'
import { useAutomationsRail } from '@/composables/useAutomationsRail'

const route = useRoute()
const router = useRouter()
const workspace = computed(() => String(route.params.workspace || ''))
const now = new Date()
const { railStyle } = useAutomationsRail()

const pad = (value) => String(value).padStart(2, '0')
const dayKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const monthKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}`
const parseDay = (value) => {
  const [y, m, d] = String(value).split('-').map(Number)
  return new Date(y, m - 1, d)
}
const validDay = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false
  const [y, m, d] = String(value).split('-').map(Number)
  const date = new Date(y, m - 1, d)
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d
}
const validMonth = (value) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || ''))
const todayKey = dayKey(now)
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

const range = computed(() => {
  if (view.value === 'month') {
    const [y, m] = monthAt.value.split('-').map(Number)
    return { from: new Date(y, m - 1, 1), to: new Date(y, m, 1) }
  }
  const anchor = parseDay(week.value)
  const start = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - ((anchor.getDay() + 6) % 7))
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7)
  return { from: start, to: end }
})

const rangeTitle = computed(() => {
  if (view.value === 'month') {
    return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(range.value.from)
  }
  const a = range.value.from
  const b = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 6)
  const sameMonth = a.getMonth() === b.getMonth()
  const fmtA = new Intl.DateTimeFormat('en-GB', sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' })
  const fmtB = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  return sameMonth ? `${fmtA.format(a)} – ${fmtB.format(b)}` : `${fmtA.format(a)} – ${fmtB.format(b)}`
})

/* Every firing in the visible range, from the same trigger arithmetic the row
   and the scheduler read. A webhook's delivery is a fact with a timestamp. */
const rangeEntries = computed(() => {
  const { from, to } = range.value
  const out = []
  for (const record of automations.items) {
    /* workspace definitions are not jobs; local runners (sourceId) and personal
       records are what actually fire (ENTITY-139) */
    if (record.scope === 'shared' || record.sourceMissing) continue
    if (record.status !== 'active' && !record.blocked) continue
    if (record.trigger?.kind === 'webhook') {
      for (const delivery of record.deliveries || []) {
        const when = new Date(delivery.at)
        if (!(when >= from && when < to)) continue
        out.push({ record, when: when.toISOString(), kind: 'delivery', status: delivery.status, event: delivery.event })
      }
      continue
    }
    for (const when of runsBetween(record.trigger, from, to)) {
      out.push({ record, when: when.toISOString(), kind: 'schedule' })
    }
  }
  return out.sort((a, b) => new Date(a.when) - new Date(b.when))
})

/* The phone agenda: the same entries rotated, days that hold something only. */
const agendaStatus = (entry) => {
  if (entry.record.blocked) return 'blocked'
  if (entry.kind === 'delivery') return Number(entry.status) >= 400 || !Number(entry.status) ? 'missed' : 'active'
  return statusOf(entry.record) === 'done' ? 'done' : 'active'
}

const agenda = computed(() => {
  const days = new Map()
  for (const entry of rangeEntries.value) {
    const when = new Date(entry.when)
    const key = dayKey(when)
    if (!days.has(key)) days.set(key, [])
    days.get(key).push(entry)
  }
  return [...days.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, entries]) => {
      const sorted = entries.slice().sort((a, b) => new Date(a.when) - new Date(b.when))
      const next = sorted.find((entry) => new Date(entry.when) >= now)
      return {
        key,
        date: parseDay(key),
        rows: sorted,
        today: key === todayKey,
        wait: next ? gap(now, next.when) : '',
      }
    })
})

const reading = computed(() => !automations.error && (automations.loading || !automations.loaded))

function replaceQuery(patch) {
  const next = { ...route.query, ...patch }
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined || value === null || value === '') delete next[key]
  }
  router.replace({ name: 'automations-calendar', params: { workspace: workspace.value }, query: next })
}

function go(value) {
  if (view.value === 'month') replaceQuery({ view: 'month', month: value, week: null })
  else replaceQuery({ view: 'week', week: todayKey, month: null })
}

function step(direction) {
  if (view.value === 'month') {
    const [y, m] = monthAt.value.split('-').map(Number)
    const next = new Date(y, m - 1 + direction, 1)
    replaceQuery({ view: 'month', month: monthKey(next), week: null })
    return
  }
  const anchor = parseDay(week.value)
  const next = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + direction * 7)
  replaceQuery({ view: 'week', week: dayKey(next), month: null })
}

function setView(nextView) {
  if (nextView === view.value) return
  if (nextView === 'month') {
    replaceQuery({ view: 'month', month: week.value.slice(0, 7), week: null })
  } else {
    const month = monthAt.value
    const anchor = month === thisMonth ? todayKey : `${month}-01`
    replaceQuery({ view: 'week', week: anchor, month: null })
  }
}

function reload() {
  loadAutomations(workspace.value).catch(() => {})
}

/* The posting plan (ENTITY-107): what each post automation posted or is waiting
   to post. A read; it never publishes and the page draws it beside firings. */
const posts = ref([])
async function loadPlan() {
  try {
    posts.value = (await loadPostingPlan(workspace.value))?.drafts || []
  } catch {
    posts.value = []
  }
}
watch(
  () => [workspace.value, automations.outboxTick, automations.loaded],
  () => {
    if (automations.loaded) loadPlan()
  },
)

onMounted(() => {
  loadFleet().catch(() => {})
  if (!automations.loaded || automations.workspace !== workspace.value) loadAutomations(workspace.value)
  loadPlan()
})
</script>

<template>
  <div class="view detail-view automations-calendar-view" :style="railStyle">
    <AutomationsSubnav>
      <template #actions>
        <button class="btn btn-sm btn-primary" type="button" @click="go(monthKey(now))">Today</button>
      </template>
    </AutomationsSubnav>

    <div class="ent-band automations-page automations-band automations-calendar-band">
      <div v-if="automations.error" class="ent-ribbon" role="status">
        <div class="ent-ribbon-b">
          <b>Could not read the automation list</b>
          <p class="mono">{{ automations.error }}</p>
        </div>
        <button class="btn btn-sm" type="button" @click="reload">Try again</button>
      </div>

      <div v-else-if="reading" class="cal-skel" aria-busy="true" aria-label="Reading the calendar">
        <div class="calsk-bar">
          <span class="skel" style="width: 72px; height: 24px"></span>
          <span class="skel" style="width: 180px; height: 12px"></span>
          <span class="skel" style="width: 104px; height: 26px"></span>
        </div>
        <div class="calsk-body">
          <div class="calsk-rail">
            <span class="skel" style="width: 100%; height: 176px"></span>
            <span class="skel" style="width: 80%; height: 12px"></span>
            <span class="skel" style="width: 68%; height: 12px"></span>
            <span class="skel" style="width: 74%; height: 12px"></span>
          </div>
          <div class="calsk-grid">
            <span v-for="n in 7" :key="n" class="skel calsk-col"></span>
          </div>
        </div>
      </div>

      <template v-else>
        <AutomationsCalendar
          :automations="automations.items"
          :view="view"
          :week="week"
          :month="monthAt"
          :entries="rangeEntries"
          :workspace="workspace"
          :now="now"
          :posts="posts"
          @step="step"
          @view="setView"
        />

        <div class="agenda" :aria-label="`${rangeTitle}, by day`">
          <div v-for="day in agenda" :key="day.key" class="aday">
            <div class="aday-h">
              <b>{{ monthDayOf(day.date) }}</b>
              <span v-if="day.today" class="wk">today</span>
              <span v-if="day.wait" class="now">{{ day.wait }}</span>
            </div>
            <router-link
              v-for="entry in day.rows"
              :key="`${entry.record.id}-${entry.when}-${entry.kind}`"
              class="aev"
              :class="entry.record.blocked ? 'is-blocked' : ''"
              :to="{ name: 'automation', params: { workspace, id: entry.record.id } }"
              :title="`${clockOf(entry.when)} — ${entry.record.name}`"
            >
              <span class="at">{{ clockOf(entry.when) }}</span>
              <AutomationIcon :icon="entry.record.icon" xs />
              <span class="an">{{ entry.record.name }}</span>
              <span class="tag" :data-st="agendaStatus(entry)">{{ agendaStatus(entry) }}</span>
            </router-link>
          </div>
          <p v-if="!agenda.length" class="pempty">
            Nothing fires in {{ rangeTitle }}. A paused automation keeps its trigger and reappears here the moment
            it is resumed.
          </p>
        </div>
      </template>
    </div>
  </div>
</template>
