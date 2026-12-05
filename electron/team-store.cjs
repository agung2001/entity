/**
 * A team is a thread with a leader, members who are their own sessions, a task
 * board, a mailbox and a check command.
 *
 *   <ws>/teams/<threadId>/team.json        who is on the team (fixed at creation)
 *                         plan.json        what the leader said it would do
 *                         tasks.json       the board: state, owner, dependencies
 *                         state.json       runtime: each member's session and state
 *                         verdict.json     what the check said
 *                         inboxes/<name>.jsonl   messages addressed to that member
 *                         .token           the team's own secret on /mcp
 *
 * Beside `chats/` and outside the repo: a plan is a working note nobody should
 * commit, and a token must never sit in a tracked file. Everything that is a
 * rule rather than a file is a pure function, so it is testable without a
 * profile.
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const ROLES = ['worker', 'evaluator', 'both']
const MAX_MEMBERS = 4
const MAX_ROUNDS = 3
/* The chat turn's own deadline. The brief's arithmetic is what makes the cap
   mean something: two dispatches per round have to fit in one turn. */
const TURN_MINUTES = 90
/* How long one `wait_for_messages` may block. Deliberately under the harness's
   15-minute silence timer: a wait that outlived it would read as a hung turn. */
const WAIT_SECONDS = 120

const TEAM_ID = /^[a-z0-9][a-z0-9_-]{0,80}$/i
const TASK_ID = /^t[0-9]{1,3}$/

function dirOf(record, threadId) {
  const id = String(threadId || '')
  if (!TEAM_ID.test(id)) throw new Error('That is not a thread id.')
  return path.join(record.path, 'teams', id)
}

const teamFile = (record, threadId) => path.join(dirOf(record, threadId), 'team.json')
const planFile = (record, threadId) => path.join(dirOf(record, threadId), 'plan.json')
const tasksFile = (record, threadId) => path.join(dirOf(record, threadId), 'tasks.json')
const stateFile = (record, threadId) => path.join(dirOf(record, threadId), 'state.json')
const verdictFile = (record, threadId) => path.join(dirOf(record, threadId), 'verdict.json')
const tokenFile = (record, threadId) => path.join(dirOf(record, threadId), '.token')
const inboxFile = (record, threadId, name) =>
  path.join(dirOf(record, threadId), 'inboxes', `${String(name || '').replace(/[^a-z0-9._-]/gi, '_')}.jsonl`)

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
  return data
}

function clampRounds(value) {
  if (value === undefined || value === null || value === '') return MAX_ROUNDS
  const number = Math.round(Number(value))
  return Number.isFinite(number) ? Math.min(MAX_ROUNDS, Math.max(1, number)) : MAX_ROUNDS
}

/**
 * What a team is allowed to be, in one place: the dialog, the create call and
 * the leader's tools all answer to this.
 *
 * An evaluator on the workers' own harness and model is allowed, not refused:
 * an entity's role and instructions are most of what it does, and refusing cost
 * teams with a single installed model their only check. What it is not is an
 * *independent* check — a prompt changes what a model does, not what it misses —
 * so `correlatedOf()` returns those names and the brief and the verdict say so.
 */
function normaliseTeam(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const leader = String(source.leader || '').trim()
  if (!leader) throw new Error('A team needs a leader — the entity that runs the turn.')
  const members = (Array.isArray(source.members) ? source.members : []).map((member) => ({
    name: String(member?.name || '').trim(),
    role: String(member?.role || '').trim(),
    harness: String(member?.harness || '').trim(),
    model: String(member?.model || '').trim(),
  }))
  if (!members.length) throw new Error('A team needs at least one member.')
  if (members.length > MAX_MEMBERS) {
    throw new Error(`A team is at most ${MAX_MEMBERS} members; this one has ${members.length}.`)
  }
  if (members.length === 1 && members[0].name === leader) {
    throw new Error('A team of one is a single thread.')
  }
  const seen = new Set()
  for (const member of members) {
    if (!ROLES.includes(member.role)) {
      throw new Error(`“${member.name}” has an unknown role: ${member.role || 'none'}.`)
    }
    if (seen.has(member.name)) throw new Error(`“${member.name}” is on the team twice.`)
    seen.add(member.name)
  }
  if (seen.has(leader)) {
    throw new Error(`“${leader}” leads the team and cannot also be on it.`)
  }
  /* The check is the leader's to name — a test command is one kind of check,
     not the definition — so an empty one is allowed and the plan fills it in. */
  const check = String(source.check || '').trim()
  return {
    leader,
    members,
    check,
    rounds: clampRounds(source.rounds),
    issue: String(source.issue || '').trim(),
  }
}

/**
 * The members that judge but share every worker's harness and model.
 *
 * A different prompt still reads the work differently, so this is worth running;
 * it is not worth calling independent. Nothing is refused — the names are
 * carried to the two places that make a claim about the check: the lead's brief
 * and the verdict.
 */
function correlatedOf(team) {
  const members = Array.isArray(team?.members) ? team.members : []
  const workers = members.filter((member) => member.role === 'worker')
  if (!workers.length) return []
  return members
    .filter(
      (member) =>
        member.role !== 'worker' &&
        workers.every(
          (worker) => worker.harness === member.harness && worker.model === member.model,
        ),
    )
    .map((member) => member.name)
}

const writeTeam = (record, threadId, team) => writeJson(teamFile(record, threadId), team)
const readTeam = (record, threadId) => readJson(teamFile(record, threadId))
const writePlan = (record, threadId, plan) => writeJson(planFile(record, threadId), plan)
const readPlan = (record, threadId) => readJson(planFile(record, threadId))
const writeVerdict = (record, threadId, verdict) =>
  writeJson(verdictFile(record, threadId), verdict)
const readVerdict = (record, threadId) => readJson(verdictFile(record, threadId))

function ensureToken(record, threadId) {
  const file = tokenFile(record, threadId)
  try {
    const existing = fs.readFileSync(file, 'utf8').trim()
    if (existing) return existing
  } catch {
    /* not written yet */
  }
  const token = crypto.randomBytes(24).toString('hex')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${token}\n`, { encoding: 'utf8', mode: 0o600 })
  try {
    fs.chmodSync(file, 0o600)
  } catch {
    /* platforms without POSIX modes */
  }
  return token
}

function checkToken(record, threadId, token) {
  let stored = ''
  try {
    stored = fs.readFileSync(tokenFile(record, threadId), 'utf8').trim()
  } catch {
    return false
  }
  return Boolean(stored) && stored === String(token || '').trim()
}

const namesOf = (team) => team.members.map((member) => member.name)

const asNames = (who) => (Array.isArray(who) ? who.map(String) : [String(who || '')])

/**
 * The plan a leader writes before it dispatches anyone, refused while it still
 * cannot fit. A plan is the only place the turn's arithmetic is visible, so the
 * refusal names it: steps over rounds, and the minutes a turn already has.
 */
function validatePlan(raw, team) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const steps = Array.isArray(source.steps) ? source.steps : []
  if (!steps.length) throw new Error('A plan needs at least one step.')
  if (steps.length > team.rounds * 2) {
    throw new Error(
      `${steps.length} steps over ${team.rounds} rounds, and a turn is ${TURN_MINUTES} min — at most two dispatches per round.`,
    )
  }
  const declared =
    source.rounds === undefined || source.rounds === null ? 0 : Number(source.rounds)
  if (declared && (!Number.isInteger(declared) || declared < 1 || declared > team.rounds)) {
    throw new Error(
      `This plan declares ${source.rounds} rounds; the team allows ${team.rounds}.`,
    )
  }
  const names = new Set(namesOf(team))
  const normalised = steps.map((step, index) => {
    const round = Number(step?.round)
    if (!Number.isInteger(round) || round < 1 || round > team.rounds) {
      throw new Error(`Step ${index + 1} is not in round 1..${team.rounds}.`)
    }
    const who = asNames(step?.who)
    if (!who[0] || who.some((name) => !names.has(name))) {
      throw new Error(
        `Step ${index + 1} names someone who is not on the team: ${namesOf(team).join(', ')}.`,
      )
    }
    const job = String(step?.job || '').trim()
    if (!job) throw new Error(`Step ${index + 1} has no job.`)
    /* `after` is what the plan dialog edits: the tasks this one waits for, as
       1-based step numbers. It is optional — a plan written by a model need not
       carry it, and the rounds are the fallback order. */
    const after = (Array.isArray(step?.after) ? step.after : [])
      .map((value) => Number(value))
      .filter((value) => Number.isInteger(value) && value >= 1 && value <= steps.length)
      .filter((value) => value !== index + 1)
    return {
      round,
      parallel: Boolean(step?.parallel),
      who: Array.isArray(step?.who) ? who : who[0],
      role: String(step?.role || '').trim(),
      job,
      ...(after.length ? { after } : {}),
    }
  })
  return {
    issue: String(source.issue || team.issue || '').trim(),
    intent: String(source.intent || '').trim(),
    /* The command that decides the verdict. It is the person's, written or
       approved in the dialog, because it is the one field Entity will execute:
       a model's sentence ("each poem is 8–16 lines") would run as a program
       name and fail honestly but uselessly. */
    /* "Done when…" — what a person would look at to call this finished. It is
       the criterion the verdict is judged against when there is no command, and
       the sentence the dialog asks for, because a shell command is a developer's
       word and most turns here are not a repo. */
    done: String(source.done || '').trim().slice(0, 400),
    /* A command, when one exists. Optional on purpose: Entity runs it and the
       exit code becomes the verdict, which is stronger than any judgement but
       only true for work that has a command. */
    check: String(source.check ?? team.check ?? '').trim(),
    /* What the leader thinks would decide it. Shown to the person as a
       suggestion, never run. */
    ...(String(source.checkIdea || '').trim()
      ? { checkIdea: String(source.checkIdea).trim().slice(0, 300) }
      : {}),
    rounds: declared || Math.max(...normalised.map((step) => step.round)),
    steps: normalised,
    escalate: String(source.escalate || '').trim(),
  }
}

/* ── the board ───────────────────────────────────────────────────────
 *
 * A plan is a file the person approved; the board is what is happening. One
 * task per planned step, with the state, the owner, the dependencies and the
 * report the task ended with. A task id is stable for the life of the turn
 * (`t1`…), because the leader and the members both name tasks by it.
 */
const TASK_STATES = ['pending', 'doing', 'done', 'failed']

function planToTasks(plan) {
  const steps = Array.isArray(plan?.steps) ? plan.steps : []
  return steps.map((step, index) => {
    const id = `t${index + 1}`
    /* The dependency a model did not write is derived from the rounds, which is
       the only ordering a plan is required to state: everything earlier waits
       for everything before its round. */
    const after = Array.isArray(step.after) && step.after.length
      ? step.after.map((value) => `t${value}`)
      : steps
          .map((other, at) => ({ other, id: `t${at + 1}` }))
          .filter((entry) => entry.other.round < step.round)
          .map((entry) => entry.id)
    return {
      id,
      title: String(step.job || '').trim(),
      who: asNames(step.who),
      role: String(step.role || '').trim(),
      round: Number(step.round) || 1,
      parallel: Boolean(step.parallel),
      after,
      state: 'pending',
      startedAt: '',
      endedAt: '',
      report: '',
      by: '',
    }
  })
}

const emptyTasks = () => ({ schema: 1, approvedAt: '', intent: '', check: '', tasks: [] })
const readTasks = (record, threadId) => readJson(tasksFile(record, threadId)) || emptyTasks()
const writeTasks = (record, threadId, board) => writeJson(tasksFile(record, threadId), board)

/** The task a name is working on, if any: one member, one task at a time. */
const taskOf = (board, name) =>
  (board.tasks || []).find((task) => task.state === 'doing' && task.who.includes(name)) || null

/** The first task this name may start now: unblocked, unowned, not done. */
function nextTaskFor(board, name) {
  const byId = new Map((board.tasks || []).map((task) => [task.id, task]))
  return (
    (board.tasks || []).find((task) => {
      if (task.state !== 'pending') return false
      if (!task.who.includes(name)) return false
      return task.after.every((id) => byId.get(id)?.state === 'done')
    }) || null
  )
}

/**
 * One write on one task, refused while it cannot be true. `done` needs a report
 * — a task that ends in silence is a task the leader cannot judge — and a task
 * cannot start while something it depends on is unfinished.
 */
function patchTask(board, taskId, patch) {
  const id = String(taskId || '').trim()
  if (!TASK_ID.test(id)) throw new Error(`“${id}” is not a task id.`)
  const task = (board.tasks || []).find((entry) => entry.id === id)
  if (!task) throw new Error(`There is no task ${id} on this board.`)
  const next = { ...task }
  if (patch?.state !== undefined) {
    const state = String(patch.state)
    if (!TASK_STATES.includes(state)) {
      throw new Error(`A task is one of ${TASK_STATES.join(', ')}; “${state}” is not.`)
    }
    if (state === 'doing') {
      const byId = new Map((board.tasks || []).map((entry) => [entry.id, entry]))
      const blocked = task.after.filter((other) => byId.get(other)?.state !== 'done')
      if (blocked.length) {
        throw new Error(`${id} waits for ${blocked.join(', ')} — finish them first.`)
      }
      next.startedAt = new Date().toISOString()
    }
    if (state === 'done') {
      const report = String(patch?.report ?? next.report ?? '').trim()
      if (!report) throw new Error(`${id} needs a report before it can be done.`)
      next.report = report
      next.endedAt = new Date().toISOString()
      /* finishing a task unblocks whatever waited on it — nothing else to do */
    }
    next.state = state
    if (patch?.by) next.by = String(patch.by)
  }
  if (patch?.who !== undefined) {
    const who = asNames(patch.who).filter(Boolean)
    if (!who.length) throw new Error(`${id} needs an owner.`)
    next.who = who
  }
  return next
}

function applyTask(board, taskId, patch) {
  const next = patchTask(board, taskId, patch)
  return {
    ...board,
    tasks: board.tasks.map((entry) => (entry.id === next.id ? next : entry)),
  }
}

/* ── runtime state ───────────────────────────────────────────────────
 *
 * Each member is a session: a child thread with its own transcript, its own
 * model and its own life. This file is the only place that says what that
 * session is doing right now, so the window and the leader's tools read the
 * same answer.
 */
const emptyState = () => ({
  schema: 1,
  members: {},
  inboxRead: {},
  leadTurns: 0,
  memberTurns: 0,
  closed: false,
  stoppedAt: '',
})

const readState = (record, threadId) => {
  const state = readJson(stateFile(record, threadId))
  return state && typeof state === 'object' ? { ...emptyState(), ...state } : emptyState()
}
const writeState = (record, threadId, state) => writeJson(stateFile(record, threadId), state)

function memberOf(state, name) {
  return (
    state.members?.[name] || {
      session: '',
      state: 'idle',
      taskId: '',
      turns: 0,
      ms: 0,
      costUsd: 0,
      startedAt: '',
      endedAt: '',
      report: '',
      error: '',
      closed: false,
    }
  )
}

function setMember(record, threadId, name, patch) {
  const state = readState(record, threadId)
  const before = memberOf(state, name)
  const next = {
    ...state,
    members: { ...state.members, [name]: { ...before, ...(patch || {}) } },
  }
  return writeState(record, threadId, next)
}

/* ── the mailbox ─────────────────────────────────────────────────────
 *
 * Append-only, one file per recipient, like every other message store in this
 * app. A message is delivered when the write lands, which is what makes `ok`
 * from `send_message` mean something.
 */
const MAX_MESSAGE_CHARS = 8_000

function appendMessage(record, threadId, message) {
  const to = String(message?.to || '').trim()
  if (!to) throw new Error('A message needs a recipient.')
  const text = String(message?.text || '').trim().slice(0, MAX_MESSAGE_CHARS)
  if (!text) throw new Error('A message needs a body.')
  const entry = {
    id: `m_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    at: new Date().toISOString(),
    from: String(message.from || '').trim() || 'team',
    to,
    kind: ['text', 'report', 'task', 'system'].includes(message.kind)
      ? message.kind
      : 'text',
    text,
  }
  const file = inboxFile(record, threadId, to)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8')
  return entry
}

function listMessages(record, threadId, name) {
  let raw = ''
  try {
    raw = fs.readFileSync(inboxFile(record, threadId, name), 'utf8')
  } catch {
    return []
  }
  return raw
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line)
      } catch {
        /* a half-written line is the writer's problem, not the reader's */
        return null
      }
    })
    .filter(Boolean)
}

/** The messages this name has not read yet. Reading does not mark them read. */
function unread(record, threadId, name) {
  const state = readState(record, threadId)
  const seen = Number(state.inboxRead?.[name] || 0)
  return listMessages(record, threadId, name).slice(seen)
}

/** Read the inbox and remember it: the next read returns only what is new. */
function takeInbox(record, threadId, name) {
  const all = listMessages(record, threadId, name)
  const state = readState(record, threadId)
  const seen = Math.min(Number(state.inboxRead?.[name] || 0), all.length)
  const fresh = all.slice(seen)
  if (fresh.length) {
    writeState(record, threadId, {
      ...state,
      inboxRead: { ...state.inboxRead, [name]: all.length },
    })
  }
  return fresh
}

/** `@name` / `lead` / `team` → the four names a message can be addressed to. */
function resolveRecipient(team, value) {
  const wanted = String(value || '').trim().replace(/^@/, '').toLowerCase()
  for (const name of namesOf(team)) {
    if (name.toLowerCase() === wanted && name !== team.leader) return name
  }
  if (wanted === 'lead' || wanted === 'leader' || wanted === team.leader.toLowerCase()) {
    return team.leader
  }
  if (wanted === 'team' || wanted === 'all' || wanted === 'everyone') return '*'
  throw new Error(
    `“${value}” is not on this team. Write to the lead or to one of: ${namesOf(team).join(', ')}.`,
  )
}

/**
 * The end of a turn, and the only claim about whether it worked.
 *
 * A verdict without a check that ran is an opinion, so the shape is refused
 * here. The values themselves are the check's: Entity runs the command and
 * stamps the result, and a claim that disagrees with the run is replaced.
 */
/** A model writes `"true"` about as often as `true`; the field means the same. */
const asBool = (value) => value === true || value === 'true' || value === 1 || value === '1'

function verdictOf(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const check = source.check && typeof source.check === 'object' ? source.check : null
  if (!check || check.ran !== true || check.cmd === undefined || check.exit === undefined) {
    throw new Error('A verdict needs the check that ran: {cmd, exit, ran: true}.')
  }
  const pass = asBool(source.pass)
  const evidence = String(source.evidence || '').trim()
  const fails = (Array.isArray(source.fails) ? source.fails : []).map((fail) => ({
    where: String(fail?.where || '').trim(),
    why: String(fail?.why || '').trim(),
    fix: String(fail?.fix || '').trim(),
  }))
  if (pass && !evidence) {
    throw new Error('A passing verdict pastes what the check printed as `evidence`.')
  }
  if (!pass && !fails.length) {
    throw new Error('A failing verdict lists at least one {where, why, fix}.')
  }
  return {
    pass,
    check: { cmd: String(check.cmd).trim(), exit: Number(check.exit), ran: true },
    ...(fails.length ? { fails } : {}),
    evidence,
    next: String(source.next || '').trim(),
  }
}

/**
 * The verdict when nobody ran a command.
 *
 * Most turns have no exit code: two poems, a research note, a review. The
 * verdict is then the leader's judgement against the plan's own criterion, and
 * it says so — `proof: 'judgement'` — so no surface can show it as verified.
 * Evidence is still required: "done" with nothing quoted is an opinion.
 */
function judgementOf(raw, plan) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const pass = asBool(source.pass)
  const evidence = String(source.evidence || '').trim()
  const fails = (Array.isArray(source.fails) ? source.fails : []).map((fail) => ({
    where: String(fail?.where || '').trim(),
    why: String(fail?.why || '').trim(),
    fix: String(fail?.fix || '').trim(),
  }))
  if (!evidence) {
    throw new Error(
      'Say what you looked at: a verdict with no evidence is an opinion. Quote the results, the files or the output.',
    )
  }
  if (!pass && !fails.length) {
    throw new Error('A failing verdict lists at least one {where, why, fix}.')
  }
  return {
    pass,
    proof: 'judgement',
    done: String(plan?.done || '').trim(),
    ...(fails.length ? { fails } : {}),
    evidence,
    next: String(source.next || '').trim(),
  }
}

/* ── the prompts ─────────────────────────────────────────────────────
 *
 * The brief is the leader's half of the system prompt and the member brief is
 * the teammate's half: the roster, the cap and this turn's shape. A turn is one
 * of two: without an approved plan it plans and stops; with one it runs the
 * board.
 */
function brief(
  team,
  {
    threadId = '',
    planPath = '',
    verdictPath = '',
    plan = null,
    verdict = null,
    tasks = null,
    state = null,
    boardPath = '',
    mailbox = '',
  } = {},
) {
  const minutes = Math.max(1, Math.floor(TURN_MINUTES / (team.rounds * 2)))
  const board = tasks?.tasks || []
  return [
    '## Your team',
    '',
    `You are **${team.leader}**, the leader of this team on thread ${threadId}. **You do not do`,
    'the work yourself.** Every task belongs to a teammate; yours are the plan, the dispatch,',
    'the judgement and the verdict.',
    '',
    ...team.members.map(
      (member) =>
        `- ${member.name} · ${member.role} · ${member.harness || 'inherited'} · ${member.model || 'default'} — ${describeMember(state, member.name)}`,
    ),
    '',
    ...(team.check ? [`Check: \`${team.check}\` (Entity runs it when you write the verdict)`] : []),
    `Rounds: at most ${team.rounds}. ${team.rounds} rounds × 2 dispatches in ${TURN_MINUTES} minutes ⇒ ≤${minutes} min per dispatch.`,
    `Plan: \`${planPath}\``,
    ...(boardPath ? [`Board: \`${boardPath}\``] : []),
    `Verdict: \`${verdictPath}\``,
    '',
    /* Both return one multi-line paragraph, so it goes in whole. Spreading it
       split the leader's rules into **one character per line** — every team turn
       was handed its own instructions as a column of letters, and the column was
       the only copy it had. */
    verdict ? '' : plan?.approvedAt ? executionRules(plan, board) : planningRules(team),
    ...(correlatedOf(team).length
      ? [
          `**${correlatedOf(team).join(' and ')} judge${correlatedOf(team).length > 1 ? '' : 's'} on the workers' own model.** That check is a second reading, not an independent one: quote the artefact it looked at, never the agreement it reached. Prefer a command in \`done\` if one decides the turn.`,
        ]
      : []),
    mailbox ? mailbox : '',
    'No committing, no pushing, no merging: the turn ends with a verdict, not a publish.',
  ]
    .filter((line) => line !== '')
    .join('\n')
}

function describeMember(state, name) {
  const entry = state?.members?.[name]
  if (!entry) return 'idle'
  if (entry.state === 'working') return `working${entry.taskId ? ` on ${entry.taskId}` : ''}`
  if (entry.closed) return 'closed'
  return entry.turns ? `idle · ${entry.turns} turn${entry.turns === 1 ? '' : 's'}` : 'idle'
}

/** The planning turn: write the plan and stop. Nothing is dispatched yet. */
function planningRules(team) {
  return [
    `**This turn writes the plan. It dispatches nobody.** Call \`team_plan\` with the`,
    'rounds, who does which job, and `done` — the sentence a person would use to call',
    'this finished. Add a `check` command only if one really decides it (a test, a build,',
    'a file that must exist); otherwise leave it out. Then say what the plan is and stop. A person reads it, edits it and approves it; only the next turn',
    'runs it. Do not open a file, run a command or message a teammate on this turn —',
    `the plan is the whole deliverable. At most ${team.rounds * 2} steps over the rounds`,
    'the team allows.',
    '',
    /* Paid for once: the person's ask named a repository (`@orca:entity`), the
       leader read the sentence alone, planned a generic news homepage and wrote
       *not the product's own page* into the brief. The resolved mentions are in
       the prompt the leader already has; this rule says they are binding. */
    '**Resolved mentions in the ask are the brief, not background.** A `@` mention the',
    'person resolved (a repository, a folder, a file, an issue) is what makes the ask',
    'specific: every job that touches it names it, and no job replaces it with a reading',
    'of the sentence on its own. When a mention names a repository, the work happens',
    'inside that repository and follows its own rules — its design system, its tests,',
    'its conventions — not an invented equivalent.',
    '',
    /* Paid for once: the plan asked "does a news page exist?" and then specified
       a generic masthead/lead-story/ticker layout before that answer came back,
       so the build was a front page wearing the repo's tokens. */
    '**A page the ask names may already exist.** When a mention names a repository, the',
    'first task finds out — the route, the component, the stylesheet — and every task',
    'after it draws *that page*: its bands, its rows, its states. A mockup of a page that',
    'ships is a record of it; an invented layout under the same name is a different',
    'deliverable, and a plan that swaps one for the other is not what was asked for.',
  ].join('\n')
}

/** The approved turn: run the board, exactly as the person approved it. */
function executionRules(plan, board) {
  return [
    '**The person has approved this plan. Run the board as written:**',
    '',
    ...(plan.intent ? [`Intent: ${plan.intent}`, ''] : []),
    ...board.map(
      (task) =>
        `- ${task.id}${task.who.length > 1 ? ' (together)' : ''} · ${task.who.join(' + ')}${task.after.length ? ` · after ${task.after.join(', ')}` : ''}: ${task.title}`,
    ),
    '',
    '**Dispatch with `send_message`.** It returns immediately: the teammate works in its own',
    'session, and you go on. Do not wait inside one call for one answer — send the tasks a',
    'round can run in parallel, then call `wait_for_messages` to collect what came back.',
    '',
    '- `task_update` moves a task to `doing` when you dispatch it and to `done` when its',
    '  report is real. A task that cannot be done is `failed`, with what went wrong.',
    /* The same defect from the other side: the plan named the person's reference
       (a repository) and the lead rewrote the ask in its own words when it
       dispatched, so the job and the ask disagreed and the member followed the
       job. The person approved a plan, not a paraphrase. */
    '- The ask behind the plan is the person’s, not yours: a job keeps the reference it was',
    '  planned against (a repository, a folder, a file). Send the plan’s job, not a paraphrase',
    '  of the ask — and never replace a reference the person resolved with your own reading.',
    '- Read the report a teammate wrote, not its self-assessment; the check decides.',
    '- If a member reports something wrong, message it back with `send_message` — the',
    '  teammate is a session, not a one-shot call.',
    /* Paid for once: a member whose harness fell over left its task in `doing`,
       the lead read `coder did not finish` as a status and went on to the
       verdict, and the board claimed work nobody was doing. The failure is a
       decision the lead has to make, and it has a budget: one retry. */
    '- A member that **did not finish** owes you a decision, not an apology. Move its task',
    '  first (`task_update` to `pending`, or back to `doing`), then re-dispatch it once with',
    '  its own error quoted, so it does not repeat it. A second failure on the same task is',
    '  yours: take it, or give it to another member and mark the old task `failed`. Never a',
    '  third dispatch — a broken harness does not get better because you asked again.',
    '- Finish with `team_verdict` after the last task settles. If the team has a command,',
    '  Entity runs it and stamps the exit code. If it has none, your verdict is a judgement',
    '  against "Done when": quote what you looked at, and do not call it verified.',
  ].join('\n')
}

/** A teammate's half: its own tasks, the mailbox, and the rules of a headless turn. */
function memberBrief(team, name, { threadId = '', board = null, state = null } = {}) {
  const mine = (board?.tasks || []).filter((task) => task.who.includes(name))
  return [
    '## Your team',
    '',
    `You are **${name}**, a teammate on a team led by **${team.leader}** (thread ${threadId}).`,
    `The rest of the roster: ${[team.leader, ...namesOf(team).filter((other) => other !== name)].join(', ')}.`,
    '',
    ...(mine.length
      ? [
          'Your tasks on this board:',
          ...mine.map(
            (task) =>
              `- ${task.id} · ${task.state}${task.after.length ? ` · after ${task.after.join(', ')}` : ''}: ${task.title}`,
          ),
        ]
      : ['You have no task assigned yet: ask the lead for one.']),
    '',
    'You are a full session on this team, not a function call:',
    '',
    '- `task_update` moves your task to `doing` when you start and `done` when it is',
    '  finished, with a report of what you actually did and verified.',
    '- `send_message` writes to another member or to the lead. Use it to ask a real',
    '  question, to challenge a claim, or to hand over work — the lead reads it later.',
    '- `read_inbox` shows what arrived for you. Anything a teammate sent is real work',
    '  from a person who will not see your screen.',
    '',
    'Finish your turn with a report: what you changed, what you verified, and what is',
    'left. A turn that ends in silence is a task nobody can judge.',
  ].join('\n')
}

/**
 * The plan Entity writes itself, from the person's sentence and the roster.
 *
 * A team thread's first turn must produce a plan the person can read and edit,
 * and waiting on a model to cooperate is a dialog that sometimes never appears.
 * Workers go first, in parallel; an evaluator waits for them, because a check on
 * work that has not happened yet is not a check.
 */
function draftPlan(team, request) {
  const job = String(request || '').trim()
  const workers = team.members.filter((member) => member.role === 'worker')
  const others = team.members.filter((member) => member.role !== 'worker')
  const steps = [
    ...(workers.length ? workers : others).map((member) => ({
      round: 1,
      parallel: true,
      who: member.name,
      role: member.role,
      job,
    })),
    ...(workers.length
      ? others.map((member) => ({
          round: 2,
          parallel: true,
          who: member.name,
          role: member.role,
          job: `Check the work against this request: ${job}`,
        }))
      : []),
  ]
  return {
    issue: team.issue,
    intent: job.slice(0, 200),
    done: 'Every task on the board is finished, and the report on each one says what was actually done.',
    check: team.check,
    /* the cap counts dispatches, and this plan dispatches once per member */
    rounds: Math.max(1, ...steps.map((step) => step.round)),
    steps,
    escalate: '',
    draftedBy: 'entity',
  }
}

module.exports = {
  ROLES,
  TASK_STATES,
  MAX_MEMBERS,
  MAX_ROUNDS,
  TURN_MINUTES,
  WAIT_SECONDS,
  dirOf,
  teamFile,
  planFile,
  tasksFile,
  stateFile,
  verdictFile,
  tokenFile,
  inboxFile,
  normaliseTeam,
  correlatedOf,
  draftPlan,
  writeTeam,
  readTeam,
  writePlan,
  readPlan,
  writeVerdict,
  readVerdict,
  readTasks,
  writeTasks,
  planToTasks,
  emptyTasks,
  taskOf,
  nextTaskFor,
  patchTask,
  applyTask,
  readState,
  writeState,
  memberOf,
  setMember,
  appendMessage,
  listMessages,
  unread,
  takeInbox,
  resolveRecipient,
  validatePlan,
  verdictOf,
  judgementOf,
  brief,
  memberBrief,
  ensureToken,
  checkToken,
}
