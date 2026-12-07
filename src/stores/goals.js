/**
 * Goals — every goal this workspace has, read from `goals.json`.
 *
 * One store because a task is one object seen in four places: the goal page, the
 * backlog, the calendar and the rail's count all read these rows, so a tick has
 * one target and no page has to be told what another one did. Every write answers
 * with the whole list, which is what keeps those four views agreeing without a
 * Refresh.
 *
 * The rail's number is a count of **open** goals, not of records: a met goal keeps
 * its row and its count until it is archived.
 */
import { reactive } from 'vue'
import { call } from '@/composables/localBridge'
import { hub } from '@/stores/hub'

export const goals = reactive({
  loading: false,
  loaded: false,
  error: '',
  workspace: '',
  items: [],
  /* the tasks that belong to no goal; a goal's rows stay inside `goal.tasks` */
  tasks: [],
})

/** A goal stops being open when it is archived, not when it is met (§F5). */
export const openGoals = () => goals.items.filter((goal) => !goal.archivedAt)

/** The archive page's list: goals that were archived, newest first. */
export const archivedGoals = () =>
  goals.items
    .filter((goal) => goal.archivedAt)
    .sort((a, b) => String(b.archivedAt).localeCompare(String(a.archivedAt)))

/** The archive's count, for the subnav: 0 until a read lands. */
export const archivedGoalCount = () => (goals.loaded ? archivedGoals().length : 0)

/** The rail's number: 0 until a read lands, never a count of records. */
export const openGoalCount = () => (goals.loaded ? openGoals().length : 0)

/** Every open task across the workspace — a goal's rows and the loose ones —
    as `{ goal, task }`. This is the backlog's and the calendar's one reading. */
export const openTasks = () => allTasks().filter(({ task }) => !task.done)

/** The `?state=done` half: done tasks, newest tick first (undated ticks last). */
export const closedTasks = () =>
  allTasks()
    .filter(({ task }) => task.done)
    .sort((a, b) => String(b.task.doneAt || '').localeCompare(String(a.task.doneAt || '')))

/** The rail's number: 0 until a read lands, never a count of records. */
export const openTaskCount = () => (goals.loaded ? openTasks().length : 0)

/**
 * Every task in the workspace as `{ goal, task }`, with `goal: null` for a task
 * that stands alone or whose goal is archived. A goal's own rows are read from
 * the goal, never duplicated into `tasks`.
 */
export const allTasks = () => {
  const rows = []
  for (const goal of goals.items) {
    for (const task of goal.tasks || []) rows.push({ goal: task.goalId ? goal : null, task })
  }
  for (const task of goals.tasks) rows.push({ goal: null, task })
  return rows
}

export function resetGoals() {
  goals.loading = false
  goals.loaded = false
  goals.error = ''
  goals.workspace = ''
  goals.items = []
  goals.tasks = []
}

/** Adopt the whole document a read or a write answered with, so there is one path. */
export function applyGoals(workspace, answer) {
  goals.workspace = workspace
  goals.loaded = true
  goals.error = ''
  goals.items = Array.isArray(answer?.goals) ? answer.goals : []
  /* A write from an older caller may not carry the loose list; keeping the one
     on screen is what stops a tick from blanking the Tasks page. */
  goals.tasks = Array.isArray(answer?.tasks) ? answer.tasks : goals.tasks
  for (const goal of goals.items) {
    /* An archived goal keeps its rows; the page reads them as goal-less, so no
       task is duplicated and Restore puts the plan back as it was. */
    const archived = Boolean(goal.archivedAt)
    for (const task of goal.tasks || []) {
      task.goalId = archived ? '' : goal.id
      if (!task.origin) task.origin = 'goal'
    }
  }
  return goals.items
}

export async function loadGoals(workspace = hub.workspace) {
  if (!workspace) {
    resetGoals()
    return []
  }
  /* A different workspace is a different list; a failed re-read of the same one
     is not, and it keeps the rows it already had. */
  if (goals.workspace !== workspace) {
    goals.items = []
    goals.tasks = []
    goals.loaded = false
  }
  goals.loading = true
  goals.error = ''
  try {
    return applyGoals(workspace, await call('goals.read', { workspace }))
  } catch (problem) {
    goals.error = problem?.message || 'The goals could not be read.'
    return goals.items
  } finally {
    goals.loading = false
  }
}

/* ── writes ────────────────────────────────────────────────────────────────
   One door: the call, then the list the main process answered with. A refusal
   carries `.code` and reaches the caller; what is on screen is untouched. */
async function write(fn, args, workspace = hub.workspace) {
  const answer = await call(fn, { workspace, ...args })
  applyGoals(workspace, answer)
  return answer
}

export const createGoal = (goal, workspace) => write('goals.create', { goal }, workspace)

export const updateGoal = (id, patch, workspace) => write('goals.update', { id, ...patch }, workspace)

/**
 * A tick is one task and one boolean — and it lands in the row first, because the
 * tick is the action the whole surface exists for. The answer replaces the list a
 * moment later, so a failed write puts the row back exactly as the file has it.
 */
export async function tickTask(id, task, done, workspace = hub.workspace) {
  const goal = goals.items.find((entry) => entry.id === id)
  const row = goal?.tasks?.find((entry) => entry.id === task)
  const previous = row?.done
  if (row) row.done = done === true
  try {
    return await write('goals.tick', { id, task, done: done === true }, workspace)
  } catch (error) {
    if (row && previous !== undefined) row.done = previous
    throw error
  }
}

/* ── a task from the Tasks page ─────────────────────────────────────────────
   A task is one object with two homes: a goal's row list, or the file's own
   `tasks` for the ones that stand alone. These four actions are the page's one
   door, and they route by the row's `goalId`, so no view has to know which
   shape it is holding. */

/** Add a task with one field: the strip and the dialog both call this. */
export const createTask = ({ title, entity = '' } = {}, workspace = hub.workspace) =>
  write(
    'goals.taskAdd',
    { task: { title, entity, priority: 'normal', date: '', origin: 'manual', goalId: '' } },
    workspace,
  )

/** The goal a task actually lives in, archived or not. The page prints an
    archived goal's rows as goal-less, but the row still lives inside it. */
function ownerOf(id) {
  return goals.items.find((goal) => (goal.tasks || []).some((task) => task.id === id)) || null
}

export async function tickTaskById(id, done, workspace = hub.workspace) {
  const row = allTasks().find((entry) => entry.task.id === id)
  if (!row) return null
  const goal = row.goal || ownerOf(id)
  if (goal) return tickTask(goal.id, id, done, workspace)
  const previous = { done: row.task.done, doneAt: row.task.doneAt }
  row.task.done = done === true
  row.task.doneAt = done === true ? new Date().toISOString() : ''
  try {
    return await write('goals.taskTick', { id, done: done === true }, workspace)
  } catch (problem) {
    row.task.done = previous.done
    row.task.doneAt = previous.doneAt
    throw problem
  }
}

export async function updateTaskById(id, patch, workspace = hub.workspace) {
  const row = allTasks().find((entry) => entry.task.id === id)
  if (!row) return null
  const goal = row.goal || ownerOf(id)
  if (!goal) return write('goals.taskUpdate', { id, ...patch }, workspace)
  return updateGoal(
    goal.id,
    { tasks: goal.tasks.map((task) => (task.id === id ? { ...task, ...patch } : task)) },
    workspace,
  )
}

export async function removeTaskById(id, workspace = hub.workspace) {
  const row = allTasks().find((entry) => entry.task.id === id)
  if (!row) return null
  const goal = row.goal || ownerOf(id)
  if (!goal) return write('goals.taskRemove', { id }, workspace)
  return updateGoal(goal.id, { tasks: goal.tasks.filter((task) => task.id !== id) }, workspace)
}

export const archiveGoal = (id, workspace) => write('goals.remove', { id }, workspace)

/** Restoring is clearing the stamp: every task, read and brief is still there. */
export const restoreGoal = (id, workspace) => write('goals.restore', { id }, workspace)

/** Delete for ever, from the archive. `purgeArtifacts` is the checkbox. */
export const deleteGoal = (id, purgeArtifacts, workspace) =>
  write('goals.delete', { id, purgeArtifacts: purgeArtifacts === true }, workspace)

/** The one call that may put a new figure on the page (§F5). */
export const refreshGoal = (id, workspace) => write('goals.refresh', { id }, workspace)

/* ── the plan's conversation ────────────────────────────────────────────────
   A goal's conversation lives with the goal, not in the chat rail: it is about
   this plan, and it is read when the drawer opens, never by the index. Saving is
   best-effort — a transcript that failed to persist must not stop the plan. */
export async function loadChats(id, workspace = hub.workspace) {
  if (!id) return {}
  try {
    return (await call('goals.chats', { workspace, id }))?.chats || {}
  } catch {
    return {}
  }
}

export async function saveChats(id, chats, workspace = hub.workspace) {
  if (!id) return {}
  try {
    return (await call('goals.chatSave', { workspace, id, chats }))?.chats || chats
  } catch {
    return chats
  }
}

/* ── a goal's custom background ─────────────────────────────────────────────
   The picture rides beside the goal, not in it: the index never needs the bytes,
   and the page asks for them only when the backdrop is the image. */
export async function loadGoalImage(id, workspace = hub.workspace) {
  if (!id) return ''
  try {
    return (await call('goals.image', { workspace, id }))?.image || ''
  } catch {
    return ''
  }
}

export async function saveGoalImage(id, image, workspace = hub.workspace) {
  return await call('goals.imageSave', { workspace, id, image })
}

/* ── a task's brief ─────────────────────────────────────────────────────────
   One turn, saved as a real artifact and linked from the task. The file is the
   brief; the goal only keeps the reference, so a plan read never carries a
   document. Linking an existing artifact costs nothing.

   There is no format argument: a brief is an HTML page. A Markdown brief was the
   other half of this call and nobody read it — the shelf can only show a `.md`
   as source. */
export async function writeTaskBrief(
  id,
  taskId,
  { note = '', harness = '', mockup = false } = {},
  workspace = hub.workspace,
) {
  const answer = await call('goals.brief', { workspace, goalId: id, taskId, note, harness, mockup: mockup === true })
  applyGoals(workspace, answer)
  return answer
}

/* ── the goal's own brief ──────────────────────────────────────────────────
   ONE turn for the whole plan, not one per row: the document that turns a table
   of tasks into work someone can start — the problem in detail, what changes,
   the plan with its numbers, the decisions, and the mockup when the work is
   visual. It is an artifact like a task's, so the record keeps a reference and
   the plan read stays a plan read. */
export async function writeGoalBrief(id, { note = '', harness = '', model = '' } = {}, workspace = hub.workspace) {
  const answer = await call('goals.briefGoal', { workspace, goalId: id, note, harness, model })
  applyGoals(workspace, answer)
  return answer
}

export async function linkTaskBrief(id, taskId, artifactId, workspace = hub.workspace) {
  const answer = await call('goals.briefLink', { workspace, goalId: id, taskId, id: artifactId })
  applyGoals(workspace, answer)
  return answer
}

/* ── a task's detail ────────────────────────────────────────────────────────
   The same turn as a brief, about a different question: "what does doing this
   row mean". It is saved as its own artifact and linked from the row, so a plan
   read never carries a document — and it is only ever written by a click, never
   on create, because N turns over a plan nobody has read yet is the shape the
   goal brief was built to avoid. */
export async function writeTaskDetail(
  id,
  taskId,
  { note = '', harness = '', model = '', attachments = [] } = {},
  workspace = hub.workspace,
) {
  const answer = await call('goals.detail', { workspace, goalId: id, taskId, note, harness, model, attachments })
  applyGoals(workspace, answer)
  return answer
}
