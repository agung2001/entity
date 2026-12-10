/**
 * Automations: one workspace file, one record per saved turn, and the token file
 * beside it.
 *
 * An automation is a saved turn — one entity, one prompt, and a reason to start
 * it without a person. It produces nothing new: the run lands in
 * `<ws>/runs/<runId>.jsonl`, the same append-only file the entity's own history
 * already writes, and this file only holds the *reason*.
 *
 * Three refusals are load-bearing:
 *
 * 1. **No cron string.** The trigger is a time and a set of days. There is no
 *    field that accepts `*`, so there is no schedule to get wrong.
 * 2. **A malformed file is a read error, never a crash.** It answers with the
 *    file name and the line JSON.parse stopped on, because the person who can fix
 *    the comma is the person reading the list.
 * 3. **`blocked` is derived, never stored.** The truth is "this automation names
 *    a machine that is not answering" (`src/stores/fleet.js:25 probes`); a stored
 *    `blocked` goes stale the moment the machine comes back and then the list
 *    lies in the one place it must not.
 *
 * The token is never in this file and never in a read payload: it lives in
 * `automations.tokens.json` with mode 0600, and `tokenRef` names the entry. Copy
 * asks for it at click time.
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const workspaces = require('./workspace-store.cjs')

const FILE = 'automations.json'
/* Its own file, its own mode: a token in `automations.json` would ride along on
   every list read and into every log line that prints one. */
const TOKEN_FILE = 'automations.tokens.json'
const STATUSES = ['active', 'paused', 'archived']
const OUTPUTS = ['run_only', 'artifact', 'items', 'post']
/* The window a missed firing is still owed inside; `0` is any time. A value not in
   this list is an old or hand-edited file, and it reads as the default 24 h rather
   than as a promise nobody can see. */
const CATCH_UP_WINDOWS = [0, 6, 24, 72]
/* The five glyph keys a record written before the emoji picker may hold. They are
   read, never written: `iconOf` keeps the one the file carries and defaults a new
   record to an emoji, so no migration has to run for an old file to be drawn. */
const ICONS = ['news', 'agent', 'artifact', 'grid', 'mcp']
const DEFAULT_ICON = '📝'
const WEBHOOK_EVENTS = [
  'pull_request.opened',
  'pull_request.synchronize',
  'pull_request.closed',
  'issue.created',
  'push',
]
const NAME_MAX = 96
const MAX_DELIVERIES = 5
const KEEP_MS = 7 * 24 * 60 * 60 * 1000
/* The demo's own host: `example.test` can never be registered, so a URL printed
   in a screenshot cannot be a real endpoint. */
const HOOK_HOST = 'hooks.example.test'

/** Every refusal says the second sentence a person needs: nothing moved. */
function refusal(message, code = 'automation') {
  const error = new Error(`${message} Nothing was changed.`)
  error.code = code
  return error
}

const text = (value, max = 600) => String(value ?? '').trim().slice(0, max)

const isTime = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''))

/** `2026-12-15`, and a day the calendar has — the same check the firing module makes. */
function isDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''))
  if (!match) return false
  const [y, m, d] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])]
  const date = new Date(Date.UTC(y, m, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m && date.getUTCDate() === d
}

/**
 * The instant a once-trigger names — `date` at `time` in `tz`. A copy of
 * `instantOf` in `automation-firing.mjs`, for the same reason `triggerOf` is a
 * copy: this file is required synchronously and that one is ESM. It only has to
 * answer one question here — *is it already past?* — and the unit pack checks the
 * two agree.
 */
function onceInstant(trigger) {
  const [y, m, d] = trigger.days.date.split('-').map(Number)
  const [h, min] = trigger.time.time.split(':').map(Number)
  let zone = String(trigger.tz || '')
  try {
    if (zone) new Intl.DateTimeFormat('en-US', { timeZone: zone })
  } catch {
    zone = ''
  }
  const format = new Intl.DateTimeFormat('en-US', {
    ...(zone ? { timeZone: zone } : {}),
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  })
  const offsetAt = (ms) => {
    const parts = {}
    for (const { type, value } of format.formatToParts(new Date(ms))) parts[type] = Number(value)
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second) - (ms - (ms % 1000))
  }
  const wanted = Date.UTC(y, m - 1, d, h, min)
  const first = wanted - offsetAt(wanted)
  const second = wanted - offsetAt(first)
  const wall = {}
  for (const { type, value } of format.formatToParts(new Date(second))) wall[type] = Number(value)
  return wall.hour % 24 === h && wall.minute === min ? second : first
}

/**
 * A once-trigger whose instant is already behind `now` cannot be saved: it would
 * be a record that was missed the moment it was written (ENTITY-106). Only a
 * trigger the write *changes* is checked — a done record keeps its past date
 * through a rename, and that is the point of it being done.
 */
function refusePast(trigger, previous, now = Date.now()) {
  if (trigger?.kind !== 'schedule' || trigger.days?.kind !== 'once') return
  const same =
    previous?.kind === 'schedule' &&
    previous.days?.kind === 'once' &&
    previous.days.date === trigger.days.date &&
    previous.time?.time === trigger.time.time &&
    String(previous.tz || '') === String(trigger.tz || '')
  if (same) return
  if (onceInstant(trigger) <= now) {
    throw refusal(`${trigger.days.date} at ${trigger.time.time} has already passed — pick a date and time ahead of now.`, 'invalid')
  }
}

/**
 * A trigger, normalised. This is the same model `src/lib/schedule.js` validates in
 * the renderer — deliberately a copy rather than a `require` of an ESM module from
 * the main process, the way `goal-priority.cjs` mirrors `src/lib/goals.js`. A
 * `null` here is "cannot fire", and every caller refuses instead of guessing.
 */
function triggerOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (raw.kind === 'webhook') {
    const events = [...new Set(
      (Array.isArray(raw.events) ? raw.events : []).filter((event) => WEBHOOK_EVENTS.includes(String(event))),
    )]
    return { kind: 'webhook', url: text(raw.url, 300), events, tokenRef: text(raw.tokenRef, 300) }
  }
  if (raw.kind !== 'schedule') return null
  const time = raw.time || {}
  let clock
  if (time.kind === 'every') {
    const hours = Math.round(Number(time.hours))
    if (!Number.isInteger(hours) || hours < 1 || hours > 24) return null
    clock = { kind: 'every', hours }
  } else {
    if (!isTime(time.time)) return null
    clock = { kind: 'at', time: String(time.time) }
  }
  const days = raw.days || {}
  /* a day mode, not a trigger kind: one date, at the clock above, in `tz` */
  if (days.kind === 'once') {
    if (clock.kind !== 'at' || !isDate(days.date)) return null
    return { kind: 'schedule', time: clock, days: { kind: 'once', date: String(days.date) }, tz: text(raw.tz, 80) }
  }
  const weekly = [...new Set(
    (Array.isArray(days.daysOfWeek) ? days.daysOfWeek : [])
      .map((n) => Math.round(Number(n)))
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6),
  )]
  if (days.kind === 'weekly' && !weekly.length) return null
  return {
    kind: 'schedule',
    time: clock,
    days: days.kind === 'weekly' ? { kind: 'weekly', daysOfWeek: weekly } : { kind: 'every' },
    tz: text(raw.tz, 80),
  }
}

/**
 * One glyph. An emoji is what the picker writes; a legacy `NavIcon` key is kept as
 * it is so the tile can still draw it; anything else falls back to the default
 * rather than a blank 22 px square.
 */
function iconOf(value) {
  const icon = text(value, 16)
  if (!icon) return DEFAULT_ICON
  if (ICONS.includes(icon)) return icon
  return /\p{Extended_Pictographic}/u.test(icon) ? icon : DEFAULT_ICON
}

const urlOf = (id) => `https://${HOOK_HOST}/automations/${String(id).replace(/^aut_/, '')}`

/** A delivery is a request that arrived; it is a row in the panel, not a run. */
function deliveryOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const at = String(raw.at || '')
  const event = text(raw.event, 120)
  if (!at || !event) return null
  const status = Math.round(Number(raw.status))
  return {
    at,
    event,
    status: Number.isInteger(status) && status > 0 ? status : 200,
    ms: Math.max(0, Math.round(Number(raw.ms) || 0)),
  }
}

function lastRunOf(raw) {
  if (!raw || typeof raw !== 'object' || !raw.at) return null
  return {
    at: String(raw.at),
    ok: raw.ok !== false,
    ms: Math.max(0, Math.round(Number(raw.ms) || 0)),
    runId: text(raw.runId, 120),
    exit: Number.isFinite(Number(raw.exit)) ? Number(raw.exit) : 0,
    /* A run this app stopped is not a failure. `stoppedBy` says who did it
       (`quit` · `reload` · `shutdown` · `stop`, or `signal` for a kill from
       outside), and it is what lets the row say `stopped` instead of blaming
       the model for an exit 143. */
    canceled: raw.canceled === true,
    stoppedBy: text(raw.stoppedBy, 40),
    /* the firing this run discharged; '' for a run nobody was late for */
    caughtUpFrom: text(raw.caughtUpFrom, 40),
  }
}

/**
 * The scheduler's own receipt: the occurrence it last acted on, and what it did.
 * `started` is a run, `skipped` is a firing it refused on purpose (`running` — the
 * previous run of this automation was still going), `failed` is a start the
 * runner refused (the reason is its message). The occurrence is what makes the
 * clock idempotent: a restart, a second tick or a second process reads it and
 * does not fire the same instant twice.
 */
const FIRING_OUTCOMES = ['started', 'skipped', 'failed']
function lastFiringOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const occurrence = String(raw.occurrence || '')
  if (!Number.isFinite(Date.parse(occurrence))) return null
  return {
    occurrence,
    at: String(raw.at || ''),
    outcome: FIRING_OUTCOMES.includes(String(raw.outcome)) ? String(raw.outcome) : 'started',
    reason: text(raw.reason, 300),
    runId: text(raw.runId, 120),
  }
}

/* Two readings, one default each, so an `automations.json` written before this
   field existed needs no migration. */
const catchUpOf = (value) => value !== false
const catchUpWindowOf = (value) => (CATCH_UP_WINDOWS.includes(Number(value)) ? Number(value) : 24)

/*
 * Dispatch settings (ENTITY-105), set once per automation in Properties → Dispatch
 * and read back as facts by the Dispatch dialog. Nothing here is a guess:
 *
 * - `kind` is the person's answer to "is this code work?" — '' until confirmed.
 *   Detection only *suggests* (`automation-detect.cjs`); this is what dispatch uses.
 * - `tracker` names YouTrack project keys. No board, sprint or project is a
 *   constant in the code: a key is whatever the record says.
 * - `executor` is where the items go after the tracker: nobody, one entity, or
 *   orca-board on a server (code only, off by default).
 * - `pick` is the default selection, as the priorities ticked.
 * - `auto` is the opt-in that dispatches without the click, capped.
 */
const DISPATCH_KINDS = ['code', 'general']
const EXECUTORS = ['none', 'entity', 'orca']
const PRIORITIES = ['critical', 'high', 'medium', 'low', 'info']
const AUTO_CAP = 10
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,19}$/
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/

const projectKeyOf = (value) => {
  const key = text(value, 20).toUpperCase()
  return PROJECT_KEY.test(key) ? key : ''
}

/** The default pick when a person confirms a kind: Critical–Medium for code, High–Medium otherwise. */
const defaultPick = (kind) => (kind === 'code' ? ['critical', 'high', 'medium'] : ['high', 'medium'])

function dispatchOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const kind = DISPATCH_KINDS.includes(String(raw.kind)) ? String(raw.kind) : ''
  const executor = raw.executor && typeof raw.executor === 'object' ? raw.executor : {}
  let type = EXECUTORS.includes(String(executor.type)) ? String(executor.type) : 'none'
  /* orca-board takes a pull request's worth of work: general work never goes there */
  if (type === 'orca' && kind !== 'code') type = 'none'
  const repo = text(executor.repo, 201)
  const pick = [...new Set((Array.isArray(raw.pick) ? raw.pick : []).map((p) => String(p).toLowerCase()))].filter((p) =>
    PRIORITIES.includes(p),
  )
  const auto = raw.auto && typeof raw.auto === 'object' ? raw.auto : {}
  const cap = Math.round(Number(auto.cap))
  return {
    kind,
    confirmedBy: text(raw.confirmedBy, 200),
    confirmedAt: String(raw.confirmedAt || ''),
    tracker: {
      project: projectKeyOf(raw.tracker?.project),
      parentProject: projectKeyOf(raw.tracker?.parentProject),
    },
    executor: {
      type,
      entity: type === 'entity' ? text(executor.entity, 200) : '',
      /* the per-automation default server; `ubuntu` until a person names another */
      server: text(executor.server, 80).replace(/[^A-Za-z0-9_.-]/g, '') || 'ubuntu',
      repo: REPO.test(repo) ? repo : '',
    },
    pick: pick.length ? PRIORITIES.filter((p) => pick.includes(p)) : kind ? defaultPick(kind) : [],
    auto: {
      enabled: auto.enabled === true,
      cap: Number.isInteger(cap) && cap >= 1 && cap <= 50 ? cap : AUTO_CAP,
      /* YouTrack only unless a person opted in: code going to orca-board without a
         click is spend on a server */
      through: auto.through === true,
    },
  }
}

/**
 * What is still missing before a dispatch can be written without asking — the
 * facts the dialog reads back. `[]` means a click (or the auto opt-in) can act.
 */
function dispatchGaps(dispatch) {
  const gaps = []
  if (!dispatch?.kind) gaps.push('confirm Code or General')
  if (!dispatch?.tracker?.project) gaps.push('name the tracker project')
  if (!dispatch?.tracker?.parentProject) gaps.push('name the parent project')
  const executor = dispatch?.executor || {}
  if (executor.type === 'entity' && !executor.entity) gaps.push('pick the entity that runs the items')
  if (executor.type === 'orca' && !executor.repo) gaps.push('name the GitHub repository')
  if (!dispatch?.pick?.length) gaps.push('choose the default pick')
  return gaps
}

/*
 * Post to Threads (ENTITY-107): which account a run's post goes out as, and
 * whether a person reviews it first. `review` is the default and the only answer
 * a record without the field has; `auto` is the record's explicit opt-in, and the
 * one way a post reaches Threads without a click (`automation-outbox.cjs`).
 * Whether the account can publish is read when it is used, never stored: a token
 * re-pasted with a narrower tier must stop the next post, not the next edit.
 */
const POST_MODES = ['review', 'auto']

function postOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const account = text(raw.account, 80).replace(/^@/, '')
  if (!account) return null
  return { account, mode: POST_MODES.includes(String(raw.mode)) ? String(raw.mode) : 'review' }
}

/** One stored record. A row with no name, entity or prompt is not a row. */
function recordOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = text(raw.id, 80)
  const name = text(raw.name, NAME_MAX)
  if (!id || !name) return null
  const trigger = triggerOf(raw.trigger)
  if (!trigger) return null
  return {
    id,
    name,
    entity: text(raw.entity, 200),
    prompt: text(raw.prompt, 20_000),
    output: OUTPUTS.includes(String(raw.output)) ? String(raw.output) : 'run_only',
    icon: iconOf(raw.icon),
    trigger,
    status: STATUSES.includes(String(raw.status)) ? String(raw.status) : 'active',
    /* '' is this machine; an alias is the user's own ssh host. */
    machine: text(raw.machine, 120),
    model: text(raw.model, 120),
    catchUp: catchUpOf(raw.catchUp),
    catchUpWindow: catchUpWindowOf(raw.catchUpWindow),
    /* `null` until a person opens Properties → Dispatch; a file without it loads unchanged */
    dispatch: dispatchOf(raw.dispatch),
    /* `null` unless the Output is (or was) Post to Threads; a file without it loads unchanged */
    post: postOf(raw.post),
    lastRun: lastRunOf(raw.lastRun),
    lastFiring: lastFiringOf(raw.lastFiring),
    /* the run a person deleted had answered a firing; this keeps it answered */
    answeredUntil: Number.isFinite(Date.parse(String(raw.answeredUntil || ''))) ? String(raw.answeredUntil) : '',
    deliveries: (Array.isArray(raw.deliveries) ? raw.deliveries : []).map(deliveryOf).filter(Boolean).slice(-MAX_DELIVERIES),
    createdBy: text(raw.createdBy, 200),
    createdAt: String(raw.createdAt || ''),
    statusAt: String(raw.statusAt || ''),
  }
}

/** Why `recordOf` refused a row, in the words the list's ribbon prints. */
function whyNot(raw) {
  if (!raw || typeof raw !== 'object') return 'it is not a record'
  if (!text(raw.id, 80)) return 'it has no id'
  if (!text(raw.name, NAME_MAX)) return 'it has no name'
  return 'its trigger cannot fire'
}

/**
 * A machine-bound automation whose machine is not answering is `blocked`. The
 * renderer derives the same flag from the same probes for the row's chip —
 * two lines, kept in step by saying so here (`src/stores/automations.js`).
 */
function blockedOf(record, probes) {
  if (record.status !== 'active') return false
  const machine = String(record.machine || '')
  if (!machine) return false
  return (probes && probes[machine]?.state) !== 'ok'
}

/** blocked → paused → active → archived, then the soonest inside a group. */
const RANK = { blocked: 0, paused: 1, active: 2, archived: 3 }
function timeHint(record) {
  const time = record.trigger?.time
  if (time?.kind === 'at') return time.time
  if (time?.kind === 'every') return `~${String(time.hours).padStart(2, '0')}:00`
  /* A webhook has no next firing to sort by — an event decides — so it comes
     after every clock in its group rather than at an invented 00:00. `99:99`
     rather than a punctuation sentinel: ICU collation sorts `~` before digits,
     which put every webhook first. */
  return '99:99'
}
const compare = (a, b) =>
  RANK[a.blocked ? 'blocked' : a.status] - RANK[b.blocked ? 'blocked' : b.status] ||
  timeHint(a).localeCompare(timeHint(b)) ||
  a.name.localeCompare(b.name)

function fileOf(workspace) {
  workspaces.open(workspace)
  return path.join(workspaces.workspaceDir(workspace), FILE)
}

function tokenFileOf(workspace) {
  workspaces.open(workspace)
  return path.join(workspaces.workspaceDir(workspace), TOKEN_FILE)
}

/** The line JSON.parse died on, so the message names something fixable. */
function parseLine(body, message) {
  const said = String(message || '')
  const line = /line (\d+)/i.exec(said)
  if (line) return Number(line[1])
  const position = /position (\d+)/i.exec(said)
  if (!position) return 0
  return body.slice(0, Number(position[1])).split('\n').length
}

function readFile(workspace) {
  const file = fileOf(workspace)
  let body
  try {
    body = fs.readFileSync(file, 'utf8')
  } catch (error) {
    /* No file is an empty workspace: the first create writes one. */
    if (error?.code === 'ENOENT') return { records: [], kept: [] }
    throw refusal(`The automation list could not be read (${error.message}).`, 'unreadable')
  }
  let raw
  try {
    raw = JSON.parse(body)
  } catch (error) {
    /* A malformed file is not an empty one: answering [] would let the next
       create replace every automation with the one just written. The line is the
       whole message — a person can open the file and fix a comma. */
    const line = parseLine(body, error.message)
    throw refusal(
      `JSON.parse failed on ${FILE}${line ? ` — line ${line}` : ''}. Retry, or open the file and fix the comma.`,
      'unreadable',
    )
  }
  if (!Array.isArray(raw?.automations)) throw refusal(`${FILE} does not hold an automation list.`, 'unreadable')
  const records = []
  const kept = []
  raw.automations.forEach((row, index) => {
    const record = recordOf(row)
    if (record) records.push(record)
    /* A row this build cannot read is the file-level rule one level down: it is
       not an empty slot. Dropping it here would let the next write delete it
       from disk, so it is kept exactly as it was written and reported. */
    else kept.push({ row, index, why: whyNot(row) })
  })
  return { records, kept }
}

function readRecords(workspace) {
  return readFile(workspace).records
}

function writeRecords(workspace, automations) {
  /* The rows this build could not read go back exactly as they were: a person
     can fix a hand-edited `25:00`, and a newer build may read what this one
     cannot. They are re-read here, at the write, so no caller can forget them. */
  const { kept } = readFile(workspace)
  /* `writeJson` is the workspace store's staged rename: a reader never sees half
     a file, and a failed write leaves the previous one whole. */
  workspaces.writeJson(fileOf(workspace), {
    schema: 1,
    automations: [...automations, ...kept.map((entry) => entry.row)],
  })
  return automations
}

function readTokens(workspace) {
  try {
    const raw = JSON.parse(fs.readFileSync(tokenFileOf(workspace), 'utf8'))
    return raw && typeof raw === 'object' && raw.tokens && typeof raw.tokens === 'object' ? raw.tokens : {}
  } catch (error) {
    /* A missing or unreadable token file is not a read failure for the list: it
       costs a `Copy`, not a page. */
    return {}
  }
}

function writeTokens(workspace, tokens) {
  workspaces.writeJson(tokenFileOf(workspace), { schema: 1, tokens }, { mode: 0o600 })
  return tokens
}

const newToken = () => `whk_${crypto.randomBytes(9).toString('base64url')}`
const newId = () => `aut_${crypto.randomBytes(3).toString('hex')}`

/** The whole list, sorted. `probes` is the fleet's alias → state map. */
function read({ workspace, probes } = {}) {
  const { records, kept } = readFile(workspace)
  const items = records.map((record) => ({ ...record, blocked: blockedOf(record, probes) })).sort(compare)
  /* `unreadable` names every row the list could not draw — its position in the
     file, and its id and name when it has them — so the page can say so instead
     of a row vanishing without a word (ENTITY-96). */
  const unreadable = kept.map(({ row, index, why }) => ({
    row: index + 1,
    id: row && typeof row === 'object' ? text(row.id, 80) : '',
    name: row && typeof row === 'object' ? text(row.name, NAME_MAX) : '',
    why,
  }))
  return { automations: items, unreadable }
}

/**
 * One new automation. Every field is validated here, not in the dialog: a second
 * door into the same file must not be able to write half a record.
 */
function create({ workspace, automation, probes } = {}) {
  const records = readRecords(workspace)
  const name = text(automation?.name, NAME_MAX)
  if (!name) throw refusal('An automation needs a name.', 'invalid')
  /* Names are unique because the rotate confirmation asks the member to type one:
     two `Morning brief`s make that check meaningless (§10.6). */
  if (records.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) {
    throw refusal(`An automation called “${name}” already exists.`, 'conflict')
  }
  const entity = text(automation?.entity, 200)
  if (!entity) throw refusal('An automation needs an entity to run as.', 'invalid')
  const prompt = text(automation?.prompt, 20_000)
  if (!prompt) throw refusal('An automation needs a prompt.', 'invalid')
  const trigger = triggerOf(automation?.trigger)
  if (!trigger) throw refusal('An automation needs a time it can fire at.', 'invalid')
  refusePast(trigger, null)
  const output = OUTPUTS.includes(String(automation?.output)) ? String(automation.output) : 'run_only'
  const post = postOf(automation?.post)
  if (output === 'post' && !post) throw refusal('Post to Threads needs an account to post as.', 'invalid')

  const id = newId()
  const record = {
    id,
    name,
    entity,
    prompt,
    output,
    icon: iconOf(automation?.icon),
    trigger,
    status: 'active',
    machine: text(automation?.machine, 120),
    /* '' means "the entity's own model", which is the honest default: the harness
       and the model belong to the entity, and an automation only overrides the one. */
    model: text(automation?.model, 120),
    catchUp: catchUpOf(automation?.catchUp),
    catchUpWindow: catchUpWindowOf(automation?.catchUpWindow),
    dispatch: null,
    post,
    lastRun: null,
    lastFiring: null,
    answeredUntil: '',
    deliveries: [],
    createdBy: text(automation?.createdBy, 200),
    createdAt: new Date().toISOString(),
    statusAt: '',
  }
  if (trigger.kind === 'webhook') {
    const tokens = readTokens(workspace)
    tokens[id] = newToken()
    writeTokens(workspace, tokens)
    record.trigger = { ...trigger, url: urlOf(id), tokenRef: `${TOKEN_FILE}#${id}` }
  }
  writeRecords(workspace, [...records, record])
  return read({ workspace, probes })
}

/**
 * Everything a person can change after the fact, in one write: the name, the entity
 * it runs as, the model it overrides, the output, the machine it needs, and the
 * trigger itself. The dialog still creates; this is the page's own edit, and it
 * answers with the whole list like every other write here.
 *
 * A refusal names the field: a duplicate name is the same refusal `create` gives,
 * because the rotate confirmation asks a person to type that name.
 */
function update({ workspace, id, patch, probes } = {}) {
  const records = readRecords(workspace)
  const at = records.findIndex((entry) => entry.id === String(id || ''))
  if (at < 0) throw refusal('That automation is not in this workspace.', 'not_found')
  const record = { ...records[at] }

  if (patch?.name !== undefined) {
    const name = text(patch.name, NAME_MAX)
    if (!name) throw refusal('An automation needs a name.', 'invalid')
    if (records.some((entry, index) => index !== at && entry.name.toLowerCase() === name.toLowerCase())) {
      throw refusal(`An automation called “${name}” already exists.`, 'conflict')
    }
    record.name = name
  }
  if (patch?.entity !== undefined) {
    const entity = text(patch.entity, 200)
    if (!entity) throw refusal('An automation needs an entity to run as.', 'invalid')
    record.entity = entity
  }
  if (patch?.prompt !== undefined) {
    const prompt = text(patch.prompt, 20_000)
    if (!prompt) throw refusal('An automation needs a prompt.', 'invalid')
    record.prompt = prompt
  }
  if (patch?.model !== undefined) record.model = text(patch.model, 120)
  if (patch?.output !== undefined) {
    if (!OUTPUTS.includes(String(patch.output))) throw refusal('That is not an output this automation can write.', 'invalid')
    record.output = String(patch.output)
  }
  if (patch?.post !== undefined) {
    if (patch.post !== null && !postOf(patch.post)) throw refusal('Post to Threads needs an account to post as.', 'invalid')
    record.post = postOf(patch.post)
  }
  if (record.output === 'post' && !record.post) throw refusal('Post to Threads needs an account to post as.', 'invalid')
  if (patch?.machine !== undefined) record.machine = text(patch.machine, 120)
  if (patch?.dispatch !== undefined) {
    const next = patch.dispatch === null ? null : dispatchOf({ ...(record.dispatch || {}), ...patch.dispatch })
    if (next?.auto.enabled && dispatchGaps(next).length) {
      throw refusal(`Dispatch cannot run on its own yet — ${dispatchGaps(next).join(', ')}.`, 'invalid')
    }
    if (patch.dispatch?.executor?.type === 'orca' && next?.executor.type !== 'orca') {
      throw refusal('orca-board takes code work only — confirm Code first.', 'invalid')
    }
    record.dispatch = next
  }
  if (patch?.catchUp !== undefined) {
    if (typeof patch.catchUp !== 'boolean') {
      throw refusal('That is not a catch-up answer this automation can hold.', 'invalid')
    }
    record.catchUp = patch.catchUp
  }
  if (patch?.catchUpWindow !== undefined) {
    if (!CATCH_UP_WINDOWS.includes(Number(patch.catchUpWindow))) {
      throw refusal('That is not a catch-up window this automation can use.', 'invalid')
    }
    record.catchUpWindow = Number(patch.catchUpWindow)
  }
  if (patch?.trigger !== undefined) {
    const trigger = triggerOf(patch.trigger)
    if (!trigger) throw refusal('An automation needs a time it can fire at.', 'invalid')
    refusePast(trigger, record.trigger)
    /* a webhook keeps its token and URL: editing the events list must not mint a
       second URL, which would break every sender that already holds the first */
    const token = record.trigger?.kind === 'webhook' ? record.trigger : null
    record.trigger =
      trigger.kind === 'webhook'
        ? {
            ...trigger,
            url: token?.url || urlOf(record.id),
            tokenRef: token?.tokenRef || `${TOKEN_FILE}#${record.id}`,
            events: trigger.events.length ? trigger.events : token?.events || [],
          }
        : trigger
  }
  /* A webhook needs a secret on file, whichever door made it one: `create`
     mints it, and a schedule switched to a webhook here must too, or the record
     shows a URL whose `Copy` answers `missing` (ENTITY-97). An existing token is
     never replaced — senders already hold it. */
  if (record.trigger.kind === 'webhook') {
    const tokens = readTokens(workspace)
    if (!tokens[record.id]) {
      tokens[record.id] = newToken()
      writeTokens(workspace, tokens)
    }
  }
  records[at] = record
  writeRecords(workspace, records)
  return read({ workspace, probes })
}

/**
 * Pause, resume, archive, restore — four verbs, one field.
 *
 * Nothing here touches `trigger`: pausing is not a disable (§F5a). The schedule,
 * its next firing and the history survive, so `Resume` restores the cadence
 * instead of recomputing one from the click.
 */
function setStatus({ workspace, id, status, probes } = {}) {
  const records = readRecords(workspace)
  const at = records.findIndex((entry) => entry.id === String(id || ''))
  if (at < 0) throw refusal('That automation is not in this workspace.', 'not_found')
  const next = String(status || '')
  if (!STATUSES.includes(next)) throw refusal('That is not a status an automation can hold.', 'invalid')
  records[at] = { ...records[at], status: next, statusAt: new Date().toISOString() }
  writeRecords(workspace, records)
  return read({ workspace, probes })
}

/**
 * Delete one record, and the token that belonged to it.
 *
 * Deleting an automation removes the *reason* to run, not the runs it already
 * started: those live in `<ws>/runs/<runId>.jsonl` as the entity's own history and
 * are not addressable from this file. The token goes with the record, so a sender
 * that still holds the old URL gets a 404 instead of starting a deleted turn.
 */
function remove({ workspace, id, probes } = {}) {
  const records = readRecords(workspace)
  const at = records.findIndex((entry) => entry.id === String(id || ''))
  if (at < 0) throw refusal('That automation is not in this workspace.', 'not_found')
  const [record] = records.splice(at, 1)
  writeRecords(workspace, records)
  if (record.trigger?.kind === 'webhook') {
    const tokens = readTokens(workspace)
    if (tokens[record.id]) {
      delete tokens[record.id]
      writeTokens(workspace, tokens)
    }
  }
  return read({ workspace, probes })
}

/**
 * A new token, and the old senders start getting 401.
 *
 * The token is never returned: the caller asked to invalidate one, and the new
 * URL is fetched by `token` at the moment somebody copies it.
 */
function rotate({ workspace, id, probes } = {}) {
  const records = readRecords(workspace)
  const record = records.find((entry) => entry.id === String(id || ''))
  if (!record) throw refusal('That automation is not in this workspace.', 'not_found')
  if (record.trigger?.kind !== 'webhook') throw refusal('That automation has no webhook token.', 'invalid')
  const tokens = readTokens(workspace)
  tokens[record.id] = newToken()
  writeTokens(workspace, tokens)
  return read({ workspace, probes })
}

/** The full URL, built at click time. The only verb that hands out a secret. */
function token({ workspace, id } = {}) {
  const record = readRecords(workspace).find((entry) => entry.id === String(id || ''))
  if (!record) throw refusal('That automation is not in this workspace.', 'not_found')
  if (record.trigger?.kind !== 'webhook') throw refusal('That automation has no webhook token.', 'invalid')
  const secret = readTokens(workspace)[record.id]
  if (!secret) throw refusal('That automation has no token on file. Rotate it to write one.', 'missing')
  return { url: `https://${secret}@${HOOK_HOST}/automations/${record.id.replace(/^aut_/, '')}` }
}

function patch({ workspace, id, change, probes } = {}) {
  const records = readRecords(workspace)
  const at = records.findIndex((entry) => entry.id === String(id || ''))
  if (at < 0) throw refusal('That automation is not in this workspace.', 'not_found')
  records[at] = change({ ...records[at] })
  writeRecords(workspace, records)
  return read({ workspace, probes })
}

/**
 * One delivery, kept for seven days, five at most (§10.5).
 *
 * Written by whatever received the request — the run writer, or the webhook
 * receiver that does not exist yet (ENTITY-95). The panel is why this feature exists: without the 401
 * row, a webhook that stopped working looks identical to a repository that
 * stopped opening pull requests.
 */
function recordDelivery({ workspace, id, delivery, probes } = {}) {
  const entry = deliveryOf(delivery)
  if (!entry) throw refusal('A delivery needs a time and an event.', 'invalid')
  return patch({
    workspace,
    id,
    probes,
    change: (record) => ({
      ...record,
      deliveries: [...record.deliveries, entry]
        .filter((row) => Date.now() - Date.parse(row.at) < KEEP_MS)
        .slice(-MAX_DELIVERIES),
    }),
  })
}

function readDeliveries({ workspace, id } = {}) {
  const record = readRecords(workspace).find((entry) => entry.id === String(id || ''))
  if (!record) throw refusal('That automation is not in this workspace.', 'not_found')
  return { deliveries: record.deliveries }
}

/**
 * The row's last-run cell, stamped when a run starts (`Run now`) or whenever the
 * run writer finishes one. Without it the list would show `never ran` beside a run
 * that is visibly in the history.
 */
function ran({ workspace, id, lastRun, probes } = {}) {
  const entry = lastRunOf({ at: new Date().toISOString(), ok: true, ms: 0, ...lastRun })
  if (!entry) throw refusal('A run needs a time.', 'invalid')
  return patch({
    workspace,
    id,
    probes,
    change: (record) => {
      /* Settling a run (its second write) keeps the receipt its start wrote: two
         writers can settle the same run — the scheduler and a window — and neither
         may drop the caught-up firing the other recorded. */
      const same = entry.runId && record.lastRun?.runId === entry.runId
      return {
        ...record,
        lastRun: same && !entry.caughtUpFrom ? { ...entry, caughtUpFrom: record.lastRun.caughtUpFrom } : entry,
      }
    },
  })
}

/**
 * The scheduler's write: what it did with one occurrence, and — when it started a
 * run — that run's start stamp, in the same write, so no reader can see a firing
 * without its run or a run without its firing.
 */
function fired({ workspace, id, firing, lastRun, probes } = {}) {
  const entry = lastFiringOf({ at: new Date().toISOString(), ...firing })
  if (!entry) throw refusal('A firing needs the occurrence it answers.', 'invalid')
  const run = lastRun ? lastRunOf({ at: new Date().toISOString(), ok: true, ms: 0, ...lastRun }) : null
  return patch({
    workspace,
    id,
    probes,
    change: (record) => ({ ...record, lastFiring: entry, ...(run ? { lastRun: run } : {}) }),
  })
}

/**
 * The record's side of deleting runs: `lastRun` follows the newest run that is
 * left, and the deleted one's start stays *answered*.
 *
 * `next` is the newest remaining run of this automation as `lastRun` holds it,
 * or `null` when none is left. It is only written when the run `lastRun` named
 * is among the deleted — an older run going does not change the cell. The mark
 * (`answeredUntil`) is what stops the clock from owing again the firing the
 * deleted run answered: `lastRun` moves backwards here, and nothing else may.
 */
function forgetRuns({ workspace, id, runIds, next, probes } = {}) {
  const gone = new Set((Array.isArray(runIds) ? runIds : []).map(String))
  return patch({
    workspace,
    id,
    probes,
    change: (record) => {
      if (!record.lastRun?.runId || !gone.has(record.lastRun.runId)) return record
      const marks = [record.answeredUntil, record.lastRun.at].filter((value) => Number.isFinite(Date.parse(value || '')))
      const answeredUntil = marks.sort((a, b) => Date.parse(b) - Date.parse(a))[0] || ''
      return { ...record, lastRun: next ? lastRunOf(next) : null, answeredUntil }
    },
  })
}

module.exports = {
  FILE,
  TOKEN_FILE,
  STATUSES,
  OUTPUTS,
  PRIORITIES,
  EXECUTORS,
  AUTO_CAP,
  ICONS,
  dispatchOf,
  dispatchGaps,
  POST_MODES,
  postOf,
  defaultPick,
  WEBHOOK_EVENTS,
  read,
  create,
  update,
  remove,
  setStatus,
  rotate,
  token,
  recordDelivery,
  readDeliveries,
  ran,
  fired,
  forgetRuns,
  triggerOf,
  onceInstant,
}
