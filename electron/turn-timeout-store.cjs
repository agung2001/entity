/**
 * How long a turn may run, and how long it may stay silent — three machine-wide
 * numbers.
 *
 * Until now only one of them was a setting. `ENTITY_TURN_TIMEOUT_MS` (or a
 * constant) set the deadline, which meant the only way to change it was to edit
 * the environment the app started with. That is not a setting a person has, and
 * the complaint that produced this file was exactly that: "there is no option to
 * control the maximum chat timeout limit".
 *
 * **Two different clocks, and they answer two different questions.**
 *
 *   1. `turnTimeoutMs` — the deadline. Armed once at spawn, however the turn is
 *      going. It stops a turn that is *working* and will not finish.
 *   2. `idleTimeoutMs` — silence while the harness is thinking. A model with
 *      nothing to show yet looks exactly like a wedged process from outside, so
 *      a stretch this long is what says "this one is gone".
 *   3. `toolIdleTimeoutMs` — silence while a tool call the harness started has
 *      not returned. This is not the same wait: a bash call is a job with its own
 *      runtime — `npm test`, a build, a clone — and it prints nothing at all
 *      between `tool_execution_start` and `tool_execution_end`. Holding it to the
 *      thinking budget killed a turn that was running its own test suite, and the
 *      card blamed the harness for the app's arithmetic.
 *
 * They live in one small file in `~/.entity/`, beside `harnesses.json`, because
 * they belong to the machine and not to a workspace: the deadline is armed by the
 * process that owns the turn, and every workspace on this machine runs in that
 * process.
 *
 * Four rules:
 *
 *   1. **The file is a preference, not a schedule.** Every number is read when a
 *      turn starts, so a change lands on the next message rather than moving the
 *      clock under work that is already running.
 *   2. **The environment still wins, per field.** `ENTITY_TURN_TIMEOUT_MS`,
 *      `ENTITY_IDLE_TIMEOUT_MS` and `ENTITY_TOOL_IDLE_TIMEOUT_MS` are how the E2E
 *      suite and a CI job pin the numbers; a person's file must not be able to
 *      quietly outrank the harness that spawned the process. When one is set that
 *      field is used and the page says so — the other two stay editable, because
 *      pinning one clock is not a statement about the rest.
 *   3. **A turn is always bounded.** Zero, or a value outside its range, is not
 *      "no limit": it falls back to the default. An unbounded turn is a leaked
 *      promise and a card that lies about still thinking.
 *   4. **A tool budget below the thinking budget is allowed but pointless.** No
 *      coupling is enforced — a value that kills a tool wait sooner than a think
 *      wait is the person's call, and refusing it would mean two fields that
 *      cannot be explained one at a time.
 *
 * The environment is not clamped (`fromEnv`) — a test pins it to 1500 ms on
 * purpose — while the fields are (`set`, which refuses rather than clamps).
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

/* `ENTITY_HOME` first, exactly like every other store: a test must never write
   the developer's real `~/.entity`. */
const ROOT = process.env.ENTITY_HOME
  ? path.resolve(process.env.ENTITY_HOME)
  : path.join(os.homedir(), '.entity')
const CONFIG = path.join(ROOT, 'turn.json')
const FILE = 'turn.json'

/* Three hours. It shipped at ninety minutes, and that was too short for the turn
   people actually run: a review that reads a repository, a build and a screenshot
   round does not fit in an hour and a half, so the clock fired mid-work and the
   stop cost the whole turn. Six hours is the ceiling, and the field moves it. */
const DEFAULT_MS = 180 * 60_000
/* Ten minutes is the shortest deadline that can still land a review; six hours is
   a working day, which is the point at which the clock stops protecting anything
   and simply holds a process open. */
const RANGE_MS = { min: 10 * 60_000, max: 6 * 60 * 60_000 }
/* The picker's steps, in **minutes** (the unit the field and the page speak).
   A free-text field would accept 43 minutes and then be impossible to compare
   with anything. The store and the timer are in milliseconds; this list is the
   one place the two units meet, and the view converts. */
const CHOICES = [10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360]

/* Fifteen minutes of a model saying nothing. It shipped hard-coded here, which is
   the reason a 3-hour turn could die at minute 16: the deadline was a setting and
   this was not. Two hours is the ceiling — past that it is not detecting a wedge,
   it is waiting for one. */
const IDLE_DEFAULT_MS = 15 * 60_000
const IDLE_RANGE_MS = { min: 5 * 60_000, max: 2 * 60 * 60_000 }
const IDLE_CHOICES = [5, 10, 15, 20, 30, 45, 60, 120]

/* Forty-five minutes of one tool call. Every real build, install, clone or test
   pack fits inside it with room to spare, and a command that is genuinely wedged
   is still found inside the turn rather than at the deadline — which is the whole
   point of failing fast. Raise it for a build that needs longer. */
const TOOL_IDLE_DEFAULT_MS = 45 * 60_000
const TOOL_IDLE_RANGE_MS = { min: 10 * 60_000, max: 3 * 60 * 60_000 }
const TOOL_IDLE_CHOICES = [10, 15, 20, 30, 45, 60, 90, 120, 180]

/* The three fields, in one table: the store, the status and the refusals all read
   it, so a fourth clock would be a row here and nothing else. */
const FIELDS = {
  turnTimeoutMs: {
    env: 'ENTITY_TURN_TIMEOUT_MS',
    label: 'The turn limit',
    fallback: DEFAULT_MS,
    range: RANGE_MS,
    choices: CHOICES,
  },
  idleTimeoutMs: {
    env: 'ENTITY_IDLE_TIMEOUT_MS',
    label: 'The silence limit',
    fallback: IDLE_DEFAULT_MS,
    range: IDLE_RANGE_MS,
    choices: IDLE_CHOICES,
  },
  toolIdleTimeoutMs: {
    env: 'ENTITY_TOOL_IDLE_TIMEOUT_MS',
    label: 'The tool silence limit',
    fallback: TOOL_IDLE_DEFAULT_MS,
    range: TOOL_IDLE_RANGE_MS,
    choices: TOOL_IDLE_CHOICES,
  },
}
const KEYS = Object.keys(FIELDS)

const clamp = (ms, fallback, range) => {
  const n = Math.round(Number(ms))
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(range.max, Math.max(range.min, n))
}

/**
 * A clock the process was started with, if any.
 *
 * Used **as given**, not clamped: this is how a test pins the number to 1500 ms,
 * and a store that rounded it up to the ten-minute floor would turn a one-second
 * test into a ten-minute one. The range is a rule for the person's field, not for
 * the process's own environment.
 */
function fromEnv(name) {
  const n = Number(process.env[name])
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

/** The three numbers on disk, each clamped to its own range. One read. */
function readConfig() {
  let raw = null
  try {
    raw = JSON.parse(fs.readFileSync(CONFIG, 'utf8'))
  } catch {
    raw = null
  }
  const out = {}
  for (const key of KEYS) {
    out[key] = clamp(raw?.[key], FIELDS[key].fallback, FIELDS[key].range)
  }
  return out
}

/** What a turn is actually armed with, and where it came from. */
function effective(key, configured) {
  const spec = FIELDS[key]
  const env = fromEnv(spec.env)
  const ms = env || configured[key]
  return {
    ms,
    defaultMs: spec.fallback,
    /* `environment` means the process was started with the variable and the file
       cannot win; `file` means the person chose it; `default` means nobody has. */
    source: env ? 'environment' : ms === spec.fallback ? 'default' : 'file',
    choices: spec.choices,
    range: spec.range,
    editable: !env,
  }
}

function writeConfig(next) {
  const payload = { schema: 1 }
  for (const key of KEYS) payload[key] = next[key]
  const tmp = `${CONFIG}.${process.pid}.tmp`
  try {
    fs.mkdirSync(path.dirname(CONFIG), { recursive: true })
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
    fs.renameSync(tmp, CONFIG)
  } catch (error) {
    try {
      fs.unlinkSync(tmp)
    } catch {
      /* nothing was staged */
    }
    throw new Error(
      `${FILE} could not be written (${String(error?.message || error)}). Nothing changed.`,
    )
  }
  return next
}

/** The deadline, as a number. */
function read() {
  return readConfig().turnTimeoutMs
}

/**
 * Everything the page draws: the three clocks, flat for the deadline (it is the
 * row the page has always had) and nested for the two silence budgets.
 */
function status() {
  const configured = readConfig()
  const turn = effective('turnTimeoutMs', configured)
  return {
    turnTimeoutMs: turn.ms,
    defaultMs: turn.defaultMs,
    source: turn.source,
    choices: turn.choices,
    range: turn.range,
    editable: turn.editable,
    file: FILE,
    idle: effective('idleTimeoutMs', configured),
    toolIdle: effective('toolIdleTimeoutMs', configured),
  }
}

/** What the turn path reads. One call per clock, so the deadline and the brief agree. */
function turnTimeoutMs() {
  return fromEnv(FIELDS.turnTimeoutMs.env) || readConfig().turnTimeoutMs
}

/**
 * The two silence budgets, read **together and once per turn** — the timers are
 * armed on every chunk of stdout, and a file read there would be a cost paid a
 * thousand times a turn.
 */
function silence() {
  const configured = readConfig()
  return {
    idleMs: fromEnv(FIELDS.idleTimeoutMs.env) || configured.idleTimeoutMs,
    toolIdleMs: fromEnv(FIELDS.toolIdleTimeoutMs.env) || configured.toolIdleTimeoutMs,
  }
}

/** Validate here, not in the view: the renderer only ever sends numbers. */
function set(changes = {}) {
  const next = readConfig()
  let touched = 0
  for (const key of KEYS) {
    if (changes[key] === undefined) continue
    const spec = FIELDS[key]
    const env = fromEnv(spec.env)
    if (env) {
      throw new Error(
        `This app was started with ${spec.env}, so that clock is the environment’s. Restart it without that variable to change it here.`,
      )
    }
    const n = Number(changes[key])
    if (!Number.isFinite(n) || n <= 0) {
      throw new Error(`${spec.label} must be a positive number of milliseconds.`)
    }
    /* Refused, not clamped: a value silently moved to the nearest legal step is a
       number the person never chose, saved as if they had. */
    if (n < spec.range.min || n > spec.range.max) {
      throw new Error(
        `${spec.label} must be between ${spec.range.min / 60_000} and ${spec.range.max / 60_000} minutes.`,
      )
    }
    next[key] = Math.round(n)
    touched += 1
  }
  if (!touched) throw new Error(`Nothing to change: ${KEYS.join(', ')}.`)
  writeConfig(next)
  return status()
}

module.exports = {
  CONFIG,
  DEFAULT_MS,
  RANGE_MS,
  CHOICES,
  IDLE_DEFAULT_MS,
  IDLE_RANGE_MS,
  IDLE_CHOICES,
  TOOL_IDLE_DEFAULT_MS,
  TOOL_IDLE_RANGE_MS,
  TOOL_IDLE_CHOICES,
  read,
  status,
  silence,
  turnTimeoutMs,
  set,
}
