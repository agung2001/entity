<script setup>
/**
 * One goal (§F5) — four cards, one bar, one list, and the two panels that answer
 * "where is this from" and "what do I do next".
 *
 * The tick is the action: it writes one task and one boolean, and because the
 * backlog and the calendar read the same task object, both move without a
 * Refresh. `Refresh` is the only thing that may change `.goalbar .big`; a local
 * edit moves the count beside it and leaves the bar alone, and the footnote says
 * so. Read-only (a workspace goal opened by someone who is not its owner) keeps
 * the tick as `aria-disabled`, drops `.tmenu` and `+ task` from the DOM, and names
 * the owner in a `.notebar` (§F5r).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DraftCalendar from '@/components/goal/DraftCalendar.vue'
import DraftShape from '@/components/goal/DraftShape.vue'
import GoalBackdrop from '@/components/goal/GoalBackdrop.vue'
import GoalBar from '@/components/goal/GoalBar.vue'
import GoalChatDrawer from '@/components/goal/GoalChatDrawer.vue'
import GoalCustomizeDialog from '@/components/goal/GoalCustomizeDialog.vue'
import GoalsSubnav from '@/components/goal/GoalsSubnav.vue'
import NavIcon from '@/components/NavIcon.vue'
import NewThreadDialog from '@/components/NewThreadDialog.vue'
import RemoveTaskDialog from '@/components/goal/RemoveTaskDialog.vue'
import TaskBriefDialog from '@/components/goal/TaskBriefDialog.vue'
import TaskDialog from '@/components/goal/TaskDialog.vue'
import TaskEditDialog from '@/components/goal/TaskEditDialog.vue'
import TaskRow from '@/components/goal/TaskRow.vue'
import UiIcon from '@/components/UiIcon.vue'
import { ago, hub } from '@/stores/hub'
import { markFor, moodGlyph } from '@/composables/entityMark'
import { onRunEvent } from '@/composables/localBridge'
import { BRIEF_PARALLEL, applyOps, barOf, blankTask, countsOf, day, effortWord, nextSeq, numberOf, priorityWord } from '@/lib/goals'
import { plural } from '@/lib/transfer'
import { archiveGoal, goals, loadChats, loadGoalImage, loadGoals, refreshGoal, restoreGoal, saveChats, saveGoalImage, tickTask, updateGoal, writeTaskBrief } from '@/stores/goals'

const route = useRoute()
const router = useRouter()

const busy = ref(false)
const refreshing = ref(false)
const refreshingError = ref('')
const pageError = ref('')
const removeTarget = ref(null)
/* the plan's conversation, per entity — read when the drawer opens, saved after
   every turn so a reload keeps what was said */
const chats = ref({})
const chatOpen = ref(false)
const customizeOpen = ref(false)
const customizeError = ref('')
const editingTitle = ref(false)
const titleDraft = ref('')
const titleInput = ref(null)
/* the stored picture, fetched only when the backdrop is the image */
const imageData = ref('')
/* the plan is read the way step 2 reads it: a table or a calendar */
const planView = ref('list')
const taskOpen = ref(false)
const editingTask = ref(null)
const briefTarget = ref(null)
/* After Create, one brief per task is written here, with the same live log the
   draft shows: this page is the one that can watch a turn and say how long. */
const briefRun = ref(null)
let briefClock = null
let briefEvents = null
let briefTimer = null

const workspace = computed(() => String(route.params.workspace || hub.workspace || ''))
const goal = computed(() => goals.items.find((entry) => entry.id === String(route.params.id || '')))
const owner = computed(() => Boolean(goal.value?.owner) && goal.value.owner !== String(hub.session?.email || ''))
const readOnly = computed(() => goal.value?.privacy === 'workspace' && owner.value)
const archived = computed(() => Boolean(goal.value?.archivedAt))
const editable = computed(() => Boolean(goal.value) && !readOnly.value)
const counts = computed(() => countsOf(goal.value))
const bar = computed(() => barOf(goal.value))
/** The plan in the order it was planned.
 *
 * The rows carry `#1…` numbers and the drawer, the chat and the brief all name a
 * task by its number, so re-sorting the table by urgency made the page print
 * `#1, #3, #2` — the numbers read as a bug and the plan's order (which the
 * planner was asked to choose) disappeared. Priority is a column, not the sort.
 */
const sortedTasks = computed(() =>
  [...(goal.value?.tasks || [])].sort((a, b) => Number(a.seq || 0) - Number(b.seq || 0)),
)
/** The plan's own entities: who wrote it, and who the rows may go to. */
const agents = computed(() => hub.agents || [])
const agent = computed(
  () => agents.value.find((entry) => (entry.id || entry.name) === goal.value?.plannedBy) || agents.value[0] || {},
)
const entityOptions = computed(() =>
  agents.value.map((entry) => ({
    id: entry.id || entry.name,
    label: entry.name,
    meta: entry.harnessLabel,
    glyph: moodGlyph(markFor(hub.workspace, entry.id || entry.name, entry.mark).mood),
  })),
)
const taskEntityOptions = computed(() => {
  const names = goal.value?.scope === 'only' ? goal.value?.entities || [] : []
  return names.length
    ? entityOptions.value.filter((option) => names.some((name) => String(name).toLowerCase() === option.label.toLowerCase()))
    : entityOptions.value
})
const ownerName = computed(() => String(goal.value?.owner || '').split('@')[0] || 'Its owner')
/** A constraint worth printing in the eyebrow; automatic needs no sentence. */
const scopeLabel = computed(() => {
  if (goal.value?.scope !== 'only') return ''
  const names = (goal.value.entities || []).join(', ')
  return names ? `only ${names}` : 'nobody assigned'
})
/** The same five numbers step 2 prints, with the same one-line reading. */
const statCells = computed(() => [
  {
    label: 'Done',
    value: `${counts.value.done} / ${counts.value.all}`,
    tip: 'Tasks ticked. A tick is local and moves this at once.',
  },
  {
    label: 'Open',
    value: counts.value.open,
    tip: 'Tasks still to do, dated or not.',
  },
  {
    label: 'Late',
    value: counts.value.late,
    tip: 'Past their date and still open.',
  },
  {
    label: 'Deadline',
    value: bar.value.left === null ? '—' : `${Math.abs(bar.value.left)} ${Math.abs(bar.value.left) === 1 ? 'day' : 'days'}`,
    tip: bar.value.missed ? 'Past the deadline and still open.' : 'Until the goal’s own date. A tick never moves it.',
  },
])

onMounted(async () => {
  if (!goals.loaded || goals.workspace !== workspace.value) await loadGoals(workspace.value)
  /* The create page hands over `?briefs=1`; the flag is removed before the run
     starts, so a reload does not spend the turns twice. A direct URL waits for
     the goal list, because the flag is a promise the page has to honour. */
  if (String(route.query.briefs || '') === '1' && goal.value) {
    const query = { ...route.query }
    delete query.briefs
    router.replace({ name: 'goal', params: { workspace: workspace.value, id: goal.value.id }, query })
    await nextTick()
    startBriefRun(goal.value?.tasks)
  }
})

onBeforeUnmount(stopBriefRun)

watch(
  () => goal.value?.id,
  async (id) => {
    if (!id) return
    chats.value = await loadChats(id, workspace.value)
  },
  { immediate: true },
)

const backdrop = computed(() => String(goal.value?.appearance?.backdrop || 'none'))

/** The picture is read with the goal, not only when it is on screen: the
    Customize dialog offers it back after a season of Sky. */
watch(
  () => goal.value?.id,
  async (id) => {
    if (!id) return
    imageData.value = await loadGoalImage(id, workspace.value)
  },
  { immediate: true },
)

/** The paragraph the plan was decided on; older goals have none, so the page
    says the state in one line instead of inventing a summary. */
const summaryText = computed(() => {
  const saved = String(goal.value?.summary || '').trim()
  if (saved) return saved
  const next = goal.value?.read?.next?.title
  return `${counts.value.open} open task${counts.value.open === 1 ? '' : 's'}, ${counts.value.late} past ${
    counts.value.late === 1 ? 'its date' : 'their date'
  }.${next ? ` The next row is “${next}”.` : ' A Refresh reads the next row from GOAL.js.'}`
})

function openCustomize() {
  customizeError.value = ''
  customizeOpen.value = true
}

async function applyAppearance(patch) {
  if (!goal.value) return
  busy.value = true
  customizeError.value = ''
  pageError.value = ''
  try {
    if (patch.image !== undefined) {
      const answer = await saveGoalImage(goal.value.id, patch.image, workspace.value)
      imageData.value = String(answer?.image || '')
    }
    await updateGoal(goal.value.id, { appearance: patch.appearance }, workspace.value)
    customizeOpen.value = false
  } catch (problem) {
    customizeError.value = problem?.message || 'The appearance was not saved.'
  } finally {
    busy.value = false
  }
}

/** The name is the one field of the goal you can change without a dialog. */
function startTitle() {
  if (!editable.value) return
  titleDraft.value = String(goal.value?.title || '')
  editingTitle.value = true
  nextTick(() => titleInput.value?.select?.())
}

async function commitTitle() {
  if (!editingTitle.value) return
  const next = titleDraft.value.trim()
  editingTitle.value = false
  if (!next || next === goal.value?.title) return
  await save({ title: next })
}

function cancelTitle() {
  editingTitle.value = false
}

/** A field's Escape is a revert, not a dismissible surface — the same split the
    task row's title field makes. */
function onTitleKey(event) {
  if (event.key === 'Enter') {
    event.preventDefault()
    commitTitle()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    cancelTitle()
  }
}

function stopBriefRun() {
  if (briefClock) clearInterval(briefClock)
  if (briefTimer) clearTimeout(briefTimer)
  briefClock = null
  briefTimer = null
  briefEvents?.()
  briefEvents = null
}

/** One turn per task, in order, on the page that just appeared. A failure is
    counted and skipped: one bad brief must not stop the rest of the plan. */
async function startBriefRun(tasks) {
  const pending = (tasks || []).filter((task) => !task.brief)
  if (!pending.length || !goal.value) return
  stopBriefRun()
  const parallel = Math.min(BRIEF_PARALLEL, pending.length)
  briefRun.value = {
    total: pending.length,
    parallel,
    index: 0,
    completed: 0,
    current: '',
    seconds: 0,
    steps: [],
    failed: [],
    done: false,
  }
  /* mutate the ref's proxy, not the raw object: a raw write updates the value
     but never tells the page, which is how a finished run stayed invisible */
  const run = briefRun.value
  const started = Date.now()
  const seqByDraft = new Map(pending.map((task) => [`brief-${task.id}`, task.seq]))
  briefClock = setInterval(() => {
    run.seconds = Math.round((Date.now() - started) / 1000)
  }, 1000)
  briefEvents = onRunEvent((event) => {
    if (!event || event.kind !== 'goal.brief' || event.phase !== 'step' || !event.data) return
    if (event.data.type === 'status') return
    const seq = seqByDraft.get(String(event.draftId || ''))
    const step = {
      tool: `${seq ? `#${seq} · ` : ''}${String(event.data.tool || '')}`,
      detail: String(event.data.detail || '').slice(0, 160),
    }
    run.steps = [...run.steps.slice(-3), step]
  })
  /* A goal can have many tasks; the planner's rows are independent, so the turns
     run in a small pool instead of a queue. The receipt names the pool size. */
  const queue = [...pending]
  const worker = async () => {
    while (queue.length) {
      const task = queue.shift()
      run.index += 1
      run.current = `${task.seq ? `#${task.seq} ` : ''}${task.title}`
      try {
        await writeTaskBrief(
          goal.value.id,
          task.id,
          { format: 'html', harness: harnessFor(task) },
          workspace.value,
        )
      } catch {
        run.failed.push(task.title)
      }
      run.completed += 1
    }
  }
  await Promise.all(Array.from({ length: parallel }, worker))
  stopBriefRun()
  run.done = true
  run.steps = []
  briefTimer = setTimeout(() => {
    briefRun.value = null
  }, run.failed.length ? 12000 : 4500)
}

const harnessFor = (task) => {
  const name = String(task?.entity || goal.value?.plannedBy || '')
  const agents = hub.agents || []
  const agent = agents.find((entry) => entry.name === name) || agents.find((entry) => entry.name === goal.value?.plannedBy)
  return String(agent?.harness || goal.value?.harness || '')
}

async function save(patch) {
  if (!goal.value) return
  busy.value = true
  pageError.value = ''
  try {
    await updateGoal(goal.value.id, patch, workspace.value)
  } catch (problem) {
    pageError.value = problem?.message || 'The change was not saved.'
  } finally {
    busy.value = false
  }
}

const tasksWith = (task, patch) =>
  (goal.value?.tasks || []).map((entry) => (entry.id === task.id ? { ...entry, ...patch } : entry))

async function patchTask(task, patch) {
  if (!editable.value) return
  await save({ tasks: tasksWith(task, patch) })
}

function askRemove(task) {
  if (!editable.value) return
  removeTarget.value = task
}

/** Confirmed on the task's own words: this write is stored the moment it lands. */
async function removeTask() {
  const task = removeTarget.value
  if (!editable.value || !task || task.locked) return
  removeTarget.value = null
  await save({ tasks: (goal.value?.tasks || []).filter((entry) => entry.id !== task.id) })
}

function openAdd() {
  if (!editable.value) return
  taskOpen.value = true
}

/** The composer's answer becomes a row: one local write, no planning turn. */
async function submitTask(text, entityName, attached = []) {
  taskOpen.value = false
  if (!editable.value) return
  const title = String(text || '').trim()
  if (!title) return
  const first = Array.isArray(attached) ? attached[0] : null
  const token = first
    ? {
        kind: String(first.kind || 'file'),
        label: String(first.name || first.value || first.label || ''),
        value: String(first.value || ''),
      }
    : { kind: 'draft', label: '', value: '' }
  await save({
    tasks: [
      ...(goal.value?.tasks || []),
      {
        ...blankTask('normal'),
        seq: nextSeq(goal.value?.tasks),
        title,
        entity: String(entityName || '').trim(),
        token,
      },
    ],
  })
}

/** The brief dialog is the page's, not the editor's: the brief outlives the
    field edits, and opening one must not leave a second dialog underneath. */
function openBrief(task) {
  if (!task) return
  briefTarget.value = task
}

function openBriefFromEdit() {
  const task = editingTask.value
  editingTask.value = null
  openBrief(task)
}

function openTaskEdit(task) {
  if (!editable.value || !task || task.locked) return
  editingTask.value = task
}

async function saveTask(patch) {
  const task = editingTask.value
  editingTask.value = null
  if (!task) return
  await patchTask(task, patch)
}

/** A lock is the plan's promise, not its progress: a locked row can be ticked,
    but not re-worded, re-dated or removed until it is unlocked. */
async function toggleLock(task) {
  if (!editable.value || !task) return
  await patchTask(task, { locked: !task.locked })
}

/**
 * A task's own entity is the one that should do it, so the row can open that
 * conversation with the task already written into its composer. The thread is a
 * normal one in the rail: this seeds a draft, it does not start a turn.
 */
/* A task's conversation is a session like any other: the dialog asks which
   entity, harness and model, shows the instruction it will send, and Start
   creates the thread. The instruction names the goal — `goal:` is the context,
   so the entity is not reading a task that fell out of a plan. */
const sessionOpen = ref(false)
const sessionEntity = ref('')
const sessionText = ref('')

/* A task's title is data, not a command. The mention grammar reads every bare
   `@word` as an entity (and refuses the whole message when no such entity
   exists), so a title like "the @mention and slash pickers" would stop the
   session before it started. Quoting the token keeps the words and takes the
   `@` out of mention syntax: `@` after a quotation mark is not a mention. */
function quoted(text) {
  return String(text || '').replace(/(^|[\s(\[])(@\S+)/g, '$1‘$2’')
}

function chatAbout(task) {
  if (!task?.entity || !goal.value) return
  pageError.value = ''
  const brief = task.brief?.id ? [`brief: ${task.brief.id}`] : []
  sessionEntity.value = task.entity
  sessionText.value = [
    `goal: ${quoted(goal.value.title)}${goal.value.deadline ? ` — due ${day(goal.value.deadline)}` : ''}`,
    `task #${numberOf(task)} of ${goal.value.tasks.length}: ${quoted(task.title)}`,
    ...brief,
    '',
    "Let's work on this task together. Start by telling me how you'd approach it.",
  ].join('\n')
  sessionOpen.value = true
}

function onSessionCreated(thread) {
  sessionOpen.value = false
  if (thread?.id) {
    router.push({ name: 'chat', params: { workspace: workspace.value }, query: { thread: thread.id } })
  }
}

async function tick(task, done) {
  if (!editable.value) return
  pageError.value = ''
  try {
    await tickTask(goal.value.id, task.id, done, workspace.value)
  } catch (problem) {
    pageError.value = problem?.message || 'The tick was not saved.'
  }
}

async function refresh() {
  if (refreshing.value) return
  refreshing.value = true
  refreshingError.value = ''
  pageError.value = ''
  try {
    const answer = await refreshGoal(goal.value.id, workspace.value)
    refreshingError.value = answer?.error || ''
  } catch (problem) {
    pageError.value = problem?.message || 'The read could not run.'
  } finally {
    refreshing.value = false
  }
}

function onChats(next) {
  chats.value = next
  if (goal.value) saveChats(goal.value.id, next, workspace.value)
}

/** The card's proposal is one write, like any other plan edit — tasks and the
    sentence together, so a row never lands under a sentence nobody accepted. */
async function applyProposal(proposal) {
  if (!editable.value) return
  const patch = {}
  const nextSentence = String(proposal?.sentence || '').trim()
  if (nextSentence) patch.sentence = nextSentence
  const ops = Array.isArray(proposal?.ops) ? proposal.ops : []
  if (ops.length) patch.tasks = applyOps(goal.value?.tasks || [], ops)
  if (!Object.keys(patch).length) return
  await save(patch)
}

async function restore() {
  if (!goal.value) return
  busy.value = true
  pageError.value = ''
  try {
    await restoreGoal(goal.value.id, workspace.value)
  } catch (problem) {
    pageError.value = problem?.message || 'The goal was not restored.'
  } finally {
    busy.value = false
  }
}

async function archive() {
  if (!goal.value) return
  busy.value = true
  try {
    await archiveGoal(goal.value.id, workspace.value)
    router.push({ name: 'goals', params: { workspace: workspace.value } })
  } catch (problem) {
    pageError.value = problem?.message || 'The goal was not archived.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div
    class="view detail-view goals-goal"
    :class="{ 'has-tint': Boolean(goal?.appearance?.color) }"
    :style="{ '--goal-tint': goal?.appearance?.color || undefined }"
  >
    <GoalBackdrop :variant="backdrop" />
    <div
      v-if="backdrop === 'image' && imageData"
      class="goal-photo"
      :style="{ backgroundImage: `url(${imageData})` }"
      aria-hidden="true"
    />
    <GoalsSubnav />
    <div class="goals-page goal-page" :class="{ 'chat-open': chatOpen && editable }">

      <div v-if="goal" class="goal-head-wrap">
        <header class="page-head">
          <div>
            <div class="board-eyebrow">
              Goal<b class="sep" aria-hidden="true">·</b>{{ goal.privacy === 'workspace' ? 'shared with the workspace' : 'private to you' }}<template
                v-if="goal.plannedBy"
              ><b class="sep" aria-hidden="true">·</b>planned by {{ goal.plannedBy }}</template><template v-if="scopeLabel"><b class="sep" aria-hidden="true">·</b>{{ scopeLabel }}</template><template v-if="archived"><b class="sep" aria-hidden="true">·</b>archived {{ day(String(goal.archivedAt).slice(0, 10)) }}</template><b class="sep" aria-hidden="true">·</b>{{ counts.done }} of {{ counts.total }} dated tasks
            </div>
            <div class="goal-title-line">
              <span v-if="goal.appearance?.icon" class="goal-emoji" aria-hidden="true">{{ goal.appearance.icon }}</span>
              <h1
                v-if="!editingTitle"
                class="goal-title"
                :class="{ 'is-editable': editable }"
                :tabindex="editable ? 0 : undefined"
                :title="editable ? 'Click to rename this goal' : undefined"
                @click="startTitle"
                @keydown.enter.prevent="startTitle"
              >
                {{ goal.title }}
              </h1>
              <input
                v-else
                ref="titleInput"
                v-model="titleDraft"
                class="goal-title-input"
                aria-label="Goal name"
                maxlength="200"
                @keydown="onTitleKey"
                @blur="commitTitle"
              />
            </div>
            <p class="page-sub">{{ goal.sentence }}</p>
          </div>
          <div class="head-actions">
            <button v-if="editable && !archived" class="btn" type="button" :disabled="busy || refreshing" @click="archive">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
                <path d="M2.5 5.5h11v8h-11zM2 2.5h12v3H2zM6.5 8.5h3" />
              </svg>
              Archive
            </button>
            <button v-if="editable && archived" class="btn btn-primary" type="button" :disabled="busy || refreshing" @click="restore">
              Restore
            </button>
            <button class="btn btn-ink" type="button" :disabled="busy || refreshing" @click="refresh">
              <UiIcon name="refresh" />
              {{ refreshing ? 'Reading…' : 'Refresh' }}
            </button>
            <button v-if="editable" class="btn btn-primary" type="button" :disabled="busy" @click="openCustomize">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
                <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4c1.1 0 1.7-.7 1.7-1.6 0-.6-.3-1-.7-1.4-.3-.3-.5-.6-.5-1 0-.8.7-1.5 1.6-1.5h1.2c1.5 0 2.7-1.2 2.7-2.7A6.2 6.2 0 0 0 8 1.8z" />
                <circle cx="5.4" cy="6.1" r=".9" fill="currentColor" stroke="none" />
                <circle cx="8.4" cy="4.6" r=".9" fill="currentColor" stroke="none" />
                <circle cx="11.2" cy="6.3" r=".9" fill="currentColor" stroke="none" />
              </svg>
              Customize
            </button>
          </div>
        </header>

        <div v-if="archived" class="notebar" role="status">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M2.5 5.5h11v8h-11zM2 2.5h12v3H2zM6.5 8.5h3" />
          </svg>
          <p>
            <b>Archived {{ day(String(goal.archivedAt).slice(0, 10)) }}.</b> It is on the archive page, not your goals.
            Restoring puts it back with every task, read and brief it had.
          </p>
        </div>

        <div v-if="readOnly" class="notebar" role="status">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <rect x="3.4" y="7" width="9.2" height="6.4" rx="1.4" /><path d="M5.8 7V5.6a2.2 2.2 0 0 1 4.4 0V7" />
          </svg>
          <p><b>{{ ownerName }} owns this goal.</b> You can read it, tick nothing and add nothing. Ask them for edit access.</p>
        </div>

        <div v-if="pageError" class="errbar" role="status">
          <b>That change was not saved.</b>
          <p>{{ pageError }}</p>
        </div>

        <div v-if="refreshingError" class="errbar" role="status">
          <b>The read did not answer.</b>
          <p>{{ refreshingError }} The bar keeps the figure its last read answered with.</p>
        </div>

        <section v-if="briefRun" class="panel brief-run" role="status">
          <div class="br-top">
            <span v-if="!briefRun.done" class="model-spin" aria-hidden="true"></span>
            <b>{{ briefRun.done ? 'Briefs written' : 'Writing briefs' }}</b>
            <span class="br-count">{{ briefRun.completed }} of {{ briefRun.total }}</span>
            <span class="br-pool">{{ briefRun.parallel }} at a time</span>
            <span class="br-clock">{{ briefRun.seconds }}s</span>
          </div>
          <div class="br-bar" aria-hidden="true">
            <span :style="{ width: `${Math.round((briefRun.completed / briefRun.total) * 100)}%` }"></span>
          </div>
          <p v-if="!briefRun.done && briefRun.current" class="br-task">{{ briefRun.current }}</p>
          <ol v-if="briefRun.steps.length && !briefRun.done" class="br-log">
            <li v-for="(step, at) in briefRun.steps" :key="at">
              <b>{{ step.tool }}</b>
              <span>{{ step.detail }}</span>
            </li>
          </ol>
          <p v-if="briefRun.done" class="br-done">
            {{ briefRun.completed - briefRun.failed.length }} of {{ briefRun.total }} briefs written.
            <template v-if="briefRun.failed.length"> {{ briefRun.failed.length }} failed — open a row to write it again.</template>
          </p>
        </section>

        <!-- The same report step 2 ends on: what the plan is, what it is made of,
             the numbers, and then the rows in one table. -->
        <section class="panel draft-brief goal-brief">
          <div class="dbrief-main">
            <div class="dsh-head">
              <span class="dsh-t">Summary</span>
              <span class="dsh-by">
                <template v-if="goal.readAt">read {{ ago(goal.readAt) }}</template>
                <template v-else>not read yet</template>
              </span>
            </div>
            <p class="dsh-body">{{ summaryText }}</p>
          </div>

          <div class="dbrief-side">
            <DraftShape :tasks="goal.tasks" />
          </div>

          <dl class="dsh-stats goal-stats">
            <div v-for="cell in statCells" :key="cell.label" tabindex="0">
              <dt>{{ cell.label }}</dt>
              <dd>{{ cell.value }}</dd>
              <span class="stat-tip" role="tooltip">{{ cell.tip }}</span>
            </div>
          </dl>

          <div class="goal-timeline">
            <GoalBar :goal="goal" />
          </div>
        </section>

        <section class="panel draft-plan goal-plan">
          <div class="dph">
            <h2>The tasks</h2>
            <span class="c">{{ plural(counts.all, 'task') }}</span>
            <span class="pview" role="tablist" aria-label="How to read the plan">
              <button type="button" role="tab" :aria-selected="planView === 'list' ? 'true' : 'false'" @click="planView = 'list'">List</button>
              <button type="button" role="tab" :aria-selected="planView === 'calendar' ? 'true' : 'false'" @click="planView = 'calendar'">Calendar</button>
            </span>
            <span class="sp"></span>
            <button v-if="editable" class="chat-plan" type="button" :disabled="busy" @click="chatOpen = true">
              <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
                <path d="M2.4 3.6h11.2v7.2H8l-3.4 2.8v-2.8H2.4z" />
              </svg>
              Chat
            </button>
            <button v-if="editable" class="add" type="button" :disabled="busy" @click="openAdd">+ Task</button>
          </div>

          <DraftCalendar v-if="planView === 'calendar'" :tasks="goal.tasks" :deadline="goal.deadline" />

          <div v-else-if="counts.all" class="dtable">
            <div class="dhead" aria-hidden="true">
              <span></span><span>Priority · effort</span><span>Task</span><span>Entity</span><span>Due</span><span></span>
            </div>
            <ul class="tasks">
              <TaskRow
                v-for="task in sortedTasks"
                :key="task.id"
                :task="task"
                :editable="editable"
                :readonly="readOnly"
                :pinnable="editable"
                wide
                show-entity
                show-effort
                :show-source="false"
                allow-chat
                @chat="chatAbout(task)"
                @tick="tick(task, $event)"
                @update="patchTask(task, $event)"
                @edit="openTaskEdit(task)"
                @brief="openBrief(task)"
                @lock="toggleLock(task)"
                @remove="askRemove(task)"
              />
            </ul>
          </div>

          <div v-if="!counts.all" class="blank">
            <h3>No tasks yet</h3>
            <p>
              This goal has a sentence and a date but nothing to tick. Add a task, or archive the goal and
              start again from a sentence the draft can work from.
            </p>
          </div>

          <div class="tasks-foot">
            {{ plural(counts.all, 'task') }} · <b>{{ counts.late }}</b> late · <b>{{ counts.undated }}</b> with no date ·
            <template v-if="goal.readAt">read {{ ago(goal.readAt) }} by <b>GOAL.js</b></template>
            <template v-else>not read yet — <b>Refresh</b> runs GOAL.js</template>
          </div>
        </section>

        <div class="notebar goal-note">
          <NavIcon name="goal" />
          <p>
            <b>{{ bar.percent === null ? '—' : `${bar.percent}%` }} is a count, not a judgement.</b>
            {{ counts.done }} of {{ counts.total }} closed. A tick moves the count at once; the bar waits for
            Refresh, because a new figure is the one thing this page may not invent. The stripe is where the
            pace lands if nothing changes; it is not a promise.
          </p>
        </div>
      </div>

      <div v-else-if="goals.error" class="errbar" role="status">
        <b>Could not read this goal.</b>
        <p>{{ goals.error }} The file is still on disk and nothing was changed.</p>
      </div>

      <div v-else-if="!goals.loaded" class="glist" aria-busy="true" aria-label="Reading this goal">
        <div class="grow"><span class="skel" style="width: 46%; height: 12px"></span></div>
        <div class="grow"><span class="skel" style="width: 72%; height: 10px"></span></div>
      </div>

      <div v-else class="blank">
        <h3>That goal is not here</h3>
        <p>No goal in this workspace has that id. It may have been archived, or the link may belong to another workspace.</p>
        <div class="row">
          <router-link class="btn" :to="{ name: 'goals', params: { workspace } }">Back to your goals</router-link>
        </div>
      </div>

      <RemoveTaskDialog
        :open="Boolean(removeTarget)"
        :task="removeTarget"
        note="This is saved to the goal the moment it lands."
        @close="removeTarget = null"
        @confirm="removeTask"
      />

      <GoalCustomizeDialog
        :open="customizeOpen && editable"
        :goal="goal"
        :image="imageData"
        :error="customizeError"
        @close="customizeOpen = false"
        @apply="applyAppearance"
      />

      <TaskDialog
        :open="taskOpen"
        :agent="agent"
        :harness="goal?.harness || agent.harness || ''"
        :plan-size="counts.all"
        :deadline="goal?.deadline || ''"
        :entity="goal?.plannedBy || ''"
        :entity-options="taskEntityOptions"
        @close="taskOpen = false"
        @submit="submitTask"
      />

      <TaskEditDialog
        :open="Boolean(editingTask)"
        :task="editingTask"
        :entity-options="taskEntityOptions"
        :harness="goal?.harness || agent.harness || ''"
        :agent="agent"
        stored
        @close="editingTask = null"
        @save="saveTask"
        @brief="openBriefFromEdit"
      />

      <TaskBriefDialog
        :open="Boolean(briefTarget)"
        :workspace="workspace"
        :goal="goal"
        :task="briefTarget"
        @close="briefTarget = null"
      />

      <NewThreadDialog
        :open="sessionOpen"
        :defaults="{ entity: sessionEntity }"
        :message="sessionText"
        @close="sessionOpen = false"
        @created="onSessionCreated"
      />

      <GoalChatDrawer
        :open="chatOpen && editable"
        :workspace="workspace"
        :goal-id="goal?.id || ''"
        :plan="{ sentence: goal?.sentence || '', deadline: goal?.deadline || '', tasks: goal?.tasks || [], scope: goal?.scope || 'auto', entities: goal?.entities || [] }"
        :default-entity="goal?.plannedBy || ''"
        :chats="chats"
        @close="chatOpen = false"
        @update:chats="onChats"
        @apply="applyProposal"
      />
    </div>
  </div>
</template>
