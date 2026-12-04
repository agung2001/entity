<script setup>
/**
 * The draft on its calendar — a month or a single week. Same task objects as the
 * table, so a priority colour and a title match row for row. The month is for
 * "how does the plan spread"; the week is for "what actually lands this week".
 *
 * The view and the date are local state, not the address: this is a plan that
 * has not been stored yet, and a half-written draft should not leave a URL.
 */
import { computed, ref, watch } from 'vue'
import { day, effortWord, month, priorityWord, shiftDay, shortDay, today } from '@/lib/goals'

const props = defineProps({
  tasks: { type: Array, default: () => [] },
  /* the same grid across goals: `{ task, goal }` adds the link and the goal's
     own deadline chip; a plain task list (the goal page) stays unlinked */
  entries: { type: Array, default: () => [] },
  dueGoals: { type: Array, default: () => [] },
  workspace: { type: String, default: '' },
  deadline: { type: String, default: '' },
  /* the page's month, when the month belongs in the address */
  month: { type: String, default: '' },
  /* On the tasks page a chip is about a task: it opens the row's own dialog
     rather than the goal the task happens to belong to. */
  chipDialog: { type: Boolean, default: false },
})
const emit = defineEmits(['update:month', 'open-task'])

const tasks = computed(() => (props.entries.length ? props.entries.map((entry) => entry.task) : props.tasks))
const goalByTask = computed(() => new Map(props.entries.map((entry) => [entry.task.id, entry.goal])))
const goalOf = (task) => goalByTask.value.get(task.id) || null
const goalLink = (goal) => ({ name: 'goal', params: { workspace: props.workspace, id: goal.id } })

/* one tooltip for the whole grid: a chip is 20 px tall and its title is the
   thing you hover to read, so the hint must not be clipped by a day cell */
const tip = ref(null)

function showTip(task, event) {
  const rect = event.currentTarget.getBoundingClientRect()
  const half = 150
  tip.value = {
    task,
    x: Math.round(Math.min(Math.max(rect.left + rect.width / 2, half), window.innerWidth - half)),
    y: Math.round(rect.top - 8),
  }
}

const hideTip = () => {
  tip.value = null
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const stamp = (value) => String(value).slice(0, 7)
const mondayOf = (value) => {
  const [year, monthNumber, date] = String(value).split('-').map(Number)
  const offset = (new Date(year, monthNumber - 1, date).getDay() + 6) % 7
  return shiftDay(value, -offset)
}
const shiftMonth = (value, delta) => {
  const [year, monthNumber] = value.split('-').map(Number)
  const at = new Date(year, monthNumber - 1 + delta, 1)
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}`
}

const dated = computed(() => tasks.value.filter((task) => task.date))
const undated = computed(() => tasks.value.length - dated.value.length)
const byDate = computed(() => {
  const map = new Map()
  for (const task of dated.value) {
    const list = map.get(task.date) || []
    list.push(task)
    map.set(task.date, list)
  }
  return map
})

/** The month with most of the plan in it — a month holding one row would make a
    five-task plan look empty. Ties go to the earlier month. */
const busiest = computed(() => {
  const counts = new Map()
  for (const task of dated.value) {
    const key = stamp(task.date)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  return ranked[0]?.[0] || stamp(today())
})

const validMonth = (value) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || ''))
const view = ref('month')
const at = ref(validMonth(props.month) ? String(props.month) : busiest.value)
watch(
  () => props.month,
  (value) => {
    if (!validMonth(value) || value === at.value) return
    at.value = String(value)
  },
)
watch(at, (value) => emit('update:month', value))
/* the week opens on the plan's first date, not on an empty Monday */
const weekOf = ref(mondayOf([...dated.value].sort((a, b) => a.date.localeCompare(b.date))[0]?.date || today()))

function setView(next) {
  if (next === view.value) return
  if (next === 'week') {
    if (stamp(weekOf.value) !== at.value) weekOf.value = mondayOf(`${at.value}-01`)
  } else {
    at.value = stamp(weekOf.value)
  }
  view.value = next
}

function step(delta) {
  if (view.value === 'week') weekOf.value = shiftDay(weekOf.value, delta * 7)
  else at.value = shiftMonth(at.value, delta)
}

const monthCells = computed(() => {
  const [year, monthNumber] = at.value.split('-').map(Number)
  const lead = (new Date(year, monthNumber - 1, 1).getDay() + 6) % 7
  const days = new Date(year, monthNumber, 0).getDate()
  const list = Array.from({ length: lead }, () => null)
  for (let date = 1; date <= days; date += 1) {
    const key = `${at.value}-${String(date).padStart(2, '0')}`
    list.push({
      date: key,
      day: date,
      tasks: byDate.value.get(key) || [],
      due: props.dueGoals.filter((goal) => goal.deadline === key),
    })
  }
  return list
})

const weekCells = computed(() =>
  Array.from({ length: 7 }, (_, index) => {
    const date = shiftDay(weekOf.value, index)
    return {
      date,
      day: Number(date.slice(8)),
      tasks: byDate.value.get(date) || [],
      due: props.dueGoals.filter((goal) => goal.deadline === date),
    }
  }),
)

const cells = computed(() => (view.value === 'week' ? weekCells.value : monthCells.value))
const inView = computed(() =>
  view.value === 'week'
    ? dated.value.filter((task) => task.date >= weekOf.value && task.date <= shiftDay(weekOf.value, 6)).length
    : dated.value.filter((task) => stamp(task.date) === at.value).length,
)
const outside = computed(() => dated.value.length - inView.value)
const heading = computed(() =>
  view.value === 'week'
    ? `${shortDay(weekOf.value)} – ${day(shiftDay(weekOf.value, 6))}`
    : month(at.value),
)
</script>

<template>
  <div class="dcal">
    <div class="dcal-bar">
      <button class="btn btn-sm" type="button" :aria-label="view === 'week' ? 'Previous week' : 'Previous month'" @click="step(-1)">←</button>
      <b class="dcal-m">{{ heading }}</b>
      <button class="btn btn-sm" type="button" :aria-label="view === 'week' ? 'Next week' : 'Next month'" @click="step(1)">→</button>
      <span class="pview dcal-view" role="tablist" aria-label="How much of the plan to show">
        <button type="button" role="tab" :aria-selected="view === 'month' ? 'true' : 'false'" @click="setView('month')">Month</button>
        <button type="button" role="tab" :aria-selected="view === 'week' ? 'true' : 'false'" @click="setView('week')">Week</button>
      </span>
      <span class="sp"></span>
      <span v-if="outside" class="dcal-out">{{ outside }} {{ view === 'week' ? 'outside this week' : outside === 1 ? 'in another month' : 'in other months' }}</span>
      <span v-if="undated" class="dcal-out">{{ undated }} without a date</span>
      <span v-if="deadline" class="dcal-due">due {{ month(String(deadline).slice(0, 7)) }}</span>
    </div>

    <div class="dcal-grid" :data-view="view">
      <span v-for="label in WEEKDAYS" :key="label" class="dcal-wd">{{ label }}</span>
      <div
        v-for="(cell, index) in cells"
        :key="cell?.date || `pad-${index}`"
        class="dcal-cell"
        :data-off="cell ? undefined : '1'"
      >
        <template v-if="cell">
          <span class="dcal-d" :data-today="cell.date === today() ? '1' : undefined">{{ cell.day }}</span>
          <span
            v-for="task in cell.tasks.slice(0, view === 'week' ? 8 : 3)"
            :key="task.id"
            class="dcal-chipwrap"
          >
            <button
              v-if="chipDialog"
              class="dcal-chip"
              type="button"
              :data-p="task.priority"
              :data-done="task.done ? '1' : undefined"
              @mouseenter="showTip(task, $event)"
              @mouseleave="hideTip"
              @focus="showTip(task, $event)"
              @blur="hideTip"
              @click="emit('open-task', task)"
            >{{ task.title }}</button>
            <router-link
              v-else-if="goalOf(task)"
              class="dcal-chip"
              :data-p="task.priority"
              :data-done="task.done ? '1' : undefined"
              :to="goalLink(goalOf(task))"
              tabindex="0"
              @mouseenter="showTip(task, $event)"
              @mouseleave="hideTip"
              @focus="showTip(task, $event)"
              @blur="hideTip"
            >{{ task.title }}</router-link>
            <span
              v-else
              class="dcal-chip"
              :data-p="task.priority"
              :data-done="task.done ? '1' : undefined"
              tabindex="0"
              @mouseenter="showTip(task, $event)"
              @mouseleave="hideTip"
              @focus="showTip(task, $event)"
              @blur="hideTip"
            >{{ task.title }}</span>
          </span>
          <router-link
            v-for="goal in (cell.due || []).slice(0, 2)"
            :key="`due-${goal.id}`"
            class="dcal-chip dcal-chip-due"
            :to="goalLink(goal)"
            :title="`${goal.title} — deadline`"
          >{{ goal.title }} — due</router-link>
          <span
            v-if="(cell.due || []).length > 2"
            class="dcal-chip dcal-chip-due dcal-chip-more"
            :title="cell.due.map((goal) => goal.title).join(', ')"
          >+{{ cell.due.length - 2 }} goals due</span>
          <span v-if="cell.tasks.length > (view === 'week' ? 8 : 3)" class="dcal-more">
            +{{ cell.tasks.length - (view === 'week' ? 8 : 3) }}
          </span>
        </template>
      </div>
    </div>
  </div>

  <Teleport to="body">
    <div v-if="tip" class="dcal-tip" role="tooltip" :style="{ left: `${tip.x}px`, top: `${tip.y}px` }">
      <b>{{ tip.task.title }}</b>
      <span v-if="goalByTask.get(tip.task.id)" class="dcal-tip-goal">{{ goalByTask.get(tip.task.id).title }}</span>
      <span>
        {{ priorityWord(tip.task.priority) }}<template v-if="tip.task.entity"> · {{ tip.task.entity }}</template
        ><template v-if="tip.task.effort"> · {{ effortWord(tip.task.effort) }}</template> ·
        {{ tip.task.date ? day(tip.task.date) : 'no date' }}
      </span>
      <span v-if="tip.task.token?.label" class="dcal-tip-src">{{ tip.task.token.label }}</span>
    </div>
  </Teleport>
</template>
