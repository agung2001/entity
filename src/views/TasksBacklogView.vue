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
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import GoalBackdrop from '@/components/goal/GoalBackdrop.vue'
import NewThreadDialog from '@/components/NewThreadDialog.vue'
import PickMenu from '@/components/PickMenu.vue'
import TaskDialog from '@/components/goal/TaskDialog.vue'
import TaskEditDialog from '@/components/goal/TaskEditDialog.vue'
import TaskRow from '@/components/goal/TaskRow.vue'
import TasksSubnav from '@/components/goal/TasksSubnav.vue'
import { dialogDepth } from '@/composables/useDialog'
import { PRIORITY_ORDER, daysTo, priorityWord, taskChatText } from '@/lib/goals'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { plural } from '@/lib/transfer'
import { hub } from '@/stores/hub'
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
  const el = event.target
  if (el instanceof Element && el.closest('input, textarea, select, [contenteditable="true"]')) return
  if (matchesShortcut('task-new', event)) {
    event.preventDefault()
    openNew()
  }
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
  <div class="view detail-view goals-stage">
    <GoalBackdrop variant="sky" />
    <TasksSubnav />
    <div class="goals-page">

      <header class="page-head">
        <div>
          <div class="board-eyebrow">
            Tasks <b aria-hidden="true">·</b>
            {{ goals.loaded ? `${totals.open} open` : 'reading' }}
            <template v-if="goals.loaded && totals.late"><b aria-hidden="true">·</b> {{ totals.late }} late</template>
            <template v-if="goals.loaded && totals.undated"><b aria-hidden="true">·</b> {{ totals.undated }} no date</template>
          </div>
          <h1>Tasks</h1>
          <p class="page-sub">
            Every open task in this workspace, grouped by priority and sorted by date inside the group. A
            task can belong to a goal, or stand alone.
          </p>
        </div>
        <div class="head-actions">
          <button class="btn btn-primary" type="button" @click="openNew">
            New task<span class="btn-kbd">{{ newKey }}</span>
          </button>
        </div>
      </header>

      <div v-if="pageError" class="errbar" role="status">
        <b>That change was not saved.</b>
        <p>{{ pageError }}</p>
      </div>

      <div v-if="tickError" class="errbar" role="status">
        <b>That tick was not saved.</b>
        <p>{{ tickError }}</p>
      </div>

      <div v-if="goals.error" class="errbar" role="status">
        <b>Could not read the tasks.</b>
        <p>{{ goals.error }} The file is still on disk and nothing was changed.</p>
      </div>

      <div v-else-if="!goals.loaded" class="bt" aria-busy="true" aria-label="Reading the tasks">
        <div v-for="n in 5" :key="n" class="bt-row"><span class="skel" :style="{ width: `${68 - n * 6}%`, height: '10px' }"></span></div>
      </div>

      <div v-else-if="state !== 'done' && !totals.open && !ticked.size" class="blank">
        <h3>No open task</h3>
        <p>
          Nothing is waiting on you. A task arrives three ways: you add one, a goal you create writes its
          plan into this page, or an agent hands one over at the end of a chat.
        </p>
        <div class="row">
          <button class="btn btn-primary" type="button" @click="openNew">Add the first task</button>
          <router-link class="btn" :to="{ name: 'goal-new', params: { workspace } }">Create a goal</router-link>
        </div>
      </div>

      <template v-else>
        <div class="filters">
          <label class="bt-search">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <circle cx="7" cy="7" r="4.4" /><path d="M10.4 10.4L14 14" />
            </svg>
            <input
              v-model="search"
              type="search"
              placeholder="Search tasks, entities, goals"
              aria-label="Search the tasks"
              @input="setSearch"
            />
          </label>
          <PickMenu head="Goal" :options="goalOptions" :model-value="goalFilter" @update:model-value="setGoal" />
          <button
            class="tok"
            type="button"
            :aria-pressed="lateOnly ? 'true' : 'false'"
            :data-state="lateOnly ? 'missing' : undefined"
            @click="setLate(!lateOnly)"
          >
            <span class="l">late</span>
          </button>
          <span class="seg" role="group" aria-label="Which tasks">
            <button type="button" :aria-pressed="state === 'open' ? 'true' : 'false'" @click="writeQuery({ state: '' })">
              Open {{ totals.open }}
            </button>
            <button type="button" :aria-pressed="state === 'done' ? 'true' : 'false'" @click="writeQuery({ state: 'done' })">
              Done {{ goals.loaded ? closedTasks().length : 0 }}
            </button>
          </span>
          <span class="spacer"></span>
          <span class="list-meta">showing <b>{{ filtered.length }}</b> of {{ filteredTotal }}</span>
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

        <div v-if="!filtered.length" class="blank">
          <template v-if="state === 'done' && !hasFilters">
            <h3>Nothing ticked</h3>
            <p>No task has been ticked yet. A tick moves a task here from the backlog, newest first.</p>
          </template>
          <template v-else>
            <h3>Nothing matches</h3>
            <p>
              No task answers
              <template v-if="search.trim()">to “{{ search.trim() }}”</template>
              <template v-else>to that filter</template>
              <template v-if="goalName"> with the goal filter on {{ goalName }}</template>
              <template v-if="lateOnly"> and the late filter</template>.
              Clear them to see all {{ filteredTotal }}.
            </p>
            <div class="row">
              <button class="btn" type="button" @click="clearFilters">Clear the filters</button>
            </div>
          </template>
        </div>

        <div v-else class="bt">
          <div class="bt-head">
            <span></span><span>Priority</span><span>Task</span><span class="h5">Goal</span><span>Entity</span><span class="r">{{ state === 'done' ? 'Ticked' : 'Date' }}</span><span></span>
          </div>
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
                @remove="remove({ goal: parent, task })"
                @chat="chatAbout({ goal: parent, task })"
              />
            </ul>
          </template>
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
