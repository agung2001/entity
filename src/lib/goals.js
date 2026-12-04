/**
 * Goal vocabulary, the four date rules, and the two derivations every page needs.
 *
 * This module is the renderer's only arithmetic over a goal: counts, the bar's
 * state, and the deterministic draft. Priority is the workspace's own four words
 * — the ones the YouTrack tab already prints (`report.js:34`) — so no `P0`…`P3`
 * dialect can appear, and a date is `12 Dec 2025` in `Intl` (a date library for
 * one format would be a dependency for nothing).
 */
const PRIORITY_WORDS = { critical: 'Critical', major: 'Major', normal: 'Normal', minor: 'Minor' }

/** How big a job is, in the same three steps everywhere (the chats' S/M/L). */
export const EFFORT_WORDS = { small: 'Small', medium: 'Medium', large: 'Large' }
export const EFFORT_WEIGHT = { small: 1, medium: 2, large: 3 }
export const effortWord = (value) => EFFORT_WORDS[String(value)] || ''
export const effortWeight = (value) => EFFORT_WEIGHT[String(value)] || 0

/** Worst first: the order a group is drawn in, and the tie-break in "next". */
export const PRIORITY_ORDER = ['critical', 'major', 'normal', 'minor']

/**
 * What each priority *costs if it is skipped*. Mirrors
 * `electron/goal-priority.cjs`, which is the copy the planner and the briefs are
 * given; this one is for the interface, so a person choosing a word sees the
 * consequence instead of guessing at a scale.
 *
 * The axis is consequence, not size — the same four sentences hold for a screen, a
 * content calendar, a nutrition plan or a portfolio.
 */
export const PRIORITY_MEANING = {
  critical: {
    when: 'Broken today: a person cannot finish the job at all, or the result is wrong and they would not notice.',
    skipped: 'Nothing else matters until it is done.',
  },
  major: {
    when: 'It works today, but this is the change that makes the biggest difference to the outcome.',
    skipped: 'The goal mostly fails even if everything else lands.',
  },
  normal: {
    when: 'It works and people get by; this makes it consistent with what the rest already does.',
    skipped: 'It stays slightly off, and nobody is blocked.',
  },
  minor: {
    when: 'Optional. Good if there is time, harmless if it moves to the next goal.',
    skipped: 'Nothing is lost; it is the first thing to cut.',
  },
}

export const priorityMeaning = (value) => PRIORITY_MEANING[String(value)] || PRIORITY_MEANING.normal

/** Unknown or missing is `Normal`: the middle word, never a silent fifth one. */
export const priorityWord = (value) => PRIORITY_WORDS[String(value)] || PRIORITY_WORDS.normal

const PRINT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const SHORT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })

/**
 * A stored day (`YYYY-MM-DD`) as local midnight. Parsed field by field, not with
 * `Date.parse`: that reads a bare date as UTC and prints the day before on every
 * machine west of Greenwich.
 */
function dayOf(value) {
  const text = String(value || '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null
  const [year, month, date] = text.split('-').map(Number)
  const at = new Date(year, month - 1, date)
  if (at.getFullYear() !== year || at.getMonth() !== month - 1 || at.getDate() !== date) return null
  return at
}

/** `12 Dec 2025`; an em dash when there is no date — never an invented one. */
export function day(value) {
  const at = dayOf(value)
  return at ? PRINT.format(at) : '—'
}

/** `12 Dec`, for a row that already sits under its month. */
export function shortDay(value) {
  const at = dayOf(value)
  return at ? SHORT.format(at) : '—'
}

/** `December 2025`, for a month heading. */
export function month(value) {
  const at = dayOf(`${String(value || '')}-01`)
  return at ? new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(at) : '—'
}

const pad = (value) => String(value).padStart(2, '0')
const iso = (at) => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`

/** The machine's own day, `YYYY-MM-DD`. */
export const today = () => iso(new Date())

/** `n` calendar days after a stored day — the week bucket's arithmetic. */
export function shiftDay(value, n) {
  const at = dayOf(value)
  if (!at) return ''
  at.setDate(at.getDate() + n)
  return iso(at)
}

/** Whole days from `from` to `to`; both are calendar days, so no DST drift. */
export function daysBetween(from, to) {
  const a = dayOf(from)
  const b = dayOf(to)
  if (!a || !b) return null
  return Math.round((b.getTime() - a.getTime()) / 86_400_000)
}

/** Days from today until a stored day; negative once it has passed. */
export const daysTo = (value) => daysBetween(today(), value)

/** `3 days late` / `1 day late`, for a task or a goal. */
export function lateBy(value) {
  const left = daysTo(value)
  if (left === null || left >= 0) return ''
  const days = Math.abs(left)
  return `${days} ${days === 1 ? 'day' : 'days'} late`
}

/**
 * What a row counts: `done` of the **dated** tasks — the pair the bar prints — and
 * the three numbers the page states in words. An undated task cannot be ahead or
 * behind, so it is not in the fraction; `open` and `late` are about work, not dates.
 */
export function countsOf(goal) {
  const tasks = Array.isArray(goal?.tasks) ? goal.tasks : []
  const dated = tasks.filter((task) => task.date)
  return {
    done: dated.filter((task) => task.done).length,
    total: dated.length,
    open: tasks.filter((task) => !task.done).length,
    late: tasks.filter((task) => !task.done && task.date && daysTo(task.date) < 0).length,
    undated: tasks.filter((task) => !task.date).length,
    all: tasks.length,
  }
}

/** `done` · `overdue` · `soon` · `none` — the row's own state (§4.1). */
export function taskState(task) {
  if (task?.done) return 'done'
  if (!task?.date) return 'none'
  const left = daysTo(task.date)
  if (left < 0) return 'overdue'
  if (left <= 2) return 'soon'
  return ''
}

const STALE_MS = 24 * 60 * 60 * 1000

/**
 * The bar: the plan's own rows for the fill, the last read and the deadline for
 * the words.
 *
 * `percent` is the share of the plan's **dated** tasks that are closed — the same
 * pair the bar prints in words beside it — so a tick moves the fill and the two
 * can never disagree. It is `null` only when there is no dated task to divide
 * by; that is the em dash, and `0` would be a claim.
 *
 * The **read** owns `state` and `pace` (§4.2): `ahead` / `behind` are what GOAL.js
 * last measured, never what today's tick count implies, and `read`-less means
 * `unread`. A `missed` goal keeps `missed by N days` even with no read, because
 * the deadline is a date fact and not a figure (§8 rule 4).
 */
export function barOf(goal) {
  const counts = countsOf(goal)
  const read = goal?.read && typeof goal.read === 'object' ? goal.read : null
  const left = daysTo(goal?.deadline)
  const met = counts.total > 0 && counts.done >= counts.total
  const missed = left !== null && left < 0 && !met
  const stale =
    Boolean(goal?.readAt) && Date.now() - Date.parse(goal.readAt || '') > STALE_MS

  let state = 'unread'
  if (missed) state = 'missed'
  else if (read && read.total !== null) {
    if (met) state = 'met'
    else if (stale) state = 'stale'
    else if ((read.slip ?? 0) < 0) state = 'behind'
    else state = 'ahead'
  }

  /* The fill is the rows closed, not the read's fraction: an unread plan used to
     draw an empty bar, so a goal with 3 of 13 rows ticked showed the shape of its
     deadline and nothing about the work. */
  const percent = counts.total > 0 ? Math.round((counts.done / counts.total) * 100) : null

  let pace = 'not read yet · Refresh'
  if (state === 'missed') pace = `missed by ${Math.abs(left)} ${Math.abs(left) === 1 ? 'day' : 'days'}`
  else if (state === 'met') pace = 'met'
  else if (state === 'stale') pace = 'read a while ago · Refresh'
  else if (state === 'ahead') {
    const slip = read?.slip ?? 0
    pace = slip > 0 ? `${slip} ${slip === 1 ? 'day' : 'days'} ahead` : 'on pace'
  } else if (state === 'behind') {
    const slip = Math.abs(read?.slip ?? 0)
    pace = `${slip} ${slip === 1 ? 'day' : 'days'} behind`
  }

  return { counts, read, state, percent, pace, missed, met, left }
}

/** Where today sits between the goal's creation and its deadline, 0…100. */
export function paceOf(goal) {
  const start = String(goal?.createdAt || '').slice(0, 10) || today()
  const span = daysBetween(start, goal?.deadline)
  if (span === null || span <= 0) return 100
  const elapsed = daysBetween(start, today()) ?? 0
  return Math.min(100, Math.max(0, Math.round((elapsed / span) * 100)))
}

/** The index order: late first, then nearest deadline, and a met goal sinks. */
export function indexOrder(goals) {
  const weight = (goal) => {
    const bar = barOf(goal)
    if (bar.state === 'missed') return 0
    if (bar.met) return 2
    return 1
  }
  return [...goals].sort(
    (a, b) =>
      weight(a) - weight(b) ||
      String(a.deadline).localeCompare(String(b.deadline)) ||
      String(a.title).localeCompare(String(b.title)),
  )
}

/* ── the deterministic draft (§1 F3/F4) ─────────────────────────────────────
   ponytail: this is a local draft — one task per clause, no agent round-trip. The
   ceiling is reasoning: it cannot merge two clauses that describe one job, and its
   dates are an even spread instead of read from a tracker. The upgrade path is the
   harness call the mockup's `.skel` state is drawn for; the task objects and the
   merge rule below are already the shape that answer has to arrive in. */

/** How urgent a clause sounds, in the workspace's own words. */
function priorityOf(text) {
  if (/\bcritical\b|\bblocker\b|\bp0\b/i.test(text)) return 'critical'
  if (/\bmajor\b/i.test(text)) return 'major'
  if (/\bminor\b|\bnice to have\b/i.test(text)) return 'minor'
  return 'normal'
}

const clauseTitle = (clause) =>
  clause
    .replace(/^(and|then|also)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)
    .replace(/^[a-z]/, (letter) => letter.toUpperCase())

const mergeKey = (title) => String(title || '').trim().toLowerCase()

/** A row id. `randomUUID` is the browser's; the fallback keeps a task usable on a
    page served from an origin Chromium does not treat as secure. */
const newId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

/**
 * Merge proposed tasks into the accepted list by title: the earlier date wins and
 * the accepted row keeps its id, so a retry — an agent's second answer or a local
 * re-draft — can never merge twice. Returns what merged so the banner can say so.
 */
/**
 * A re-draft replaces the plan, except for the rows the person locked: those
 * keep their id, title, date and entity exactly. A planned row with the same
 * title yields to the lock — the person's row is the one that exists.
 */
export function pinLocked(proposed, locked) {
  const pins = (locked || []).filter((task) => task && task.locked)
  if (!pins.length) return [...(proposed || [])]
  const pinned = new Set(pins.map((task) => mergeKey(task.title)))
  return [...pins, ...(proposed || []).filter((task) => !pinned.has(mergeKey(task.title)))]
}

export function mergeTasks(accepted, proposed) {
  const byTitle = new Map((accepted || []).map((task) => [mergeKey(task.title), task]))
  const merged = []
  const tasks = [...(accepted || [])]
  for (const task of proposed || []) {
    const existing = byTitle.get(mergeKey(task.title))
    if (!existing) {
      tasks.push(task)
      byTitle.set(mergeKey(task.title), task)
      continue
    }
    merged.push(existing.title)
    if (task.date && (!existing.date || task.date < existing.date)) existing.date = task.date
  }
  return { tasks, merged }
}

/**
 * The harness-free draft: one task per clause of the sentence, dated evenly
 * between today and the deadline. It is the "Write the tasks myself" exit, not
 * the plan — the planning step is `goals.draft`.
 */
export function draftFrom(sentence, deadline, accepted = []) {
  const clauses = String(sentence || '')
    .split(/[.;\n]+|,\s*/)
    .map((part) => part.trim())
    .filter((part) => part.length > 2)
    .slice(0, 12)

  const span = Math.max(0, daysBetween(today(), deadline) ?? 0)
  const start = dayOf(today())
  const dateAt = (index) => {
    if (span <= 0) return deadline || ''
    const offset = Math.round(((index + 1) * span) / (clauses.length + 1))
    const at = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset)
    return iso(at)
  }

  const proposed = clauses.map((clause, index) => ({
    id: newId(),
    priority: priorityOf(clause),
    title: clauseTitle(clause),
    token: { kind: 'draft', label: 'from the sentence' },
    date: dateAt(index),
    done: false,
  }))

  return mergeTasks(accepted, proposed)
}

/**
 * A new empty row in a group. The store refuses an empty title on save. */
/* ── how technical the writing is ─────────────────────────────────────────
   One axis, three stops, chosen per goal and inherited by every document that
   goal writes: the plan's rows, its goal brief, and each task brief — even one
   written a week later. The axis is *how much the reader already knows*, not how
   hard the work is; difficulty is `effort`, and the two used to be confused.

   Exported here so the create form, the goal page and the dialog print the same
   three words instead of three spellings of them. The store validates the same
   three ids, so a fourth spelling cannot reach a record. */
export const GOAL_LEVELS = [
  {
    id: 'plain',
    label: 'Plain',
    hint: 'What changes, and where. No paths, no code, no numbers that are not the point.',
  },
  {
    id: 'practitioner',
    label: 'Practitioner',
    hint: 'What changes, why it is wrong today, and the value or rule it should match.',
  },
  {
    id: 'technical',
    label: 'Technical',
    hint: 'The same, measured against a guideline, standard or the code — and how to check it.',
  },
]

export const DEFAULT_LEVEL = 'practitioner'

/** Unknown or missing is `Practitioner`: the middle stop, never a silent fourth. */
export const levelOf = (value) =>
  GOAL_LEVELS.some((entry) => entry.id === String(value || '')) ? String(value) : DEFAULT_LEVEL

export const levelWord = (value) =>
  GOAL_LEVELS.find((entry) => entry.id === levelOf(value))?.label || 'Practitioner'

export const levelHint = (value) =>
  GOAL_LEVELS.find((entry) => entry.id === levelOf(value))?.hint || ''

/* The three levels are a *depth of evidence*, not a difficulty of prose: every one
   of them is read on the first pass. Exported so the cards can say so. */
export const LEVEL_FLOOR = 'Every level is written to read easily — the level adds evidence, not jargon.'

/* ── Goals · Signals · Metrics ────────────────────────────────────────────
   The goal is the qualitative half and it is already the sentence. These are the
   two halves that were missing: a **signal** is what a person would notice before
   any number moves, and a **metric** is the number that proves it — defined here,
   measured only by `Refresh` (see `goal-runner.cjs`), because a figure this page
   typed itself is a claim it was never told. */

/** Which rows move a signal — the gate against cosmetic work. */
export const rowsMoving = (goal, signalId) =>
  [...(goal?.tasks || [])].filter((task) => signalId && task.signal === signalId)

/** Rows that name no signal: allowed, but worth saying out loud. */

const numText = (value) => (value === null || value === undefined ? '—' : String(value))

/**
 * The connectors a person attached when they wrote the goal. `context` holds the
 * composer's picks: a reference to a connector (and its account), never the
 * connector's data — the card names them, and the brief is told their reads are
 * data points.
 */
export function connectorsOf(goal) {
  const list = Array.isArray(goal?.context) ? goal.context : []
  const seen = new Set()
  return list.filter((entry) => {
    if (!entry || String(entry.kind).toLowerCase() !== 'connector') return false
    const key = String(entry.value || entry.label || '').toLowerCase()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** A task's number is how a person points at one row in a sentence. It is
    assigned once, when the row enters the plan, and never reused — a renumber
    would make every earlier reference, in a chat or a commit, point at another
    row. `0` means "not numbered yet" (an older draft). */
/** How many brief turns a post-create run keeps in flight: one goal can have
    many tasks, and a sequential queue spends the wall-clock for no reason. */
export const BRIEF_PARALLEL = 3

export const numberOf = (task) => {
  const seq = Number(task?.seq)
  return Number.isInteger(seq) && seq > 0 ? seq : 0
}

/**
 * A task's title is data, not a command. The mention grammar reads every bare
 * `@word` as an entity and refuses the whole message when no such entity
 * exists, so a title like "the @mention and slash pickers" would stop a session
 * before it started. Quoting the token keeps the words and takes the `@` out of
 * mention syntax: `@` after a quotation mark is not a mention.
 */
export function quoted(text) {
  return String(text || '').replace(/(^|[\s(\[])(@\S+)/g, '$1‘$2’')
}

/**
 * The first message a task's conversation starts with. A row on a goal names the
 * goal, its own number and any brief it carries; a loose row names itself. The
 * instruction is the same on both pages, so a session opened from Tasks and one
 * opened from the goal cannot disagree about what they are working on.
 */
export function taskChatText(task, goal = null) {
  const lines = []
  if (goal) {
    lines.push(`goal: ${quoted(goal.title)}${goal.deadline ? ` — due ${day(goal.deadline)}` : ''}`)
    lines.push(`task #${numberOf(task)} of ${(goal.tasks || []).length}: ${quoted(task?.title)}`)
  } else {
    lines.push(`task: ${quoted(task?.title)}`)
  }
  if (task?.brief?.id) lines.push(`brief: ${task.brief.id}`)
  lines.push('', "Let's work on this task together. Start by telling me how you'd approach it.")
  return lines.join('\n')
}

export const nextSeq = (tasks) =>
  (Array.isArray(tasks) ? tasks : []).reduce((max, task) => Math.max(max, numberOf(task)), 0) + 1

/** Number the rows that have no number, leaving every existing one alone. */
export function withSeqs(tasks) {
  let next = nextSeq(tasks) - 1
  return (Array.isArray(tasks) ? tasks : []).map((task) => {
    const seq = numberOf(task)
    if (seq) return { ...task, seq }
    next += 1
    return { ...task, seq: next }
  })
}

/**
 * A conversation's proposal, applied to the plan. Additions get a fresh id so a
 * row can be edited the moment it lands; a removed number is gone for good, and
 * the list is renumbered only for rows that have no number yet.
 */
export function applyOps(tasks, ops) {
  let next = Array.isArray(tasks) ? tasks.map((task) => ({ ...task })) : []
  for (const op of Array.isArray(ops) ? ops : []) {
    if (!op || typeof op !== 'object') continue
    if (op.op === 'add' && op.task && String(op.task.title || '').trim()) {
      next.push({
        ...blankTask(String(op.task.priority || 'normal')),
        seq: nextSeq(next),
        title: String(op.task.title).trim(),
        entity: String(op.task.entity || ''),
        effort: String(op.task.effort || ''),
        date: String(op.task.date || ''),
      })
      continue
    }
    const n = Number(op.n)
    if (!Number.isInteger(n) || n <= 0) continue
    if (op.op === 'remove') {
      next = next.filter((task) => !(numberOf(task) === n && !task.locked))
      continue
    }
    if (op.op === 'edit' && op.task && typeof op.task === 'object') {
      next = next.map((task) => (numberOf(task) === n && !task.locked ? { ...task, ...op.task } : task))
    }
  }
  return withSeqs(next)
}

/** A new empty row in a group. The store refuses an empty title on save. */
export const blankTask = (priority) => ({
  id: newId(),
  priority,
  title: '',
  token: { kind: 'draft', label: '' },
  date: '',
  done: false,
  locked: false,
  entity: '',
  effort: '',
})
