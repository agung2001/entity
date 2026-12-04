<script setup>
/**
 * Tasks — the month (§3.6). The calendar left the goal page when Tasks became a
 * destination of its own: it is the same `DraftCalendar`, drawn over the flat
 * collection, so a task that belongs to no goal still lands on its date.
 *
 * A chip is about a task now, so it opens the row's own dialog instead of the
 * goal it happens to belong to; a goal's deadline stays a `due` chip, because a
 * deadline is not a task. The month is a place, so it stays in the address
 * (`?month=YYYY-MM`) and is validated against the closed set. The ≤760 agenda is
 * unchanged: a phone reads the same tasks by day, and a row there opens the same
 * dialog the chip does — the agenda is the only reading of the month at that
 * width, so a row that could not be opened made the month read-only.
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DraftCalendar from '@/components/goal/DraftCalendar.vue'
import GoalBackdrop from '@/components/goal/GoalBackdrop.vue'
import TaskEditDialog from '@/components/goal/TaskEditDialog.vue'
import TaskRow from '@/components/goal/TaskRow.vue'
import TasksSubnav from '@/components/goal/TasksSubnav.vue'
import { month, shortDay, today } from '@/lib/goals'
import { plural } from '@/lib/transfer'
import { hub } from '@/stores/hub'
import { allTasks, goals, loadGoals, openGoals, tickTaskById, updateTaskById } from '@/stores/goals'

const route = useRoute()
const router = useRouter()

const workspace = computed(() => String(route.params.workspace || ''))
const editing = ref(null)
const pageError = ref('')

/** Every dated task, goal-written or standing alone. A done row keeps its month. */
const entries = computed(() => allTasks().filter(({ task }) => Boolean(task.date)))

const stamp = (value) => String(value).slice(0, 7)
const dated = computed(() => entries.value.map((entry) => entry.task.date).sort())
const fallback = computed(() => (dated.value.length ? stamp(dated.value[0]) : stamp(today())))

const at = computed(() => {
  const asked = String(route.query.month || '')
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : fallback.value
})

/** A phone cell is 53 px wide, so the grid is a spark there; the agenda is the
    same tasks with room to read them. */
const agenda = computed(() =>
  [...entries.value]
    .filter((entry) => stamp(entry.task.date) === at.value)
    .sort(
      (a, b) =>
        String(a.task.date).localeCompare(String(b.task.date)) ||
        String(a.task.title).localeCompare(String(b.task.title)),
    )
    .reduce((groups, entry) => {
      const last = groups[groups.length - 1]
      if (last && last.date === entry.task.date) last.rows.push(entry)
      else groups.push({ date: entry.task.date, rows: [entry] })
      return groups
    }, []),
)

const readOnly = (goal) =>
  Boolean(goal?.privacy === 'workspace' && goal.owner && goal.owner !== hub.session?.email)
const ownerName = (goal) => String(goal?.owner || '').split('@')[0] || 'Its owner'

async function tick(row, done) {
  pageError.value = ''
  try {
    await tickTaskById(row.task.id, done, workspace.value)
  } catch (problem) {
    pageError.value = problem?.message || 'The tick was not saved.'
  }
}

const entityOptions = computed(() =>
  (hub.agents || []).map((entry) => ({
    id: entry.id || entry.name,
    label: entry.name,
    meta: entry.harnessLabel,
  })),
)
const agent = computed(() => hub.agents?.[0] || {})

async function saveTask(patch) {
  const task = editing.value
  if (!task) return
  pageError.value = ''
  try {
    await updateTaskById(task.id, patch, workspace.value)
    editing.value = null
  } catch (problem) {
    pageError.value = problem?.message || 'The task was not saved.'
  }
}

const monthModel = computed({
  get: () => at.value,
  set: (value) => go(value),
})

function go(value) {
  const [year, monthNumber] = value.split('-').map(Number)
  const next = new Date(year, monthNumber - 1, 1)
  const key = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`
  router.replace({ name: 'tasks-calendar', params: { workspace: workspace.value }, query: { ...route.query, month: key } })
}

onMounted(() => {
  if (!goals.loaded || goals.workspace !== workspace.value) loadGoals(workspace.value)
})
</script>

<template>
  <div class="view detail-view goals-stage">
    <GoalBackdrop variant="sky" />
    <TasksSubnav />
    <div class="goals-page">

      <header class="page-head">
        <div>
          <div class="board-eyebrow">
            Calendar <b aria-hidden="true">·</b> {{ goals.loaded ? month(at) : 'reading' }}
            <template v-if="goals.loaded"><b aria-hidden="true">·</b> {{ plural(entries.length, 'dated task') }}</template>
          </div>
          <h1>Calendar</h1>
          <p class="page-sub">
            The same tasks on the month their dates fall on, whether they belong to a goal or stand alone. A
            task with no date has no month, so it is in the backlog and nowhere here.
          </p>
        </div>
        <div class="head-actions">
          <button class="btn" type="button" @click="go(stamp(today()))">Today</button>
        </div>
      </header>

      <div v-if="pageError" class="errbar" role="status">
        <b>That change was not saved.</b>
        <p>{{ pageError }}</p>
      </div>

      <div v-if="goals.error" class="errbar" role="status">
        <b>Could not read the calendar.</b>
        <p>{{ goals.error }} The file is still on disk and nothing was changed.</p>
      </div>

      <div v-else-if="!goals.loaded" class="glist" aria-busy="true" aria-label="Reading the calendar">
        <div v-for="n in 4" :key="n" class="grow"><span class="skel" :style="{ width: `${68 - n * 6}%`, height: '10px' }"></span></div>
      </div>

      <div v-else-if="!entries.length" class="blank">
        <h3>Nothing dated</h3>
        <p>
          No task has a date yet. A task lands on its month the moment it has one, and a goal's own deadline
          is not a task — it is the date the whole goal has to be true by.
        </p>
      </div>

      <template v-else>
        <section class="panel calendar-card">
          <DraftCalendar
            v-model:month="monthModel"
            :entries="entries"
            :due-goals="openGoals()"
            :workspace="workspace"
            chip-dialog
            @open-task="editing = $event"
          />
        </section>

        <div class="agenda" :aria-label="`${month(at)}, by day`">
          <template v-for="group in agenda" :key="group.date">
            <div class="d">{{ shortDay(group.date) }}</div>
            <ul class="tasks">
              <TaskRow
                v-for="{ goal: parent, task } in group.rows"
                :key="task.id"
                :task="task"
                :goal-title="parent?.title || ''"
                compact
                :editable="!readOnly(parent)"
                :readonly="readOnly(parent)"
                :readonly-owner="readOnly(parent) ? ownerName(parent) : ''"
                @tick="tick({ task }, $event)"
                @edit="editing = task"
              />
            </ul>
          </template>
          <div v-if="!agenda.length" class="agenda-empty">Nothing dated in {{ month(at) }}.</div>
        </div>
      </template>
    </div>

    <TaskEditDialog
      :open="Boolean(editing)"
      :task="editing"
      :entity-options="entityOptions"
      :harness="agent.harness || ''"
      :agent="agent"
      stored
      :briefable="false"
      @close="editing = null"
      @save="saveTask"
    />
  </div>
</template>
