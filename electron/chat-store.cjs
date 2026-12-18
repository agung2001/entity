/**
 * Conversations are workspace files.
 *
 *   <ws>/chats/<threadId>.json
 *
 * A thread pins the three things that give it meaning — entity, machine and
 * harness — the moment it is created. Once the user has sent a message the
 * context is locked, so an old answer can never be re-labelled as if it came
 * from a different entity, machine or harness.
 *
 * Sending a message is a real harness invocation, not a scripted reply. The
 * thread keeps the transcript and every request passes the conversation back to
 * the harness, so the next turn has the same context the window shows.
 */
const fs = require('node:fs')
const crypto = require('node:crypto')
const os = require('node:os')
const path = require('node:path')
const { spawnTracked, killTree } = require('./child-registry.cjs')
const entities = require('./entity-store.cjs')
const workspaces = require('./workspace-store.cjs')
const memoryStore = require('./memory-store.cjs')
const projectStore = require('./project-store.cjs')
const skillRef = require('./skill-ref.cjs')
const mentionRef = require('./mention-ref.cjs')
const intentRef = require('./intent-ref.cjs')
const attachmentRef = require('./attachment-ref.cjs')
const connectorStore = require('./connector-store.cjs')
const remoteRunner = require('./remote-runner.cjs')
const mcpRuntime = require('./mcp-runtime.cjs')
const { chatInvocation, externaliseBrief } = require('./runner-local.cjs')
const artifacts = require('./artifact-store.cjs')
const harnesses = require('./harness-store.cjs')
const auth = require('./auth-store.cjs')
const platform = require('./platform-brief.cjs')
const teamStore = require('./team-store.cjs')
const turnTimeout = require('./turn-timeout-store.cjs')
const { createParser, stoppedNote } = require('./chat-transcript.cjs')
const { digestSteps } = require('./mention-digest.cjs')
const { expandHome } = require('./frontmatter.cjs')

/* a generous cap: the renderer only paints the newest turns, but the file is
   the conversation and should survive a long session */
const MAX_THREADS_SCANNED = 400
const MAX_OUTPUT_CHARS = 240_000
const MAX_PROMPT_CHARS = 48_000
const MAX_TAGS = 12
const MAX_TAG_CHARS = 32
/* The longest a single turn may run, whatever the harness is doing. The idle
   timer below only catches a *silent* harness, and a harness that keeps printing
   thinking steps is never silent — one turn here printed every 80ms for 7.5 hours
   before somebody pressed Stop. A delegated run gets its own hour
   (`ENTITY_MENTION_TIMEOUT_MS`); a turn that contains delegations must outlive
   them, so this is deliberately larger than one run and smaller than a working
   day.
   
   The number is a setting now (`Account → Chats` writes `~/.entity/turn.json`),
   read **per turn** rather than at require time — a deadline that cannot move
   until the app restarts is not a setting. `ENTITY_TURN_TIMEOUT_MS` still wins,
   which is what pins it in the E2E suite.

   The silence clock underneath it is the second half of the same sentence, and
   it is two numbers now, not one: a model with nothing to show yet, and a tool
   call the harness started and has not finished. A 15-minute `npm test` used to
   satisfy the first and be stopped for it — see `silence` in the store. */
const turnLimitMs = () => turnTimeout.turnTimeoutMs()
/** `1 minute`, not `1 minutes` — the sentence a stopped turn is read in. */
const minutesText = (ms) => {
  const minutes = Math.max(1, Math.round(Number(ms) / 60_000))
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
}
const THREAD_ID = /^[a-z0-9][a-z0-9_-]{0,80}$/i

/* ── the turn in flight, on disk ────────────────────────────────────
 *
 * The thread file is the record, but until this existed the record only grew
 * when a turn **ended**: steps and the answer were written in the turn's own
 * `finally`. A crash, a force-quit, or a quit that raced that write left the
 * question with nothing under it — an hour of tool work with no trace, no
 * error, and `working: false`. There was not even anything to say about what to
 * retry.
 *
 * A checkpoint is not a second transcript. It is *this* turn's steps in
 * `chats/.live/<threadId>.json`, and it exists only while a turn runs. Four
 * rules, and the first one is why it is a separate file:
 *
 *   1. **A checkpoint costs the turn, not the thread.** A long conversation
 *      reaches megabytes (6.7 MB was the largest on a real profile), and "save
 *      the thread every few seconds" would rewrite that a hundred times a turn —
 *      in the process that also answers the window. This writes the newest steps
 *      and nothing else, capped by `LIVE_PREVIEW_CHARS`.
 *   2. **Freshness is the liveness test.** A running turn refreshes its
 *      checkpoint every `LIVE_CHECKPOINT_MS`, so one older than `LIVE_STALE_MS`
 *      belongs to a process that is gone — including a second app instance,
 *      which this process's `sending` map cannot see.
 *   3. **Recovery is a read, not a boot sweep.** Opening the thread folds a
 *      stale checkpoint in as an interrupted turn, keeping the steps it did
 *      produce and naming the tool it was waiting on. Nothing is lost by an app
 *      that was never reopened.
 *   4. **The session under it goes.** A session a process wrote while dying
 *      mid-call is not one to resume; the next turn replays from the transcript,
 *      which is the version the app can vouch for.
 */
const LIVE_CHECKPOINT_MS = 8_000
/* Three checkpoints of silence, and only ever consulted for a turn this process
   is not running: an in-flight turn is live by definition. */
const LIVE_STALE_MS = 30_000
const LIVE_PREVIEW_CHARS = 160_000
const LIVE_PREVIEW_STEPS = 400
/** threadId → the running turn's `flush`, so a quit can write the trace first. */
const liveFlushers = new Map()

const sending = new Map()
/* A thread created with its first message already has a turn that is *promised*
   before it exists: `create` returns the record and starts the turn on the next
   tick, so between the two the page that pressed Start saw an idle thread — the
   question, a bar with no answer yet, a composer willing to ask it again — for
   as long as the mention resolution and the intent call take. The promise is
   reported as `working`, and `askExisting` redeems it. In memory on purpose,
   like `holds`: a restart starts nothing and promises nothing.

   Only a single thread is ever created with a question now; a team thread opens
   empty on purpose (see `docs/design/delegation.md`, *The dialog asks who*), so
   for a team this gap is the legitimate resting state and the empty surfaces
   say so instead of pointing at the composer twice. */
const starting = new Set()
/** threadId → live harness process, so a quit mid-answer takes it down too */
const inFlight = new Map()
/* A fan-out is up to eight harnesses that exist before the parent turn starts.
   The window's Stop has to reach them, so they are held per thread. */
const mentionChildren = new Map()
/** thread ids the person explicitly stopped; close is not a harness failure */
const canceling = new Set()
/* threadId → the plan a person has not answered yet. In memory on purpose: a
   reload or a quit leaves the turn interrupted, and nothing starts. */
const holds = new Map()
/* Ten minutes. A turn that can wait forever is a leaked promise and a card that
   lies about still thinking; a seven-row fan-out takes less than that to read. */
const HOLD_MS = 10 * 60_000
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]/g

const clean = (value) => String(value || '').replace(ANSI, '').trim()

/** A CLI's stderr is not a UI message: keep the cause, drop the wall of retries. */
function friendlyError(value, cmd) {
  const text = clean(value)
  if (/\b401\b|unauthoriz|authenticat|oauth|not signed in|log ?in/i.test(text)) {
    return `${cmd} is not signed in on this machine. Sign in with its CLI, then send again.`
  }
  if (!text) return `${cmd} exited without a response.`
  return text.length > 1400 ? `${text.slice(0, 1400)}\n…` : text
}

function chatsDir(record) {
  return path.join(record.path, 'chats')
}

/* ── the harness's own session, one per thread ──────────────────────
 *
 * Every chat turn used to be a cold `pi -p`: the conversation was replayed as
 * text (`promptFor`) and the harness rebuilt its context from nothing, so a
 * follow-up turn re-read the files the turn before had just written. Measured on
 * one follow-up: 24 of 62 tool calls were re-reads of that turn's own output, and
 * 54 seconds passed before its first edit.
 *
 * `pi` can keep that context itself. A stable `--session-id` plus its own
 * `--session-dir` resumes the same session on the next turn — verified in print
 * mode: the second turn sends the new message and, when the brief has not
 * changed, **no system prompt at all**, because pi keeps the first one and
 * appends only what differs. The model answered from the previous turn.
 *
 * Four rules keep it honest:
 *   - the transcript stays the record the window reads; a session is a cache of
 *     the harness's own context, never the source of a fact about a turn;
 *   - the session is only resumed when its brief matches this turn's, so an
 *     entity edit lands on the next turn instead of being ignored by a session
 *     that was told something else;
 *   - a turn that fails while resuming drops the session, so the next attempt
 *     replays from the transcript rather than from a half-written session;
 *   - deleting a thread deletes its session, and so does an erase-all.
 */
const SESSION_STATE = 'entity.json'

/** `<ws>/runs/sessions/<threadId>` — '' when the id cannot name a directory. */
function sessionDir(record, id) {
  if (!record || !THREAD_ID.test(String(id || ''))) return ''
  return path.join(record.path, 'runs', 'sessions', String(id))
}

/** pi writes `<ISO>_<id>.jsonl`; finding one is how "there is a context" is known. */
function findSession(dir, id) {
  try {
    return fs.readdirSync(dir).find((file) => file.endsWith(`_${id}.jsonl`)) || ''
  } catch {
    return ''
  }
}

function readSessionState(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, SESSION_STATE), 'utf8')) || {}
  } catch {
    return {}
  }
}

function writeSessionState(dir, state) {
  try {
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, SESSION_STATE)
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, `${JSON.stringify(state)}\n`, 'utf8')
    fs.renameSync(tmp, file)
  } catch {
    /* a session this process cannot remember still runs this turn: the next
       turn simply resumes without knowing whether the brief moved */
  }
}

/** Drop a thread's session: its file, our note about it, the directory. */
function clearSession(record, id) {
  const dir = sessionDir(record, id)
  if (!dir) return
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    /* a session is a cache: one that cannot be removed is still not a fact */
  }
}

/**
 * What this turn may resume — `null` when there is nothing to resume.
 *
 * Only `pi` gets one: it is the one CLI here whose print mode accepts a stable
 * id and directory. A remote turn has its own runner and its own machine.
 */
function sessionPlan(record, thread, instructions) {
  if (!record || thread.machine !== 'local' || thread.harness !== 'pi') return null
  const dir = sessionDir(record, thread.id)
  if (!dir) return null
  const hash = crypto.createHash('sha256').update(String(instructions || '')).digest('hex')
  const exists = Boolean(findSession(dir, thread.id))
  return {
    arg: { id: String(thread.id), dir },
    dir,
    exists,
    hash,
    /* the brief moved since the session began → send it again as the delta pi
       appends; unchanged → send nothing, because the session already holds it */
    briefChanged: !exists || readSessionState(dir).brief !== hash,
  }
}

/**
 * The newest question on its own.
 *
 * A resumed session already holds the conversation, so replaying it would send
 * every earlier turn a second time — the cost this is meant to remove.
 */
function latestQuestion(messages) {
  for (let i = (messages || []).length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (message.who === 'me' && !message.error) return String(message.sent || message.text || '')
  }
  return ''
}

function now() {
  return new Date().toISOString()
}

/* ── the plan gate ────────────────────────────────────────────────── */

/**
 * One promise per turn, resolved by the window (`chat.delegate`) or the clock.
 * `emitHold` paints the plan; nothing here decides anything itself.
 */
function openHold(threadId, plan, emitHold) {
  return new Promise((resolve) => {
    const settle = (decision) => {
      const held = holds.get(threadId)
      if (!held) return
      holds.delete(threadId)
      if (held.timer) clearTimeout(held.timer)
      resolve(decision)
    }
    /* `unref` so a held turn never keeps a CLI process alive on its own */
    const timer = setTimeout(() => settle({ action: 'cancel', reason: 'expired' }), HOLD_MS)
    try {
      timer.unref?.()
    } catch {
      /* not a Node timer (a test double) */
    }
    holds.set(threadId, { plan, timer, settle })
    try {
      emitHold(plan)
    } catch {
      /* the window may be gone; the turn waits for its ten minutes regardless */
    }
  })
}

/** The plan a thread is waiting on, if any. */
function heldPlan(threadId) {
  return holds.get(threadId)?.plan || null
}

/**
 * Run or cancel a held turn. Returns `none` when nothing is held — a reloaded
 * window asking about a turn that died with its plan, or a double click.
 */
function decideHold({ workspace, id, action, count, instruction, rows } = {}) {
  const record = workspaces.open(workspace)
  const thread = readThread(record, id)
  if (!thread || !canAccess(thread)) throw new Error('That thread no longer exists.')
  const held = holds.get(id)
  if (!held) return { decided: 'none' }
  const wanted = action === 'cancel' ? 'cancel' : 'run'
  /* The revision travels on the answer, not on a second write: the form is sent
     once, with the Run. */
  held.settle(
    wanted === 'run'
      ? { action: 'run', count, instruction, rows }
      : { action: 'cancel', reason: 'cancelled' },
  )
  return { decided: wanted, runs: held.plan.rows.length }
}

/**
 * Read a held message again.
 *
 * The person edited the **delegation instruction** in the card, so the
 * classifier is asked again and the card gets new child instructions. The
 * conversation context stays the one the plan already carries — editing the
 * instruction does not change the conversation behind it. This only reads: the
 * hold stays open until Run or Cancel, and nothing is written to the thread.
 */
async function replan({ workspace, id, text, intent } = {}) {
  const record = workspaces.open(workspace)
  const thread = readThread(record, id)
  if (!thread || !canAccess(thread)) throw new Error('That thread no longer exists.')
  const held = heldPlan(id)
  if (!held) throw new Error('This plan is no longer waiting for you.')
  const message = String(text || '').trim()
  if (!message) throw new Error('Write the delegation instruction first.')
  /* A remote thread's harness is not here to ask, and its message is forwarded
     untouched; a spawned session has no gate to re-read. */
  if (thread.machine !== 'local' || thread.spawnedFrom) {
    throw new Error('This conversation cannot re-read its plan.')
  }
  const reader =
    intent === undefined
      ? intentRef.reader({
          harness: thread.harness,
          model: thread.model,
          entities: entities.list(record.id).map((item) => item.name),
        })
      : intent
  if (!reader) throw new Error('This thread has no harness to read the instruction with.')
  const runs = intentRef.runsOf(await reader(message))
  if (!runs || !runs.length) {
    throw new Error('That instruction no longer asks for a run — edit it, or Cancel.')
  }
  return mentionRef.planOfRuns(record, runs, {
    instruction: message,
    context: String(held.rows?.[0]?.context || ''),
  })
}

/* The desktop resolves the account from `auth.json`. The server build has a
   different user per request, so `createRpc` installs an identity resolver that
   reads the request's signed-in user. Without it every teammate would share the
   first account's threads. */
let identityResolver = null
function setIdentityResolver(resolver) {
  identityResolver = typeof resolver === 'function' ? resolver : null
}

/** One stable key per signed-in account. No account means tests/CLI local mode. */
function currentUser() {
  const user = identityResolver ? identityResolver() : auth.get()
  return String(user?.email || user?.username || '').trim().toLowerCase()
}

/** A legacy thread belongs to the workspace owner, never to whoever opens it. */
function threadOwner(raw, record) {
  return String(
    raw?.user || record.owner?.email || record.owner?.name || '',
  )
    .trim()
    .toLowerCase()
}

function canAccess(thread) {
  const user = currentUser()
  if (!user) return true
  return thread.user === user
}

function newThreadId() {
  return `t_${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function assertThreadId(id) {
  const value = String(id || '')
  if (!THREAD_ID.test(value)) throw new Error('That is not a thread id.')
  return value
}

function threadFile(record, id) {
  return path.join(chatsDir(record), `${assertThreadId(id)}.json`)
}

/**
 * A mention as the *transcript* keeps it: the record, and a digest of the trace.
 *
 * The full trace is passed around in memory while the turn runs — the session
 * `spawnMentionSession` writes is the child's own conversation and needs it — so
 * the digest belongs here, at the moment the parent's file is built, and not on
 * the object the resolver returns.
 */
function transcriptMention(mention) {
  const out = { ...mention }
  const digest = digestSteps(mention.steps)
  if (digest.steps.length) out.steps = digest.steps
  else delete out.steps
  if (digest.paths.length) out.paths = digest.paths
  return out
}

function transcriptMentions(mentions) {
  return Array.isArray(mentions) ? mentions.map(transcriptMention) : []
}

function normaliseStep(raw, index) {
  if (!raw || typeof raw !== 'object') return null
  const type = ['thinking', 'text', 'tool_use', 'tool_result', 'compaction', 'error'].includes(
    raw.type,
  )
    ? raw.type
    : 'text'
  const step = {
    seq: Number(raw.seq) || index + 1,
    type,
    at: String(raw.at || ''),
  }
  for (const key of ['tool', 'callId', 'content', 'output', 'endedAt', 'reason']) {
    if (raw[key] !== undefined && raw[key] !== null) step[key] = String(raw[key])
  }
  /* why the harness stopped to summarize, and what it was holding: without these
     two the row says a compaction happened and nothing about it */
  if (Number.isFinite(raw.tokensBefore)) step.tokensBefore = raw.tokensBefore
  if (raw.usage && typeof raw.usage === 'object') step.usage = raw.usage
  if (raw.input && typeof raw.input === 'object' && !Array.isArray(raw.input)) {
    step.input = raw.input
  }
  if (Number.isFinite(raw.durationMs)) step.durationMs = raw.durationMs
  if (Number.isFinite(raw.exitCode)) step.exitCode = raw.exitCode
  if (raw.isError) step.isError = true
  return step
}

function normaliseMention(raw) {
  if (!raw || typeof raw !== 'object') return null
  /* a `thread` mention is another conversation, shown as a card not a run */
  const kind = ['entity', 'orca', 'artifact', 'maka', 'youtrack', 'thread'].includes(raw.kind)
    ? raw.kind
    : 'unknown'
  /* A delegated run's trace lives in the session it spawned; the parent keeps a
     digest of it (`mention-digest.cjs`). Bounding here as well as at write time
     is what compacts a transcript written before the digest existed: the next
     rename, pin or turn rewrites the file from what this returns. */
  const trace = digestSteps(raw.steps)
  return {
    kind,
    ...(typeof raw.raw === 'string' ? { raw: raw.raw } : {}),
    ...(typeof raw.token === 'string' ? { token: raw.token } : {}),
    ...(typeof raw.name === 'string' ? { name: raw.name } : {}),
    ...(typeof raw.job === 'string' ? { job: raw.job } : {}),
    ...(typeof raw.share === 'string' ? { share: raw.share } : {}),
    /* the row a fanned-out run is about — an issue id and its title */
    ...(typeof raw.row === 'string' && raw.row ? { row: raw.row } : {}),
    ...(Array.isArray(raw.items) ? { items: raw.items } : {}),
    ...(typeof raw.answer === 'string' ? { answer: raw.answer } : {}),
    ...(typeof raw.note === 'string' ? { note: raw.note } : {}),
    ...(typeof raw.threadId === 'string' ? { threadId: raw.threadId } : {}),
    ...(Number.isFinite(raw.ms) ? { ms: raw.ms } : {}),
    ...(typeof raw.status === 'string' ? { status: raw.status } : {}),
    ...(raw.execution && typeof raw.execution === 'object'
      ? { execution: { ...raw.execution } }
      : {}),
    ...(trace.steps.length
      ? { steps: trace.steps.map(normaliseStep).filter(Boolean) }
      : {}),
    /* the paths the dropped trace named: the worktree chip reads them without
       holding the megabytes that named them */
    ...(Array.isArray(raw.paths) && raw.paths.length
      ? { paths: raw.paths.filter((entry) => typeof entry === 'string').slice(0, 8) }
      : trace.paths.length
        ? { paths: trace.paths }
        : {}),
  }
}

function normaliseExecution(raw) {
  if (!raw || typeof raw !== 'object') return null
  const execution = {}
  for (const key of [
    'id',
    'harness',
    'model',
    'command',
    'cwd',
    'startedAt',
    'firstStepAt',
    'firstTextAt',
    'endedAt',
    'status',
  ]) {
    if (raw[key] !== undefined && raw[key] !== null) execution[key] = String(raw[key])
  }
  for (const key of ['ms', 'exitCode', 'ttfbMs', 'firstTextMs']) {
    if (Number.isFinite(raw[key])) execution[key] = raw[key]
  }
  if (raw.usage && typeof raw.usage === 'object') execution.usage = raw.usage
  if (Number.isFinite(raw.costUsd)) execution.costUsd = raw.costUsd
  /* What staying inside the window cost: the count, the clock it ate, and the
     window that set it. Kept so a turn that read as "slow" yesterday still says
     why tomorrow. A count of zero is not written — an absent record is honest
     about "nothing known", a zero claims a measurement nobody made. */
  const compactions = raw.compactions
  if (compactions && typeof compactions === 'object') {
    const count = Math.max(0, Math.floor(Number(compactions.count) || 0))
    if (count) {
      execution.compactions = {
        count,
        ...(Number(compactions.ms) > 0 ? { ms: Number(compactions.ms) } : {}),
        ...(Number(compactions.tokensBefore) > 0
          ? { tokensBefore: Number(compactions.tokensBefore) }
          : {}),
        ...(Array.isArray(compactions.reasons) && compactions.reasons.length
          ? { reasons: compactions.reasons.map(String) }
          : {}),
      }
    }
  }
  const dropped = Math.max(0, Math.floor(Number(raw.stepsDropped) || 0))
  if (dropped) execution.stepsDropped = dropped
  const window = Number(raw.context?.window) || 0
  if (window > 0) {
    execution.context = {
      ...(raw.context.model ? { model: String(raw.context.model) } : {}),
      window,
    }
  }
  /* whether this turn continued the harness's own session or started one: the
     difference between a follow-up that remembers the work and one that re-derives
     it, and the receipt for a turn that arrived with no replay */
  if (raw.session === 'resumed' || raw.session === 'new') execution.session = raw.session
  /* what the turn ran with, and what it resolved before running — both survive
     a reload so the answer's fold still explains itself tomorrow */
  if (Array.isArray(raw.mcp)) execution.mcp = raw.mcp.map(String)
  if (typeof raw.mcpNote === 'string' && raw.mcpNote) execution.mcpNote = raw.mcpNote
  if (Array.isArray(raw.mentions)) {
    execution.mentions = raw.mentions.map(normaliseMention).filter(Boolean)
  }
  return Object.keys(execution).length ? execution : null
}

function normaliseArtifact(raw) {
  if (!raw || typeof raw !== 'object') return null
  let id = String(raw.id || '').replace(/\\/g, '/')
  const marker = '/artifacts/'
  const at = id.indexOf(marker)
  if (at >= 0) id = id.slice(at + marker.length)
  if (id.startsWith('artifacts/')) id = id.slice('artifacts/'.length)
  id = id
    .split('/')
    .filter((part) => part && part !== '.' && part !== '..')
    .join('/')
  if (!id) return null
  const name = String(raw.name || id.split('/').pop() || 'artifact').slice(0, 180)
  return {
    id: id.slice(0, 500),
    name,
    kind: ['image', 'text', 'pdf', 'archive', 'audio', 'video', 'file'].includes(raw.kind)
      ? raw.kind
      : 'file',
    mime: String(raw.mime || 'application/octet-stream').slice(0, 120),
    ...(Number.isFinite(raw.size) ? { size: raw.size } : {}),
    ...(raw.modifiedAt ? { modifiedAt: String(raw.modifiedAt) } : {}),
  }
}

/**
 * A settled plan, kept on the turn's error row so the block still says *what*
 * never started after a reload. No answers: nothing ran.
 */
function normaliseHold(raw) {
  if (!raw || typeof raw !== 'object') return null
  const settled = ['cancelled', 'expired', 'interrupted'].includes(raw.settled)
    ? raw.settled
    : ''
  const rows = (Array.isArray(raw.rows) ? raw.rows : [])
    .filter((row) => row && typeof row === 'object')
    .slice(0, 12)
    .map((row) => ({
      name: String(row.name || '').slice(0, 80),
      row: String(row.row || '').slice(0, 200),
      job: String(row.job || '').slice(0, 400),
      share: String(row.share || '').slice(0, 40),
      harness: String(row.harness || '').slice(0, 40),
      model: String(row.model || '').slice(0, 80),
      shownDir: String(row.shownDir || row.dir || '').slice(0, 300),
      note: String(row.note || '').slice(0, 80),
    }))
  if (!settled || !rows.length) return null
  return { settled, rows }
}

function normaliseMessage(message) {
  if (!message || typeof message !== 'object') return null
  const who = ['me', 'agent', 'sys'].includes(message.who) ? message.who : 'sys'
  const text = String(message.text || '')
  if (!text) return null
  const steps = Array.isArray(message.steps)
    ? message.steps.map(normaliseStep).filter(Boolean)
    : []
  const execution = normaliseExecution(message.execution)
  const linkedArtifacts = Array.isArray(message.artifacts)
    ? message.artifacts.map(normaliseArtifact).filter(Boolean)
    : []
  const hold = normaliseHold(message.hold)
  return {
    who,
    text,
    at: message.at || now(),
    ...(typeof message.id === 'string' && message.id ? { id: message.id } : {}),
    /* a skill reference is resolved once, when it is sent: the transcript keeps
       what was typed, `sent` keeps what the harness received, and a replayed
       turn does not have to resolve a skill that may since have been detached */
    ...(who === 'me' && typeof message.sent === 'string' && message.sent
      ? { sent: message.sent }
      : {}),
    ...(message.error ? { error: true } : {}),
    /* a held turn that nobody answered: the block says which outcome, and which
       rows never ran */
    ...(hold ? { hold } : {}),
    ...(steps.length ? { steps } : {}),
    ...(execution ? { execution } : {}),
    ...(Array.isArray(message.mentions)
      ? { mentions: message.mentions.map(normaliseMention).filter(Boolean) }
      : {}),
    /* files the harness put on the artifact shelf during this turn */
    ...(linkedArtifacts.length ? { artifacts: linkedArtifacts } : {}),
    ...(Array.isArray(message.attachments) && message.attachments.length
      ? { attachments: message.attachments.filter((entry) => entry && entry.kind) }
      : {}),
  }
}

/**
 * Tags are a short label list, not prose. The dialog sends comma-separated
 * text, and the file may have been written by hand: trim, drop empties,
 * collapse duplicates case-insensitively and cap both count and length so a
 * pasted paragraph cannot turn a history row into a wall of chips.
 */
function normaliseTags(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  const seen = new Set()
  for (const entry of raw) {
    const tag = String(entry || '')
      .replace(/[\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_TAG_CHARS)
    if (!tag) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length >= MAX_TAGS) break
  }
  return out
}

/**
 * A spawn link is one optional pair of ids: the workspace and thread this
 * conversation was started from. Both directions are derived — a parent's
 * children are the rows whose `spawnedFrom.id` is the parent — so there is no
 * children array to keep in sync and no run id stored.
 */
function spawnedFromOf(raw) {
  const value = raw || {}
  const id = typeof value.id === 'string' ? value.id.trim() : ''
  const workspace = typeof value.workspace === 'string' ? value.workspace.trim() : ''
  if (!id || !workspace || !THREAD_ID.test(id)) return null
  return { workspace, id }
}

/** `{ team, name }`: the team thread this session belongs to, and who it is. */
function memberOfOf(raw) {
  const value = raw || {}
  const team = typeof value.team === 'string' ? value.team.trim() : ''
  const name = typeof value.name === 'string' ? value.name.trim() : ''
  if (!team || !name || !THREAD_ID.test(team)) return null
  return { team, name }
}

function normaliseThread(raw, record) {
  if (!raw || raw.schema !== 1 || typeof raw.id !== 'string') return null
  const entity = String(raw.entity || '')
  if (!entity) return null
  const spawned = spawnedFromOf(raw.spawnedFrom)
  return {
    schema: 1,
    id: assertThreadId(raw.id),
    workspace: record.id,
    entity,
    machine: String(raw.machine || 'local'),
    harness: String(raw.harness || 'claude'),
    /* a thread may pin a model independently of the entity file; '' means the
       harness default (or the entity's own model, see runHarness) */
    model: String(raw.model || ''),
    /* optional base directory: skills and `@file:` paths start here */
    ...(typeof raw.dir === 'string' && raw.dir ? { dir: String(raw.dir) } : {}),
    attachmentsEnabled: Boolean(raw.attachmentsEnabled),
    /* chat history is private to the account that started it */
    user: threadOwner(raw, record),
    title: String(raw.title || ''),
    /* Who set the title: the person or the first message. A title the person
       wrote (or cleared) is never re-derived by a later turn. */
    titleSource: raw.titleSource === 'user' || raw.titleSource === 'auto' ? raw.titleSource : '',
    pinned: Boolean(raw.pinned),
    /* Archiving is a reversible state of the same record, not a move: the thread
       keeps its file, its messages and its pin. A read always answers `true` or
       `false`; `writeThread` is what keeps the key out of a file that never had
       it (see there). */
    archived: Boolean(raw.archived),
    ...(raw.archivedAt && raw.archived ? { archivedAt: String(raw.archivedAt) } : {}),
    tags: normaliseTags(raw.tags),
    ...(spawned ? { spawnedFrom: spawned } : {}),
    /* A team is fixed at creation, so a read copies it verbatim: an old thread
       whose file no longer passes today's rules must still open. */
    ...(raw.team ? { team: raw.team } : {}),
    /* A member session: which team it belongs to and who it is on that team.
       This is what turns a child thread into a teammate — its brief, its
       tools and its place in the panel all read it. */
    ...(memberOfOf(raw.memberOf) ? { memberOf: memberOfOf(raw.memberOf) } : {}),
    /* A project thread belongs to one project folder and wears its work emoji;
       the coordinator is the one row the project opens on. Fixed at creation,
       like a team, so a turn never moves a secret thread into another project. */
    ...(typeof raw.project === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(raw.project)
      ? { project: raw.project }
      : {}),
    ...(typeof raw.emoji === 'string' && raw.emoji.trim() ? { emoji: raw.emoji.trim().slice(0, 16) } : {}),
    ...(raw.coordinator ? { coordinator: true } : {}),
    createdAt: raw.createdAt || now(),
    updatedAt: raw.updatedAt || raw.createdAt || now(),
    messages: Array.isArray(raw.messages) ? raw.messages.map(normaliseMessage).filter(Boolean) : [],
  }
}

/** The fields a turn must never overwrite on its own. */
function metadataOf(thread) {
  return {
    title: thread.title,
    titleSource: thread.titleSource,
    pinned: thread.pinned,
    archived: thread.archived,
    tags: thread.tags,
    dir: thread.dir,
    attachmentsEnabled: thread.attachmentsEnabled,
  }
}

/**
 * Save a turn without taking the person's metadata with it.
 *
 * The thread this turn holds was read before the harness started; `baseline` is
 * what those fields said then. Anything the file has changed since — a rename,
 * a pin, a tag, a base directory, the attachment switch — is newer than this
 * copy and wins. Nothing that merely differs from the turn's own edits is
 * adopted, so the automatic title the turn just derived survives.
 */
function saveTurn(record, thread, baseline) {
  const current = readThread(record, thread.id)
  if (current && baseline) {
    if (current.title !== baseline.title || current.titleSource !== baseline.titleSource) {
      thread.title = current.title
      thread.titleSource = current.titleSource
    }
    if (current.pinned !== baseline.pinned) thread.pinned = current.pinned
    /* archive/restore from another window wins over this turn's copy */
    if (current.archived !== baseline.archived) {
      thread.archived = current.archived
      if (current.archivedAt) thread.archivedAt = current.archivedAt
      else delete thread.archivedAt
    }
    if (JSON.stringify(current.tags) !== JSON.stringify(baseline.tags)) thread.tags = current.tags
    if (current.dir !== baseline.dir) thread.dir = current.dir
    if (current.attachmentsEnabled !== baseline.attachmentsEnabled) {
      thread.attachmentsEnabled = current.attachmentsEnabled
    }
  }
  return writeThread(record, thread)
}

/**
 * The document a thread file holds.
 *
 * Absent means active. A read answers `false`, but writing that back would put
 * `"archived": false` into every thread a rename, a pin or a turn touches — the
 * one shape ENTITY-18 promised never to produce.
 */
function documentOf(thread) {
  const document = { ...thread }
  if (!document.archived) {
    delete document.archived
    delete document.archivedAt
  }
  return document
}

function writeThread(record, thread) {
  /* only this file changed: dropping the whole workspace would throw away every
     sibling's windows and re-read the history on the next open */
  forgetWindows(record.id, thread.id)
  artifactIndexCache.delete(record.id)
  forgetShelf(record.id)
  const file = threadFile(record, thread.id)
  const tmp = `${file}.${process.pid}.tmp`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(tmp, `${JSON.stringify(documentOf(thread), null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
  return thread
}

/** `<ws>/chats/.live/<threadId>.json` — '' when the id cannot name a file. */
function liveFile(record, id) {
  return THREAD_ID.test(String(id || '')) ? path.join(chatsDir(record), '.live', `${id}.json`) : ''
}

/** The newest steps that fit a preview — evidence, not the record. */
function previewSteps(steps) {
  const kept = []
  let size = 0
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i]
    const weight = JSON.stringify(step).length + 2
    if (kept.length && (kept.length >= LIVE_PREVIEW_STEPS || size + weight > LIVE_PREVIEW_CHARS)) {
      break
    }
    kept.push(step)
    size += weight
  }
  return kept.reverse()
}

function writeLive(record, id, payload) {
  const file = liveFile(record, id)
  if (!file) return false
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(tmp, `${JSON.stringify(payload)}\n`, 'utf8')
    fs.renameSync(tmp, file)
    return true
  } catch {
    /* a checkpoint that cannot be written is a missing receipt, not a failed turn */
    try {
      fs.unlinkSync(tmp)
    } catch {
      /* nothing was staged */
    }
    return false
  }
}

/** Is this pid still running? Signal 0 asks; EPERM means somebody else's. */
function pidAlive(pid) {
  if (!Number.isFinite(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

/** This thread's checkpoint and how old it is, or `null`. One stat, one read. */
function readLive(record, id) {
  const file = liveFile(record, id)
  if (!file) return null
  try {
    const stat = fs.statSync(file)
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!doc || doc.threadId !== id) return null
    return { doc, ageMs: Date.now() - stat.mtimeMs }
  } catch {
    return null
  }
}

function clearLive(record, id) {
  const file = liveFile(record, id)
  if (!file) return
  try {
    fs.rmSync(file, { force: true })
  } catch {
    /* already gone, or a folder this process cannot write */
  }
}

/**
 * One checkpoint per turn: the newest steps, every few seconds.
 *
 * The step objects are the parser's own, kept by reference, so this costs one
 * map entry per step and nothing per token. `flush` is also what `closeAll`
 * calls before it kills the harness, so a quit leaves the trace as fresh as it
 * can be.
 */
function startCheckpoint(record, thread, messageId, execution) {
  const steps = new Map()
  let timer = null
  let stopped = false
  /* Two cadences, because they answer two different deaths: the clock covers a
     harness that has nothing to say, and the step count covers a burst that
     happens between two ticks. The *first* step is written on its own, so a
     crash in the opening seconds still names what the turn was doing. */
  let seen = 0
  let unflushed = 0
  const flush = () => {
    if (stopped) return
    unflushed = 0
    writeLive(record, thread.id, {
      schema: 1,
      threadId: thread.id,
      messageId,
      /* who wrote it: the reader asks whether that process is still there */
      pid: process.pid,
      execution,
      steps: previewSteps([...steps.values()]),
      at: now(),
    })
  }
  liveFlushers.set(thread.id, flush)
  return {
    step(event) {
      const step = event?.step
      if (!step || !Number.isFinite(step.seq)) return
      if (!steps.has(step.seq)) {
        seen += 1
        unflushed += 1
      }
      steps.set(step.seq, step)
      /* the preview is the tail: dropping the oldest keeps a long turn's
         checkpoint the size of a short one */
      while (steps.size > LIVE_PREVIEW_STEPS + 80) {
        const oldest = steps.keys().next().value
        if (oldest === undefined) break
        steps.delete(oldest)
      }
      if (seen === 1 || unflushed >= 25) flush()
    },
    start() {
      flush()
      timer = setInterval(flush, LIVE_CHECKPOINT_MS)
      if (typeof timer.unref === 'function') timer.unref()
    },
    stop() {
      stopped = true
      if (timer) clearInterval(timer)
      timer = null
      liveFlushers.delete(thread.id)
    },
  }
}

/**
 * A checkpoint, as the window wants it: the running turn's steps, or `null`.
 *
 * Freshness is the liveness test. A turn that is running refreshes its own
 * checkpoint every `LIVE_CHECKPOINT_MS`; one that is older than `LIVE_STALE_MS`
 * — and that this process is not running — belongs to a process that is gone,
 * including a second app instance, which `sending` cannot see.
 *
 * A stale one is folded into the transcript, once, as an interrupted turn that
 * keeps the steps it did produce, and the session underneath it is dropped: a
 * session written by a process that died mid-call is not one to resume.
 */
function adoptLive(record, thread) {
  const live = readLive(record, thread.id)
  if (!live) return null
  const preview =
    live.doc && Array.isArray(live.doc.steps)
      ? {
          messageId: live.doc.messageId || '',
          execution: live.doc.execution || {},
          steps: live.doc.steps,
        }
      : null
  if (sending.has(thread.id)) return preview
  /* Another instance, still working: leaving it alone is the point of the pid.
     Repairing a *live* turn would write a second row for work that is still
     going and drop a session out from under it. */
  const writer = Number(live.doc?.pid)
  const owned = writer !== process.pid && pidAlive(writer) && live.ageMs < LIVE_STALE_MS
  if (owned) return preview

  const steps = Array.isArray(live.doc?.steps) ? live.doc.steps : []
  const at = live.doc?.at || now()
  const settled = thread.messages.some((message) => message.id === live.doc?.messageId)
  if (!settled) {
    const started = Date.parse(live.doc?.execution?.startedAt || '')
    const ended = Date.parse(at)
    thread.messages.push({
      who: 'sys',
      id: String(live.doc?.messageId || `m_${Date.now().toString(36)}`),
      text: `The app closed while this turn was running.${stoppedNote(steps)}`,
      at,
      error: true,
      steps,
      execution: {
        ...(live.doc?.execution || {}),
        status: 'interrupted',
        endedAt: at,
        ...(Number.isFinite(started) && Number.isFinite(ended)
          ? { ms: Math.max(0, ended - started) }
          : {}),
      },
    })
    thread.updatedAt = at
    try {
      writeThread(record, thread)
    } catch {
      /* the checkpoint stays, so the next read tries again */
      return null
    }
    clearSession(record, thread.id)
  }
  clearLive(record, thread.id)
  return null
}

function readThread(record, id) {
  let raw
  try {
    raw = JSON.parse(fs.readFileSync(threadFile(record, id), 'utf8'))
  } catch {
    return null
  }
  return normaliseThread(raw, record)
}

/* ── legacy transcripts, compacted once ───────────────────────────────
 *
 * A transcript written before `mention-digest.cjs` carries every delegated
 * run's tool output — and carried it twice — so a working workspace can be
 * hundreds of megabytes of JSON that nothing needs. Reading such a file already
 * answers a digest, and the next rename, pin or turn writes the small form; a
 * conversation nobody touches again would stay fat for ever, and every launch
 * would parse it again to answer a question about one file.
 *
 * So the first history read of a workspace starts one sweep: heaviest file
 * first, one file per tick, and nothing that is already small is opened. Once
 * the fat files are gone a sweep is a readdir and a stat per thread.
 *
 * Two rules keep it safe. A conversation with a harness running is skipped (its
 * turn ends by writing the whole file), and a file whose signature moved while
 * it was being read is abandoned rather than overwritten, so a rename or a pin
 * that landed in that window is not undone. Writing goes through `writeThread`,
 * the same atomic temp-and-rename every other write uses.
 */
const COMPACT_MIN_BYTES = 256 * 1024
/* Only when it is worth the write: half the file is not a tidy-up, it is a
   transcript that was written by a build that kept the whole trace twice. */
const COMPACT_RATIO = 0.5
/** Workspaces this process has already swept; one sweep per workspace. */
const swept = new Set()

/** The threads big enough to be worth looking at, heaviest first. */
function heaviestFiles(dir) {
  let files = []
  try {
    files = fs.readdirSync(dir).filter((file) => file.endsWith('.json') && !file.startsWith('.'))
  } catch {
    return []
  }
  const heavy = []
  for (const file of files) {
    try {
      const stat = fs.statSync(path.join(dir, file))
      if (stat.size < COMPACT_MIN_BYTES) continue
      heavy.push({ file, sig: `${stat.mtimeMs}:${stat.size}`, size: stat.size })
    } catch {
      /* a file that vanished is not ours to compact */
    }
  }
  return heavy.sort((a, b) => b.size - a.size)
}

/** Rewrite one thread in its small form; answers the bytes saved, 0 for a skip. */
function compactFile(record, dir, { file, sig, size }) {
  const id = file.replace(/\.json$/, '')
  if (!THREAD_ID.test(id)) return 0
  if (sending.has(id)) return 0
  const thread = readThread(record, id)
  if (!thread) return 0
  const after = JSON.stringify(documentOf(thread), null, 2).length + 1
  if (after >= size * COMPACT_RATIO) return 0
  let now
  try {
    now = fs.statSync(path.join(dir, file))
  } catch {
    return 0
  }
  /* the file moved while it was open: a rename, a pin or a turn landed */
  if (`${now.mtimeMs}:${now.size}` !== sig) return 0
  writeThread(record, thread)
  return size - after
}

/**
 * One sweep, to completion or to `limit` files. Synchronous on purpose: it is
 * what the tests pin, and what a maintenance caller would run.
 */
function compactLegacy({ workspace, limit = Infinity } = {}) {
  const record = workspaces.open(workspace)
  const dir = chatsDir(record)
  const heavy = heaviestFiles(dir)
  let compacted = 0
  let saved = 0
  for (const entry of heavy) {
    if (compacted >= limit) break
    let bytes = 0
    try {
      bytes = compactFile(record, dir, entry)
    } catch {
      /* a transcript this process cannot rewrite is one it can still read */
    }
    if (!bytes) continue
    compacted += 1
    saved += bytes
  }
  return { compacted, saved, scanned: heavy.length }
}

/**
 * The same sweep, spread out, for a workspace the person just opened.
 *
 * Fire and forget, one file per tick with a pause between: this is maintenance,
 * not something the rail waits for. `setImmediate` keeps even the first readdir
 * off the `chat.list` that asked for it.
 */
function compactLegacySoon({ workspace } = {}) {
  const key = String(workspace || '')
  if (!key || swept.has(key)) return false
  swept.add(key)
  setImmediate(() => {
    let record
    let dir = ''
    try {
      record = workspaces.open(key)
      dir = chatsDir(record)
    } catch {
      return
    }
    const heavy = heaviestFiles(dir)
    let index = 0
    const tick = () => {
      const entry = heavy[index]
      index += 1
      if (!entry) return
      try {
        compactFile(record, dir, entry)
      } catch {
        /* skip it; the next tick is another file */
      }
      setTimeout(tick, 50)
    }
    tick()
  })
  return true
}

function stopProcess(child) {
  if (!child) return
  killTree(child, 'SIGTERM')
  const escalate = setTimeout(() => killTree(child, 'SIGKILL'), 3000)
  if (typeof escalate.unref === 'function') escalate.unref()
}

function previewOf(thread) {
  const spoken = [...thread.messages].reverse().find((message) => message.who !== 'sys')
  return spoken ? spoken.text.replace(/\s+/g, ' ').trim().slice(0, 180) : ''
}

/** A thread title is the opening question until someone renames it. */
function titleOf(thread) {
  const asked = thread.messages.find((message) => message.who === 'me' && !message.error)
  return asked ? asked.text.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
}

function summarise(thread) {
  const queries = thread.messages.filter((message) => message.who === 'me').length
  const replies = thread.messages.filter((message) => message.who === 'agent').length
  const lastMessage = thread.messages[thread.messages.length - 1]
  return {
    id: thread.id,
    entity: thread.entity,
    machine: thread.machine,
    harness: thread.harness,
    model: thread.model || '',
    /* The row needs the base directory: reopening a thread restores its project
       skills and `@file:` scope from this summary. */
    dir: thread.dir || '',
    title: thread.title || titleOf(thread),
    pinned: Boolean(thread.pinned),
    archived: Boolean(thread.archived),
    ...(thread.archivedAt ? { archivedAt: thread.archivedAt } : {}),
    tags: thread.tags || [],
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    queries,
    replies,
    messageCount: queries + replies,
    working: sending.has(thread.id) || starting.has(thread.id),
    /* A plan that was cancelled or expired is the person's decision, not a
       failure: the row keeps its Retry, the rail does not paint it red. */
    failed: Boolean(lastMessage?.who === 'sys' && lastMessage.error && !lastMessage.hold),
    /* the rail labels the child and the parent counts its children from this,
       in the same list the window already subscribes to */
    spawnedFrom: thread.spawnedFrom || null,
    /* a team thread is still one row; the roster lives in team.json */
    team: thread.team || null,
    ...(thread.project ? { project: thread.project } : {}),
    ...(thread.emoji ? { emoji: thread.emoji } : {}),
    ...(thread.coordinator ? { coordinator: true } : {}),
    preview: previewOf(thread),
    /* A summary is a row, not the transcript: do not ship every thinking block
       and tool output through the history list. */
    last: (() => {
      const message = [...thread.messages].reverse().find((entry) => entry.who !== 'sys')
      return message ? { who: message.who, text: message.text, at: message.at } : null
    })(),
  }
}

/* ── the history list, without re-reading the history ─────────────────
 *
 * A summary is a row, and a row is rebuilt from the file it came from. What
 * must not happen is rebuilding every row on every call: a working workspace is
 * a few hundred conversations and, once entities delegate, hundreds of
 * megabytes of JSON — and the rail refreshes after every send, pin, rename and
 * delete. That read used to block the main process for over a second per
 * refresh, which the person felt as a whole app that had gone slow.
 *
 * The cache is keyed on each file's own signature, `mtimeMs:size`. A file that
 * changed is read again — a rename, a pin, a landed turn — and a file that did
 * not is not touched. Nothing volatile is cached: `working` is asked of the live
 * `sending` map on the way out, and the owner and entity filters run per call,
 * so two accounts and a deleted entity still see the history they should.
 */
const listCache = new Map()

function listCacheFor(workspace) {
  let cache = listCache.get(workspace)
  if (!cache) {
    cache = new Map()
    listCache.set(workspace, cache)
  }
  return cache
}

function list({ workspace }) {
  const record = workspaces.open(workspace)
  const dir = chatsDir(record)
  let files = []
  try {
    files = fs.readdirSync(dir).filter((file) => file.endsWith('.json') && !file.startsWith('.'))
  } catch {
    listCache.delete(record.id)
    return []
  }

  /* A thread whose entity was deleted has nowhere to run. Keep the file on
     disk, but leave it out of the history list instead of offering a row that
     cannot answer. */
  let known = null
  try {
    known = new Set(entities.list(record.id).map((item) => item.name))
  } catch {
    /* an unreadable entity dir must not hide the whole history */
  }

  const newest = files
    .map((file) => {
      try {
        const stat = fs.statSync(path.join(dir, file))
        return { file, mtime: stat.mtimeMs, size: stat.size }
      } catch {
        return { file, mtime: 0, size: -1 }
      }
    })
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, MAX_THREADS_SCANNED)

  const cache = listCacheFor(record.id)
  /* One owner for all of them: `currentUser()` reads the account file. */
  const user = currentUser()
  const rows = []
  const live = new Set(files)
  for (const { file, mtime, size } of newest) {
    const sig = `${mtime}:${size}`
    let entry = cache.get(file)
    if (!entry || entry.sig !== sig) {
      entry = null
      try {
        const raw = fs.readFileSync(path.join(dir, file), 'utf8')
        const parsed = normaliseThread(JSON.parse(raw), record)
        if (parsed) {
          entry = { sig, user: parsed.user, entity: parsed.entity, row: summarise(parsed) }
        }
      } catch {
        /* a file mid-write is not a reason to fail the whole list */
      }
      if (entry) cache.set(file, entry)
      else cache.delete(file)
    }
    if (!entry) continue
    if (known && !known.has(entry.entity)) continue
    if (user && entry.user !== user) continue
    /* the one field a file cannot answer: this window's own live turns */
    const working = sending.has(entry.row.id) || starting.has(entry.row.id)
    rows.push(working === entry.row.working ? entry.row : { ...entry.row, working })
  }
  /* a thread that is gone must not keep a row alive in a cache */
  for (const file of cache.keys()) if (!live.has(file)) cache.delete(file)

  return rows.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')),
  )
}

function read({ workspace, id }) {
  const record = workspaces.open(workspace)
  const thread = readThread(record, id)
  if (!thread || !canAccess(thread)) return null
  /* The turn in flight, or the receipt for one this app never got to finish —
     see `adoptLive`. One stat when nothing is running, which is most reads. */
  const live = adoptLive(record, thread)
  const out = attachArtifactsByTurn(thread)
  return live ? { ...out, live } : out
}

/**
 * The person's approval of a plan the leader wrote.
 *
 * The plan is a file, and the approval is a stamp on it: the next turn's brief
 * reads `approvedAt` and turns into the execution turn, so a reload between the
 * two turns is a reload of the same decision. The edited plan is validated with
 * the team's own rules — a job moved to somebody who is not on the roster is
 * refused here, not discovered by a harness.
 */
function approveTeamPlan({ workspace, id, plan }) {
  const record = workspaces.open(workspace)
  const thread = readThread(record, id)
  if (!thread?.team || !canAccess(thread)) throw new Error('That thread has no team.')
  const next = { ...teamStore.validatePlan(plan, thread.team), approvedAt: now() }
  teamStore.writePlan(record, id, next)
  /* A team thread is named after what it is for, not after the verb that starts
     the run: the intent was written by the leader and edited by the person, so
     it is the only sentence in the record that describes the turn. */
  if (!thread.title && next.intent) {
    thread.title = next.intent.replace(/\s+/g, ' ').trim().slice(0, 120)
    thread.titleSource = 'auto'
    writeThread(record, thread)
  }
  /* The plan is what the person agreed to; the board is what runs. Writing the
     two in one verb is what keeps "approved" and "what a teammate is doing"
     the same decision — and it means the dialog's owners and dependencies
     survive as tasks instead of only as sentences. */
  teamStore.writeTasks(record, id, {
    schema: 1,
    approvedAt: next.approvedAt,
    intent: next.intent,
    check: next.check,
    tasks: teamStore.planToTasks(next),
  })
  /* Approving is the start of the run, not a separate click: the sessions are
     created here so the person sees who exists before the first dispatch. */
  const runtime = teamRuntime()
  for (const member of thread.team.members) {
    try {
      runtime.ensureSession({ record, threadId: id, name: member.name })
    } catch {
      /* a member whose entity vanished is refused by the dispatch, not here */
    }
  }
  teamStore.writeState(record, id, {
    ...teamStore.readState(record, id),
    closed: false,
    stoppedAt: '',
  })
  return next
}

/**
 * What a team thread has on disk right now: the roster, its plan and its
 * verdict. A single thread answers null, so the window has one question to ask
 * and one answer to paint — the roster alone would say "team" on a turn where
 * nobody was dispatched.
 */
/**
 * The person talking to the team, not to the thread.
 *
 * A teammate is a session with its own turn, so a message to one is delivered
 * now and answered when that session gets there. A message to the lead while
 * the lead is running lands in its inbox instead of being refused by the
 * composer's own guard — the lead reads it in `wait_for_messages`, and the run
 * does not have to end for the person to say something.
 */
function teamTell({ workspace, id, to, text }) {
  const record = workspaces.open(workspace)
  const thread = readThread(record, id)
  if (!thread?.team || !canAccess(thread)) throw new Error('That thread has no team.')
  const body = String(text || '').trim()
  if (!body) throw new Error('Write a message first.')
  const team = thread.team
  const recipient = teamStore.resolveRecipient(team, to)
  const runtime = teamRuntime()
  const from = currentUser() || 'you'
  if (recipient === '*') {
    const everyone = [team.leader, ...team.members.map((member) => member.name)]
    runtime.post({ record, threadId: id, from, to: '*', text: body })
    return { to: everyone, queued: true }
  }
  const entry = runtime.post({ record, threadId: id, from, to: recipient, text: body, kind: 'text' })
  return { to: entry.to, at: entry.at, queued: true }
}

function teamState({ workspace, id }) {
  const record = workspaces.open(workspace)
  const thread = readThread(record, id)
  if (!thread?.team || !canAccess(thread)) return null
  /* The roster is the thread's; everything else is the run's. `snapshot` reads
     the board, the sessions and the mailbox fresh, so the window paints what
     the leader's tools just wrote instead of a cached guess. */
  const live = teamRuntime().snapshot({ record, threadId: id }) || {}
  /* The lead has no session of its own, so its voice is the thread's: the same
     harness and model the bar already shows, not "inherited · default". */
  const members = (live.members || []).map((member) =>
    member.role === 'lead'
      ? { ...member, harness: thread.harness, model: thread.model || '' }
      : member,
  )
  return {
    team: thread.team,
    plan: teamStore.readPlan(record, id),
    verdict: teamStore.readVerdict(record, id),
    tasks: live.tasks || teamStore.readTasks(record, id),
    members,
    inbox: live.inbox || [],
    state: live.state || teamStore.readState(record, id),
    busy: teamRuntime().busy(id),
  }
}

/** The supervisor, lazily: it owns chat turns, so it is loaded at first use. */
const teamRuntime = () => require('./team-runtime.cjs')

/** An optional working directory, only for runs on this machine. */
function checkBaseDir(dir, machine) {
  const value = String(dir || '').trim()
  if (!value) return ''
  if (machine && machine !== 'local') {
    throw new Error('A base directory is only available on this machine.')
  }
  if (!path.isAbsolute(value)) {
    throw new Error('The base directory must be an absolute path.')
  }
  let stat
  try {
    stat = fs.statSync(value)
  } catch {
    throw new Error(`The base directory does not exist: ${value}`)
  }
  if (!stat.isDirectory()) throw new Error('The base directory is not a folder.')
  return path.resolve(value)
}

function checkEntity(workspace, name) {
  const entity = entities.read(workspace, name)
  if (!entity) throw new Error(`No entity called "${name}" in this workspace.`)
  return entity
}

function checkHarness(harness, entity) {
  const value = String(harness || entity.harness || '')
  if (!entities.HARNESSES.includes(value)) {
    throw new Error(`The harness "${value || 'unknown'}" cannot be used here.`)
  }
  return value
}

function checkMachine(record, machine, harness) {
  const value = String(machine || 'local')
  if (value === 'local') return value
  const facts = workspaces.machineFacts(record.id).hosts[value]
  if (!facts) {
    throw new Error(`${value} has no capability snapshot. Run Test & scan on the Fleet page first.`)
  }
  if (!(facts.harnesses || []).some((entry) => entry.id === harness)) {
    throw new Error(`${harness} is not installed on ${value}.`)
  }
  return value
}

/**
 * A delegation is a conversation too.
 *
 * `@entity <job>` runs inside the turn — that is what lets the reply above it
 * use the answer — and it now also leaves a real thread: the job, the answer,
 * its steps and its timing, linked to the thread it came from. The card in the
 * transcript offers to continue there; the parent's rail row counts the
 * sessions; nothing else is stored about the run.
 *
 * The session runs on **this** machine even when the parent thread is remote: a
 * mention is resolved by the app, not by the host (see `mention-ref`).
 */
function spawnMentionSession(record, parent, mention) {  if (!mention || mention.kind !== 'entity' || mention.reference) return null
  if (!mention.name || !String(mention.job || '').trim()) return null
  const execution = mention.execution && typeof mention.execution === 'object' ? mention.execution : {}
  const startedAt = execution.startedAt || now()
  const endedAt = execution.endedAt || startedAt
  const stamp = () => `m_${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const job = String(mention.job).replace(/\s+/g, ' ').trim()
  /* A row is the best title a session can have — seven sessions of one fan-out
     read as seven issues. Failing that, `spawn 3` gives three sessions the same
     instruction, and the share is what tells them apart. */
  const title = (mention.row || (mention.share ? `${job} · ${mention.share}` : job)).slice(0, 120)
  const failed = mention.status === 'error'
  const thread = {
    schema: 1,
    id: newThreadId(),
    workspace: record.id,
    entity: mention.name,
    machine: 'local',
    /* the harness and model that actually answered, so continuing answers in
       the same voice instead of guessing from the entity file */
    harness: String(execution.harness || 'claude'),
    model: String(execution.model || ''),
    attachmentsEnabled: false,
    user: parent.user,
    title,
    titleSource: 'auto',
    pinned: false,
    tags: [],
    spawnedFrom: { workspace: record.id, id: parent.id },
    createdAt: startedAt,
    updatedAt: endedAt,
    messages: [
      { who: 'me', id: stamp(), text: String(mention.job), at: startedAt },
      failed
        ? {
            who: 'sys',
            id: stamp(),
            text: String(mention.note || `${mention.name} did not answer.`),
            at: endedAt,
            error: true,
          }
        : {
            who: 'agent',
            id: stamp(),
            text: String(mention.answer || ''),
            at: endedAt,
            ...(Array.isArray(mention.steps) && mention.steps.length
              ? { steps: mention.steps.map(normaliseStep).filter(Boolean) }
              : {}),
            ...(Object.keys(execution).length ? { execution: { ...execution } } : {}),
          },
    ],
  }
  writeThread(record, thread)
  return thread
}

/**
 * A teammate's own conversation: a child thread with a fixed voice.
 *
 * The roster is the only place a member's harness and model are chosen, and
 * this is where that choice becomes real — the session carries them, so every
 * turn of that teammate runs on the model the person picked for it instead of
 * whatever its entity file happens to say.
 */
function createSession({ workspace, parentId, entity, harness, model = '', title = '', memberOf = null }) {
  const record = workspaces.open(workspace)
  const parent = readThread(record, parentId)
  if (!parent) throw new Error('That thread no longer exists.')
  /* One team, one working directory. The parent's base directory when it has
     one, and the parent's scratch directory when it does not: two teammates
     that cannot see each other's files are not a team, they are two chats. */
  const shared = parent.dir || path.join(record.path, '.work', String(parent.id))
  try {
    fs.mkdirSync(shared, { recursive: true })
  } catch {
    /* the turn reports a directory it cannot open */
  }
  const thread = {
    schema: 1,
    id: newThreadId(),
    workspace: record.id,
    entity: String(entity),
    machine: 'local',
    harness: String(harness || 'claude'),
    model: String(model || ''),
    dir: shared,
    attachmentsEnabled: false,
    user: parent.user,
    title: String(title || `${entity} · session`).slice(0, 120),
    titleSource: 'auto',
    pinned: false,
    tags: [],
    spawnedFrom: { workspace: record.id, id: parent.id },
    ...(memberOfOf(memberOf) ? { memberOf: memberOfOf(memberOf) } : {}),
    createdAt: now(),
    updatedAt: now(),
    messages: [],
  }
  writeThread(record, thread)
  return thread
}

function create({ workspace, entity, machine = 'local', harness, model = '', dir = '', message, attachmentsEnabled = false, team, project = '', emoji = '', coordinator = false, title = '', emit = () => {} }) {
  const record = workspaces.open(workspace)
  const agent = checkEntity(workspace, entity)
  const chosenHarness = checkHarness(harness, agent)
  const chosenMachine = checkMachine(record, machine, chosenHarness)
  const baseDir = checkBaseDir(dir, chosenMachine)
  /* A team turn hands the leader a loopback endpoint on this machine, so a
     remote thread has no way to reach its own tools. */
  if (team && chosenMachine !== 'local') throw new Error('A team thread runs on this machine.')
  const chosenTeam = team ? teamStore.normaliseTeam(team) : null
  let projectRecord = null
  if (project) {
    projectRecord = projectStore.exists({ workspace, slug: project })
    if (!projectRecord) throw new Error('That project does not exist.')
    if (projectRecord.status === 'paused') throw new Error(`${projectRecord.name} is paused — resume it before starting a thread.`)
    if (projectRecord.status === 'archived') throw new Error(`${projectRecord.name} is archived — restore it before starting a thread.`)
    if (coordinator && !projectRecord.coordinator) {
      throw new Error('Choose a coordinator entity for this project first.')
    }
  }
  const thread = {
    schema: 1,
    id: newThreadId(),
    workspace: record.id,
    entity: agent.name,
    machine: chosenMachine,
    harness: chosenHarness,
    model: String(model || '').trim(),
    ...(baseDir ? { dir: baseDir } : {}),
    attachmentsEnabled: Boolean(attachmentsEnabled),
    user: currentUser() || threadOwner(null, record),
    title: String(title || ''),
    pinned: false,
    tags: [],
    ...(chosenTeam ? { team: chosenTeam } : {}),
    ...(projectRecord ? { project: projectRecord.slug, emoji: String(emoji || (coordinator ? projectRecord.emoji : '💬')).slice(0, 16) } : {}),
    ...(projectRecord && coordinator ? { coordinator: true } : {}),
    createdAt: now(),
    updatedAt: now(),
    messages: [],
  }
  /* A first message is part of the record, not of the window that asked for it.
     Writing it here is what makes a new thread never empty, whatever happens to
     the page next. */
  const intro = normaliseMessage(
    typeof message === 'string' ? { who: 'me', text: message } : message,
  )
  if (intro) thread.messages.push(intro)
  writeThread(record, thread)
  /* The roster and the leader's own secret live beside the chats, not in them:
     the token must never be part of a file a person shares. */
  if (chosenTeam) {
    teamStore.writeTeam(record, thread.id, chosenTeam)
    teamStore.ensureToken(record, thread.id)
  }
  /* The first turn belongs to the thread, not to the tab that created it: it is
     started here, after the question is on disk, so "Start thread" always asks
     the question — a reload, a second window or a crash between the two used to
     leave a thread with a purpose nobody was ever asked. */
  if (intro) {
    /* Promised now, started on the next tick: `list()` says `working` from the
       moment the create returns, so the page that pressed Start paints the turn
       ("chief-of-staff is writing the plan") instead of an idle thread whose
       own button would ask the same question again. */
    starting.add(thread.id)
    setImmediate(() => {
      askExisting({ workspace: record.id, id: thread.id, emit }).catch(() => {})
    })
  }
  return thread
}

/**
 * Run the turn for a question that is already in the transcript.
 *
 * The one caller is a thread's own first turn (see `create`), which is why the
 * question is not appended again — and why a failure is written onto the thread
 * instead of thrown into a caller that is not there: the page is only watching.
 */
async function askExisting({ workspace, id, emit = () => {} }) {
  const record = workspaces.open(workspace)
  /* The promise `create` made to `list()` is redeemed here — this is the only
     caller — and `sending` is set again by `send` the moment the turn is real. */
  starting.delete(id)
  const thread = readThread(record, id)
  if (!thread) return null
  if (sending.has(thread.id)) return thread
  const question = [...thread.messages].reverse().find((entry) => entry.who === 'me')
  if (!question) return thread
  const at = thread.messages.indexOf(question)
  if (thread.messages.slice(at + 1).some((entry) => entry.who === 'agent')) return thread
  try {
    return await send({ workspace, id, text: question.text, emit, append: false })
  } catch (error) {
    const current = readThread(record, id)
    if (!current) return null
    const after = current.messages.slice(current.messages.indexOf(question) + 1)
    if (!after.some((entry) => entry.who === 'sys' && entry.error)) {
      const failed = {
        who: 'sys',
        id: `m_${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        text: `Harness error: ${String(error?.message || error)}`,
        at: now(),
        error: true,
      }
      current.messages.push(failed)
      current.updatedAt = failed.at
      writeThread(record, current)
      try {
        emit({ kind: 'chat.turn', workspace: record.id, threadId: current.id, entity: current.entity, phase: 'done', data: { message: failed } })
      } catch {
        /* a window that is not listening is not a failure of the turn */
      }
    }
    return current
  }
}

/**
 * Context can only move before the first question — after that it is history.
 * The model is the exception: the harness and its session stay the same, and
 * the next turn simply runs with a different model.
 */
function update({ workspace, id, entity, machine, harness, model, dir, attachmentsEnabled }) {
  const record = workspaces.open(workspace)
  const thread = readThread(record, id)
  if (!thread || !canAccess(thread)) throw new Error('That thread no longer exists.')
  const started = thread.messages.some((message) => message.who === 'me')
  if (started) {
    const moved =
      (entity && entity !== thread.entity) ||
      (machine && machine !== thread.machine) ||
      (harness && harness !== thread.harness) ||
      (dir !== undefined && dir !== (thread.dir || ''))
    if (moved) {
      throw new Error(
        'This thread has already started. Only the model can change; start a new thread for another entity, machine or harness.',
      )
    }
  }
  const previousHarness = thread.harness
  if (entity && entity !== thread.entity) {
    const agent = checkEntity(workspace, entity)
    thread.entity = agent.name
    thread.harness = checkHarness(thread.harness, agent)
  }
  if (harness) thread.harness = checkHarness(harness, checkEntity(workspace, thread.entity))
  if (machine) thread.machine = checkMachine(record, machine, thread.harness)
  if (dir !== undefined) {
    const baseDir = checkBaseDir(dir, thread.machine)
    if (baseDir) thread.dir = baseDir
    else delete thread.dir
  }
  if (model !== undefined) thread.model = String(model || '').trim()
  if (typeof attachmentsEnabled === 'boolean') thread.attachmentsEnabled = attachmentsEnabled
  /* a model belongs to its harness: changing the harness without naming a new
     model drops the old one instead of passing an incompatible name through */
  else if (thread.harness !== previousHarness) thread.model = ''
  /* A model change is not a new message; it must not move the thread to the
     top of the history. */
  if (!started) thread.updatedAt = now()
  writeThread(record, thread)
  return thread
}

/** Renaming and pinning are metadata: they stay editable after the first turn. */
function rename({ workspace, id, title }) {
  const record = workspaces.open(workspace)
  const thread = readThread(record, id)
  if (!thread || !canAccess(thread)) throw new Error('That thread no longer exists.')
  thread.title = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 120)
  /* Even an empty title is a decision: a later turn must not fill it in. */
  thread.titleSource = 'user'
  thread.updatedAt = now()
  writeThread(record, thread)
  return thread
}

function pin({ workspace, id, pinned }) {
  const record = workspaces.open(workspace)
  const thread = readThread(record, id)
  if (!thread || !canAccess(thread)) throw new Error('That thread no longer exists.')
  thread.pinned = Boolean(pinned)
  thread.updatedAt = now()
  writeThread(record, thread)
  return thread
}

/**
 * Archive or restore. One reversible write, no guard: the thread stays on disk
 * with everything in it, and the action carries an Undo.
 *
 * Restoring **deletes** both keys instead of writing `archived: false`, so a
 * thread that was never archived and one that was and came back are the same
 * bytes — `grep 'archived: false'` over a workspace stays empty.
 *
 * The call is **idempotent, and `archivedAt` is stamped once**, on the
 * false→true transition. A click would survive re-stamping; a scheduled pass
 * would not. Retention counts *days in the archive* (`archivedAt` → deletion),
 * so a sweep that re-archived an already-archived thread would push its date
 * forward on every tick and the delete would never come due. Nothing is written
 * when the state already matches, so a pass over a quiet workspace touches no
 * files at all.
 */
function archive({ workspace, id, archived }) {
  const record = workspaces.open(workspace)
  const thread = readThread(record, id)
  if (!thread || !canAccess(thread)) throw new Error('That thread no longer exists.')
  const wanted = Boolean(archived)
  if (wanted === Boolean(thread.archived)) return thread
  if (wanted) {
    thread.archived = true
    thread.archivedAt = now()
  } else {
    delete thread.archived
    delete thread.archivedAt
  }
  /* `updatedAt` is the row's age, not a place in the archive order: keep it, so
     restoring a thread does not make it look freshly used. */
  writeThread(record, thread)
  return thread
}

/** Tags are editable at any time, like the title and the pin. */
function tags({ workspace, id, tags: nextTags }) {
  const record = workspaces.open(workspace)
  const thread = readThread(record, id)
  if (!thread || !canAccess(thread)) throw new Error('That thread no longer exists.')
  thread.tags = normaliseTags(nextTags)
  thread.updatedAt = now()
  writeThread(record, thread)
  return thread
}

function remove({ workspace, id }) {
  const record = workspaces.open(workspace)
  const thread = readThread(record, id)
  if (!thread || !canAccess(thread)) return { removed: false }
  /* A live turn still holds the thread file; deleting it now would let the
     final write recreate the row a moment later. Stop it first. */
  if (sending.has(thread.id)) {
    throw new Error('This thread is still answering. Stop the turn before deleting it.')
  }
  const file = threadFile(record, id)
  const existed = fs.existsSync(file)
  if (existed) fs.rmSync(file, { force: true })
  clearLive(record, id)
  /* the harness's copy of this conversation goes with it: a deleted thread that
     leaves its session behind is still on the disk somebody just cleaned */
  clearSession(record, id)
  return { removed: existed }
}

/** The project's one coordinator conversation, created once and then reused. */
function ensureCoordinator({ workspace, project, emit = () => {} }) {
  const record = workspaces.open(workspace)
  const p = projectStore.exists({ workspace, slug: project })
  if (!p) throw new Error('That project does not exist.')
  if (!p.coordinator) throw new Error('This project has no coordinator entity yet.')
  const existing = list({ workspace }).find((row) => row.project === p.slug && row.coordinator)
  if (existing) return read({ workspace, id: existing.id })
  const agent = checkEntity(workspace, p.coordinator)
  return create({
    workspace,
    entity: agent.name,
    machine: p.machine || 'local',
    harness: agent.harness,
    project: p.slug,
    emoji: p.emoji,
    coordinator: true,
    title: 'Coordinator',
    emit,
  })
}

/** Delete every thread that belongs to a project; refuses while one is answering. */
function removeByProject({ workspace, project } = {}) {
  const record = workspaces.open(workspace)
  const dir = chatsDir(record)
  let files = []
  try {
    files = fs.readdirSync(dir).filter((file) => file.endsWith('.json') && !file.startsWith('.'))
  } catch {
    return { removed: 0 }
  }
  const targets = []
  for (const file of files) {
    const id = file.replace(/\.json$/, '')
    const thread = readThread(record, id)
    if (!thread || thread.project !== project) continue
    if (sending.has(thread.id) || starting.has(thread.id)) {
      throw new Error('A project thread is still answering. Stop it before deleting the project.')
    }
    targets.push(thread.id)
  }
  for (const id of targets) {
    try { fs.rmSync(threadFile(record, id), { force: true }) } catch { /* already gone */ }
    clearLive(record, id)
    clearSession(record, id)
  }
  return { removed: targets.length }
}

/**
 * Erase the whole history of this workspace (settings → Chats → Erase all).
 *
 * One row at a time is `remove`; this is the same write applied to every thread
 * the signed-in account can read, archived ones included — the archive is a
 * state of a thread, not a second store, so leaving it behind would make the
 * erase a half-truth. A thread that belongs to another account is not this
 * person's history and stays.
 *
 * A turn still answering aborts the whole erase before the first file is
 * removed: its final write would put one thread back, and a history that is
 * empty except for a resurrected row is worse than one that was never erased.
 */
function eraseAll({ workspace } = {}) {
  const record = workspaces.open(workspace)
  const dir = chatsDir(record)
  let files = []
  try {
    files = fs.readdirSync(dir).filter((file) => file.endsWith('.json') && !file.startsWith('.'))
  } catch {
    /* no chats folder yet: nothing to erase, and not an error */
    files = []
  }

  const targets = []
  for (const file of files) {
    const id = file.replace(/\.json$/, '')
    /* an unreadable file is still this workspace's data: erase it rather than
       leave an orphan nobody can list */
    const thread = readThread(record, id)
    if (thread && !canAccess(thread)) continue
    if (sending.has(id)) {
      throw new Error('A thread is still answering. Stop the turn before erasing the history.')
    }
    targets.push(path.join(dir, file))
  }

  let bytes = 0
  for (const file of targets) {
    try {
      bytes += fs.statSync(file).size
    } catch {
      /* a file removed mid-walk costs a byte count, never the erase */
    }
    fs.rmSync(file, { force: true })
  }
  /* the checkpoints are the other half of a thread: an erase that left the
     running turn's trace behind would be the half-truth this button avoids */
  try {
    fs.rmSync(path.join(dir, '.live'), { recursive: true, force: true })
  } catch {
    /* a folder this process cannot remove is not a thread that survived */
  }

  windowCache.delete(record.id)
  listCache.delete(record.id)
  artifactIndexCache.delete(record.id)
  referencedCache.delete(record.id)
  forgetShelf(record.id)
  /* every session this workspace's harnesses wrote, in one removal */
  try {
    fs.rmSync(path.join(record.path, 'runs', 'sessions'), { recursive: true, force: true })
  } catch {
    /* an erase that could not reach a cache still erased the transcripts */
  }
  return { removed: targets.length, bytes }
}

/** `artifact://shots/page.png` in the answer is already rendered by the body. */
function artifactRefs(text) {
  const ids = new Set()
  const pattern = /artifact:\/\/([^\s<>()]+)|\/artifacts\/([^\s<>()]+)/gi
  let match
  while ((match = pattern.exec(String(text || '')))) {
    let id = (match[1] || match[2] || '').replace(/[.,;:!?]+$/, '').split(/[?#]/)[0]
    try {
      id = decodeURIComponent(id)
    } catch {
      /* keep the raw id */
    }
    const marker = '/artifacts/'
    const at = id.indexOf(marker)
    if (at >= 0) id = id.slice(at + marker.length)
    if (id.startsWith('artifacts/')) id = id.slice('artifacts/'.length)
    if (id) ids.add(id.replace(/^\/+/, ''))
  }
  return ids
}

function artifactSummary(item) {
  return {
    id: item.id,
    name: item.name,
    ext: item.ext,
    kind: item.kind,
    mime: item.mime,
    size: item.size,
    modifiedAt: item.modifiedAt,
    /* What the card may offer besides Download, decided by the extension. */
    ...(Array.isArray(item.capabilities) ? { capabilities: item.capabilities } : {}),
  }
}

/** A screenshot is part of the answer even when the harness never names it. */
/**
 * The files the *running* turn wrote, computed once when it ends.
 *
 * Same rule as the read-time rebuild (`claimsFor`): evidence first, folder
 * second, never the clock alone. The old version took everything on the shelf
 * modified since the question, which is how four conversations came to claim the
 * same thirteen files — and how a turn about one design displayed another
 * design's screenshots.
 */
function turnArtifacts(thread, turnStartedMs, answer, steps = []) {
  const linked = artifactRefs(answer)
  let shelf = []
  let stamped = {}
  try {
    shelf = artifacts.list({ workspace: thread.workspace }).items || []
    stamped = artifacts.origins({ workspace: thread.workspace }) || {}
  } catch {
    return []
  }
  const self = {
    threadId: thread.id,
    seq: -1,
    start: turnStartedMs,
    /* the turn is still running: it has no end yet, and no grace period either */
    end: Infinity,
    hard: Infinity,
    turn: { text: answer, steps },
  }
  const windows = [self, ...otherWindows(thread)]
  const remote = Boolean(thread.machine && thread.machine !== 'local')
  const evidence = new Map()
  const candidates = shelf
    .map((item) => ({ ...item, ms: timeOf(item.modifiedAt) }))
    .filter((item) => item.ms > 0 && item.ms >= turnStartedMs && !linked.has(item.id))
  const owned = claimsFor(self, candidates, windows, {
    remote,
    cache: evidence,
    alsoNamed: linked,
    stamped,
  })
  return candidates
    .filter((item) => owned.has(item.id))
    .sort((a, b) => String(b.modifiedAt).localeCompare(String(a.modifiedAt)))
    .slice(0, 16)
    .map(({ ms, ...item }) => artifactSummary(item))
}

function timeOf(value) {
  const ms = Date.parse(String(value || ''))
  return Number.isFinite(ms) ? ms : 0
}

/**
 * Older threads were written before turns carried artifact metadata. Match the
 * shelf against the request windows instead of making the person hunt for a
 * screenshot they already see in the transcript.
 *
 * A turn owns the time from its question until the next question. A successful
 * answer caps the window at its own end (plus a few seconds for the final
 * write); an error or an unanswered request keeps the whole window, because the
 * harness may have saved the file before it failed or while the person retried.
 */
/**
 * A mention is not a claim.
 *
 * A turn that *read* a file mentions it exactly as much as the turn that wrote
 * it, so attribution cannot look at names alone. Evidence is:
 *
 *  - the answer saying `artifact://<id>` (or the full relative id) — the agent
 *    telling the person what it saved;
 *  - a write-shaped step: a `write`/`edit` tool with a path, or a shell command
 *    whose write operator (`>`, `tee`, `cp`, `--out`, …) sits next to the file.
 *
 * Remote turns keep the looser rule: staging rewrites every mtime there, so a
 * named file is all the evidence that exists.
 */
const WRITE_TOOLS = new Set([
  'write',
  'edit',
  'create',
  'str_replace',
  'str_replace_editor',
  'apply_patch',
  'multi_edit',
  'notebook_edit',
])
const WRITE_OPERATOR = /(?:^|[^>])>>?(?!>)|\btee\b|\bcp\b|\bmv\b|\brsync\b|\bsips\b|\bconvert\b|--out(?:put)?\b|(?:^|\s)-o\s/
const GLOBAL_WRITE_OPERATOR = new RegExp(WRITE_OPERATOR.source, 'g')
const WRITE_PATH_KEYS = ['path', 'file_path', 'file', 'target', 'notebook_path', 'to']

/** The snippets of a turn that look like they write a file. Cached per turn. */
function writeEvidence(window, cache) {
  const key = `${window.threadId}:${window.seq}`
  if (cache.has(key)) return cache.get(key)
  const turn = window.turn || {}
  const writes = []
  for (const step of turn.steps || []) {
    const tool = String(step.tool || '').toLowerCase()
    const input = step.input && typeof step.input === 'object' ? step.input : null
    if (WRITE_TOOLS.has(tool) && input) {
      for (const field of WRITE_PATH_KEYS) {
        if (typeof input[field] === 'string' && input[field]) writes.push(input[field])
      }
    }
    const command = typeof input?.command === 'string' ? input.command : ''
    if (!command) continue
    for (const match of command.matchAll(GLOBAL_WRITE_OPERATOR)) {
      writes.push(command.slice(Math.max(0, match.index - 80), match.index + 240))
    }
  }
  const evidence = { answer: String(turn.text || ''), writes }
  cache.set(key, evidence)
  return evidence
}

/**
 * The sync engine's conflict copies live in the shelf (`artifacts/conflicts/…`)
 * but they are not deliverables: no turn wrote one, and they are what you open
 * the Artifacts page to resolve. The page still lists them; attribution never
 * sees them.
 */
const isSyncCopy = (id) => /^conflicts\//.test(String(id))

function wroteArtifact(window, item, cache) {
  /* The answer is the expensive part — a long turn's prose is scanned per item,
     and the same pair is asked about twice (once to decide whether the siblings
     are needed at all, once to attach). The answer is memoised with the
     evidence it came from. */
  const key = `a:${window.threadId}:${window.seq}:${item.id}`
  if (cache?.has(key)) return cache.get(key)
  const evidence = writeEvidence(window, cache)
  const found = namesArtifact(evidence, item)
  cache?.set(key, found)
  return found
}

function namesArtifact(evidence, item) {
  if (
    evidence.answer.includes(`artifact://${item.id}`) ||
    evidence.answer.includes(`artifact://${item.name}`) ||
    evidence.answer.includes(item.id)
  ) {
    return true
  }
  /* A bare basename is too weak for a name like `spec.md`: three folders hold
     one. Match the path when there is one, and the basename only for a file at
     the shelf root. */
  const needle = item.id.includes('/') ? item.id : item.name
  /* One string, one scan: a long turn's evidence is a list of hundreds of
     snippets, and asking each of them is the hot loop on a big shelf. Joining
     them is the same question — no id or path contains a newline. */
  if (!evidence.writes) return false
  if (evidence.haystack === undefined) evidence.haystack = evidence.writes.join('\n')
  return evidence.haystack.includes(needle) || evidence.haystack.includes(`artifacts/${needle}`)
}

function threadWindows(thread) {
  const updated = timeOf(thread.updatedAt)
  const requests = thread.messages
    .map((message, index) => ({ message, index }))
    .filter((entry) => entry.message.who === 'me')
  const windows = []
  for (let r = 0; r < requests.length; r += 1) {
    const { message: request, index } = requests[r]
    const next = requests[r + 1] || null
    const start = timeOf(request.at)
    const nextStart = next ? timeOf(next.message.at) : Infinity
    let turn = null
    for (let i = index + 1; i < (next ? next.index : thread.messages.length); i += 1) {
      const candidate = thread.messages[i]
      if (candidate.who === 'agent' || candidate.who === 'sys') {
        turn = candidate
        break
      }
    }
    /* `end` carries a grace period: the last write of a turn often lands a
       second after the answer. `hard` is the turn itself, and only `hard`
       decides whether two turns *could* both have written a file — the grace
       must not make an old turn look like a candidate for the next turn's
       output. */
    let end = nextStart
    let hard = nextStart
    if (turn?.who === 'agent') {
      const ended = timeOf(turn.execution?.endedAt)
      if (ended >= start) {
        hard = Math.min(hard, ended)
        end = Math.min(end, ended + 5000)
      }
    }
    if (!Number.isFinite(hard)) hard = updated && updated >= start ? updated : start
    if (!Number.isFinite(end)) end = updated ? Math.max(start, updated + 5000) : start
    windows.push({ threadId: thread.id, seq: index, start, end, hard, request, turn })
  }
  return windows
}

/**
 * The windows of every *other* thread in the workspace.
 *
 * The shelf belongs to the workspace, not to a conversation: while one turn
 * runs, another thread in the same room may be writing files too. Splitting a
 * shared shelf needs to know about those, so attribution reads the siblings.
 *
 * Reading them means parsing every thread file, which is why this is cached per
 * file rather than per workspace: a conversation that has not changed cannot
 * have new windows, so its file is parsed once and then only stat-ed. Keyed on
 * `mtimeMs:size`, the same signature `list` uses — a turn that lands, a rename
 * or a pin changes it, and nothing else does. The old cache held one entry per
 * workspace behind a one-second timer, and filling it took longer than the
 * timer: a workspace of a few hundred megabytes of JSON re-read *everything* on
 * every open, and opening a two-line thread cost a second and a half.
 *
 * What is kept is only what a rival test needs — id, sequence and the window's
 * boundaries. The messages themselves are dropped, so the cache costs kilobytes
 * instead of holding the whole history in memory.
 */
const windowCache = new Map()
/* Workspace → `{ shelfSig, files }`, and `files` is thread file → how many
   artifacts it saved. Keyed on the file's own signature and on the shelf's,
   because attribution answers about both. Filled by the attribution pass below
   and read by chat retention's protection ③. */
const artifactIndexCache = new Map()
/* Workspace → `{ stamp, value }`: the artifact ids a live conversation still
   names, for artifact retention's protection ④. */
const referencedCache = new Map()

/** The fields of a window that attribution asks a sibling about. */
function compactWindow(window) {
  return {
    threadId: window.threadId,
    seq: window.seq,
    start: window.start,
    end: window.end,
    hard: window.hard,
  }
}

function windowCacheFor(workspace) {
  let cache = windowCache.get(workspace)
  if (!cache) {
    cache = new Map()
    windowCache.set(workspace, cache)
  }
  return cache
}

/** A file this window rewrote: its entry is stale whatever the clock says. */
function forgetWindows(workspace, id) {
  windowCache.get(workspace)?.delete(`${id}.json`)
}

function workspaceWindows(thread) {
  const record = workspaces.open(thread.workspace)
  const dir = chatsDir(record)
  let files = []
  try {
    files = fs.readdirSync(dir).filter((file) => file.endsWith('.json') && !file.startsWith('.'))
  } catch {
    windowCache.delete(thread.workspace)
    return []
  }

  const cache = windowCacheFor(thread.workspace)
  const windows = []
  const live = new Set(files)
  for (const file of files) {
    let stat
    try {
      stat = fs.statSync(path.join(dir, file))
    } catch {
      continue
    }
    const sig = `${stat.mtimeMs}:${stat.size}`
    const hit = cache.get(file)
    if (hit && hit.sig === sig) {
      windows.push(...hit.windows)
      continue
    }
    try {
      const other = normaliseThread(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')), record)
      if (!other) {
        cache.delete(file)
        continue
      }
      const made = threadWindows(other).map(compactWindow)
      cache.set(file, { sig, windows: made })
      windows.push(...made)
    } catch {
      /* a thread that cannot be read cannot claim a file */
      cache.delete(file)
    }
  }
  /* a deleted conversation keeps no windows */
  for (const file of cache.keys()) if (!live.has(file)) cache.delete(file)
  return windows
}

function otherWindows(thread) {
  return workspaceWindows(thread).filter((window) => window.threadId !== thread.id)
}

/**
 * The files one turn owns.
 *
 * Time is **never** enough on its own. The shelf is shared with this machine:
 * the person's own render, another app, a second turn in another conversation or
 * a background script all write into it, and none of them is in the transcript.
 * "Only one turn ran in those minutes, so it must be that turn's" is how a
 * turn about one design came to display another design's screenshots.
 *
 * What counts as evidence, in order:
 *
 *  1. **the store wrote it down** — when a turn ends it stamps the files it
 *     produced (`.origin.json`). That is a record, not an inference, so it wins,
 *     and a file stamped to another session is unreachable by 2 and 3 below;
 *  2. **the turn says so** — `artifact://<id>`, the relative id in the answer,
 *     a write tool with that path, or a shell write operator beside it. Strong
 *     enough to win even when another turn overlaps;
 *  3. **the folder the turn wrote into** — a render batch is one deliverable:
 *     the page it edited and the PNG beside it belong to the same turn, even
 *     when the answer only links one of them. Only for files whose window has
 *     exactly one owner, so two conversations in one folder cannot both claim
 *     a fresh file;
 *  4. **a file at the shelf root**, same single-owner condition. There is no
 *     folder to be wrong about, so the window is the best available signal.
 *
 * Everything else stays on the shelf. An unattached file costs a click; a file
 * attached to the wrong design costs trust in every card in the app.
 *
 * A stamp is the store's own record of who *created* a file, written when that
 * turn ended. It is the one claim that needs no inference, so it decides two
 * things:
 *
 *  - a file stamped to this session is this session's, whatever the clock says;
 *  - a file stamped to **another** session is off-limits to every inference
 *    below — a folder or a shelf root must never take a file out of the
 *    conversation that produced it.
 *
 * A stamp is authorship, not custody: the turn that *names* a file it revised
 * still shows it (`wroteArtifact` is evidence, and a person expects the card
 * beside the answer that talks about it). What the stamp forbids is guessing.
 */
function stampOwner(stamped, id) {
  return String((stamped || {})[id] || '')
}

/** An inference may only reach a file no session has claimed yet. */
const unclaimed = (stamped, window) => (item) => {
  const owner = stampOwner(stamped, item.id)
  return !owner || owner === window.threadId
}

function claimsFor(
  window,
  items,
  windows,
  { remote = false, cache, taken = new Set(), alsoNamed = [], stamped = {} } = {},
) {
  const owned = new Set()

  if (remote) {
    /* Staging rewrites every mtime, so the window says nothing here: the turn's
       own evidence is the only claim. It must be *evidence* — a path it wrote, or
       an `artifact://` reference — because "the filename appears somewhere in the
       turn" was satisfied by a directory listing: a `find` over the staged shelf
       chipped every file it printed, conflict copies included. */
    for (const item of items) {
      if (stampOwner(stamped, item.id) === window.threadId) owned.add(item.id)
      else if (wroteArtifact(window, item, cache || new Map())) owned.add(item.id)
    }
    return owned
  }

  const named = new Set()
  const within = (item) => item.ms >= window.start && item.ms < window.end
  /* Naming is precise — a full relative id or a path the turn wrote — so it
     needs no window and no first-come rule: the turn that created a file and
     the turn that revised it both did work the card should show. A stamp this
     session wrote counts the same way, and survives the turn ageing out of the
     transcript. */
  for (const item of items) {
    const mine = stampOwner(stamped, item.id) === window.threadId
    if (!mine && !wroteArtifact(window, item, cache || new Map())) continue
    owned.add(item.id)
    named.add(item.id)
  }

  /* the folders this turn demonstrably produced into — including a file the
     answer links, which the live path keeps out of the card because the answer
     already renders it */
  const dirs = new Set()
  for (const id of [...named, ...alsoNamed]) {
    const cut = String(id).lastIndexOf('/')
    if (cut > 0) dirs.add(String(id).slice(0, cut))
  }

  const mayInfer = unclaimed(stamped, window)
  for (const item of items) {
    if (owned.has(item.id)) continue
    /* Another session produced this file: the clock and the folder are both
       weaker than that, so they do not argue with it. */
    if (!mayInfer(item)) continue
    /* An inferred claim is first come, first served: two turns writing into one
       folder must not both list the same PNG. */
    if (taken.has(item.id)) continue
    if (!within(item)) continue
    /* Another turn could have written it: the window is not an argument.
       Judged on the turn itself (`hard`), never on the grace period, and asked
       as "is anyone else a candidate" — a file written in the last millisecond
       before the answer is still this turn's, and it has no other owner. */
    const rival = windows.some(
      (candidate) =>
        (candidate.threadId !== window.threadId || candidate.seq !== window.seq) &&
        item.ms >= candidate.start &&
        item.ms < candidate.hard,
    )
    if (rival) continue

    const cut = item.id.lastIndexOf('/')
    if (cut <= 0) {
      /* the shelf root: no folder to be wrong about */
      owned.add(item.id)
      continue
    }
    const dir = item.id.slice(0, cut)
    for (const base of dirs) {
      if (dir === base || dir.startsWith(`${base}/`)) {
        owned.add(item.id)
        break
      }
    }
  }
  return owned
}

/**
 * Could this conversation own anything on the shelf at all?
 *
 * Attribution reads the siblings to answer exactly one question — "could
 * another turn have written this file too?" — and that question is only ever
 * asked about a file that falls inside one of *this* thread's windows, or that
 * this thread stamps or names. A conversation that saved nothing has no such
 * file, so there is nothing to ask: reading the rest of the workspace to prove
 * it is how opening a two-line thread came to cost a second and a half.
 *
 * The evidence tested here is the same evidence `claimsFor` uses, in the same
 * order, so `true` only ever means "run the full pass" and `false` means the
 * full pass would have found nothing. It never decides an attachment.
 */
function couldOwn(windows, items, stamped, remote, evidence = new Map()) {
  if (!windows.length || !items.length) return false
  for (const item of items) {
    for (const window of windows) {
      if (stampOwner(stamped, item.id) === window.threadId) return true
      /* the turn's own words: an `artifact://`, an id, a write it ran */
      if (wroteArtifact(window, item, evidence)) return true
      if (remote) continue
      if (item.ms >= window.start && item.ms < window.end && unclaimed(stamped, window)(item)) {
        return true
      }
    }
  }
  return false
}

/*
 * The shelf, read once per burst of opens.
 *
 * Attribution runs on every read, and it needs the whole shelf and every
 * origin stamp to answer. On a working profile that is a walk of a thousand
 * files, paid again for each thread a person clicks. Nothing on it changes
 * between two opens a second apart, and every path that can change it — a turn
 * saving a file, a share, an erase — rewrites the thread or clears this cache
 * (`writeThread`, `eraseAll`), so a file a turn just saved is never missing
 * from the answer that reports it.
 */
const shelfCache = new Map()
const SHELF_MS = 2000

function shelfOf(workspace) {
  const nowMs = Date.now()
  const hit = shelfCache.get(workspace)
  if (hit && nowMs - hit.at < SHELF_MS) return hit
  const shelf = artifacts.list({ workspace }).items || []
  const stamped = artifacts.origins({ workspace }) || {}
  const entry = { at: nowMs, shelf, stamped }
  shelfCache.set(workspace, entry)
  return entry
}

function forgetShelf(workspace) {
  shelfCache.delete(workspace)
}

/**
 * The shelf's own version, as one string.
 *
 * A thread's artifacts depend on two files at once: its transcript, and the
 * shelf the attribution is matched against. The transcript has a signature of
 * its own (`mtimeMs:size`); this is the other half, so an entry is reused only
 * while both answers would be the same. It costs a join over rows that are
 * already in memory.
 */
function shelfSignature(entry) {
  const parts = []
  for (const item of entry?.shelf || []) parts.push(`${item.id}@${item.modifiedAt}`)
  return parts.join('|')
}

/*
 * `artifact://<id>` as a conversation writes it: in a message, a tool call's
 * input, or a tool result. A reference is matched by its exact path; a folder
 * reference (`artifact://design/`) names no single file and protects none, which
 * is why the trailing punctuation is the sentence's and not the file's.
 */
const ARTIFACT_REF = /artifact:\/\/([^\s)"'`<>]+)/g

function collectRefs(text, found) {
  for (const hit of String(text || '').matchAll(ARTIFACT_REF)) {
    found.add(hit[1].replace(/[.,;:]+$/, ''))
  }
}

/**
 * A file this process did not write.
 *
 * `writeThread` clears the shelf for its own writes, but a second window, the
 * sync engine or a script can revise a file while the shelf snapshot (2 s) and
 * the retention index (5 s) are still live — a thread then attaches the version
 * from before. Both are derived caches, so dropping them costs one read and
 * nothing else; a read that lands a moment later is the current shelf.
 */
function forgetWorkspaceCaches(workspace) {
  const id = String(workspace || '')
  if (!id) return
  artifactIndexCache.delete(id)
  referencedCache.delete(id)
  forgetShelf(id)
}

function attachArtifactsByTurn(thread) {
  let shelf = []
  let stamped = {}
  try {
    ;({ shelf, stamped } = shelfOf(thread.workspace))
  } catch {
    /* an unreadable shelf must not erase what the transcript already says */
    return thread
  }

  /* Rebuild rather than top up. A chip written by an older, purely time-based
     read is a guess, and keeping it would block the turn that really wrote the
     file forever. */
  for (const message of thread.messages) delete message.artifacts
  if (!shelf.length) return thread

  const remote = Boolean(thread.machine && thread.machine !== 'local')
  const available = shelf
    .map((item) => ({ ...artifactSummary(item), ms: timeOf(item.modifiedAt) }))
    .filter((item) => item.ms > 0)
    .filter((item) => !isSyncCopy(item.id))

  const mine = threadWindows(thread)
  /* one evidence cache for both passes: the answer scan is what costs */
  const evidence = new Map()
  if (!couldOwn(mine, available, stamped, remote, evidence)) return thread

  /* A remote turn reads only the window it is given — `claimsFor` returns before
     the rival test — so its siblings are never part of the answer. */
  const windows = remote ? mine : [...mine, ...otherWindows(thread)]
  const claimed = new Set()

  for (const window of windows) {
    if (window.threadId !== thread.id) continue
    const owned = claimsFor(window, available, windows, {
      remote,
      cache: evidence,
      taken: claimed,
      stamped,
    })
    const found = available.filter((item) => owned.has(item.id))
    if (!found.length) continue
    const target = window.turn || window.request
    target.artifacts = [...(target.artifacts || []), ...found.map(({ ms, ...item }) => item)]
    for (const item of found) claimed.add(item.id)
  }
  return thread
}

/**
 * Which threads have saved an artifact.
 *
 * Protection ③ is "never delete a thread that saved an artifact", and the honest
 * answer is the one the chat already shows: the chips on a turn. Attribution is
 * per thread (`claimsFor` is called with the whole window list but only ever
 * assigns the windows of the thread it is given), so running the existing pass
 * per thread produces exactly the transcript's answer — no second rule, no
 * heuristic on timestamps.
 *
 * The shelf is read once, and each file's answer is cached against its own
 * signature and the shelf's — see `threadsWithArtifacts` below. The settings card
 * asks on every keystroke while a number is being typed, and a workspace of a few
 * hundred megabytes of transcripts spent eleven seconds rebuilding an answer that
 * had not changed.
 */

function threadsWithArtifacts({ workspace, ids = null } = {}) {
  const key = String(workspace || '')
  const value = { threads: 0, files: new Map(), total: 0 }
  let record = null
  let dir = ''
  let files = []
  try {
    record = workspaces.open(key)
    dir = chatsDir(record)
    files = fs.readdirSync(dir).filter((file) => file.endsWith('.json'))
  } catch {
    artifactIndexCache.delete(key)
    return value
  }

  /* Attribution reads the shelf, so a file saved by another thread changes this
     thread's answer without touching its file: the shelf's own version is part
     of the cache's key. Anything that moves it drops the whole workspace's
     entries, which is one read, not one per thread. */
  let shelf = { shelf: [], stamped: {} }
  try {
    shelf = shelfOf(key)
  } catch {
    /* an unreadable shelf attributes nothing, and says so the same way */
  }
  const shelfSig = shelfSignature(shelf)
  let cache = artifactIndexCache.get(key)
  if (!cache || cache.shelfSig !== shelfSig) {
    cache = { shelfSig, files: new Map() }
    artifactIndexCache.set(key, cache)
  }

  /* Retention asks about the threads its delete line can reach, not about all of
     them; `ids` is that list. Nothing is asked for and nothing is parsed for
     the rest. */
  const wanted = ids
    ? new Set(ids.filter((id) => THREAD_ID.test(String(id))).map((id) => `${id}.json`))
    : null
  const user = currentUser()
  const live = new Set(files)

  for (const file of files) {
    if (wanted && !wanted.has(file)) continue
    let sig = ''
    try {
      const stat = fs.statSync(path.join(dir, file))
      sig = `${stat.mtimeMs}:${stat.size}`
    } catch {
      cache.files.delete(file)
      continue
    }
    let entry = cache.files.get(file)
    if (!entry || entry.sig !== sig) {
      /* A file that changed is read again — a landed turn, a rename, a pin — and
         a file that did not is not touched. */
      entry = null
      try {
        const thread = readThread(record, file.replace(/\.json$/, ''))
        if (thread) {
          const marked = attachArtifactsByTurn(thread)
          const found = new Set()
          for (const message of marked.messages) {
            for (const artifact of message.artifacts || []) if (artifact?.id) found.add(artifact.id)
          }
          entry = { sig, user: thread.user, id: thread.id, count: found.size }
        }
      } catch {
        /* a file mid-write is not a reason to fail the whole answer */
      }
      if (entry) cache.files.set(file, entry)
      else cache.files.delete(file)
    }
    if (!entry || !entry.count) continue
    /* threads are private: the owner filter runs on the way out, like `list` */
    if (user && entry.user !== user) continue
    value.threads += 1
    value.files.set(entry.id, entry.count)
    value.total += entry.count
  }
  /* a thread that is gone must not keep an entry alive in a cache */
  for (const file of cache.files.keys()) if (!live.has(file)) cache.files.delete(file)

  return value
}

/**
 * Which artifact ids a live conversation still names.
 *
 * Artifact retention's protection ④ ("never archive or delete a file a live chat
 * still names") is the only caller. The answer is a scan of every non-archived
 * transcript — hundreds of megabytes in a working workspace — so it is cached on
 * the question it answers: the live threads and their own stamps. A turn that
 * lands moves its thread's `updatedAt`, which is the only way the answer can
 * change; archiving or restoring a thread moves the list. `list` is already
 * cached per file, so asking twice is a stat walk and a map lookup.
 *
 * The read is the plain transcript, not `read()`: attribution is what makes a
 * read of a big thread cost tens of milliseconds, and this scan only needs the
 * words a message holds.
 */
function referencedArtifacts({ workspace, force = false } = {}) {
  const key = String(workspace || '')
  let rows = []
  try {
    rows = list({ workspace: key })
  } catch {
    return new Set()
  }
  const live = rows.filter((row) => !row.archived)
  const stamp = live.map((row) => `${row.id}:${row.updatedAt}`).join('|')
  const hit = referencedCache.get(key)
  if (!force && hit && hit.stamp === stamp) return hit.value

  const found = new Set()
  let record = null
  try {
    record = workspaces.open(key)
  } catch {
    referencedCache.set(key, { stamp, value: found })
    return found
  }
  const user = currentUser()
  for (const row of live) {
    let thread = null
    try {
      thread = readThread(record, row.id)
    } catch {
      continue
    }
    if (!thread) continue
    if (user && thread.user !== user) continue
    for (const message of thread.messages || []) {
      collectRefs(message?.text, found)
      for (const step of message?.steps || []) {
        collectRefs(step?.content, found)
        collectRefs(step?.output, found)
        if (step?.input && typeof step.input === 'object') collectRefs(JSON.stringify(step.input), found)
      }
    }
  }
  referencedCache.set(key, { stamp, value: found })
  return found
}

/* A turn can save files and still say nothing: a deadline kills the process,
   never the shelf. `promptFor` reads a conversation's *prose*, so the files
   named only by a failed row — or by no row at all — were invisible to the next
   run. That is the asymmetry a retry walked straight into: the question said
   "redesign the page", the disk held the redesign, and the fresh process
   started from nothing, re-reading and rebuilding half a day of work before it
   could reach the state it was handed.

   Name them, as absolute paths: the harness's cwd is the entity's directory or
   the person's home, never the shelf, so an id alone is not a file anyone can
   open. Rows are capped — a turn that saved forty screenshots should not
   become a wall of paths — and the count that follows keeps the cap honest. */
const SAVED_FILES_CAP = 30

function savedFiles(record, items = []) {
  const rows = []
  const seen = new Set()
  for (const item of items) {
    const id = item && typeof item.id === 'string' ? item.id : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    if (rows.length >= SAVED_FILES_CAP) continue
    let shown = `artifacts/${id}`
    try {
      shown = artifacts.absolute(record, id)
    } catch {
      /* a shelf this process cannot resolve is still worth naming by id */
    }
    rows.push(`- ${shown}`)
  }
  if (!rows.length) return ''
  const more = seen.size > rows.length ? `\n(${seen.size - rows.length} more on the shelf.)` : ''
  return [
    '',
    'Files an earlier attempt in this thread already wrote, still on disk. Read what is there before rebuilding it:',
    ...rows,
    ...(more ? [more] : []),
  ].join('\n')
}

function promptFor(messages) {
  const turns = messages.filter(
    (message) => (message.who === 'me' || message.who === 'agent') && !message.error,
  )
  const latest = turns[turns.length - 1]
  if (!latest) return { text: '', trimmed: null }
  const line = (message) =>
    `${message.who === 'me' ? 'User' : 'Assistant'}: ${message.sent || message.text}`
  if (turns.length === 1) return { text: latest.sent || latest.text, trimmed: null }

  const head = 'Continue this conversation. Answer the latest user message as the assistant.'
  const first = turns.length > 1 ? line(turns[0]) : ''
  const last = line(latest)
  /* Whole messages go, oldest first, and the first message stays: it is what the
     work is *for*. A `slice(-48_000)` on the joined string cut whichever message
     straddled the boundary — mid-sentence, sometimes mid-`@mention` — and dropped
     the original ask without a word about it. The count comes back so the turn
     can say what it cost. */
  let budget = MAX_PROMPT_CHARS - (head.length + first.length + last.length + 200)
  const middle = []
  for (let i = turns.length - 2; i >= 1; i -= 1) {
    const row = line(turns[i])
    if (row.length > budget) break
    middle.unshift(row)
    budget -= row.length + 2
  }
  const dropped = Math.max(0, turns.length - 2 - middle.length)
  const elided = dropped
    ? `(${dropped} ${dropped === 1 ? 'message was' : 'messages were'} left out here.)`
    : ''
  const text = [head, '', first, ...(elided ? [elided] : []), ...middle, last].join('\n\n')
  return { text, trimmed: dropped ? { messages: dropped } : null }
}

/** The command in the transcript is useful; the system prompt in it is not. */
function commandPreview(spec) {
  return [spec.cmd, ...spec.argv]
    .map((arg) => {
      const text = String(arg)
      if (text.length > 120 || text.includes('\n')) return '<…>'
      return /\s/.test(text) ? JSON.stringify(text) : text
    })
    .join(' ')
}

/**
 * Run one chat turn and keep the stream.
 *
 * The return value is deliberate: a failed harness still carries the steps it
 * managed to produce, so the transcript is available even when the answer is
 * not. Only an unexpected programming error rejects.
 */
async function runRemoteHarness(entity, thread, prompt, { onStart, onStep, mentions, attachments }) {
  let record
  try {
    record = workspaces.open(thread.workspace)
  } catch (error) {
    return {
      ok: false,
      error: String(error?.message || error),
      answer: '',
      steps: [],
      execution: { harness: thread.harness, status: 'error', startedAt: now() },
    }
  }
  try {
    const result = await remoteRunner.run({
      record,
      entity,
      thread,
      prompt,
      attachments,
      onStart,
      onStep,
      onChild: (child) => inFlight.set(thread.id, child),
    })
    return result
  } catch (error) {
    return {
      ok: false,
      error: String(error?.message || error),
      answer: '',
      steps: [],
      execution: {
        harness: thread.harness,
        machine: thread.machine,
        remote: true,
        status: 'error',
        startedAt: now(),
        ...(mentions?.length ? { mentions } : {}),
      },
    }
  } finally {
    inFlight.delete(thread.id)
  }
}

/**
 * The directory a turn works in.
 *
 * A thread with no base of its own used to resolve to the entity's directory, which on
 * this machine is the person's home. That is how a chat turn that could not reach a
 * connector went looking for the numbers itself — through `~/Documents`, another
 * application's cache and its token file. A connector-based app's chat turn needs no
 * directory at all: it gets an empty scratch one, so "explore" has nothing to find.
 *
 * A base directory the person set is theirs and is kept as it is.
 */
function turnDir(thread) {
  if (thread.dir) return thread.dir
  const record = workspaces.open(thread.workspace)
  const dir = path.join(record.path, '.work', String(thread.id || 'chat'))
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** What this turn may look at, said in the instructions rather than in the prompt. */
function scopeLine(thread, dir) {
  if (thread.dir) return ''
  return [
    '## This turn’s directory',
    '',
    `You are working in \`${dir}\`, an empty scratch directory.`,
    'Read files only inside it, and only when the message names a path or the work needs',
    'an attachment the person sent. This application’s data comes from connectors, which',
    'are read before the turn and handed to you: never go looking on disk — a home',
    'directory, another application’s cache, a project — for a number a connector would',
    'answer. If a read is missing, say which one is missing and stop there.',
  ].join('\n')
}

/**
 * Absolute paths a turn touched outside its own directory.
 *
 * A heuristic on purpose: it reads the arguments the harness was *given*, so it sees
 * `ls ~/…` and `cat /Users/…` but nothing that happens inside a shell it cannot parse.
 * It is not a guard — it is the receipt that lets the timeline say a figure came from a
 * file and not from a connector, which is a question nobody should have to answer by
 * reading a transcript.
 */
function pathsOutside(steps, dir) {
  const inside = path.resolve(dir || '/')
  const home = os.homedir()
  const found = new Set()
  for (const step of Array.isArray(steps) ? steps : []) {
    const input = step?.input ?? step?.args ?? ''
    const text = typeof input === 'string' ? input : JSON.stringify(input || '')
    for (const hit of String(text || '').matchAll(/(~|\/Users\/[^\s"'`;|)]+|\/home\/[^\s"'`;|)]+|\/root\/[^\s"'`;|)]+)/g)) {
      const raw = hit[0]
      const absolute = raw.startsWith('~') ? path.join(home, raw.slice(1)) : raw
      const resolved = path.resolve(absolute)
      if (resolved === inside || resolved.startsWith(`${inside}${path.sep}`)) continue
      found.add(raw)
      if (found.size >= 5) return [...found]
    }
  }
  return [...found]
}

/** What the turn was handed from connectors — the timeline's other half of the receipt. */
function connectorReceipt(mentioned) {
  return (Array.isArray(mentioned?.readSources) ? mentioned.readSources : []).map((source) => ({
    id: source.id,
    label: source.label,
    rows: source.rows || 0,
    ...(source.readAt ? { readAt: source.readAt } : {}),
    ...(source.stale ? { stale: true } : {}),
    ...(source.note ? { note: source.note } : {}),
  }))
}

async function runHarness(
  entity,
  thread,
  prompt,
  {
    onStart = () => {},
    onStep = () => {},
    mentions = [],
    attachments = [],
    mcpOnly = null,
    /* the newest question alone, for a turn that resumes the harness's own
       session — the conversation before it is already in that session */
    latest = '',
  } = {},
) {
  if (thread.machine !== 'local') {
    return runRemoteHarness(entity, thread, prompt, { onStart, onStep, mentions, attachments })
  }
  /* A team leader's turn is handed Entity's own team tools: the loopback
     listener is brought up before the harness spawns, and the entry goes
     through `materialise` so every harness gets it in its own shape. A failure
     here is the turn's error, not a silent turn without its tools.

     A teammate's turn gets the same endpoint, addressed to the team it belongs
     to and carrying its own name — which is how `send_message` knows who is
     speaking and why a member cannot write as the lead. */
  const teamRef = thread.team
    ? { threadId: thread.id, member: '' }
    : thread.memberOf
      ? { threadId: thread.memberOf.team, member: thread.memberOf.name }
      : null
  const teamExtra = teamRef
    ? {
        entity_team: await require('./mcp-server.cjs').teamEntry({
          record: workspaces.open(thread.workspace),
          threadId: teamRef.threadId,
          member: teamRef.member,
        }),
      }
    : null
  /* **The proposal door, and every thread gets it.** A harness that can write
     nothing is a harness that answers "I can't post" — which is what this app
     said for a week. So each local turn is handed the endpoint that lets it
     *propose* a draft, keyed to this thread: it can stage words, and only a
     person's click sends them. Same listener as the team tools, same bearer, and
     the thread id is what stops a card from one conversation appearing in
     another. A spawned session has no person to press the card, so it is skipped.
     A failure here is not fatal: a turn without its proposal tools still answers,
     it just cannot offer a draft. */
  let proposalExtra = null
  if (!thread.spawnedFrom) {
    try {
      proposalExtra = {
        entity_propose: await require('./mcp-server.cjs').threadEntry({
          record: workspaces.open(thread.workspace),
          threadId: thread.id,
        }),
      }
    } catch {
      proposalExtra = null
    }
  }
  return new Promise((resolve) => {
    let dir
    try {
      dir = turnDir(thread)
      if (thread.dir && !fs.existsSync(dir)) {
        throw new Error(`The base directory for this thread no longer exists: ${dir}`)
      }
    } catch (error) {
      resolve({
        ok: false,
        error: String(error?.message || error),
        answer: '',
        steps: [],
        execution: { harness: thread.harness, status: 'error', startedAt: now() },
      })
      return
    }

    const model = thread.model || (thread.harness === entity.harness ? entity.model : '')
    /* The workspace record carries the context that applies to every entity in
       it. A chat turn is the same agent with the same file, so it must be told
       the same things a run is — including how to reach the `entity` CLI. */
    let record = null
    try {
      record = workspaces.open(thread.workspace)
    } catch {
      record = null
    }
    let spec
    /* The deadline, read **once**: the number the timer is armed with is the
       number the stop sentence quotes, even if the file moves while the turn
       runs. Same rule as the store's — a change lands on the next message. */
    const turnLimit = turnLimitMs()
    /* Declared out here because the execution record — built after the spawn —
       says whether this turn continued a session or started one. */
    let session = null
    let resumed = false
    let promptFile = ''
    /* The workspace's MCP pool — all of it, for every turn. Read from disk on
       every turn, so an edit in $EDITOR lands on the next message and a shared
       server is never a copy of a secret. `only` is an attachment the person
       named in this prompt, not a restriction the entity carries. */
    let mcp = { servers: [], files: [], argv: [], env: {}, notes: [], cleanup() {} }
    try {
      /* A harness this machine turned off is not spawned, and the reason comes
         back as the turn's error instead of a silent fallback. */
      harnesses.assertEnabled(thread.harness)
      mcp = mcpRuntime.materialise({
        record,
        harness: thread.harness,
        only: mcpOnly || null,
        ...(teamExtra || proposalExtra
          ? { extra: { ...(teamExtra || {}), ...(proposalExtra || {}) } }
          : {}),
      })
      let projectPayload = null
      if (thread.project) {
        const turn = projectStore.turnContext({ workspace: thread.workspace, slug: thread.project, machine: thread.machine })
        projectPayload = {
          name: turn.project.name,
          instructions: turn.instructions,
          context: projectStore.contextBlock(turn),
          memory: memoryStore.projectBlock(record, turn.project.slug),
        }
      }
      const instructions = platform.compose({
        record,
        entity,
        project: projectPayload,
        extra: [
          artifacts.brief(thread.workspace),
          scopeLine(thread, dir),
          /* the leader's roster, cap and four rules: a team turn is a different
             shape of turn, so the brief is not something it can infer */
          teamExtra && thread.team
            ? teamStore.brief(thread.team, {
                threadId: thread.id,
                planPath: teamStore.planFile(record, thread.id),
                verdictPath: teamStore.verdictFile(record, thread.id),
                /* no plan = the planning turn; an approved one = the run */
                plan: teamStore.readPlan(record, thread.id),
                verdict: teamStore.readVerdict(record, thread.id),
                tasks: teamStore.readTasks(record, thread.id),
                state: teamStore.readState(record, thread.id),
                boardPath: teamStore.tasksFile(record, thread.id),
              })
            : '',
          /* a teammate's half: its own tasks, the mailbox and the rules of a
             headless turn in somebody else's team */
          teamExtra && thread.memberOf
            ? teamStore.memberBrief(
                teamStore.readTeam(record, thread.memberOf.team),
                thread.memberOf.name,
                {
                  threadId: thread.memberOf.team,
                  board: teamStore.readTasks(record, thread.memberOf.team),
                },
              )
            : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
        /* The turn is stopped by `deadlineTimer` below. Telling the harness how
           long it has is the only thing that changes its shape: a bounded turn
           must land the deliverable before it refines it. */
        budget: platform.turnBudget(turnLimit / 60_000),
        /* The entity's memory, read on every turn so a fact written mid-thread is
           in the next message — and left out entirely when the person turned it
           off for this entity. `memory-store.block` owns both rules, and never
           throws: memory is notes, and a turn without them still works. */
        memory: thread.project ? '' : memoryStore.block(record, entity),
      })
      const attachmentText = attachmentsBlock(attachments)
      const runPrompt = attachmentText ? `${prompt.trim()}\n\n${attachmentText}` : prompt
      /* A session to resume, or null when this harness has none. The prompt and
         the brief both depend on it: a resumed session already holds the
         conversation and the system prompt it was started with. */
      session = sessionPlan(record, thread, instructions)
      resumed = Boolean(session?.exists)
      const resumedPrompt = latest || prompt
      const sessionPrompt = attachmentText
        ? `${String(resumedPrompt).trim()}\n\n${attachmentText}`
        : resumedPrompt
      const brief = resumed && !session.briefChanged ? '' : instructions
      spec = chatInvocation(
        thread.harness,
        brief,
        resumed ? sessionPrompt : runPrompt,
        model,
        mcp,
        {
          session: session?.arg,
          /* A team turn is headless and its whole job is a file, so it runs with
             the harness's own auto-accept. A person's chat keeps its
             permissions exactly as they were. */
          teamTurn: Boolean(thread.team || thread.memberOf),
        },
      )
      spec.cmd = harnesses.binary(thread.harness) || spec.cmd
      /* Windows cannot carry a >32K command line, and a large entity brief rides
         on `--append-system-prompt`. pi accepts a path there (see
         `externaliseBrief`); a new session is the common case that sends it. */
      promptFile = externaliseBrief(spec, {
        harness: thread.harness,
        dir: record ? path.join(record.path, 'runs') : os.tmpdir(),
      })
      /* Written before the child starts: what this session was told, so the next
         turn can tell whether the brief moved. A session the child fails to
         create is not resumed next time (the lookup is by file), so an early note
         cannot outlive a session that never existed. */
      if (session?.briefChanged) writeSessionState(session.dir, { brief: session.hash, at: now() })
    } catch (error) {
      mcp.cleanup?.()
      resolve({
        ok: false,
        error: String(error?.message || error),
        answer: '',
        steps: [],
        execution: { harness: thread.harness, status: 'error', startedAt: now() },
      })
      return
    }

    const startedMs = Date.now()
    const startedAt = now()
    /* Known before the first token, not after the last: the window is what the
       live trace says when the harness falls silent to summarize itself, and
       naming it then is the whole point. */
    const chosenModel = String(model || '')
    const window = harnesses.contextWindow(thread.harness, chosenModel)
    const execution = {
      harness: thread.harness,
      model: chosenModel,
      command: commandPreview(spec),
      cwd: dir,
      startedAt,
      status: 'running',
      ...(session ? { session: resumed ? 'resumed' : 'new' } : {}),
      ...(window ? { context: { model: chosenModel, window } } : {}),
      /* what actually reached the harness, and what did not and why */
      ...(mcp.servers.length ? { mcp: mcp.servers } : {}),
      ...(mcp.notes.length ? { mcpNote: mcp.notes.join(' · ') } : {}),
      ...(mentions.length ? { mentions } : {}),
    }
    onStart(execution)

    let child
    try {
      /* Same contract as a run: tracked, and its whole tree is ours to stop. */
      child = spawnTracked(spec.cmd, spec.argv, {
        cwd: dir,
        env: { ...process.env, ...platform.env({ record, entity }), ...mcp.env },
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        kind: 'chat',
        label: `${entity.name} · ${thread.harness}`,
      })
    } catch (error) {
      mcp.cleanup?.()
      try {
        if (promptFile) fs.rmSync(promptFile, { force: true })
      } catch {
        /* a temp brief is disposable */
      }
      resolve({
        ok: false,
        error: String(error?.message || error),
        answer: '',
        steps: [],
        execution: { ...execution, status: 'error', endedAt: now(), ms: Date.now() - startedMs },
      })
      return
    }

    const timing = { firstStepAt: '', firstTextAt: '' }
    const parser = createParser(thread.harness, {
      onStep: (event) => {
        const at = now()
        if (!timing.firstStepAt) timing.firstStepAt = at
        if (!timing.firstTextAt && event.step?.type === 'text' && (event.step.content || event.delta)) timing.firstTextAt = at
        onStep(event)
      },
    })
    let out = ''
    let err = ''
    let settled = false
    inFlight.set(thread.id, child)

    let idleTimer = null
    let deadlineTimer = null
    let timedOut = false
    /* which budget was in force when the silence clock fired — the sentence the
       person reads has to quote the number that actually stopped the turn */
    let idledFor = 0
    let overdue = false
    /* Two budgets, and which one applies depends on what the harness is doing.
       A model with nothing to show yet looks exactly like a wedged process; a
       tool call it started is a job with its own runtime and prints nothing
       between `tool_execution_start` and `tool_execution_end`, which is how a
       15-minute `npm test` got the turn killed mid-suite. Read **once, at
       spawn**: the timers are re-armed on every chunk of stdout, and a file read
       there would be a cost paid a thousand times a turn. */
    const silence = turnTimeout.silence()
    const budgetMs = () => (parser.pendingTool() ? silence.toolIdleMs : silence.idleMs)
    let silentFrom = Date.now()
    /* Re-read the budget when it fires rather than only when it was armed: a
       harness that was thinking may have started a tool inside the same chunk
       that reset the clock, and the tool's budget is the one that applies to the
       wait it is now inside. */
    const checkSilence = () => {
      const budget = budgetMs()
      const silent = Date.now() - silentFrom
      if (silent < budget) {
        idleTimer = setTimeout(checkSilence, budget - silent)
        if (typeof idleTimer.unref === 'function') idleTimer.unref()
        return
      }
      timedOut = true
      idledFor = budget
      stopProcess(child)
    }
    const armIdle = () => {
      clearTimeout(idleTimer)
      silentFrom = Date.now()
      idleTimer = setTimeout(checkSilence, budgetMs())
      if (typeof idleTimer.unref === 'function') idleTimer.unref()
    }
    /* Armed once, at spawn: progress does not extend it. `armIdle` is reset by
       every byte, so a harness that keeps talking can run forever — which is
       what happened. */
    deadlineTimer = setTimeout(() => {
      overdue = true
      stopProcess(child)
    }, turnLimit)
    if (typeof deadlineTimer.unref === 'function') deadlineTimer.unref()

    const finish = (code, error) => {
      if (settled) return
      settled = true
      clearTimeout(idleTimer)
      clearTimeout(deadlineTimer)
      /* the config file is a secret; it outlives the process only if this line
         is skipped, which is why it is here and not in a finally */
      mcp.cleanup?.()
      try {
        if (promptFile) fs.rmSync(promptFile, { force: true })
      } catch {
        /* a temp brief is disposable */
      }
      if (inFlight.get(thread.id) === child) inFlight.delete(thread.id)
      const canceled = canceling.delete(thread.id)
      const parsed = parser.finish()
      const endedAt = now()
      /* A clock that stopped the turn knows what the harness was doing, and says
         it. "No output for 15 minutes" is arithmetic, not evidence: it sent a
         person looking for a wedged harness when the truth was a `npm test` that
         never returned. The note comes from the same steps the trace shows. When
         both clocks have fired the deadline is the honest one — saying "no
         output" about a harness that was talking the whole time is the wrong
         bug to send someone looking for. */
      const stoppedByClock = overdue || timedOut
      const stoppedText = !stoppedByClock
        ? ''
        : `${
            overdue
              ? `The turn ran past its ${Math.round(turnLimit / 60_000)}-minute limit and was stopped.`
              : `The harness produced no output for ${minutesText(idledFor)}.`
          }${stoppedNote(parsed.steps)}`
      const failed = canceled
        ? ''
        : stoppedText || (error ? String(error?.message || error) : parsed.error)
      const exitFailure =
        !canceled && !failed && typeof code === 'number' && code !== 0
          ? friendlyError(err || parsed.answer || out, spec.cmd)
          : ''
      const firstStepMs = timing.firstStepAt
        ? Math.max(0, Date.parse(timing.firstStepAt) - startedMs)
        : null
      const firstTextMs = timing.firstTextAt
        ? Math.max(0, Date.parse(timing.firstTextAt) - startedMs)
        : null
      /* A turn that failed while resuming leaves the harness's own context in a
         state nobody chose — half a tool call, or a plan the model will not
         revisit. Dropping it makes the next attempt replay from the transcript,
         which is the version of this thread the app can vouch for. A turn the
         person stopped is not that case: its context is the work they saw. */
      if (session && !canceled && (failed || exitFailure)) clearSession(record, thread.id)
      /* What staying inside the window cost this turn, and the window that set
         the cost. A turn that summarized itself thirteen times was not slow for
         any reason the transcript could show; now it says so where the person
         reads the answer, beside the clock. */
      resolve({
        ok: !canceled && !failed && !exitFailure,
        canceled,
        answer: parsed.answer,
        error: failed || exitFailure,
        steps: parsed.steps,
        execution: {
          ...execution,
          model: parsed.model || execution.model,
          ...(parsed.usage ? { usage: parsed.usage } : {}),
          ...(Number.isFinite(parsed.costUsd) ? { costUsd: parsed.costUsd } : {}),
          /* only when the harness reported one, so an ordinary turn stays as
             small as it was */
          ...(parsed.compactions ? { compactions: parsed.compactions } : {}),
          ...(parsed.stepsDropped ? { stepsDropped: parsed.stepsDropped } : {}),
          ...(window ? { context: { model: chosenModel, window } } : {}),
          ...(timing.firstStepAt
            ? { firstStepAt: timing.firstStepAt, ttfbMs: firstStepMs }
            : {}),
          ...(timing.firstTextAt
            ? { firstTextAt: timing.firstTextAt, firstTextMs }
            : {}),
          endedAt,
          ms: Date.now() - startedMs,
          exitCode: typeof code === 'number' ? code : null,
          status: canceled ? 'canceled' : failed || exitFailure ? 'error' : 'ok',
        },
      })
    }

    armIdle()

    child.on('error', (error) => {
      finish(
        null,
        new Error(
          error?.code === 'ENOENT'
            ? `${spec.cmd} is not installed on this machine, or not on PATH.`
            : String(error?.message || error),
        ),
      )
    })
    child.stdout?.on('data', (chunk) => {
      const text = String(chunk)
      out += text
      if (out.length > MAX_OUTPUT_CHARS) out = out.slice(-MAX_OUTPUT_CHARS)
      parser.push(text)
      armIdle()
    })
    child.stderr?.on('data', (chunk) => {
      err += String(chunk)
      if (err.length > MAX_OUTPUT_CHARS) err = err.slice(-MAX_OUTPUT_CHARS)
      armIdle()
    })
    child.on('close', (code) => finish(typeof code === 'number' ? code : null, null))

    child.stdin?.on('error', () => {
      /* a harness that exits before reading stdin is reported by `close` */
    })
    try {
      child.stdin?.write(spec.stdin)
      child.stdin?.end()
    } catch (error) {
      finish(null, error)
    }
  })
}


function resolveAttachments(record, list, baseDir = '') {
  const out = []
  const seen = new Set()
  const pool = workspaces.mcp(record.id)
  let tempDir = ''
  let tempIndex = 0
  const materialise = (name, data) => {
    const buffer = Buffer.from(String(data || ''), 'base64')
    if (!buffer.length) throw new Error('An attached file is empty.')
    if (buffer.length > 25 * 1024 * 1024) throw new Error('An attached file is over 25 MB.')
    if (!tempDir) {
      tempDir = fs.mkdtempSync(path.join(record.path, 'runs', '.attach-'))
      fs.chmodSync(tempDir, 0o700)
    }
    const safe = String(name || 'file')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || `file-${tempIndex}`
    const target = path.join(tempDir, `${tempIndex++}-${safe}`)
    fs.writeFileSync(target, buffer, { mode: 0o600 })
    return target
  }
  for (const entry of Array.isArray(list) ? list : []) {
    if (!entry || !entry.kind) continue
    if (entry.kind === 'mcp') {
      const name = String(entry.value || entry.name || '').trim()
      if (!name) continue
      if (!pool.servers?.[name]) {
        throw new Error(`@mcp:${name} is not an enabled server in this workspace's MCP pool.`)
      }
      const key = `mcp:${name}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ kind: 'mcp', name })
      continue
    }
    if (entry.kind === 'connector') {
      const id = String(entry.value || entry.name || '').trim()
      if (!id) continue
      /* Context only: the connector must be installed here, and what travels is
         its definition and status — never a credential. */
      if (!connectorStore.isInstalled({ workspace: record.id, id })) {
        throw new Error(`@connector:${id} is not installed in this workspace.`)
      }
      const row = connectorStore.list({ workspace: record.id }).rows.find((item) => item.id === id)
      const key = `connector:${id}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({
        kind: 'connector',
        id,
        label: row?.label || id,
        connectorKind: row?.kind || '',
        binding: row?.binding || '',
        work: row?.work || null,
      })
      continue
    }
    /* A picked connector object — a Gmail thread, a Drive file, a video, a post.
       Its `value` is the provider's own id, so what travels to the turn is the
       identity, not a search phrase. Nothing is fetched here: the turn's mention
       resolver does the one direct read, which is where the credential lives. */
    if (['gmail', 'drive', 'youtube', 'youtube-studio', 'x'].includes(entry.kind)) {
      const id = String(entry.value || '').trim()
      if (!id) continue
      const key = `${entry.kind}:${id}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({
        kind: entry.kind,
        id,
        name: String(entry.name || id).slice(0, 200),
        detail: String(entry.detail || '').slice(0, 400),
        url: String(entry.url || '').slice(0, 500),
        account: String(entry.account || '').slice(0, 200),
      })
      continue
    }
    if (entry.kind !== 'file') continue
    let file = ''
    if (entry.data) {
      file = materialise(entry.name, entry.data)
    } else {
      const raw = String(entry.value || entry.path || '').trim()
      if (!raw) continue
      const absolute = expandHome(raw)
      const candidates = path.isAbsolute(absolute)
        ? [absolute]
        : [
            ...(baseDir ? [path.resolve(baseDir, absolute)] : []),
            path.resolve(record.path, absolute),
            path.resolve(process.cwd(), absolute),
          ]
      file = candidates.find((candidate) => {
        try {
          return fs.statSync(candidate).isFile()
        } catch {
          return false
        }
      })
      if (!file) throw new Error(`Attached file does not exist: ${raw}`)
      const stat = fs.statSync(file)
      if (stat.size > 25 * 1024 * 1024) throw new Error(`Attached file is over 25 MB: ${raw}`)
    }
    const key = `file:${file}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ kind: 'file', path: file, name: entry.name || path.basename(file) })
  }
  return { attachments: out, tempDir }
}

function attachmentsBlock(attachments) {
  const files = (attachments || []).filter((entry) => entry.kind === 'file' && entry.path)
  const connectors = (attachments || []).filter((entry) => entry.kind === 'connector')
  const lines = []
  if (files.length) {
    lines.push('Attached files (available on this machine):', ...files.map((entry) => `- ${entry.path}`))
  }
  if (connectors.length) {
    /* A connector is not a tool list — it is a fact the entity may use. Saying so
       is what keeps "attached" from reading as "Entity will call this for you". */
    lines.push(
      '',
      'Attached connectors (context only — use your own tools to reach them):',
      ...connectors.map((entry) => {
        const bits = [entry.connectorKind, entry.binding].filter(Boolean).join(' · ')
        return `- ${entry.label}${bits ? ` (${bits})` : ''}${entry.work?.resolves ? ` — ${entry.work.resolves}` : ''}`
      }),
    )
  }
  /* The account-bearing four. The mention is what resolves them, so this block
     only has to say *which* object each chip names and where it lives — the turn
     can then cite or open it, and a person reading the transcript can check the
     same link. */
  const picked = (attachments || []).filter((entry) =>
    ['gmail', 'drive', 'youtube', 'youtube-studio', 'x'].includes(entry.kind),
  )
  if (picked.length) {
    lines.push(
      '',
      'Attached connector objects (named by id — one direct read, not a search):',
      ...picked.map((entry) => {
        const mention = `@${entry.kind}:${entry.account ? `${String(entry.account).split('@')[0]}:` : 'all:'}id:${entry.id}`
        const bits = [entry.detail].filter(Boolean).join(' · ')
        return `- ${entry.name}${bits ? ` (${bits})` : ''} — ${mention}${entry.url ? ` · ${entry.url}` : ''}`
      }),
    )
  }
  return lines.join('\n')
}

/* `intent` is a test seam: `undefined` (production) builds the real classifier
   from the thread's own harness, and `null` says "this turn has none", which is
   what a fixture whose stand-in is a shell script has to pass — asking it to
   classify would run the same sleep that the test is about. */
async function send({
  workspace,
  id,
  text,
  emit = () => {},
  retry = false,
  /* `false` means the question is already the thread's last `me` row — a thread
     created with its first message, or a turn that was started for one. The row
     is filled in, never pushed again: one question, one line. */
  append = true,
  attachments = [],
  attachmentsEnabled = false,
  intent,
  /* `true` when the text was composed by this app rather than typed into the
     composer: a teammate's turn, built from the board and the handoff. Its words
     can *quote* an `@` line (`Resolved mentions — the @tokens are references to
     them`) or open with a `/` that was never syntax, and reading them as the
     person's is how a dispatch died in 23 ms with "@tokens is not an entity in
     this workspace" before its harness existed. So neither rewrite runs. */
  composed = false,
}) {
  const record = workspaces.open(workspace)
  const thread = readThread(record, id)
  if (!thread || !canAccess(thread)) throw new Error('That thread no longer exists.')
  if (thread.project) {
    const project = projectStore.exists({ workspace, slug: thread.project })
    if (!project) throw new Error('That project no longer exists.')
    if (project.status === 'paused') throw new Error(`${project.name} is paused — resume it before sending another message.`)
    if (project.status === 'archived') throw new Error(`${project.name} is archived — restore it before sending another message.`)
  }
  /* Two turns on one file, and the second one used to win silently: it took the
     same `sending` key and both harnesses wrote the transcript. A send that
     arrives while a turn is running is refused **here** — before the archive is
     un-set, before a mention resolves, and before its question reaches the disk —
     so the words can go back into the composer instead of vanishing under a turn
     nobody was told about. The window's own guard covers the common case; this is
     the one that holds across a reload, a retry and a second window. */
  if (sending.has(thread.id)) {
    throw new Error('This thread is already answering. Stop the turn before sending another message.')
  }
  /* Answering brings a thread back into the working list. The archive is a quiet
     place, not a lock: an archived thread is unreachable from the rail's working
     list but a deep link still opens it, and replying there must not leave a live
     conversation in the archive where retention is counting days toward deleting
     it.
     
     Written **here**, before the turn's metadata baseline, so the saves that
     follow compare against a file that already agrees: a later `saveTurn` would
     otherwise read the still-archived file, decide another window must have done
     it, and adopt the archive straight back. */
  if (thread.archived) {
    delete thread.archived
    delete thread.archivedAt
    writeThread(record, thread)
  }
  /* What the person's metadata looked like before this turn touched anything. */
  const baseline = metadataOf(thread)

  const retryTurn = Boolean(retry)
  let turnMentions = []
  /* The plan the window is holding, kept here so the settled row can still say
     what never ran after the turn is written to disk. */
  let turnPlan = null
  const message = String(text || '').trim()
  if (!retryTurn && !message) throw new Error('Write a message first.')
  /* The resolved mention and the rewritten prompt, read by the Stop path below
     as well as by the writes at the end of resolution — so they are declared
     here, not inside the try. */
  let appliedText = ''
  let mentioned = null
  let applied = { text: message }
  /* The question's own row, written to disk before anything slow starts and
     filled in once the mention resolves — see the comment where it lands. */
  let pendingRow = null
  /* The failure a retry replaces. Popped before the prompt is built, so its
     files would otherwise leave the conversation with it — see `savedFiles`. */
  let failedRow = null

  const entity = checkEntity(workspace, thread.entity)
  const enabled =
    typeof attachmentsEnabled === 'boolean' ? attachmentsEnabled : Boolean(thread.attachmentsEnabled)
  const typed = enabled ? attachmentRef.extract(message) : { text: message, attachments: [] }
  const resolved = enabled
    ? resolveAttachments(
        record,
        [...typed.attachments, ...(Array.isArray(attachments) ? attachments : [])],
        thread.dir || '',
      )
    : { attachments: [], tempDir: '' }
  const resolvedAttachments = resolved.attachments
  const turnText = typed.text || (resolvedAttachments.length ? 'Use the attached resources.' : '')
  if (thread.machine !== 'local' && resolvedAttachments.some((entry) => entry.kind === 'mcp')) {
    throw new Error('MCP attachments are not available on a remote host yet.')
  }
  thread.attachmentsEnabled = enabled

  /* The turn's own id and its one emitter, created before any mention resolves:
     a fan-out runs for minutes, and the live surface has to know which turn it
     belongs to while it runs, not after it lands. */
  const messageId = `m_${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const emitTurn = (phase, data) => {
    try {
      emit({
        kind: 'chat.turn',
        workspace: record.id,
        threadId: thread.id,
        entity: thread.entity,
        title: thread.title || '',
        messageId,
        phase,
        data,
      })
    } catch {
      /* the window may have closed; the thread file is the record */
    }
  }

  /* The question is written by whichever path ends the turn, so a stopped
     fan-out keeps its question instead of leaving only "Stopped by you." */
  const userRow = (skillApplied, resolved) => ({
    who: 'me',
    id: `m_${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    text: message,
    at: now(),
    /* A local skill returns `ref`; a remote skill returns `skill` after it
       has been installed on the host. Both mean the prompt was rewritten. */
    ...(skillApplied?.ref || skillApplied?.skill || resolved?.mentions?.length
      ? { sent: resolved?.text || message }
      : {}),
    ...(resolved?.mentions?.length ? { mentions: transcriptMentions(resolved.mentions) } : {}),
    ...(resolvedAttachments.length ? { attachments: resolvedAttachments } : {}),
    ...(skillApplied?.skill ? { skill: skillApplied.skill } : {}),
  })
  /* A row already on disk (the one written before the mention resolved) is
     filled in, never appended to: one question, one line. A retry has no such
     row, so it still pushes its own. */
  const writeUserRow = (skillApplied, resolved) => {
    const next = userRow(skillApplied, resolved)
    const at = pendingRow ? thread.messages.indexOf(pendingRow) : -1
    if (at >= 0) {
      thread.messages[at] = next
      return next
    }
    thread.messages.push(next)
    return next
  }

  if (retryTurn) {
    const last = thread.messages[thread.messages.length - 1]
    if (!last || last.who !== 'sys' || !last.error) {
      throw new Error('Only a failed turn can be retried.')
    }
    if (!thread.messages.some((entry) => entry.who === 'me')) {
      throw new Error('There is no question to retry.')
    }
    /* The failed row is replaced by the new answer. Keeping it would make the
       transcript claim two answers to one question. Its **files** are not
       replaced — they stay on the shelf — so the row is kept in hand for
       `savedFiles` below rather than dropped. */
    failedRow = thread.messages.pop()
  } else {
    if (!thread.title && thread.titleSource !== 'user') {
      thread.title = titleOf({ messages: [{ who: 'me', text: message }] })
      thread.titleSource = 'auto'
    }
    /* The question lands on disk **before** anything that can take minutes,
       because the thread file is the transcript and the person may come back
       before the answer does.

       Resolving an `@…` mention runs every delegated harness to completion
       inside this call — a fan-out is minutes of work with nothing to show for
       it. Writing the row afterwards left the thread empty on disk for the whole
       of that: a reload, a second window, or the next boot (a child can outlive
       the app) read a conversation with no question in it, `working: false`, and
       no way to stop the run that was still going. The turn was invisible for
       the longest phase it has.

       `sending` is set here for the same reason: it is what the rail paints as
       live and what `chat.cancel` keys on, so a Stop during mention resolution
       reaches the delegated children instead of answering "not running".

       `mentions`, `sent` and `attachments` are filled in by the write at the end
       of resolution; the words themselves never move. A retry has no row of its
       own — its question is already in the transcript — so it skips this. */
    const appended = append !== false
    pendingRow = appended ? userRow() : thread.messages[thread.messages.length - 1] || null
    if (appended) {
      thread.messages.push(pendingRow)
      thread.updatedAt = pendingRow.at
      saveTurn(record, thread, baseline)
    }
    sending.set(thread.id, true)
    /* A refusal and a typo are the two cases the transcript must not keep: the
       message was never sent, and a question with no answer under it is a lie
       the next reader has to guess at. Now that the row is written first, both
       have to take it back — and the derived title with it. */
    const abandonQuestion = () => {
      if (!pendingRow) return
      /* A question this call did not write is the person's, and it stays: a
         refused `/skill` must not delete the sentence they typed. */
      if (appended) {
        const at = thread.messages.indexOf(pendingRow)
        if (at >= 0) thread.messages.splice(at, 1)
        if (thread.titleSource === 'auto') {
          thread.title = baseline.title
          thread.titleSource = baseline.titleSource
        }
      }
      pendingRow = null
      thread.updatedAt = now()
      saveTurn(record, thread, baseline)
      sending.delete(thread.id)
      /* a Stop that arrived while the message was still being read must not
         outlive the turn it was meant for */
      canceling.delete(thread.id)
    }
    try {
      if (composed) {
        /* The words are the app's: nothing in them is a `/skill` or an `@mention`,
           and no sentence is a connector question. Stored exactly as written, so
           a prompt that quotes a resolved mention stays readable instead of being
           resolved a second time. */
        appliedText = turnText
        mentioned = { text: turnText, mentions: [], reads: '', readSources: [] }
      } else {
        /* `/workspace:<skill>`, `/<harness>:<skill>` or a bare `/<skill>` becomes
           `use this skill <path>` — resolved on the machine this thread is pinned to,
           before anything is written, so a typo leaves no half-turn in the
           transcript */
        applied =
          thread.machine === 'local'
            ? skillRef.rewrite(record, turnText, { machine: thread.machine, dir: thread.dir || '' })
            : await remoteRunner.rewriteSkill(record, turnText, {
                machine: thread.machine,
                harness: thread.harness,
              })
        /* `@…` mentions resolve after the skill reference, so the block lands above
           the prompt and the `/skill` rewrite keeps its anchor at the start */
        appliedText = applied.text
        mentioned = await mentionRef.rewrite(record, applied.text, {
          entity,
          machine: thread.machine,
          localOnly: thread.machine !== 'local',
          threadId: thread.id,
          /* What the message is *for*, when a pattern cannot say. One classifier
             call, the same harness that is about to answer the turn, decides
             between "several parallel runs" and "answer directly"; the plan it
             names goes through the ordinary fan-out path, so the rows, the cap and
             the hold below stay the ones this file already has. A message that
             **delegates** is always classified — the grammar can split a job off a
             mention but never read it, and one instruction per run only comes from
             a plan. A message that delegates nothing (a read, ordinary chat) never
             reaches the model, and a spawned session is headless — it asks nobody.
             Local only: a remote thread's harness is not here to ask, and its
             message is forwarded untouched rather than guessed at. */
          intent:
            thread.machine === 'local' && !thread.spawnedFrom
              ? intent === undefined
                ? intentRef.reader({
                    harness: thread.harness,
                    model: thread.model,
                    entities: entities.list(record.id).map((item) => item.name),
                  })
                : intent
              : null,
          /* `@thread:` reads through the store's own list/read, so `canAccess` and
             the entity filter are the whole privacy story — mention-ref never opens
             a chat file itself. */
          deps: {
            threads: {
              list: () => list({ workspace: record.id }),
              read: (id) => {
                const found = read({ workspace: record.id, id })
                /* the auto title is derived, not stored; a digest is useless without
                   it, so it is filled in here as the history list already does */
                return found && !found.title ? { ...found, title: titleOf(found) } : found
              },
            },
          },
          /* rows as they are queued, start and settle — the window paints the
             delegation cards from these, so seven runs never look like a hang */
          onProgress: (data) => emitTurn('delegating', data),
          /* The gate, and only for a person's own turn: a spawned session belongs to
             a run that is headless and told not to ask, so it inherits the answer it
             was given and starts immediately — a hold there is a hang. */
          hold: thread.spawnedFrom
            ? null
            : (plan) => {
                turnPlan = plan
                return openHold(thread.id, plan, (data) => emitTurn('hold', data))
              },
          onChild: (child) => {
            const held = mentionChildren.get(thread.id) || new Set()
            held.add(child)
            mentionChildren.set(thread.id, held)
          },
          stopped: () => canceling.has(thread.id),
        })
      }
    } catch (error) {
      /* A plan nobody ran still ends the turn, in the transcript: the question,
         the settled block, and the app's own Retry — the same grammar a stopped
         turn uses. Every other mention error keeps its behaviour (a refusal is a
         toast and nothing written), which now means taking back the question row
         that was written before the mention resolved. */
      if (!error?.hold) {
        abandonQuestion()
        throw error
      }
      const at = now()
      /* The question is already on disk; only its resolution is filled in — the
         rewritten prompt (`/skill`, attachments) is what was about to be sent. */
      writeUserRow(appliedText && appliedText !== message ? { ref: appliedText } : {}, {
        mentions: [],
        text: appliedText || message,
      })
      const settled = {
        who: 'sys',
        id: messageId,
        text: String(error.message),
        at,
        error: true,
        ...(turnPlan ? { hold: { settled: error.hold, rows: turnPlan.rows } } : {}),
      }
      thread.messages.push(settled)
      thread.updatedAt = at
      saveTurn(record, thread, baseline)
      sending.delete(thread.id)
      canceling.delete(thread.id)
      emitTurn('done', { message: settled })
      return readThread(record, thread.id)
    }
    mentionChildren.delete(thread.id)
    turnMentions = mentioned.mentions
    /* Stopped while the runs were going: the turn ends here, with the same row
       a stopped harness leaves, and no sessions for runs that never finished.
       Nothing is sent to the parent. */
    if (canceling.delete(thread.id)) {
      const at = now()
      /* Keep the runs that finished before the stop — their answers are real
         work. A killed harness is not a failure to report: "Stopped by you." is
         the whole story, and a red card would blame the agent for the clock. */
      writeUserRow(applied, {
        ...mentioned,
        mentions: mentioned.mentions.filter((mention) => mention.status === 'ok'),
      })
      const stopped = { who: 'sys', id: messageId, text: 'Stopped by you.', at }
      thread.messages.push(stopped)
      thread.updatedAt = at
      saveTurn(record, thread, baseline)
      sending.delete(thread.id)
      emitTurn('done', { message: stopped })
      return readThread(record, thread.id)
    }
    /* A message that asked for nothing but the reads is already answered, and
       the answer is the rows themselves. Running the entity on it hands a
       harness a question nobody asked — a mention-only Studio summary became a
       YouTrack search for "a board issue about this video", which is an
       expensive way to ignore the numbers it was given. So the turn settles
       here, in the app: no harness, no model, no MCP tool call.

       A follow-up with words in it is an ordinary turn again, and it can read
       the numbers: they are in this turn's `sent`. An attachment is a turn too,
       because a file or an MCP server the person attached is something only a
       harness reads. */
    if (mentioned.readsOnly && !resolvedAttachments.length) {
      const at = now()
      writeUserRow(applied, mentioned)
      const answered = {
        who: 'agent',
        id: messageId,
        text: mentioned.answer,
        at,
        /* Not a harness: the transcript says a read answered, so nothing claims
           a model ran, and the composer's turn timer has a real number. */
        execution: {
          harness: 'mention',
          model: '',
          status: 'ok',
          startedAt: pendingRow?.at || at,
          endedAt: at,
          ms: Math.max(0, Date.parse(at) - Date.parse(pendingRow?.at || at)),
          mentions: transcriptMentions(mentioned.mentions),
        },
      }
      thread.messages.push(answered)
      thread.updatedAt = at
      saveTurn(record, thread, baseline)
      sending.delete(thread.id)
      emitTurn('done', { message: answered })
      return attachArtifactsByTurn(thread)
    }
    /* One session per delegated entity mention. A session that cannot be written
       must not fail the turn that already ran, so each is its own try. */
    for (const mention of turnMentions) {
      try {
        const session = spawnMentionSession(record, thread, mention)
        if (session) mention.threadId = session.id
      } catch {
        /* the answer is still in the transcript above the reply */
      }
    }
    writeUserRow(applied, mentioned)
  }
  thread.updatedAt = now()
  saveTurn(record, thread, baseline)

  const baseExecution = {
    harness: thread.harness,
    model: thread.model || (thread.harness === entity.harness ? entity.model : ''),
    startedAt: now(),
    status: 'running',
  }
  /* Token-level streams can emit thousands of updates. Store every step, but
     paint the live trace at human speed. Text and thinking updates travel as
     deltas; the renderer merges them, so an answer does not resend its whole
     accumulated body on every tick. */
  let stepEmittedAt = 0
  let pendingStep = null
  let stepTimer = null
  const publicStep = (event) => {
    if (!event.delta) return event
    const { content: _content, ...step } = event.step || {}
    return { action: event.action, step, delta: event.delta }
  }
  const emitStep = (event) => {
    emitTurn('step', publicStep(event))
    stepEmittedAt = Date.now()
  }
  const flushStep = () => {
    if (stepTimer) {
      clearTimeout(stepTimer)
      stepTimer = null
    }
    if (pendingStep) {
      emitStep(pendingStep)
      pendingStep = null
    }
  }
  /* Assigned once the turn is real (below); the parser's step objects are
     recorded here because this is the one place that sees every one of them. */
  let checkpoint = null
  const onStep = (event) => {
    checkpoint?.step(event)
    const at = Date.now()
    if (event.action === 'add' || at - stepEmittedAt >= 80) {
      flushStep()
      emitStep(event)
      return
    }
    if (
      pendingStep &&
      event.delta &&
      pendingStep.delta &&
      pendingStep.step?.seq === event.step?.seq
    ) {
      pendingStep = { ...pendingStep, delta: pendingStep.delta + event.delta }
    } else {
      flushStep()
      pendingStep = event
    }
    if (!stepTimer) {
      stepTimer = setTimeout(() => {
        stepTimer = null
        if (pendingStep) {
          emitStep(pendingStep)
          pendingStep = null
        }
      }, 80)
    }
  }

  /* Already set for a new turn, before the mention resolved — the row was
     written then and the rail has been painting the thread as live since. A
     retry has no early row, so it takes the lock here, right before the prompt
     that replays the question it already owns. */
  sending.set(thread.id, true)
  /* The turn is real: from here on, what it does reaches the disk every few
     seconds, so a process that dies leaves a trace instead of a bare question. */
  checkpoint = startCheckpoint(record, thread, messageId, baseExecution)
  checkpoint.start()
  let turnMessage = null
  try {
    /* Work a failed turn left behind is invisible to `promptFor`, which can only
       speak from prose: the retry's popped row, plus every earlier failure still
       in the transcript. Read here, once, for both the retry and the ordinary
       message that follows a dead turn — the asymmetry is the same in both. */
    const alreadySaved = [
      ...thread.messages.filter((entry) => entry.error),
      ...(failedRow ? [failedRow] : []),
    ].flatMap((entry) => (Array.isArray(entry.artifacts) ? entry.artifacts : []))
    /* The connector read the message's own words asked for. A chat turn's prompt is
       rebuilt from the transcript (`promptFor`), not from the rewritten mention text,
       so without this line the read is resolved and then thrown away — which is how a
       question about a channel reached a harness with no channel in front of it and a
       shell, and the shell went and found another application's cache files. */
    const readBlock = String(mentioned?.reads || '').trim()
    /* Two shapes of the same turn. `prompt` replays the conversation, for a turn
       that has to start a harness session from nothing; `latest` is the new
       question alone, for a turn that resumes the session the last one left. The
       connector read and the shelf note belong to both — they are about *this*
       message, not about the history. */
    const block = (body) =>
      `${readBlock ? `${readBlock}\n\n` : ''}${body}${savedFiles(record, alreadySaved)}`
    const replayed = promptFor(thread.messages)
    const prompt = block(replayed.text)
    const latest = block(latestQuestion(thread.messages))
    const turnStartedMs = Date.now()
    const run = await runHarness(entity, thread, prompt, {
      onStart: (execution) => emitTurn('start', { execution }),
      onStep,
      mentions: turnMentions,
      attachments: resolvedAttachments,
      mcpOnly: resolvedAttachments.find((entry) => entry.kind === 'mcp')?.name || null,
      latest,
    })
    if (thread.machine !== 'local') run.canceled = canceling.delete(thread.id)
    /* The leader owes this turn a plan. When it answers without calling
       `team_plan` — a harness that ignored the brief, a model that preferred to
       chat — Entity writes its own draft from the person's sentence so the plan
       dialog still has something to show. A leader's plan is never replaced:
       this only fires when nothing is on disk, and a stopped turn writes
       nothing at all. */
    if (thread.team && !run.canceled && !teamStore.readPlan(record, thread.id)) {
      teamStore.writePlan(record, thread.id, teamStore.draftPlan(thread.team, message))
    }
    flushStep()

    const at = now()
    const createdArtifacts = turnArtifacts(thread, turnStartedMs, run.answer, run.steps)
    /* Write down who produced these files, now, while the evidence is in hand.
       Attribution on a later read is an inference from clocks and folder shapes;
       a second conversation finishing at the same time defeats it. The stamp is
       what keeps each deliverable in the session that made it. Best-effort: a
       shelf this process cannot write is still one it can read. */
    try {
      artifacts.stampOrigins({
        workspace: thread.workspace,
        threadId: thread.id,
        ids: createdArtifacts.map((item) => item.id),
      })
    } catch {
      /* the inference below is the fallback, never the other way round */
    }
    /* The answer carries the same record the question does — the cards read it
       from here — so it gets the same digest rather than a second full copy of
       every child run's tool output. */
    /* The receipt: what a connector handed this turn, and every absolute path outside
       the turn's own directory that it touched. Both are the timeline's answer to "where
       did that number come from", so nobody has to read a transcript to find out. */
    const readReceipt = connectorReceipt(mentioned)
    const outside = pathsOutside(run.steps, thread.machine === 'local' ? turnDir(thread) : thread.dir || '')
    const execution = {
      ...run.execution,
      id: messageId,
      harness: thread.harness,
      /* a replay that had to leave messages out says so on the record, the way
         `stepsDropped` and `compactions` already do */
      ...(replayed.trimmed ? { promptTrimmed: replayed.trimmed } : {}),
      ...(readReceipt.length ? { connectors: readReceipt } : {}),
      ...(outside.length ? { explored: outside } : {}),
      ...(Array.isArray(run.execution?.mentions)
        ? { mentions: transcriptMentions(run.execution.mentions) }
        : {}),
    }
    turnMessage = run.canceled
      ? {
          who: 'sys',
          id: messageId,
          text: 'Stopped by you.',
          at,
          steps: run.steps,
          execution,
          ...(createdArtifacts.length ? { artifacts: createdArtifacts } : {}),
        }
      : run.ok
      ? {
          who: 'agent',
          id: messageId,
          text: run.answer || '(no output)',
          at,
          steps: run.steps,
          execution,
          ...(createdArtifacts.length ? { artifacts: createdArtifacts } : {}),
        }
      : {
          who: 'sys',
          id: messageId,
          text: `Harness error: ${run.error || 'the harness exited without a response.'}`,
          at,
          error: true,
          steps: run.steps,
          execution,
          ...(createdArtifacts.length ? { artifacts: createdArtifacts } : {}),
        }
    thread.messages.push(turnMessage)
  } catch (error) {
    /* A plan that nobody ran still keeps its question: the runs never started,
       and a message that vanishes from the transcript on reload is worse than
       the note that explains it. A retry already has its question. */
    if (error?.hold && !retryTurn) {
      thread.messages.push({
        who: 'me',
        id: `m_${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        text: message,
        at: now(),
        ...(appliedText && appliedText !== message ? { sent: appliedText } : {}),
      })
    }
    turnMessage = {
      who: 'sys',
      id: messageId,
      /* a held plan's sentence is the whole story — no harness ran, so the
         harness-error prefix would blame the wrong thing */
      text: error?.hold ? String(error.message) : `Harness error: ${error?.message || error}`,
      at: now(),
      error: true,
      ...(error?.hold && turnPlan
        ? { hold: { settled: error.hold, rows: turnPlan.rows } }
        : {}),
      steps: [],
      execution: { ...baseExecution, status: 'error', endedAt: now() },
    }
    thread.messages.push(turnMessage)
  } finally {
    flushStep()
    if (resolved.tempDir) {
      try {
        fs.rmSync(resolved.tempDir, { recursive: true, force: true })
      } catch {
        /* the OS temp cleaner is the backstop */
      }
    }
    sending.delete(thread.id)
    thread.updatedAt = now()
    saveTurn(record, thread, baseline)
    /* the record is on disk: the running copy goes, so the next read does not
       write this turn down a second time */
    checkpoint?.stop()
    clearLive(record, thread.id)
    if (turnMessage) emitTurn('done', { message: turnMessage })
  }

  /* A turn that saved a screenshot or a document should show it without the
     person reloading the thread. `read` attaches by turn window; doing it here
     means the returned snapshot already carries the files this turn wrote. */
  return attachArtifactsByTurn(thread)
}

function cancel({ workspace, id } = {}) {
  const record = workspaces.open(workspace)
  const thread = readThread(record, id)
  if (!thread || !canAccess(thread)) throw new Error('That thread no longer exists.')
  /* A held turn has no process to kill and no child to reach: Cancel and Stop
     are the same act, so both answer the plan and start nothing. */
  const held = holds.get(thread.id)
  if (held) {
    held.settle({ action: 'cancel', reason: 'cancelled' })
    return { canceled: true, held: true }
  }
  const child = inFlight.get(thread.id)
  const kids = mentionChildren.get(thread.id)
  /* A turn that has not reached its harness yet still counts: the row landed on
     disk the moment it was sent, and `sending` stays set while a mention (or the
     classifier that reads the message) runs. Pre-arming `canceling` is what makes
     that Stop honest — the resolver consults it before every run, so nothing
     starts, and the turn lands its own "Stopped by you." row instead of blaming
     a clock.
     
     `canceling` is consumed by the first read of it in `send` (the mention's
     `stopped` hook or the post-resolution check), so this flag cannot outlive the
     turn that set it and cancel the next one. */
  if (!child && !(kids && kids.size)) {
    /* A promised first turn counts too: pressing Stop in the moment between
       Start and the harness reaching it is the person changing their mind, and
       `canceling` is what the resolver and the post-resolution check read. */
    if (!sending.has(thread.id) && !starting.has(thread.id)) {
      return { canceled: false, reason: 'not running' }
    }
    canceling.add(thread.id)
    return { canceled: true, pending: true }
  }
  canceling.add(thread.id)
  /* A team's turn is one process; its members are others. Stop is the person's
     one control over the whole run, so it reaches the sessions too. */
  if (thread.team) {
    try {
      teamRuntime().stop({ record, threadId: thread.id })
    } catch {
      /* a member that already ended is not a failure to stop one */
    }
  }
  if (child) stopProcess(child)
  /* A fan-out has no parent harness yet: the delegated runs are the turn, and
     the flag is what keeps the queued ones from starting. */
  for (const kid of kids || []) {
    try {
      killTree(kid, 'SIGTERM')
    } catch {
      /* already gone */
    }
  }
  return { canceled: true }
}

module.exports = {
  setIdentityResolver,
  list,
  read,
  teamState,
  approveTeamPlan,
  teamTell,
  createSession,
  /** Legacy transcripts, once per workspace; exported for the tests. */
  compactLegacy,
  compactLegacySoon,
  create,
  ensureCoordinator,
  removeByProject,
  askExisting,
  update,
  rename,
  pin,
  archive,
  threadsWithArtifacts,
  /** Which artifact ids a live conversation still names; protection ④. */
  referencedArtifacts,
  /** An artifact this process did not write: drop what the shelf said about it. */
  forgetWorkspaceCaches,
  tags,
  remove,
  eraseAll,
  send,
  cancel,
  /* the plan gate's one answer, from the window */
  decideHold,
  /** A held turn, for the tests that pin the plan and the clock. */
  heldPlan,
  replan,
  /** A delegated mention's own thread; exported for the tests that pin it. */
  spawnMentionSession,
  summarise,
  /** Quitting with an answer in flight must not leave the harness running. */
  closeAll: () => {
    /* A held plan is in memory: answering it as interrupted is what lets the
       turn write its own row instead of vanishing with the process. */
    for (const held of [...holds.values()]) held.settle({ action: 'cancel', reason: 'interrupted' })
    holds.clear()
    /* before the kill: a quit leaves the trace the person would otherwise have
       to reconstruct from nothing */
    for (const flush of [...liveFlushers.values()]) {
      try {
        flush()
      } catch {
        /* a checkpoint that cannot be written must not block a quit */
      }
    }
    liveFlushers.clear()
    for (const child of inFlight.values()) killTree(child, 'SIGTERM')
    for (const kids of mentionChildren.values()) {
      for (const kid of kids) killTree(kid, 'SIGTERM')
    }
    inFlight.clear()
    mentionChildren.clear()
    canceling.clear()
  },
  /* Delegated runs are work in flight: quitting must not orphan them, and the
     count is what the app checks before it closes. */
  activeCount: () =>
    inFlight.size + [...mentionChildren.values()].reduce((sum, kids) => sum + kids.size, 0),
}
