/**
 * Goals: one workspace file, one record per goal, its tasks inside it, and the
 * tasks that belong to no goal beside them.
 *
 * A goal is a sentence and a date; a task is a row inside that goal — or, since
 * Tasks became a destination of its own, a row in the file's top-level `tasks`.
 * Both live in `goals.json` in the workspace directory, which is what makes a
 * task one object rather than four copies — the goal page, the tasks backlog and
 * the calendar read the same records, so a tick is one write to one task and no
 * page has to be told what the others did.
 *
 * Nothing here reads a connector. `refresh` is the GOAL.js runner's, and it is
 * the only verb that may put a new *figure* on the page; the file only ever holds
 * what the last run returned (`read`) and when (`readAt`).
 *
 * Archiving keeps the record. `goals.remove` stamps `archivedAt` instead of
 * deleting a goal and its tasks: no surface in this feature offers an undo, and a
 * delete would be the one loss nobody could see coming. An archived goal is
 * simply not "open" any more, which is the number the rail shows.
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const workspaces = require('./workspace-store.cjs')
const runner = require('./goal-runner.cjs')
const levels = require('./goal-level.cjs')

const FILE = 'goals.json'
/* Conversations about a plan: read only when a drawer opens, never by the index.
   Keeping them out of `goals.json` is what keeps the hot read a goal list. */
const CHAT_FILE = 'goals.chats.json'
const MAX_CHAT_MESSAGES = 60
/* A custom background is an image, not a field: kept beside the goal so the
   index read stays a goal list. 2.5 MB is a downscaled 1600 px JPEG. */
const IMAGE_FILE = 'goals.images.json'
const MAX_IMAGE = 2_600_000
const PRIORITIES = ['critical', 'major', 'normal', 'minor']
/* A metric is a comparison, so its two ends are numbers. `null` is "not numbered
   yet" — which is honest, and different from 0. */
const NUM = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (value === null || value === undefined) return null
  /* "4", " 4 ", "35%", "1,200" — and an em dash is *not* zero: a number that was
     never given stays null, because 0 is a measurement. */
  const cleaned = String(value).replace(/[^\d.-]/g, '')
  if (!cleaned || !/[\d]/.test(cleaned)) return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}
const EFFORTS = ['small', 'medium', 'large']
const PRIVACY = ['private', 'workspace']
const SCOPES = ['auto', 'only']
const BACKDROPS = ['none', 'sky', 'stars', 'image']
const TOKEN_KINDS = ['connector', 'file', 'artifact', 'note', 'issue', 'draft']
/* Where a task came from. Provenance only: not a filter and not a column. */
const ORIGINS = ['manual', 'goal', 'chat', 'connector']
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** Every refusal says the second sentence a person needs: nothing moved. */
function refusal(message, code = 'goal') {
  const error = new Error(`${message} Nothing was changed.`)
  error.code = code
  return error
}

const text = (value, max = 400) => String(value ?? '').trim().slice(0, max)

/**
 * A calendar day, `YYYY-MM-DD`, or `''`. Bounded by the same three fields a
 * person typed: `2025-02-31` would otherwise be quietly stored as 3 March, and a
 * deadline that moves itself is the one thing §8 rule 4 forbids.
 */
function day(value) {
  const at = String(value ?? '').trim()
  if (!DAY.test(at)) return ''
  const [year, month, date] = at.split('-').map(Number)
  const when = new Date(Date.UTC(year, month - 1, date))
  const same =
    when.getUTCFullYear() === year && when.getUTCMonth() === month - 1 && when.getUTCDate() === date
  return same ? at : ''
}

/**
 * The context a person picked in the composer: connector rows, a Drive file, an
 * Orca project, an MCP server, an entity. References are kept; a local file's
 * bytes are not — `data` would put a base64 upload in every read of the goal.
 */
function contextOf(value) {
  if (!Array.isArray(value)) return []
  return value
    .slice(0, 40)
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null
      return {
        kind: text(entry.kind, 40),
        value: text(entry.value, 500),
        label: text(entry.label || entry.name, 200),
        detail: text(entry.detail, 300),
        url: text(entry.url, 800),
        account: text(entry.account, 120),
      }
    })
    .filter((entry) => entry && (entry.value || entry.label))
}

function tokenOf(raw) {
  return {
    kind: TOKEN_KINDS.includes(String(raw?.kind)) ? String(raw.kind) : 'draft',
    label: text(raw?.label, 120),
    /* where the source actually is: a path a person picked (revealed in the
       desktop app) or a URL. A model-written label has none, and that is fine. */
    value: text(raw?.value, 1000),
  }
}

/* ── the task's brief and plan ────────────────────────────────────────── */
/** The task's brief is a reference, never the document: the file lives on the
    artifact shelf, and the task keeps the id, the format and when it was made.

    There is **one format**, because a brief is a page — the writer produces
    HTML, `briefName` names the file `.html`, and `goals.briefLink` refuses
    anything else. So the field carries a constant rather than a choice, and a
    record written before that rule is not left holding a second value it can no
    longer produce: what a link wears is decided by the file, which every surface
    that opens it reads for itself. */
function briefOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = text(raw.id, 500)
  if (!id) return null
  return {
    id,
    format: 'html',
    at: String(raw.at || ''),
  }
}

/**
 * A task's **detail**: the plan the harness wrote for one row, plus the note the
 * person wrote before asking for it. Same shape as a brief — four small fields
 * and one id, never the document — because a plan is a page on the shelf too.
 *
 * The note rides here rather than on the row because it is the question the plan
 * answers: a re-plan replaces the document and keeps the question that produced
 * it. `null` is "there is no detail", which is every row stored before this
 * field existed, and is why the row draws no mark for one.
 */
function detailOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const brief = briefOf(raw.brief)
  if (!brief) return null
  return {
    note: text(raw.note, 1200),
    /* who asked, and what answered: a plan is the entity's reading of the row,
       and the two names are what makes a stale plan visible */
    by: text(raw.by, 200),
    harness: text(raw.harness, 80),
    at: String(raw.at || ''),
    brief,
  }
}

/**
 * A **signal**: a qualitative indication that the goal is moving, before any
 * number does. Not a task, not a metric — the thing you would notice ("people
 * stop asking which of the two buttons asks again"). `notice` is how you would
 * observe it, in words, because a signal nobody can observe is a hope.
 */
function signalsOf(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const out = []
  /* three *kept*, not three examined: a duplicate or an empty row in the first
     three must not cost the fourth its place */
  for (const raw of value.slice(0, 20)) {
    if (!raw || typeof raw !== 'object') continue
    const body = text(raw.text ?? raw.label, 240)
    if (!body) continue
    const key = body.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      id: text(raw.id, 80) || crypto.randomUUID(),
      text: body,
      notice: text(raw.notice, 300),
    })
    if (out.length >= 3) break
  }
  return out
}

/**
 * A **metric**: the number that proves it, where it comes from, and what good
 * looks like. `from` is a place a read can reach — a GOAL.js value, a connector,
 * or "manual, weekly". Nothing here is measured; this is the *definition* of
 * what will be measured, and `refresh` is still the only door a figure takes.
 */
function metricsOf(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const out = []
  for (const raw of value.slice(0, 20)) {
    if (!raw || typeof raw !== 'object') continue
    const label = text(raw.label ?? raw.text, 120)
    if (!label) continue
    const key = label.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      id: text(raw.id, 80) || crypto.randomUUID(),
      label,
      from: text(raw.from, 300),
      /* the comparison: where it stands now, and what the goal makes it. Both are
         numbers, because “better” is not a metric — the pair is. */
      baseline: NUM(raw.baseline),
      target: NUM(raw.target),
      unit: text(raw.unit, 24),
      /* the sentence that belongs under the number: what the change means, in
         words. A delta says "2 fewer"; this says fewer of *what*, and why it
         matters — which is the half a number cannot carry. */
      note: text(raw.note, 240),
    })
    if (out.length >= 3) break
  }
  return out
}

/**
 * A stored task, normalised. A row without a title is not a row.
 *
 * `fallback` is what a caller's own container supplies: a goal's id and the
 * `'goal'` origin for the rows a plan writes. A hand-made row arrives with
 * neither and is `goalId: ''`, `origin: 'manual'`.
 */
function taskOf(raw, { goalId = '', origin = '' } = {}) {
  if (!raw || typeof raw !== 'object') return null
  const title = text(raw.title, 500)
  if (!title) return null
  return {
    id: text(raw.id, 80) || crypto.randomUUID(),
    /* the number the person references; 0 while a caller has not numbered it */
    seq: Number.isInteger(Number(raw.seq)) && Number(raw.seq) > 0 ? Number(raw.seq) : 0,
    priority: PRIORITIES.includes(String(raw.priority)) ? String(raw.priority) : 'normal',
    title,
    token: tokenOf(raw.token),
    date: day(raw.date),
    done: raw.done === true,
    /* the day it was ticked, so Done can sort by it; cleared by an un-tick. A
       row that was done before this field existed keeps '' — honest, not now. */
    doneAt: raw.done === true ? String(raw.doneAt || '') : '',
    /* which goal wrote this row, '' for a task that stands alone */
    goalId: text(raw.goalId, 80) || goalId,
    /* provenance, never a filter */
    origin: ORIGINS.includes(String(raw.origin)) ? String(raw.origin) : origin || 'manual',
    /* a draft-only lock: a locked row is not edited or removed by plan edits.
       It is stored so the promise survives a reload of the draft. */
    locked: raw.locked === true,
    /* which entity this job is for, and how big it is — both chosen by the
       planner and kept on the task so the goal page can act on them */
    entity: text(raw.entity, 200),
    effort: EFFORTS.includes(String(raw.effort)) ? String(raw.effort) : '',
    /* the signal this row moves, by id — the gate against cosmetic work. Empty
       is allowed and is the honest answer for a row that is just tidying. */
    signal: text(raw.signal, 80),
    /* the row's own instruction — what a person wrote in TaskBrief, and what the
       artifact below was planned from. A row's brief outlives any one artifact. */
    briefText: text(raw.briefText, 1200),
    /* a reference to the shelf, never the document */
    brief: briefOf(raw.brief),
    /* the row's plan, beside its brief rather than instead of it: the detail is
       the reasoning, the brief is the document a person works from */
    detail: detailOf(raw.detail),
  }
}

/** One message in a goal conversation: who said it, what it said, and the
    proposal it carried. A message is bounded here so a pasted essay or a runaway
    model cannot grow the sidecar without limit. */
function chatMessageOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const role = raw.role === 'goal' ? 'goal' : raw.role === 'user' ? 'user' : ''
  const body = text(raw.text, 4_000)
  if (!role || (!body && !raw.proposal)) return null
  const message = {
    id: text(raw.id, 80) || crypto.randomUUID(),
    role,
    text: body,
    at: String(raw.at || ''),
    applied: raw.applied === true,
  }
  const proposal = raw.proposal
  if (proposal && typeof proposal === 'object') {
    const ops = Array.isArray(proposal.ops)
      ? proposal.ops.slice(0, 20).map((op) => {
          if (!op || typeof op !== 'object') return null
          if (op.op === 'add') {
            if (!op.task || typeof op.task !== 'object') return null
            return {
              op: 'add',
              task: {
                title: text(op.task.title, 500),
                priority: text(op.task.priority, 20),
                date: day(op.task.date),
                entity: text(op.task.entity, 200),
                effort: text(op.task.effort, 20),
                token: tokenOf(op.task.token),
              },
            }
          }
          if (op.op === 'edit') {
            if (!op.task || typeof op.task !== 'object') return null
            const patch = {}
            for (const field of ['title', 'priority', 'entity', 'effort']) {
              if (op.task[field] !== undefined) patch[field] = text(op.task[field], 500)
            }
            if (op.task.date !== undefined) patch.date = day(op.task.date)
            return { op: 'edit', n: Math.max(0, Math.floor(Number(op.n) || 0)), task: patch }
          }
          if (op.op === 'remove') return { op: 'remove', n: Math.max(0, Math.floor(Number(op.n) || 0)) }
          return null
        }).filter(Boolean)
      : []
    message.proposal = {
      summary: text(proposal.summary, 300),
      sentence: text(proposal.sentence, 4_000),
      ops,
    }
  }
  return message
}

/** entity → messages, bounded both ways. */
function chatsOf(value) {
  const chats = {}
  if (!value || typeof value !== 'object') return chats
  for (const [entity, messages] of Object.entries(value).slice(0, 24)) {
    const name = text(entity, 200)
    if (!name || !Array.isArray(messages)) continue
    chats[name] = messages
      .map(chatMessageOf)
      .filter(Boolean)
      .slice(-MAX_CHAT_MESSAGES)
  }
  return chats
}

function chatFileOf(workspace) {
  workspaces.open(workspace)
  return path.join(workspaces.workspaceDir(workspace), CHAT_FILE)
}

function readAllChats(workspace) {
  let body
  try {
    body = fs.readFileSync(chatFileOf(workspace), 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return {}
    throw refusal(`The goal conversations could not be read (${error.message}).`, 'unreadable')
  }
  let raw
  try {
    raw = JSON.parse(body)
  } catch {
    throw refusal(`${CHAT_FILE} is not readable JSON, so reading it would guess.`, 'unreadable')
  }
  const all = raw && typeof raw === 'object' && raw.chats && typeof raw.chats === 'object' ? raw.chats : {}
  const out = {}
  for (const [id, value] of Object.entries(all)) out[text(id, 80)] = chatsOf(value)
  return out
}

/** Entity names, deduplicated: a scope is a set, and a repeated name is one. */
function namesOf(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const names = []
  for (const entry of value) {
    const name = text(entry, 200)
    const key = name.toLowerCase()
    if (!name || seen.has(key)) continue
    seen.add(key)
    names.push(name)
    if (names.length >= 40) break
  }
  return names
}

/** The page's clothes: an emoji and a backdrop name. The picture itself is not
    here — a base64 upload in the hot file would ride along on every read. */
function appearanceOf(raw) {
  const color = String(raw?.color || '').trim()
  return {
    icon: text(raw?.icon, 8),
    backdrop: BACKDROPS.includes(String(raw?.backdrop)) ? String(raw.backdrop) : 'none',
    /* the goal's own hue, the way an entity has one; empty means the app accent */
    color: /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : '',
  }
}

function goalOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = text(raw.id, 80)
  const title = text(raw.title, 500)
  if (!id || !title) return null
  return {
    id,
    title,
    sentence: text(raw.sentence, 4000),
    /* The paragraph the planner wrote about the plan. It is the page's summary,
       so it is kept with the goal instead of dying with the draft. */
    summary: text(raw.summary, 1_400),
    appearance: appearanceOf(raw.appearance),
    deadline: day(raw.deadline),
    privacy: PRIVACY.includes(String(raw.privacy)) ? String(raw.privacy) : 'private',
    /* Two different things, and the picker used to conflate them:
       `plannedBy` is the entity whose harness and skills run the draft, and
       `scope` is who may be given a task. `entity` is how older records stored
       the planner; it is read here and never written again. */
    plannedBy: text(raw.plannedBy ?? raw.entity, 200),
    scope: SCOPES.includes(String(raw.scope)) ? String(raw.scope) : 'auto',
    entities: namesOf(raw.entities),
    /* How technical the writing is: one axis, three stops, chosen per goal. The
       plan, the goal brief and every task brief inherit it, so the records keep
       one voice instead of one voice per turn. */
    level: levels.levelOf(raw.level),
    /* GSM: the goal is qualitative, its progress is read through signals, and
       the number is a metric with a named source. Stored on the goal because
       they outlive any one plan. */
    signals: signalsOf(raw.signals),
    metrics: metricsOf(raw.metrics),
    harness: text(raw.harness, 80),
    context: contextOf(raw.context),
    /* The identity, not a display name: the read-only rule compares this with the
       person opening the goal, and a renamed member must not lose their goals. */
    owner: text(raw.owner, 200),
    createdAt: String(raw.createdAt || ''),
    archivedAt: String(raw.archivedAt || ''),
    tasks: Array.isArray(raw.tasks) ? raw.tasks.map(taskOf).filter(Boolean) : [],
    /* The goal brief: one document that elaborates the whole plan. A reference,
       exactly like a task's — the shelf owns the file, the record keeps the id. */
    brief: briefOf(raw.brief),
    script: String(raw.script || ''),
    /* Written only by the runner. Anything that is not an object is a read that
       never happened, and `null` is how the page prints an em dash. */
    read: raw.read && typeof raw.read === 'object' ? raw.read : null,
    readAt: String(raw.readAt || ''),
  }
}

/** A submitted task list: every row keeps its id, so a tick after an edit lands. */
function taskList(value, fallback = {}) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw refusal('The task list must be an array.', 'invalid')
  const seen = new Set()
  const numbers = new Set()
  let next = value.reduce((max, raw) => {
    const seq = Number(raw?.seq)
    return Number.isInteger(seq) && seq > 0 ? Math.max(max, seq) : max
  }, 0)
  return value.map((raw) => {
    const task = taskOf(raw, fallback)
    if (!task) throw refusal('Every task needs a title.', 'invalid')
    if (seen.has(task.id)) throw refusal(`Two tasks share the id ${task.id}.`, 'invalid')
    seen.add(task.id)
    /* a number is unique per goal; a duplicate or missing one is given the next
       free number rather than silently pointing two rows at `#3` */
    if (!task.seq || numbers.has(task.seq)) task.seq = (next += 1)
    numbers.add(task.seq)
    return task
  })
}

/**
 * The stored script: the caller's, bounded, or the counting default. It is code,
 * so the ceiling is applied when it is saved — a 2 MB script should be refused
 * at the write, not fail for ever on the first Refresh.
 */
function scriptOf(value) {
  const script = String(value ?? '').trim()
  if (!script) return runner.DEFAULT_SCRIPT
  if (script.length > runner.MAX_SCRIPT) {
    throw refusal(`GOAL.js is larger than ${runner.MAX_SCRIPT / 1024} kB.`, 'invalid')
  }
  return script
}

/**
 * The workspace directory, after `open` has refused one that is not there — so a
 * verb can never build a path out of an id the caller made up.
 */
function fileOf(workspace) {
  workspaces.open(workspace)
  return path.join(workspaces.workspaceDir(workspace), FILE)
}

/**
 * The whole document: the goals with their rows, and the tasks that stand alone.
 *
 * An older file has no `tasks` key; that reads as `[]` without rewriting it, so
 * a read never changes what is on disk.
 */
function readDocument(workspace) {
  const file = fileOf(workspace)
  let body
  try {
    body = fs.readFileSync(file, 'utf8')
  } catch (error) {
    /* No file is an empty workspace: the first create writes one. */
    if (error?.code === 'ENOENT') return { goals: [], tasks: [] }
    throw refusal(`The goals file could not be read (${error.message}).`, 'unreadable')
  }
  let raw
  try {
    raw = JSON.parse(body)
  } catch {
    /* A malformed file is not an empty one. Returning [] here would let the next
       write replace every goal with the one just created. */
    throw refusal(`${FILE} is not readable JSON, so reading it would guess at your goals.`, 'unreadable')
  }
  if (!Array.isArray(raw?.goals)) throw refusal(`${FILE} does not hold a goal list.`, 'unreadable')
  return {
    goals: raw.goals.map(goalOf).filter(Boolean),
    tasks: Array.isArray(raw?.tasks) ? raw.tasks.map((task) => taskOf(task)).filter(Boolean) : [],
  }
}

function writeDocument(workspace, { goals, tasks }) {
  /* `writeJson` is the workspace store's staged rename: a reader never sees half
     a file, and a failed write leaves the previous one whole. */
  workspaces.writeJson(fileOf(workspace), { schema: 1, goals, tasks })
  return { goals, tasks }
}

/* ── the verbs ────────────────────────────────────────────────────────── */

function read({ workspace } = {}) {
  return readDocument(workspace)
}

function create({ workspace, goal } = {}) {
  const document = readDocument(workspace)
  const goals = document.goals
  const title = text(goal?.title, 500)
  if (!title) throw refusal('A goal needs a title.', 'invalid')
  const sentence = text(goal?.sentence, 4000)
  if (!sentence) throw refusal('A goal needs a sentence.', 'invalid')
  const deadline = day(goal?.deadline)
  if (!deadline) throw refusal('A goal needs a date.', 'invalid')
  const id = crypto.randomUUID()
  const record = {
    id,
    title,
    sentence,
    summary: text(goal?.summary, 1_400),
    deadline,
    appearance: appearanceOf(goal?.appearance),
    privacy: PRIVACY.includes(String(goal?.privacy)) ? String(goal.privacy) : 'private',
    plannedBy: text(goal?.plannedBy ?? goal?.entity, 200),
    scope: SCOPES.includes(String(goal?.scope)) ? String(goal.scope) : 'auto',
    entities: namesOf(goal?.entities),
    level: levels.levelOf(goal?.level),
    signals: signalsOf(goal?.signals),
    metrics: metricsOf(goal?.metrics),
    /* a new goal opens with clothes — the renderer picks a stable mark, stage
       and hue; a painter can still choose them in Customize afterwards */
    appearance: appearanceOf(goal?.appearance),
    harness: text(goal?.harness, 80),
    context: contextOf(goal?.context),
    owner: text(goal?.owner, 200),
    createdAt: new Date().toISOString(),
    archivedAt: '',
    /* every row the plan writes belongs to this goal, and says so */
    tasks: taskList(goal?.tasks, { goalId: id, origin: 'goal' }),
    brief: briefOf(goal?.brief),
    /* A new goal starts with the counting script, on the record. An empty string
       would make Refresh answer `null` for ever, which is honest but useless;
       a script in the store's code would be a number nobody can read or edit. */
    script: scriptOf(goal?.script),
    read: null,
    readAt: '',
  }
  return { goal: record, ...writeDocument(workspace, { ...document, goals: [...goals, record] }) }
}

/**
 * The whole task list, the sentence and the paragraph — the things a person
 * edits after the draft, and the things a re-plan rewrites. All of it lands in
 * one write so a reordered list never half-lands, and a task's id is kept, which
 * is why a tick still finds the row afterwards.
 */
function update({ workspace, id, title, sentence, summary, tasks, appearance, level, brief, signals, metrics } = {}) {
  const document = readDocument(workspace)
  const goals = document.goals
  const at = goals.findIndex((goal) => goal.id === String(id || ''))
  if (at < 0) throw refusal('That goal is not in this workspace.', 'not_found')
  const goal = { ...goals[at] }
  if (title !== undefined) {
    const next = text(title, 500)
    if (!next) throw refusal('A goal needs a title.', 'invalid')
    goal.title = next
  }
  if (sentence !== undefined) {
    const next = text(sentence, 4000)
    if (!next) throw refusal('A goal sentence cannot be empty.', 'invalid')
    goal.sentence = next
  }
  /* The planner writes the paragraph, but re-planning a stored goal used to
     have no way to put a new one on the page: the summary was a create-only
     field, so the second plan kept the first plan's reading. */
  if (summary !== undefined) goal.summary = text(summary, 1_400)
  if (appearance !== undefined) goal.appearance = appearanceOf(appearance)
  /* The reading level is a field of the goal, not of the turn: changing it here
     is how the next document — the goal brief or a task's — is written in the
     new voice. Documents already on the shelf are not rewritten behind a click. */
  if (level !== undefined) goal.level = levels.levelOf(level)
  /* The goal brief's reference. `null` unlinks it; the file itself is never
     deleted from here, because it is somebody's document on the shelf. */
  if (brief !== undefined) goal.brief = briefOf(brief)
  /* `signals` and `metrics` are replaced whole, like the task list: the plan
     proposes a set, the person edits a set, and there is never a merge to get
     half-right. */
  if (signals !== undefined) goal.signals = signalsOf(signals)
  if (metrics !== undefined) goal.metrics = metricsOf(metrics)
  if (signals !== undefined) {
    /* a row that pointed at a deleted signal is not pointing at a ghost */
    const live = new Set(goal.signals.map((signal) => signal.id))
    goal.tasks = goal.tasks.map((task) => (task.signal && !live.has(task.signal) ? { ...task, signal: '' } : task))
  }
  if (tasks !== undefined) {
    /* a row's own stamp wins; a row a stale renderer sent without one is still
       this goal's, because it is stored inside this goal */
    const next = taskList(tasks, { goalId: goal.id, origin: 'goal' })
    const kept = new Set(next.map((task) => task.id))
    /* a lock protects the row from every plan edit that removes it, including a
       stale renderer that never saw it */
    const pinned = goal.tasks.find((task) => task.locked && !kept.has(task.id))
    if (pinned) throw refusal(`“${pinned.title}” is locked, so it cannot be removed.`, 'locked')
    goal.tasks = next
  }
  goals[at] = goal
  return writeDocument(workspace, document)
}

/**
 * One task, one boolean. A tick is the action the feature exists to serve, so it
 * costs one call and one field — never a rewrite of the whole goal from a stale
 * renderer copy, which is how a second tab's edit would disappear.
 */
function tick({ workspace, id, task, done } = {}) {
  const document = readDocument(workspace)
  const goal = document.goals.find((entry) => entry.id === String(id || ''))
  if (!goal) throw refusal('That goal is not in this workspace.', 'not_found')
  const row = goal.tasks.find((entry) => entry.id === String(task || ''))
  if (!row) throw refusal('That task is not in this goal.', 'not_found')
  stampDone(row, done === true)
  return writeDocument(workspace, document)
}

/** One tick, one row, one timestamp: the same shape wherever `done` is written. */
function stampDone(row, done) {
  /* re-ticking an already-done row keeps the day it was finished */
  if (done && !row.done) row.doneAt = new Date().toISOString()
  row.done = done
  if (!done) row.doneAt = ''
}

/**
 * One task's brief reference — one row, one field, read and written in the same
 * call.
 *
 * A brief is a *turn*: minutes of harness process. The first version read the
 * goal, spent the turn, and then wrote the whole task list back from the copy it
 * had read before the turn — so three briefs in the post-create pool each wrote
 * a list where only their own row had a document, and the last one home won. The
 * page said "3 of 3 briefs written" and the table had one link. A tick has been
 * one task and one boolean since the beginning for exactly this reason; a brief
 * link is the same shape.
 */
function briefTask({ workspace, id, task, brief } = {}) {
  const document = readDocument(workspace)
  const goal = document.goals.find((entry) => entry.id === String(id || ''))
  if (!goal) throw refusal('That goal is not in this workspace.', 'not_found')
  const row = goal.tasks.find((entry) => entry.id === String(task || ''))
  if (!row) throw refusal('That task is not in this goal.', 'not_found')
  row.brief = briefOf(brief)
  return writeDocument(workspace, document)
}

/** One task's artifact and the brief that produced it — the same shape as
    `briefTask`, for the same reason: a plan is also a turn, and two rows planned
    at once must not write each other's field back empty. The brief is written in
    the same call so a failed Save never leaves a page without its instruction. */
function detailTask({ workspace, id, task, detail, briefText } = {}) {
  const document = readDocument(workspace)
  const goal = document.goals.find((entry) => entry.id === String(id || ''))
  if (!goal) throw refusal('That goal is not in this workspace.', 'not_found')
  const row = goal.tasks.find((entry) => entry.id === String(task || ''))
  if (!row) throw refusal('That task is not in this goal.', 'not_found')
  row.detail = detailOf(detail)
  if (briefText !== undefined) row.briefText = text(briefText, 1200)
  return writeDocument(workspace, document)
}

/** Restore: the archive is a place, not a deletion. Clearing the stamp puts the
    goal back on the index with its tasks, reads and briefs untouched. */
function restore({ workspace, id } = {}) {
  const document = readDocument(workspace)
  const goal = document.goals.find((entry) => entry.id === String(id || ''))
  if (!goal) throw refusal('That goal is not in this workspace.', 'not_found')
  goal.archivedAt = ''
  return writeDocument(workspace, document)
}

/**
 * Delete for ever — only from the archive, and never by surprise.
 *
 * The record, its tasks, its GOAL.js, its conversation and its background image
 * go. The briefs are files on a shared shelf, so they are a separate decision
 * (`briefs` is returned, and `rpc.cjs` removes them only when asked); a brief
 * that another goal still links is never removed, whatever this goal decides.
 */
function deleteGoal({ workspace, id } = {}) {
  const document = readDocument(workspace)
  const goals = document.goals
  const at = goals.findIndex((goal) => goal.id === String(id || ''))
  if (at < 0) throw refusal('That goal is not in this workspace.', 'not_found')
  const goal = goals[at]
  if (!goal.archivedAt) throw refusal('Archive this goal before deleting it.', 'conflict')
  const briefs = [
    ...new Set([goal.brief?.id, ...goal.tasks.map((task) => task.brief?.id)].filter(Boolean)),
  ]
  const elsewhere = new Set(
    goals
      .filter((entry, index) => index !== at)
      .flatMap((entry) => [entry.brief?.id, ...entry.tasks.map((task) => task.brief?.id)])
      .filter(Boolean),
  )
  const unique = briefs.filter((brief) => !elsewhere.has(brief))
  /* The conversation and the picture are part of the record, not the shelf. A
     sidecar that cannot be read must not stop a delete the person confirmed. */
  try {
    const chats = readAllChats(workspace)
    if (chats[goal.id]) {
      delete chats[goal.id]
      workspaces.writeJson(path.join(workspaces.workspaceDir(workspace), CHAT_FILE), { schema: 1, chats })
    }
  } catch {
    /* the goal row still goes */
  }
  try {
    const images = readImages(workspace)
    if (images[goal.id]) {
      delete images[goal.id]
      workspaces.writeJson(path.join(workspaces.workspaceDir(workspace), IMAGE_FILE), { schema: 1, images })
    }
  } catch {
    /* the goal row still goes */
  }
  goals.splice(at, 1)
  writeDocument(workspace, document)
  return { goals: document.goals, tasks: document.tasks, briefs: unique, keptBriefs: briefs.length - unique.length }
}

/** Archive, not delete: the row leaves the index and the file keeps everything. */
function remove({ workspace, id } = {}) {
  const document = readDocument(workspace)
  const goal = document.goals.find((entry) => entry.id === String(id || ''))
  if (!goal) throw refusal('That goal is not in this workspace.', 'not_found')
  goal.archivedAt = new Date().toISOString()
  return writeDocument(workspace, document)
}

/**
 * Refresh — the one door a new figure comes in by.
 *
 * The script runs in `goal-runner.cjs`'s context, and its answer is stored as the
 * goal's `read` with its own `readAt`. A throw, a timeout or an empty read stores
 * `null` and keeps the attempt's reason for the caller: the page prints an em
 * dash, never a zero, and the Sources panel can say why.
 */
async function refresh({ workspace, id } = {}) {
  const document = readDocument(workspace)
  const goals = document.goals
  const at = goals.findIndex((goal) => goal.id === String(id || ''))
  if (at < 0) throw refusal('That goal is not in this workspace.', 'not_found')
  const goal = goals[at]
  const { read, error } = await runner.run(goal.script, { goal })
  goals[at] = {
    ...goal,
    read,
    /* Only a landed read stamps the clock: `stale` means "a read answered, a
       while ago", and a failed attempt is `unread`, not stale. */
    readAt: read ? new Date().toISOString() : '',
  }
  return { goal: goals[at], ...writeDocument(workspace, document), error: error || '' }
}

/** The conversations about one goal, for the drawer that opens beside it. */
function chats({ workspace, id } = {}) {
  const all = readAllChats(workspace)
  return { chats: all[String(id || '')] || {} }
}

/** Replace one goal's conversations. The drawer owns the text; this bounds it. */
function saveChats({ workspace, id, chats: value } = {}) {
  const goalId = String(id || '')
  if (!goalId) throw refusal('A conversation needs a goal.', 'invalid')
  const all = readAllChats(workspace)
  if (value && Object.keys(chatsOf(value)).length) all[goalId] = chatsOf(value)
  else delete all[goalId]
  workspaces.writeJson(chatFileOf(workspace), { schema: 1, chats: all })
  return { chats: all[goalId] || {} }
}

const imageFileOf = (workspace) => {
  workspaces.open(workspace)
  return path.join(workspaces.workspaceDir(workspace), IMAGE_FILE)
}

function readImages(workspace) {
  try {
    const raw = JSON.parse(fs.readFileSync(imageFileOf(workspace), 'utf8'))
    return raw && typeof raw === 'object' && raw.images && typeof raw.images === 'object' ? raw.images : {}
  } catch (error) {
    if (error?.code === 'ENOENT') return {}
    throw refusal(`The goal backgrounds could not be read (${error.message}).`, 'unreadable')
  }
}

/** The one image a goal may have, for the page that draws it. */
function image({ workspace, id } = {}) {
  const all = readImages(workspace)
  const value = all[String(id || '')]
  return { image: typeof value === 'string' ? value : '' }
}

/**
 * Store or clear a goal's background. The bytes are a data URL, validated and
 * bounded here: a pasted file that is not an image must be refused at the write,
 * not fail on every render.
 */
function saveImage({ workspace, id, image: value } = {}) {
  const goalId = String(id || '')
  if (!goalId) throw refusal('A background needs a goal.', 'invalid')
  const all = readImages(workspace)
  const data = String(value || '').trim()
  if (!data) {
    delete all[goalId]
  } else {
    if (!/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(data)) {
      throw refusal('That file is not an image this page can draw.', 'invalid')
    }
    if (data.length > MAX_IMAGE) {
      throw refusal(`That image is larger than ${Math.round(MAX_IMAGE / 1024)} kB after scaling.`, 'invalid')
    }
    all[goalId] = data
  }
  workspaces.writeJson(imageFileOf(workspace), { schema: 1, images: all })
  return { image: data }
}

/**
 * One loose task, appended. A task with no goal is its own row in the file's
 * top-level `tasks`, not a child of a goal that would have to be invented.
 */
function taskAdd({ workspace, task } = {}) {
  const document = readDocument(workspace)
  const row = taskOf({ ...task, goalId: '', done: false, doneAt: '' })
  if (!row) throw refusal('A task needs a title.', 'invalid')
  document.tasks = [...document.tasks, row]
  return writeDocument(workspace, document)
}

/** Patch one loose task: the fields its own row dialog asks for. */
function taskUpdate({ workspace, id, title, priority, date, entity, effort, token, done, signal, detail, briefText } = {}) {
  const document = readDocument(workspace)
  const at = document.tasks.findIndex((task) => task.id === String(id || ''))
  if (at < 0) throw refusal('That task is not in this workspace.', 'not_found')
  const row = { ...document.tasks[at] }
  if (title !== undefined) {
    const next = text(title, 500)
    if (!next) throw refusal('A task needs a title.', 'invalid')
    row.title = next
  }
  if (priority !== undefined) {
    row.priority = PRIORITIES.includes(String(priority)) ? String(priority) : 'normal'
  }
  if (date !== undefined) row.date = day(date)
  if (entity !== undefined) row.entity = text(entity, 200)
  if (effort !== undefined) row.effort = EFFORTS.includes(String(effort)) ? String(effort) : ''
  /* A verb that rebuilds a row from its own argument list loses every field it
     does not name: the dialog offers the signal it moves, so a loose task's patch
     has to carry it or Save drops it — and `detail`, which is the link the plan
     wrote and the dialog Save would erase. */
  if (signal !== undefined) row.signal = text(signal, 80)
  /* the row dialog carries the first attachment as its source; a loose task has
     no other way to keep one */
  if (token !== undefined) row.token = tokenOf(token)
  if (detail !== undefined) row.detail = detailOf(detail)
  if (briefText !== undefined) row.briefText = text(briefText, 1200)
  if (done !== undefined) stampDone(row, done === true)
  document.tasks[at] = row
  return writeDocument(workspace, document)
}

/** One loose task, one boolean — the same shape as a goal's tick. */
function taskTick({ workspace, id, done } = {}) {
  const document = readDocument(workspace)
  const row = document.tasks.find((task) => task.id === String(id || ''))
  if (!row) throw refusal('That task is not in this workspace.', 'not_found')
  stampDone(row, done === true)
  return writeDocument(workspace, document)
}

/** Remove one loose task. A goal's row is removed by rewriting that goal. */
function taskRemove({ workspace, id } = {}) {
  const document = readDocument(workspace)
  const at = document.tasks.findIndex((task) => task.id === String(id || ''))
  if (at < 0) throw refusal('That task is not in this workspace.', 'not_found')
  document.tasks.splice(at, 1)
  return writeDocument(workspace, document)
}

module.exports = {
  FILE,
  CHAT_FILE,
  IMAGE_FILE,
  read,
  briefTask,
  detailTask,
  detailOf,
  create,
  update,
  tick,
  taskAdd,
  taskUpdate,
  taskTick,
  taskRemove,
  remove,
  restore,
  deleteGoal,
  refresh,
  chats,
  saveChats,
  image,
  saveImage,
}
