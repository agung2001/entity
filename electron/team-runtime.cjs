/**
 * The team's runtime: what makes a teammate a session instead of a call.
 *
 * The store (`team-store.cjs`) is files and rules. This module is the only
 * thing that moves them: it creates a child thread per member, gives it a turn
 * when a message arrives, records the report and the cost, and answers
 * `wait_for_messages` for whoever is listening.
 *
 * Two rules shape it, and they are the whole difference from a dispatcher:
 *
 *   1. **A message is delivered, not awaited.** `post()` writes to the
 *      recipient's inbox and returns. If the recipient is idle, its turn starts
 *      in the background; the sender goes on with its own turn.
 *   2. **An idle member is not a finished one.** Its session thread keeps the
 *      conversation, so the next message continues it — which is the only way
 *      "challenge that claim" can mean anything.
 *
 * The member's turn is an ordinary chat turn in an ordinary (child) chat
 * thread, so it gets the same transcript, the same Stop and the same cost
 * record as any other conversation. That is the point: a teammate nobody can
 * read is a tool call with extra steps.
 */
const path = require('node:path')
const { spawn } = require('node:child_process')
const teamStore = require('./team-store.cjs')

/* One turn per member at a time: a session is a conversation, not a pool. */
const running = new Map()
/* `threadId:name` → queued dispatches, so two messages sent in one breath run
   in the order they were written. */
const queues = new Map()
/* The longest a single member turn may take. The harness's own idle timer is
   the real guard; this is the one a person reads in the panel. */
const MEMBER_TURN_MS = 45 * 60_000
const CHECK_TIMEOUT_MS = 10 * 60_000
const MAX_CHECK_OUTPUT = 4_000

const chats = () => require('./chat-store.cjs')
const keyOf = (threadId, name) => `${threadId}:${name}`

/* ── sessions ──────────────────────────────────────────────────────── */

/**
 * The member's own thread, created once and kept.
 *
 * It is a child of the team thread (`spawnedFrom`), which is what makes it open
 * from the team thread and stay out of the rail's own list; `memberOf` is what
 * tells the turn composer that this is a teammate and not the owner of a chat.
 */
function ensureSession({ record, threadId, name }) {
  const team = teamStore.readTeam(record, threadId)
  if (!team) throw new Error('That thread has no team.')
  const state = teamStore.readState(record, threadId)
  const current = teamStore.memberOf(state, name)
  if (current.session) {
    const existing = chats().read({ workspace: record.id, id: current.session })
    if (existing) return existing.id
  }
  const member = team.members.find((entry) => entry.name === name)
  if (!member) throw new Error(`“${name}” is not on this team.`)
  const thread = chats().createSession({
    workspace: record.id,
    parentId: threadId,
    entity: name,
    harness: member.harness,
    model: member.model,
    dir: '',
    title: `${name} · ${team.leader}'s team`,
    memberOf: { team: threadId, name },
  })
  teamStore.setMember(record, threadId, name, { session: thread.id })
  return thread.id
}

/* ── delivery ──────────────────────────────────────────────────────── */

/**
 * Write to an inbox, and start the recipient if it can start now.
 *
 * Failure to deliver is a throw: `send_message` reports `ok` only when the
 * write landed, exactly like every other message store here.
 */
function post({ record, threadId, from, to, text, kind = 'text' }) {
  const team = teamStore.readTeam(record, threadId)
  if (!team) throw new Error('That thread has no team.')
  const recipient = teamStore.resolveRecipient(team, to)
  if (recipient === '*') {
    /* One message per recipient, on purpose: "everyone" is a loop here, not a
       broadcast the reader has to know about. */
    const targets = [team.leader, ...team.members.map((member) => member.name)]
    for (const name of targets) {
      teamStore.appendMessage(record, threadId, { from, to: name, text, kind })
    }
    for (const member of team.members) wake({ record, threadId, name: member.name })
    return { to: targets, text, kind }
  }
  const entry = teamStore.appendMessage(record, threadId, { from, to: recipient, text, kind })
  /* A `task` notice is bookkeeping — "t2 is yours now" — and the leader already
     sent the job itself with `send_message`. Waking on both is how a member ends
     up with a second turn that has nothing to do (and, in one real run, an EPIPE
     because the harness had already exited). Only a message starts a turn. */
  if (recipient !== team.leader && kind !== 'task') wake({ record, threadId, name: recipient })
  return entry
}

/** Start a member's turn if it is idle and the team is open. */
function wake({ record, threadId, name }) {
  const team = teamStore.readTeam(record, threadId)
  if (!team) return
  const state = teamStore.readState(record, threadId)
  if (state.closed) return
  const member = teamStore.memberOf(state, name)
  if (member.closed) return
  if (running.has(keyOf(threadId, name))) {
    /* Already working: the message is in the inbox and the next turn takes it.
       `run` re-checks after every turn, which is what makes that true. */
    return
  }
  dispatch({ record, threadId, name })
}

/** Queue a turn for one member; returns at once. */
function dispatch({ record, threadId, name, job = '' }) {
  const key = keyOf(threadId, name)
  const previous = queues.get(key) || Promise.resolve()
  const next = previous
    .catch(() => {})
    .then(() => run({ record, threadId, name, job }))
    .catch(() => {})
    .finally(() => {
      if (queues.get(key) === next) queues.delete(key)
    })
  queues.set(key, next)
  return next
}
/** What the member's next turn is told: the job that woke it plus its inbox. */
function turnPrompt({ record, threadId, name, team, job }) {
  const board = teamStore.readTasks(record, threadId)
  const inbox = teamStore.takeInbox(record, threadId, name)
  const task = teamStore.taskOf(board, name) || teamStore.nextTaskFor(board, name)
  return [
    job ? String(job).trim() : '',
    ...(inbox.length
      ? [
          '## Messages for you',
          '',
          ...inbox.map(
            (message) =>
              `- from ${message.from} (${message.at.slice(11, 16)}): ${message.text.slice(0, 1_500)}`,
          ),
        ]
      : []),
    task
      ? `Your task on the board is **${task.id}** (${task.state}): ${task.title}`
      : 'There is no open task for you; report what you need.',
    'When it is finished, call `task_update` with the id, `done` and your report.',
    `The team is led by ${team.leader}. A message you send with \`send_message\` starts a real turn for its recipient, so write it to be read without you.`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** One member turn, held so a second message joins it instead of racing it. */
function run(args) {
  const key = keyOf(args.threadId, args.name)
  if (running.has(key)) return running.get(key)
  const work = runTurn(args).catch(() => null)
  running.set(key, work)
  return work.finally(() => {
    if (running.get(key) === work) running.delete(key)
  })
}

/** The body of one member turn: mark it working, run the session, record it. */
async function runTurn({ record, threadId, name, job = '' }) {
  const team = teamStore.readTeam(record, threadId)
  if (!team) return null
  const state = teamStore.readState(record, threadId)
  if (state.closed) return null
  /* The member as the last turn left it. Read here, before this turn paints
     `working` over it: whether the previous turn was a failure is what decides
     between "try it once more" and "this one changes hands". */
  const before = teamStore.memberOf(state, name)

  const session = ensureSession({ record, threadId, name })
  const board = teamStore.readTasks(record, threadId)
  const task = teamStore.taskOf(board, name) || teamStore.nextTaskFor(board, name)
  /* A teammate with nothing to do and no message does not run: a session that
     spins on an empty board is money for nothing. */
  const inbox = teamStore
    .unread(record, threadId, name)
    .filter((message) => message.kind !== 'task')
  if (!job && !inbox.length && !task) return null

  const prompt = turnPrompt({ record, threadId, name, team, job })
  const startedAt = new Date().toISOString()
  const startedMs = Date.now()
  teamStore.setMember(record, threadId, name, {
    state: 'working',
    taskId: task?.id || '',
    startedAt,
    error: '',
  })

  let next = null
  try {
    const thread = await withTimeout(
      chats().send({ workspace: record.id, id: session, text: prompt }),
      MEMBER_TURN_MS,
      `${name} ran past ${Math.round(MEMBER_TURN_MS / 60_000)} minutes and was stopped.`,
    )
    next = thread
  } catch (error) {
    teamStore.setMember(record, threadId, name, {
      state: 'idle',
      error: String(error?.message || error),
      endedAt: new Date().toISOString(),
      ms: Date.now() - startedMs,
    })
    teamStore.appendMessage(record, threadId, {
      from: name,
      to: team.leader,
      kind: 'report',
      text: `${name} could not finish its turn: ${String(error?.message || error)}`,
    })
    return null
  }

  const messages = Array.isArray(next?.messages) ? next.messages : []
  const answer = [...messages].reverse().find((message) => message.who === 'agent')
  const failure = [...messages].reverse().find((message) => message.who === 'sys' && message.error)
  const execution = [...messages].reverse().find((message) => message?.execution)?.execution
  /* A turn that failed is not a turn that reported. The harness says so in a
     `sys` row, and a member that is marked idle with "(no report)" is worse than
     useless: the lead then re-dispatches into the same broken harness. */
  const failed = Boolean(failure) || !answer
  /* The tasks it still owes, not just whether it owes one: the failure is a
     decision, and the decision needs the row it is about. */
  const owed = (teamStore.readTasks(record, threadId).tasks || []).filter(
    (task) => task.who.includes(name) && task.state !== 'done' && task.state !== 'failed',
  )
  const bad = failed && owed.length > 0
  const why = String(failure?.text || 'the turn ended with no answer').replace(/^Harness error: /, '')
  const report = failed
    ? [
        `${name} did not finish: ${why}`,
        bad && owed.length === 1
          ? `Its task \`${owed[0].id}\` is still \`${owed[0].state}\`.`
          : bad && owed.length > 1
            ? `Its tasks ${owed.map((task) => `\`${task.id}\` (${task.state})`).join(', ')} are still open.`
            : '',
        /* The lead should not have to work out what a failure costs it. One
           retry, quoted, and then the work changes hands — a harness that fell
           over does not get better because it was asked a third time. */
        bad
          ? before.state === 'failed'
            ? 'That is its second failure in a row: take the task or give it to another member, and mark this one `failed` — do not dispatch it again.'
            : 'Re-dispatch it once with that error quoted, take the task, or mark it `failed`.'
          : '',
      ]
        .filter(Boolean)
        .join(' ')
    : String(answer.text || '').trim()
  teamStore.setMember(record, threadId, name, {
    state: bad ? 'failed' : 'idle',
    taskId: '',
    endedAt: new Date().toISOString(),
    ms: Date.now() - startedMs,
    costUsd: Number(before.costUsd || 0) + Number(execution?.costUsd || 0),
    turns: Number(before.turns || 0) + 1,
    report: report.slice(0, 1_200),
    error: failed ? String(failure?.text || 'no answer').slice(0, 600) : '',
  })
  teamStore.appendMessage(record, threadId, {
    from: name,
    to: team.leader,
    kind: 'report',
    text: report.slice(0, 4_000),
  })

  /* A message that arrived while this turn ran is the next turn. This is what
     makes "message a busy teammate" land instead of vanish. A task that is
     still pending is *not* a reason to run again: the board moves when the
     member or the lead says it moved, and a session that re-reads its own
     unfinished task would spin forever. */
  /* Only a message starts a turn. A `task` notice that landed mid-turn is
     bookkeeping — it is read with the next real message — and waking on it is
     how one dispatch became two turns, the second with nothing to do. */
  const queued = teamStore.unread(record, threadId, name).filter(
    (message) => message.kind !== 'task',
  )
  const after = teamStore.readTasks(record, threadId)
  const open = teamStore.nextTaskFor(after, name)
  const fresh = open && open.id !== (task?.id || '')
  if (!teamStore.readState(record, threadId).closed && (queued.length || fresh)) {
    setImmediate(() => wake({ record, threadId, name }))
  }
  return next
}

function withTimeout(promise, ms, message) {
  let timer = null
  const guard = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
    if (typeof timer.unref === 'function') timer.unref()
  })
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer))
}

/* ── waiting ───────────────────────────────────────────────────────── */

/**
 * Block until a message arrives for `name`, or the clock runs out.
 *
 * This is how a leader waits for its team without dying: the harness sees a
 * slow tool call, not a silent process, and the wait is shorter than the
 * harness's own 15-minute silence guard on purpose.
 */
async function waitForMessages({ record, threadId, name, seconds = teamStore.WAIT_SECONDS }) {
  const limit = Math.min(teamStore.WAIT_SECONDS, Math.max(1, Number(seconds) || teamStore.WAIT_SECONDS))
  const deadline = Date.now() + limit * 1_000
  for (;;) {
    const fresh = teamStore.takeInbox(record, threadId, name)
    if (fresh.length) return { messages: fresh, waitedMs: limit * 1_000 - (deadline - Date.now()) }
    const state = teamStore.readState(record, threadId)
    if (state.closed) return { messages: [], closed: true }
    if (Date.now() >= deadline) return { messages: [], waiting: true }
    await sleep(500)
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/* ── the check ─────────────────────────────────────────────────────── */

/**
 * Run the team's check, here, in the directory the work happened in.
 *
 * The verdict's whole claim is that something ran. A leader that types an exit
 * code is not that claim, so Entity runs the command itself and stamps the
 * result — a mismatch is not a matter of trust, it is a different verdict.
 */
async function runCheck({ cwd, cmd, timeoutMs = CHECK_TIMEOUT_MS }) {
  const command = String(cmd || '').trim()
  if (!command) throw new Error('This team has no check to run.')
  const startedAt = new Date().toISOString()
  const startedMs = Date.now()
  return new Promise((resolve) => {
    let output = ''
    let settled = false
    let child = null
    const finish = (exitCode) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({
        cmd: command,
        exit: Number(exitCode) || 0,
        ran: true,
        cwd,
        startedAt,
        ms: Date.now() - startedMs,
        output: output.length > MAX_CHECK_OUTPUT ? output.slice(-MAX_CHECK_OUTPUT) : output,
      })
    }
    const timer = setTimeout(() => {
      try {
        child?.kill('SIGKILL')
      } catch {
        /* already gone */
      }
      output += `\n… check ran past ${Math.round(timeoutMs / 60_000)} minutes`
      finish(124)
    }, timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()

    try {
      child = spawn(command, [], {
        cwd,
        env: process.env,
        shell: true,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      output = String(error?.message || error)
      finish(127)
      return
    }
    const push = (chunk) => {
      output += String(chunk)
      if (output.length > MAX_CHECK_OUTPUT * 2) output = output.slice(-MAX_CHECK_OUTPUT)
    }
    child.stdout?.on('data', push)
    child.stderr?.on('data', push)
    child.on('error', (error) => {
      output += String(error?.message || error)
      finish(127)
    })
    child.on('close', (code) => finish(code ?? 0))
  })
}

/* ── the turn's end ────────────────────────────────────────────────── */

/** Stop every member of this team: the person's Stop reaches all of it. */
function stop({ record, threadId }) {
  const team = teamStore.readTeam(record, threadId)
  if (!team) return { stopped: 0 }
  const state = teamStore.readState(record, threadId)
  let stopped = 0
  for (const member of team.members) {
    const entry = teamStore.memberOf(state, member.name)
    if (!entry.session) continue
    try {
      const result = chats().cancel({ workspace: record.id, id: entry.session })
      if (result?.canceled) stopped += 1
    } catch {
      /* a session that already ended is not a failure to stop one */
    }
    teamStore.setMember(record, threadId, member.name, {
      state: 'idle',
      endedAt: new Date().toISOString(),
    })
  }
  teamStore.writeState(record, threadId, {
    ...teamStore.readState(record, threadId),
    closed: true,
    stoppedAt: new Date().toISOString(),
  })
  return { stopped }
}

/** Close the team for work: a verdict was written, nothing else should start. */
function close({ record, threadId }) {
  const state = teamStore.readState(record, threadId)
  if (state.closed) return state
  const team = teamStore.readTeam(record, threadId)
  /* A verdict ends the run: nothing starts again, and a member that is not
     actually in a turn right now stops claiming to be. */
  for (const member of team?.members || []) {
    if (running.has(keyOf(threadId, member.name))) continue
    const entry = teamStore.memberOf(state, member.name)
    if (entry.state === 'working') {
      teamStore.setMember(record, threadId, member.name, {
        state: 'idle',
        endedAt: new Date().toISOString(),
      })
    }
  }
  return teamStore.writeState(record, threadId, {
    ...teamStore.readState(record, threadId),
    closed: true,
    closedAt: new Date().toISOString(),
  })
}

/**
 * What the window paints: the roster's sessions, the board, the inbox and the
 * team's own state, read fresh from disk on every call.
 */
function snapshot({ record, threadId }) {
  const team = teamStore.readTeam(record, threadId)
  if (!team) return null
  const state = teamStore.readState(record, threadId)
  const board = teamStore.readTasks(record, threadId)
  const names = [team.leader, ...team.members.map((member) => member.name)]
  const inbox = names.flatMap((name) =>
    teamStore.listMessages(record, threadId, name).map((message) => ({ ...message, owner: name })),
  )
  return {
    members: [
      {
        name: team.leader,
        role: 'lead',
        harness: '',
        model: '',
        session: '',
        state: state.closed ? 'closed' : 'lead',
      },
      ...team.members.map((member) => {
        const entry = teamStore.memberOf(state, member.name)
        const working = running.has(keyOf(threadId, member.name))
        /* The file says what the last turn was doing; the process says whether
           it is still doing it. A member marked `working` by a turn that died
           with the app would otherwise read as busy forever. */
        return {
          name: member.name,
          role: member.role,
          harness: member.harness,
          model: member.model,
          ...entry,
          state: entry.state === 'working' && !working ? 'idle' : entry.state,
          ...(entry.state === 'working' && !working ? { interrupted: true } : {}),
          working,
        }
      }),
    ],
    tasks: board,
    inbox: inbox.sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(-24),
    state,
  }
}

/** Is any member of this team working right now? */
function busy(threadId) {
  return [...running.keys()].some((key) => key.startsWith(`${threadId}:`))
}

module.exports = {
  ensureSession,
  post,
  wake,
  dispatch,
  run,
  waitForMessages,
  runCheck,
  stop,
  close,
  snapshot,
  busy,
  MEMBER_TURN_MS,
}
