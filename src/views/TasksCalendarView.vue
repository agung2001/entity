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
 *
 * The page is the goals roster's band like the backlog: the bar, the cabinet and
 * the facts, the shared month below them, and no backdrop.
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DraftCalendar from '@/components/goal/DraftCalendar.vue'
import ArtifactDialog from '@/components/ArtifactDialog.vue'
import TaskEditDialog from '@/components/goal/TaskEditDialog.vue'
import TaskRow from '@/components/goal/TaskRow.vue'
import TasksSubnav from '@/components/goal/TasksSubnav.vue'
import VoxelMark from '@/components/VoxelMark.vue'
import { daysTo, month, shortDay, today } from '@/lib/goals'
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

/** The goal the row being edited belongs to, for the band's name and link. */
const ownerOfEditing = computed(() => {
  const id = editing.value?.id
  if (!id) return null
  return goals.items.find((goal) => (goal.tasks || []).some((task) => task.id === id)) || null
})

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

/* ── the page's measures ────────────────────────────────────────────────
   The cabinet states the one fact the month cannot: how many tasks are not on a
   date at all. Everything else is the month's own reading. */
const folder = computed(() => (hub.workspacePath ? `${hub.workspacePath}/goals.json` : 'goals.json'))
const reading = computed(() => !goals.error && (goals.loading || !goals.loaded))
const dash = (value) => (reading.value || goals.error ? '—' : value)
const word = (n, one, many) => (n === 1 ? one : many)
const undated = computed(() => allTasks().filter(({ task }) => !task.date).length)
const placed = computed(() => entries.value.length + undated.value)
const datedPct = computed(() => (placed.value ? Math.round((entries.value.length / placed.value) * 100) : 0))
const monthCount = computed(() => agenda.value.reduce((sum, group) => sum + group.rows.length, 0))
const dueGoals = computed(() => openGoals().filter((goal) => stamp(goal.deadline) === at.value).length)
const late = computed(
  () => entries.value.filter(({ task }) => !task.done && (daysTo(task.date) ?? 0) < 0).length,
)
const meterFoot = computed(() => {
  if (reading.value) return '—'
  if (!placed.value) return 'no task yet'
  if (!undated.value) return 'every task is on a date'
  return `${undated.value} ${word(undated.value, 'task has', 'tasks have')} no date`
})

onMounted(() => {
  if (!goals.loaded || goals.workspace !== workspace.value) loadGoals(workspace.value)
})
</script>

<template>
  <div class="view detail-view">
    <!-- The bar and the band are siblings under `.detail-view`, the same shape
         the entities index keeps: a bar that runs the window's width and a band
         on the reading measure. -->
    <TasksSubnav>
      <template #actions>
        <button class="btn btn-sm btn-primary" type="button" @click="go(stamp(today()))">Today</button>
      </template>
    </TasksSubnav>

    <div class="ent-band goals-page tasks-band tasks-calendar-band">
      <section class="ent-hero" aria-labelledby="calendar-title">
        <div class="ent-hero-id">
          <span class="ent-crest" aria-hidden="true"><VoxelMark shape="blade" /></span>
          <div class="ent-hero-main">
            <p class="eyebrow">
              Workspace <span class="sep" aria-hidden="true">·</span> Tasks
              <span class="sep" aria-hidden="true">·</span> {{ goals.loaded ? month(at) : 'reading' }}
            </p>
            <h1 id="calendar-title">Calendar</h1>
            <p class="ent-lede">
              The same tasks on the month their dates fall on, whether they belong to a goal or stand
              alone. A task with no date has no month, so it is in the backlog and nowhere here.
            </p>
          </div>
        </div>

        <div v-if="!goals.error" class="ent-meter" role="group" aria-label="Dated tasks">
          <div class="ent-meter-lv"><span>DATED</span><b>{{ dash(entries.length) }}</b></div>
          <div class="ent-meter-main">
            <div class="ent-meter-head">
              <span>Tasks on a date</span>
              <b>{{ dash(entries.length) }} / {{ dash(placed) }}</b>
            </div>
            <div
              class="ent-meter-track"
              role="progressbar"
              :aria-valuemin="0"
              :aria-valuemax="Math.max(placed, 1)"
              :aria-valuenow="entries.length"
              :aria-valuetext="`${entries.length} of ${placed} tasks are on a date`"
            >
              <i :style="{ width: `${datedPct}%` }"></i>
            </div>
            <div class="ent-meter-foot"><span>{{ meterFoot }}</span></div>
          </div>
        </div>
      </section>

      <section class="ent-strip" aria-label="This month">
        <dl class="ent-facts">
          <div>
            <dt>Folder</dt>
            <dd class="mono" :title="folder">{{ folder }}</dd>
          </div>
          <div>
            <dt>This month</dt>
            <dd><b>{{ dash(monthCount) }}</b> {{ word(monthCount, 'task', 'tasks') }}</dd>
          </div>
          <div>
            <dt>Dated</dt>
            <dd><b>{{ dash(entries.length) }}</b> {{ word(entries.length, 'task', 'tasks') }}</dd>
          </div>
          <div>
            <dt>Undated</dt>
            <dd><b>{{ dash(undated) }}</b> {{ word(undated, 'task', 'tasks') }}</dd>
          </div>
          <div v-if="!reading && dueGoals">
            <dt>Due goals</dt>
            <dd><b>{{ dueGoals }}</b> this month</dd>
          </div>
          <div v-if="!reading && late">
            <dt>Late</dt>
            <dd><b>{{ late }}</b> {{ word(late, 'task', 'tasks') }}</dd>
          </div>
        </dl>
      </section>

      <div v-if="pageError" class="errbar" role="status">
        <b>That change was not saved.</b>
        <p>{{ pageError }}</p>
      </div>

      <div v-if="goals.error" class="ent-ribbon" role="status">
        <div class="ent-ribbon-b">
          <b>Could not read the calendar</b>
          <p class="mono">{{ goals.error }} The file is still on disk and nothing was changed.</p>
        </div>
        <button class="btn btn-sm" type="button" @click="loadGoals(workspace)">Try again</button>
      </div>

      <section
        v-else-if="!goals.loaded"
        class="panel calendar-card tasks-cal-skel"
        aria-busy="true"
        aria-label="Reading the calendar"
      >
        <span class="skel" style="width: 42%; height: 11px"></span>
        <span class="skel" style="width: 78%; height: 9px"></span>
        <span class="skel" style="width: 64%; height: 9px"></span>
      </section>

      <div v-else-if="!entries.length" class="empty-note">
        <b>Nothing dated</b>
        No task has a date yet. A task lands on its month the moment it has one, and a goal's own deadline
        is not a task — it is the date the whole goal has to be true by.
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
      :goal="ownerOfEditing"
      :entity-options="entityOptions"
      :harness="agent.harness || ''"
      :agent="agent"
      stored
      :briefable="false"
      @close="editing = null"
      @save="saveTask"
    />

    <!-- the row's dialog can open a plan, so this page mounts the reader too -->
    <ArtifactDialog />
  </div>
</template>
