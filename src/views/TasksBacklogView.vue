<script setup>
/**
 * Tasks — the backlog (§3.2).
 *
 * Every open task in the workspace in one table: a goal's rows and the ones that
 * stand alone, grouped by priority and sorted by date inside the group. The page
 * owns three filters (search, one goal, late), all of them in the address, and
 * the quick-add strip above the table.
 *
 * A row is the goal page's task object, not a copy: `tickTaskById` writes the
 * same task, so both pages move together. A tick stays on the page struck
 * through — `ticked` holds the ids written in this visit — because Undo has to be
 * about the row you just pressed, not about a reload. Leaving commits: the write
 * already happened, and the next read simply finds the row under Done.
 *
 * The Add-a-task dialog is the shipped `TaskDialog`, opened by `New task`, by the
 * empty state and by its key; the strip above the table is the one-field fast
 * path, and the row's own dialog is where priority, effort, entity and date live.
 *
 * The page wears the goals roster's band — the entities index's cabinet, facts,
 * search and segments — because Tasks and Goals are two inventories in one
 * workspace. The table keeps its own `.bt` grid (a task row carries a tick, a
 * priority, a goal, an entity and a menu), bounded with the head and the footer
 * outside one scroller. No backdrop: an animation behind a table is a second
 * thing to read.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import NewThreadDialog from '@/components/NewThreadDialog.vue'
import ArtifactDialog from '@/components/ArtifactDialog.vue'
import PickMenu from '@/components/PickMenu.vue'
import UiIcon from '@/components/UiIcon.vue'
import VoxelMark from '@/components/VoxelMark.vue'
import TaskDialog from '@/components/goal/TaskDialog.vue'
import TaskEditDialog from '@/components/goal/TaskEditDialog.vue'
import TaskRow from '@/components/goal/TaskRow.vue'
import TasksSubnav from '@/components/goal/TasksSubnav.vue'
import { dialogDepth } from '@/composables/useDialog'
import { PRIORITY_ORDER, day, daysTo, priorityWord, taskChatText } from '@/lib/goals'
import { isEditable } from '@/lib/dom'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { plural } from '@/lib/transfer'
import { hub, openArtifactPreview } from '@/stores/hub'
import {
  allTasks,
  closedTasks,
  createTask,
  goals,
  loadGoals,
  openGoals,
  openTaskCount,
  openTasks,
  removeTaskById,
  tickTaskById,
  updateTaskById,
} from '@/stores/goals'

const route = useRoute()
const router = useRouter()

const workspace = computed(() => String(route.params.workspace || ''))

/* ── the address is the filter ─────────────────────────────────────────────
   A filter a person would want to reopen is a place: search, one goal, late and
   the Open/Done reading all live in the query, so the URL can be pasted. */
const search = ref(String(route.query.q || ''))
const goalFilter = ref(String(route.query.goal || ''))
const lateOnly = computed(() => String(route.query.late || '') === '1')
const state = computed(() => (String(route.query.state || '') === 'done' ? 'done' : 'open'))

watch(
  () => route.query,
  (query) => {
    /* Back, a pasted link and a redirect all change the address, not the refs.
       Compare before assigning: `setSearch` trims what it writes, and copying
       that back would eat the space between two words as they are typed. */
    const q = String(query.q || '')
    if (q !== search.value.trim()) search.value = q
    const goal = String(query.goal || '')
    if (goal !== goalFilter.value) goalFilter.value = goal
  },
  { deep: true },
)

const strip = ref('')
const stripEl = ref(null)
const stripFocused = ref(false)
const searchEl = ref(null)
const searchKey = shortcutLabel('inventory-search')
const saving = ref(false)
const ticked = ref(new Set())
const tickError = ref('')
const pageError = ref('')
const editing = ref(null)
const newOpen = ref(false)
/* A task's conversation opens the shipped New-thread dialog with the row already
   written into its message, so Start files the session and sends the first turn. */
const sessionOpen = ref(false)
const sessionEntity = ref('')
const sessionText = ref('')
/* the key is printed on the page's primary and handled by the page; inside the
   dialog the dialog answers its own two field keys */
const newKey = shortcutLabel('task-new')

onMounted(() => {
  if (!goals.loaded || goals.workspace !== workspace.value) loadGoals(workspace.value)
})

/* ── the page's measures ────────────────────────────────────────────────
   A count that has not answered is a dash, never a zero. The coverage meter
   counts the open rows: a task with no date is the one thing the calendar cannot
   place, so that is the gap the cabinet states. */
const folder = computed(() => (hub.workspacePath ? `${hub.workspacePath}/goals.json` : 'goals.json'))
const closed = computed(() => closedTasks().length)
const reading = computed(() => !goals.error && (goals.loading || !goals.loaded))
const dash = (value) => (reading.value || goals.error ? '—' : value)
const datedPct = computed(() =>
  totals.value.open ? Math.round((totals.value.dated / totals.value.open) * 100) : 0,
)
const meterFoot = computed(() => {
  if (reading.value) return '—'
  if (!totals.value.open) return 'no open task'
  if (!totals.value.undated) return 'every open task has a date'
  return `${totals.value.undated} without a date`
})
const nextDue = computed(() => {
  if (reading.value || goals.error) return '—'
  const dates = openTasks()
    .map(({ task }) => task.date)
    .filter(Boolean)
    .sort()
  return dates.length ? day(dates[0]) : 'none'
})
const word = (n, one, many) => (n === 1 ? one : many)
const goalCount = computed(() => openGoals().length)

const goalOptions = computed(() => [
  { id: '', label: 'All goals', meta: `${openGoals().length}` },
  ...openGoals().map((goal) => ({
    id: goal.id,
    label: goal.title,
    meta: plural((goal.tasks || []).filter((task) => !task.done).length, 'open task'),
  })),
])

/* The one pool the filters narrow. In the open reading a task ticked in this
   visit stays: it is struck through in place until the page is left. */
const pool = computed(() =>
  state.value === 'done'
    ? closedTasks()
    : allTasks().filter(({ task }) => !task.done || ticked.value.has(task.id)),
)

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return pool.value.filter((row) => {
    if (lateOnly.value && !(row.task.date && (daysTo(row.task.date) ?? 0) < 0)) return false
    if (goalFilter.value && row.goal?.id !== goalFilter.value) return false
    if (!q) return true
    return [row.task.title, row.task.entity, row.goal?.title, row.task.token?.label].some((value) =>
      String(value || '').toLowerCase().includes(q),
    )
  })
})

/** Priority first, then date inside the group; undated after dated. */
function order(a, b) {
  if (state.value === 'done') {
    return String(b.task.doneAt || '').localeCompare(String(a.task.doneAt || ''))
  }
  return (
    String(a.task.date || '9999-12-31').localeCompare(String(b.task.date || '9999-12-31')) ||
    String(a.task.title).localeCompare(String(b.task.title))
  )
}

const groups = computed(() =>
  PRIORITY_ORDER.map((priority) => {
    const rows = filtered.value.filter((row) => row.task.priority === priority)
    rows.sort(order)
    return {
      priority,
      rows,
      late: rows.filter((row) => row.task.date && (daysTo(row.task.date) ?? 0) < 0 && !row.task.done).length,
    }
  }).filter((group) => group.rows.length),
)

/** The open counts the eyebrow and the footer print: the workspace's, not the
    filter's, because the sentence is about the whole backlog. */
const totals = computed(() => {
  const counts = { open: 0, dated: 0, undated: 0, late: 0 }
  for (const { task } of openTasks()) {
    counts.open += 1
    if (!task.date) counts.undated += 1
    else {
      counts.dated += 1
      if ((daysTo(task.date) ?? 0) < 0) counts.late += 1
    }
  }
  return counts
})

const goalName = computed(() => goalOptions.value.find((option) => option.id === goalFilter.value)?.label || '')
const hasFilters = computed(() => Boolean(search.value.trim() || goalFilter.value || lateOnly.value))
const filteredTotal = computed(() => (state.value === 'done' ? closedTasks().length : pool.value.length))
const base = computed(() => pool.value)

function writeQuery(patch) {
  const query = { ...route.query }
  for (const [key, value] of Object.entries(patch)) {
    if (value) query[key] = String(value)
    else delete query[key]
  }
  router.replace({ name: 'tasks', params: { workspace: workspace.value }, query })
}

function setLate(value) {
  writeQuery({ late: value ? '1' : '' })
}

function setGoal(id) {
  goalFilter.value = id
  writeQuery({ goal: id })
}

function setSearch() {
  writeQuery({ q: search.value.trim() })
}

function clearFilters() {
  search.value = ''
  goalFilter.value = ''
  writeQuery({ late: '', q: '', goal: '', state: '' })
}

/* ── the strip ─────────────────────────────────────────────────────────────
   One field and Enter. `Enter` on empty or a single character writes nothing and
   keeps the caret where it is; `Esc` clears a draft, or leaves the field when it
   already is empty. The hint chips are spans, never controls in the tab order. */
async function addFromStrip() {
  if (saving.value) return
  const title = strip.value.trim()
  if (title.length <= 1) {
    stripEl.value?.focus()
    return
  }
  pageError.value = ''
  saving.value = true
  try {
    await createTask({ title, entity: '' }, workspace.value)
    strip.value = ''
  } catch (problem) {
    pageError.value = problem?.message || 'The task was not added.'
  } finally {
    saving.value = false
    stripEl.value?.focus()
  }
}

/** One handler for the field's two keys; a key typed here is never a command
    elsewhere on the page. */
function onStripKey(event) {
  if (event.key === 'Enter') {
    event.preventDefault()
    addFromStrip()
  } else if (event.key === 'Escape') {
    escapeStrip()
  }
}

function escapeStrip() {
  if (strip.value) strip.value = ''
  else stripEl.value?.blur()
}

/** `New task` and the empty state open the shipped dialog, not a second form. */
function openNew() {
  newOpen.value = true
}

/** The dialog's answer becomes one loose task: one field, no planning turn. */
async function submitNew(title, entity) {
  newOpen.value = false
  const value = String(title || '').trim()
  if (!value) return
  pageError.value = ''
  try {
    await createTask({ title: value, entity: String(entity || '').trim() }, workspace.value)
  } catch (problem) {
    pageError.value = problem?.message || 'The task was not added.'
  }
}

/**
 * The page's key. A modal owns the keyboard while it is open, and a key typed
 * into a field is text, not a command — both rules are DESIGN.md's.
 */
function onKey(event) {
  if (event.defaultPrevented) return
  if (dialogDepth()) return
  if (isEditable(event.target)) return
  if (matchesShortcut('inventory-search', event)) {
    event.preventDefault()
    focusSearch()
    return
  }
  if (matchesShortcut('task-new', event)) {
    event.preventDefault()
    openNew()
  }
}

/* The same field every roster keeps: the catalog's key focuses it, and the id is
   the app-wide `inventory-search`. */
function focusSearch() {
  const input = searchEl.value
  if (!(input instanceof HTMLInputElement)) return
  input.focus()
  input.select()
}

function reload() {
  loadGoals(workspace.value).catch(() => {})
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

/* ── the tick ──────────────────────────────────────────────────────────────
   The write lands first in the row; the answer replaces the list a moment later,
   so a refusal puts the row back exactly as the file has it. A ticked row stays
   in place (that is why `ticked` exists) until the page is left. */
async function tick(row, done) {
  tickError.value = ''
  if (state.value === 'done') {
    try {
      await tickTaskById(row.task.id, done, workspace.value)
    } catch (problem) {
      tickError.value = problem?.message || 'The tick was not saved.'
    }
    return
  }
  const next = new Set(ticked.value)
  next.add(row.task.id)
  ticked.value = next
  try {
    await tickTaskById(row.task.id, true, workspace.value)
  } catch (problem) {
    const back = new Set(ticked.value)
    back.delete(row.task.id)
    ticked.value = back
    tickError.value = problem?.message || 'That tick was not saved.'
  }
}

/** Undo un-ticks every task ticked in this visit, and the rows return in place. */
async function undo() {
  const ids = [...ticked.value]
  ticked.value = new Set()
  tickError.value = ''
  for (const id of ids) {
    try {
      await tickTaskById(id, false, workspace.value)
    } catch (problem) {
      tickError.value = problem?.message || 'The tick was not saved.'
    }
  }
}

/* ── the row's own dialog ──────────────────────────────────────────────────
   Editing is local: no planning turn, and priority, effort, entity and date live
   here rather than in a second copy of the add form. */
const entityOptions = computed(() =>
  (hub.agents || []).map((entry) => ({
    id: entry.id || entry.name,
    label: entry.name,
    meta: entry.harnessLabel,
  })),
)
const agent = computed(() => hub.agents?.[0] || {})

/**
 * "Chat with" starts a real session, not a drawer: the dialog asks which entity,
 * machine, harness and model, shows the task as the first message, and Start
 * creates the thread. A loose task uses the workspace's default entity — the same
 * one the Add-a-task dialog now starts on.
 */
function chatAbout({ goal: parent, task }) {
  pageError.value = ''
  sessionEntity.value = task.entity || agent.value.id || agent.value.name || ''
  sessionText.value = taskChatText(task, parent)
  sessionOpen.value = true
}

function onSessionCreated(thread) {
  sessionOpen.value = false
  if (thread?.id) {
    router.push({ name: 'chat', params: { workspace: workspace.value }, query: { thread: thread.id } })
  }
}

/** Reading a detail is free and it is the app's one artifact reader: a plan is a
    file on the shelf, so it opens where every other file opens. */
function openDetail({ task }) {
  const id = task?.detail?.brief?.id
  if (id) openArtifactPreview(id)
}

/** The goal the row being edited belongs to, so the band can name it and link
    there. A loose row has none, and then the band draws no goal at all. */
const ownerOfEditing = computed(() => {
  const id = editing.value?.id
  if (!id) return null
  return goals.items.find((goal) => (goal.tasks || []).some((task) => task.id === id)) || null
})

const readOnly = (goal) =>
  Boolean(goal?.privacy === 'workspace' && goal.owner && goal.owner !== hub.session?.email)
const ownerName = (goal) => String(goal?.owner || '').split('@')[0] || 'Its owner'

async function saveTask(patch) {
  const row = editing.value
  if (!row) return
  pageError.value = ''
  try {
    await updateTaskById(row.id, patch, workspace.value)
    editing.value = null
  } catch (problem) {
    pageError.value = problem?.message || 'The task was not saved.'
  }
}

async function remove(row) {
  pageError.value = ''
  try {
    await removeTaskById(row.task.id, workspace.value)
  } catch (problem) {
    pageError.value = problem?.message || 'The task was not removed.'
  }
}
</script>

<template>
  <div class="view detail-view">
    <!-- The bar and the band are siblings under `.detail-view`: `directory.css`
         hands every other child the reading measure and a 20px margin, so the bar
         must stay outside the band to run the window's full width. -->
    <TasksSubnav>
      <template #actions>
        <button
          class="btn btn-sm"
          type="button"
          :disabled="goals.loading"
          :title="`Read ${folder} again`"
          @click="reload"
        >
          <UiIcon name="refresh" />
          {{ goals.loading ? 'Reading…' : 'Reload' }}
        </button>
        <button class="btn btn-sm btn-primary" type="button" @click="openNew">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
            <path d="M8 3.5v9M3.5 8h9" />
          </svg>
          New task<span class="btn-kbd">{{ newKey }}</span>
        </button>
      </template>
    </TasksSubnav>

    <div class="ent-band goals-page tasks-band">
      <!-- The cabinet, in the entities index's material: what the backlog holds,
           one measure for the rows a date can place, and the facts as keys. -->
      <section class="ent-hero" aria-labelledby="tasks-title">
        <div class="ent-hero-id">
          <span class="ent-crest" aria-hidden="true"><VoxelMark shape="blade" /></span>
          <div class="ent-hero-main">
            <p class="eyebrow">Workspace · Tasks</p>
            <h1 id="tasks-title">Tasks</h1>
            <p class="ent-lede">
              Every open task in <code class="mono">{{ folder }}</code>, grouped by priority and sorted
              by date inside the group. A task can belong to a goal, or stand alone.
            </p>
          </div>
        </div>

        <div v-if="!goals.error" class="ent-meter" role="group" aria-label="Dated tasks">
          <div class="ent-meter-lv"><span>OPEN</span><b>{{ dash(totals.open) }}</b></div>
          <div class="ent-meter-main">
            <div class="ent-meter-head">
              <span>Rows with a date</span>
              <b>{{ dash(totals.dated) }} / {{ dash(totals.open) }}</b>
            </div>
            <div
              class="ent-meter-track"
              role="progressbar"
              :aria-valuemin="0"
              :aria-valuemax="Math.max(totals.open, 1)"
              :aria-valuenow="totals.dated"
              :aria-valuetext="`${totals.dated} of ${totals.open} open tasks have a date`"
            >
              <i :style="{ width: `${datedPct}%` }"></i>
            </div>
            <div class="ent-meter-foot"><span>{{ meterFoot }}</span></div>
          </div>
        </div>
      </section>

      <section class="ent-strip" aria-label="This backlog">
        <dl class="ent-facts">
          <div>
            <dt>Folder</dt>
            <dd class="mono" :title="folder">{{ folder }}</dd>
          </div>
          <div>
            <dt>Open</dt>
            <dd><b>{{ dash(totals.open) }}</b> {{ word(totals.open, 'task', 'tasks') }}</dd>
          </div>
          <div v-if="!reading && totals.late">
            <dt>Late</dt>
            <dd><b>{{ totals.late }}</b> {{ word(totals.late, 'task', 'tasks') }}</dd>
          </div>
          <div>
            <dt>Undated</dt>
            <dd><b>{{ dash(totals.undated) }}</b> {{ word(totals.undated, 'task', 'tasks') }}</dd>
          </div>
          <div>
            <dt>Ticked</dt>
            <dd><b>{{ dash(closed) }}</b> {{ word(closed, 'task', 'tasks') }}</dd>
          </div>
          <div>
            <dt>Goals</dt>
            <dd><b>{{ dash(goalCount) }}</b> open</dd>
          </div>
          <div>
            <dt>Next due</dt>
            <dd>{{ nextDue }}</dd>
          </div>
        </dl>
      </section>

      <div v-if="pageError" class="errbar" role="status">
        <b>That change was not saved.</b>
        <p>{{ pageError }}</p>
      </div>

      <div v-if="tickError" class="errbar" role="status">
        <b>That tick was not saved.</b>
        <p>{{ tickError }}</p>
      </div>

      <!-- Precedence: the read's failure > reading > nothing yet > no results >
           the rows. The skeleton keeps the table's own grid. -->
      <div v-if="goals.error" class="ent-ribbon" role="status">
        <div class="ent-ribbon-b">
          <b>Your tasks file could not be read</b>
          <p class="mono">{{ goals.error }} The file is still on disk and nothing was changed.</p>
        </div>
        <button class="btn btn-sm" type="button" @click="reload">Try again</button>
      </div>

      <div v-else-if="!goals.loaded" class="bt" aria-busy="true" aria-label="Reading the tasks">
        <div class="bt-head">
          <span></span><span>Priority</span><span>Task</span><span class="h5">Goal</span><span>Entity</span><span class="r">Date</span><span></span>
        </div>
        <div v-for="n in 5" :key="n" class="bt-row"><span class="skel" :style="{ width: `${68 - n * 6}%`, height: '10px' }"></span></div>
      </div>

      <div v-else-if="state !== 'done' && !totals.open && !ticked.size" class="empty-note">
        <b>No open task</b>
        Nothing is waiting on you. A task arrives three ways: you add one, a goal you create writes its
        plan into this page, or an agent hands one over at the end of a chat.
        <div class="empty-actions">
          <button class="btn btn-sm" type="button" @click="openNew">Add the first task</button>
          <router-link class="btn btn-sm" :to="{ name: 'goal-new', params: { workspace } }">Create a goal</router-link>
        </div>
      </div>

      <template v-else>
        <div class="ent-tool">
          <label class="ent-search">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
              <circle cx="7" cy="7" r="4.2" />
              <path d="M10.2 10.2L14 14" />
            </svg>
            <input
              id="inventory-search"
              ref="searchEl"
              v-model="search"
              type="search"
              placeholder="Search tasks, entities, goals"
              aria-label="Search the tasks"
              autocomplete="off"
              spellcheck="false"
              @input="setSearch"
            />
            <kbd class="search-kbd" aria-hidden="true">{{ searchKey }}</kbd>
          </label>
          <PickMenu head="Goal" :options="goalOptions" :model-value="goalFilter" @update:model-value="setGoal" />
          <div class="ent-seg" role="group" aria-label="Which tasks">
            <button type="button" :aria-pressed="state === 'open'" @click="writeQuery({ state: '' })">
              Open <b>{{ totals.open }}</b>
            </button>
            <button type="button" :aria-pressed="state === 'done'" @click="writeQuery({ state: 'done' })">
              Done <b>{{ closed }}</b>
            </button>
          </div>
          <div class="ent-seg" role="group" aria-label="Late tasks">
            <button type="button" :aria-pressed="lateOnly" @click="setLate(!lateOnly)">
              Late <b>{{ totals.late }}</b>
            </button>
          </div>
          <span class="ent-count">showing <b>{{ filtered.length }}</b> of {{ filteredTotal }}</span>
        </div>

        <div class="qadd" :data-focus="stripFocused ? '1' : undefined">
          <span class="plus" aria-hidden="true">+</span>
          <input
            ref="stripEl"
            v-model="strip"
            type="text"
            aria-label="Add a task"
            placeholder="Add a task and press Enter"
            @keydown="onStripKey"
            @focus="stripFocused = true"
            @blur="stripFocused = false"
          />
          <span class="qadd-hint" data-hint="priority" aria-hidden="true">Normal</span>
          <span class="qadd-hint" data-hint="goal" aria-hidden="true">no goal</span>
          <span class="qadd-hint" aria-hidden="true">{{ saving ? 'saving…' : 'enter add' }}</span>
        </div>

        <div v-if="!filtered.length" class="empty-note">
          <template v-if="state === 'done' && !hasFilters">
            <b>Nothing ticked</b>
            No task has been ticked yet. A tick moves a task here from the backlog, newest first.
          </template>
          <template v-else>
            <b>Nothing matches</b>
            No task answers
            <template v-if="search.trim()">to “{{ search.trim() }}”</template>
            <template v-else>to that filter</template>
            <template v-if="goalName"> with the goal filter on {{ goalName }}</template>
            <template v-if="lateOnly"> and the late filter</template>.
            Clear them to see all {{ filteredTotal }}.
            <div class="empty-actions">
              <button class="btn btn-sm" type="button" @click="clearFilters">Clear the filters</button>
            </div>
          </template>
        </div>

        <div v-else class="bt">
          <div class="bt-head">
            <span></span><span>Priority</span><span>Task</span><span class="h5">Goal</span><span>Entity</span><span class="r">{{ state === 'done' ? 'Ticked' : 'Date' }}</span><span></span>
          </div>
          <div class="bt-scroll">
            <template v-for="group in groups" :key="group.priority">
              <div class="bt-group">
                <span :data-p="group.priority">{{ priorityWord(group.priority) }}</span>
                <span class="c">
                  <template v-if="state === 'done'">{{ plural(group.rows.length, 'ticked', 'ticked') }}</template>
                  <template v-else>{{ group.rows.length }} open<template v-if="group.late"> · {{ group.late }} late</template></template>
                </span>
              </div>
              <ul class="tasks bt-list">
                <TaskRow
                  v-for="{ goal: parent, task } in group.rows"
                  :key="task.id"
                  :task="task"
                  show-goal
                  show-entity
                  :show-source="false"
                  :allow-brief="false"
                  :date-is-ticked="state === 'done'"
                  :goal-title="parent?.title || ''"
                  :editable="!readOnly(parent)"
                  :readonly="readOnly(parent)"
                  :readonly-owner="readOnly(parent) ? ownerName(parent) : ''"
                  :data-ticked="ticked.has(task.id) ? '1' : undefined"
                  allow-chat
                  @tick="tick({ goal: parent, task }, $event)"
                  @edit="editing = task"
                  @detail="openDetail({ task })"                  @remove="remove({ goal: parent, task })"
                  @chat="chatAbout({ goal: parent, task })"
                />
              </ul>
            </template>
          </div>
          <div class="bt-foot">
            <template v-if="state === 'done'">
              {{ plural(base.length, 'ticked', 'ticked') }} · newest tick first · the tick re-opens the task
            </template>
            <template v-else>
              {{ totals.open }} open · <b>{{ totals.dated }}</b> dated, <b>{{ totals.undated }}</b> undated,
              <b>{{ totals.late }}</b> late · a ticked task moves to Done on this page
            </template>
            <span v-if="ticked.size" class="tick-strip" aria-live="polite">
              · <b>{{ plural(ticked.size, 'ticked', 'ticked') }}</b> ·
              <button class="lnk" type="button" @click="undo">Undo</button>
            </span>
          </div>
        </div>
      </template>
    </div>

    <TaskDialog
      :open="newOpen"
      :agent="agent"
      :harness="agent.harness || ''"
      :entity="agent.id || agent.name || ''"
      :plan-size="openTaskCount()"
      :entity-options="entityOptions"
      @close="newOpen = false"
      @submit="submitNew"
    />

    <NewThreadDialog
      :open="sessionOpen"
      :defaults="{ entity: sessionEntity }"
      :message="sessionText"
      @close="sessionOpen = false"
      @created="onSessionCreated"
    />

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

    <!-- The one artifact reader, mounted here because `Read the detail` and the
         dialog's `Open` both hand the plan to it — a surface that opens a file
         must be the surface that draws it (`GoalView` does the same). -->
    <ArtifactDialog />
  </div>
</template>
