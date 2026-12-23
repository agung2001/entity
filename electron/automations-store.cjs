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
const projectStore = require('./project-store.cjs')
const { emojiOf } = require('./emoji-glyph.cjs')

const FILE = 'automations.json'
/* Its own file, its own mode: a token in `automations.json` would ride along on
   every list read and into every log line that prints one. */
const TOKEN_FILE = 'automations.tokens.json'
const STATUSES = ['active', 'paused', 'archived']
const OUTPUTS = ['run_only', 'artifact', 'items', 'post', 'dashboard']
/*
 * Who a record is for (ENTITY-108). `personal` is every record written before the
 * field existed, and it stays exactly where it always was: a row in
 * `automations.json`, on this machine. `shared` lives in its own synced folder —
 * see "Shared records" below — so an older build reading `automations.json` still
 * reads every row it knows, and never meets a row it would have to drop.
 */
const SCOPES = ['personal', 'shared']
const SHARED_DIR = 'automations'
/* the summaries kept per shared record: the Runs panel reads the
   newest dozen, and the folder must not grow with every run for a year */
const SUMMARY_KEEP = 60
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
  const times = Array.isArray(trigger.time?.times) ? trigger.time.times : [trigger.time?.time]
  const [h, min] = String(times[0] || '').split(':').map(Number)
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
  const prevTimes = Array.isArray(previous?.time?.times)
    ? previous.time.times
    : previous?.time?.time
      ? [previous.time.time]
      : []
  const nextTimes = Array.isArray(trigger.time?.times) ? trigger.time.times : [trigger.time?.time]
  const same =
    previous?.kind === 'schedule' &&
    previous.days?.kind === 'once' &&
    previous.days.date === trigger.days.date &&
    JSON.stringify(prevTimes) === JSON.stringify(nextTimes) &&
    String(previous.tz || '') === String(trigger.tz || '')
  if (same) return
  if (onceInstant(trigger) <= now) {
    throw refusal(`${trigger.days.date} at ${nextTimes[0]} has already passed — pick a date and time ahead of now.`, 'invalid')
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
    /* Canonical is minutes; legacy `hours` (1..24) still reads and upgrades. */
    if (time.minutes !== undefined) {
      const minutes = Number(time.minutes)
      if (!Number.isInteger(minutes) || minutes < 15 || minutes > 1440) return null
      clock = { kind: 'every', minutes }
    } else {
      const hours = Number(time.hours)
      if (!Number.isInteger(hours) || hours < 1 || hours > 24) return null
      clock = { kind: 'every', minutes: hours * 60 }
    }
  } else {
    let times
    if (Array.isArray(time.times)) {
      if (!time.times.length || time.times.length > 24) return null
      const seen = new Set()
      for (const entry of time.times) {
        if (!isTime(entry)) return null
        seen.add(String(entry))
      }
      times = [...seen].sort()
    } else {
      if (!isTime(time.time)) return null
      times = [String(time.time)]
    }
    clock = { kind: 'at', times }
  }
  const days = raw.days || {}
  /* a day mode, not a trigger kind: one date, at one clock, and one time of day */
  if (days.kind === 'once') {
    if (clock.kind !== 'at' || clock.times.length !== 1 || !isDate(days.date)) return null
    return { kind: 'schedule', time: clock, days: { kind: 'once', date: String(days.date) }, tz: text(raw.tz, 80) }
  }
  /* A calendar interval (`every 2 weeks`) is a day mode on a wall clock:
     one time of day, a bounded count and a real anchor date. Mirrors
     `normaliseTrigger` in `automation-firing.mjs`. */
  if (days.kind === 'interval') {
    if (clock.kind !== 'at' || clock.times.length !== 1) return null
    const limits = { days: 365, weeks: 52, months: 12 }
    const unit = Object.hasOwn(limits, String(days.unit)) ? String(days.unit) : ''
    if (!unit) return null
    const every = Number(days.every)
    if (!Number.isInteger(every) || every < 1 || every > limits[unit]) return null
    if (!isDate(days.anchor)) return null
    return {
      kind: 'schedule',
      time: clock,
      days: { kind: 'interval', every, unit, anchor: String(days.anchor) },
      tz: text(raw.tz, 80),
    }
  }
  /* an interval counts minutes from its anchor; days do not apply */
  if (clock.kind === 'every') {
    return { kind: 'schedule', time: clock, days: { kind: 'every' }, tz: text(raw.tz, 80) }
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
  return emojiOf(icon) || DEFAULT_ICON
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
 *   (code only, off by default) the server's orca-board, which clusters,
 *   implements and revises, with Entity reviewing each pull request (ENTITY-111).
 *   `server` is an ssh host — the tunnel's far end — and `reviewer` the entity
 *   whose runs review the pull requests. `checkout` is the person's own clone of
 *   the repository on this machine: review worktrees are made from it, `copy`
 *   names the untracked files each one gets from it (`.env*`) and `setup` the
 *   command run in it before the reviewer (ENTITY-112). Empty `checkout` means
 *   Entity's own clone.
 * - `pick` is the default selection, as the priorities ticked.
 * - `existing` is the rule for issues already open in the tracker: reuse a
 *   unique open match (the default), ask before reusing anything, or always
 *   create new. An explicit `issueKey` on a report item still forces reuse.
 * - `auto` is the opt-in that dispatches without the click, capped.
 */
const DISPATCH_KINDS = ['code', 'general']
const EXISTING_RULES = ['reuse', 'ask', 'create']
const EXECUTORS = ['none', 'entity', 'orca']
const PRIORITIES = ['critical', 'high', 'medium', 'low', 'info']
const AUTO_CAP = 10
/* the untracked files a review worktree needs to run like the person's checkout */
const COPY_DEFAULT = '.env*'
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
  const existing = EXISTING_RULES.includes(String(raw.existing)) ? String(raw.existing) : 'reuse'
  return {
    kind,
    confirmedBy: text(raw.confirmedBy, 200),
    confirmedAt: String(raw.confirmedAt || ''),
    tracker: {
      project: projectKeyOf(raw.tracker?.project),
    },
    executor: {
      type,
      entity: type === 'entity' ? text(executor.entity, 200) : '',
      /* an ssh host from ~/.ssh/config; never starting with `-`, so ssh cannot read it as an option */
      server: text(executor.server, 80).replace(/[^A-Za-z0-9_.-]/g, '').replace(/^[^A-Za-z0-9]+/, ''),
      repo: REPO.test(repo) ? repo : '',
      reviewer: type === 'orca' ? text(executor.reviewer, 200) : '',
      /* a path on this machine; checked against the repository when it is used */
      checkout: type === 'orca' ? text(executor.checkout, 400) : '',
      copy: type === 'orca' ? (executor.copy === undefined ? COPY_DEFAULT : text(executor.copy, 400)) : '',
      setup: type === 'orca' ? text(executor.setup, 400) : '',
    },
    pick: pick.length ? PRIORITIES.filter((p) => pick.includes(p)) : kind ? defaultPick(kind) : [],
    existing,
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
  if (!dispatch?.tracker?.project) gaps.push('pick the project the issues go to')
  const executor = dispatch?.executor || {}
  if (executor.type === 'entity' && !executor.entity) gaps.push('pick the entity that runs the items')
  if (executor.type === 'orca' && !executor.server) gaps.push('name the server (an ssh host)')
  if (executor.type === 'orca' && !executor.repo) gaps.push('name the GitHub repository')
  if (executor.type === 'orca' && !executor.reviewer) gaps.push('pick the reviewer entity')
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
const POST_CONNECTORS = ['threads', 'discord', 'telegram']

function postOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const connector = raw.connector === undefined || raw.connector === '' ? 'threads' : text(raw.connector, 20).toLowerCase()
  if (!POST_CONNECTORS.includes(connector)) return null
  const mode = POST_MODES.includes(String(raw.mode)) ? String(raw.mode) : 'review'
  if (connector === 'threads') {
    const account = text(raw.account, 80).replace(/^@/, '')
    if (!account) return null
    return { account, mode }
  }
  const destination = text(raw.destination, 80)
  if (!destination) return null
  return { connector, destination, mode }
}

function postRefusal(raw) {
  const connector = text(raw?.connector, 20).toLowerCase()
  if (connector === 'discord' || connector === 'telegram') return 'Send a message needs a destination.'
  return 'Post to Threads needs an account to post as.'
}

const scopeOf = (value) => (SCOPES.includes(String(value)) ? String(value) : 'personal')

/**
 * Who owns a record, as the main process saw them when it was written — never a
 * name the window sent. `createdBy` stays the display name it always was; this is
 * what a shared record's permissions compare against (`automation-access.cjs`).
 */
function ownerOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const email = text(raw.email, 200)
  const name = text(raw.name, 200)
  return email || name ? { name, email } : null
}

/** Workspace members an automation is assigned to (ENTITY-139). */
function assigneesOf(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  const seen = new Set()
  for (const entry of raw) {
    const person = ownerOf(entry)
    if (!person) continue
    const key = String(person.email || person.name).toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    const by = ownerOf(entry.assignedBy)
    const at = Number.isFinite(Date.parse(String(entry.assignedAt || ''))) ? String(entry.assignedAt) : ''
    out.push({ ...person, ...(by ? { assignedBy: by } : {}), ...(at ? { assignedAt: at } : {}) })
  }
  return out.slice(0, 100)
}

const isRunnerSource = (raw) => {
  const id = text(raw, 80)
  return /^[A-Za-z0-9_-]{1,80}$/.test(id) ? id : ''
}

/** One stored record. A row with no name, entity or prompt is not a row. */
function recordOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = text(raw.id, 80)
  const name = text(raw.name, NAME_MAX)
  if (!id || !name) return null
  const trigger = triggerOf(raw.trigger)
  if (!trigger) return null
  const project = typeof raw.project === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(raw.project) ? raw.project : ''
  const projectArtifact = text(raw.projectArtifact, 300)
  return {
    id,
    name,
    entity: text(raw.entity, 200),
    prompt: text(raw.prompt, 20_000),
    output: String(raw.output) === 'kpi' ? 'dashboard' : OUTPUTS.includes(String(raw.output)) ? String(raw.output) : 'run_only',
    icon: iconOf(raw.icon),
    trigger,
    status: STATUSES.includes(String(raw.status)) ? String(raw.status) : 'active',
    /* '' is this machine; an alias is the user's own ssh host. */
    machine: text(raw.machine, 120),
    model: text(raw.model, 120),
    /* project-owned runs (ENTITY-114): the project they report to and the one
       pinned artifact path they rewrite; absent on ordinary automations so a
       read/write never adds empty keys to an existing personal row. */
    ...(project ? { project } : {}),
    ...(projectArtifact ? { projectArtifact } : {}),
    catchUp: catchUpOf(raw.catchUp),
    catchUpWindow: catchUpWindowOf(raw.catchUpWindow),
    /* `null` until a person opens Properties → Dispatch; a file without it loads unchanged */
    dispatch: dispatchOf(raw.dispatch),
    /* `null` unless the Output is (or was) Post to Threads; a file without it loads unchanged */
    post: postOf(raw.post),
    /* who it is for; a row written before the field existed is personal (ENTITY-108) */
    scope: scopeOf(raw.scope),
    owner: ownerOf(raw.owner),
    /* A local runner points at the workspace definition it follows (ENTITY-139). */
    ...(isRunnerSource(raw.sourceId) ? { sourceId: isRunnerSource(raw.sourceId) } : {}),
    ...(assigneesOf(raw.assignees).length ? { assignees: assigneesOf(raw.assignees) } : {}),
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
  if (time?.kind === 'at') {
    const times = Array.isArray(time.times) ? time.times : time.time ? [time.time] : []
    return times[0] || '99:99'
  }
  if (time?.kind === 'every') {
    const minutes = Number.isFinite(Number(time.minutes)) ? Number(time.minutes) : Number(time.hours) * 60
    return `~${String(minutes || 0).padStart(4, '0')}`
  }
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

function readPersonal(workspace) {
  const file = fileOf(workspace)
  let body
  try {
    body = fs.readFileSync(file, 'utf8')
  } catch (error) {
    /* No file is an empty workspace: the first create writes one. */
    if (error?.code === 'ENOENT') return { records: [], kept: [], body: null }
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
  /* a row that says `shared` in the personal file is a hand edit or a newer build:
     it is drawn where it lives, as personal, rather than half-moved */
  return { records: records.map((record) => ({ ...record, scope: 'personal' })), kept, body }
}

/*
 * Shared records (ENTITY-108) — one folder beside `entities/`, carried by remote
 * sync (`remote-manifest.cjs` walks `automations/`):
 *
 *   automations/<id>.json             { schema, automation }   the definition
 *   automations/<id>/firing.json      { schema, lastFiring }   the shared server's receipt
 *   automations/<id>/runs/<runId>.json                         one summary per run
 *
 * Three files because three different processes write them, and a file with two
 * writers is a sync conflict waiting for a clock: an owner editing the prompt on a
 * laptop must not collide with the server stamping the 08:00 firing. So the
 * definition is written only by an edit, the receipt only by the shared server
 * (the one runner), and each summary only by the process that ran that run — a
 * run id is unique, so two summaries can never be one file. `lastRun` and
 * `lastFiring` are never in the definition: they are attached on every read.
 *
 * A file that does not parse is named in `unreadable` and never rewritten or
 * removed by a write here, the same promise the personal file's rows get.
 */
const SHARED_FILE = /^([A-Za-z0-9_-]{1,80})\.json$/
const RUN_ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$/

function sharedDirOf(workspace) {
  workspaces.open(workspace)
  return path.join(workspaces.workspaceDir(workspace), SHARED_DIR)
}

function safeId(id) {
  const value = String(id || '')
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(value)) throw refusal('That is not an automation id.', 'invalid')
  return value
}

function sharedPaths(workspace, id) {
  const dir = sharedDirOf(workspace)
  const own = safeId(id)
  return {
    file: path.join(dir, `${own}.json`),
    home: path.join(dir, own),
    firing: path.join(dir, own, 'firing.json'),
    runs: path.join(dir, own, 'runs'),
  }
}

/* The sync walk skips a dot-name, so the staged half of a write never travels:
   a `<file>.<pid>.tmp` beside the record would be pushed as a file of its own. */
function writeSynced(file, value) {
  const body = `${JSON.stringify(value, null, 2)}\n`
  try {
    if (fs.readFileSync(file, 'utf8') === body) return value
  } catch {
    /* a first write */
  }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`)
  fs.writeFileSync(tmp, body, 'utf8')
  fs.renameSync(tmp, file)
  return value
}

function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

const STATES = ['running', 'ok', 'failed', 'stopped']

/** What a member's machine knows of a shared run it did not run (ENTITY-108). */
function summaryOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const runId = text(raw.runId, 120)
  if (!RUN_ID.test(runId) || !Number.isFinite(Date.parse(String(raw.at || '')))) return null
  const run = lastRunOf(raw)
  const person = ownerOf(raw.by)
  const metrics = raw.metrics && typeof raw.metrics === 'object' ? raw.metrics : null
  return {
    ...run,
    runId,
    automation: text(raw.automation, 80),
    endedAt: Number.isFinite(Date.parse(String(raw.endedAt || ''))) ? String(raw.endedAt) : '',
    state: STATES.includes(String(raw.state)) ? String(raw.state) : run.canceled ? 'stopped' : run.ok ? 'ok' : 'failed',
    by: person,
    /* `server` — the shared server fired or ran it; `member` — a member's own Run now */
    where: raw.where === 'server' ? 'server' : 'member',
    wrote: (Array.isArray(raw.wrote) ? raw.wrote : [])
      .map((id) => text(id, 300))
      .filter((id) => id && !id.startsWith('/') && !id.split('/').includes('..'))
      .slice(0, 20),
    metrics:
      metrics?.state === 'metrics'
        ? {
            state: 'metrics',
            period: text(metrics.period, 80),
            artifact: text(metrics.artifact, 300),
            metrics: (Array.isArray(metrics.metrics) ? metrics.metrics : []).slice(0, 50).flatMap((entry) => {
              const key = text(entry?.key, 40)
              if (!key) return []
              const value = typeof entry.value === 'number' && Number.isFinite(entry.value) ? entry.value : null
              return [{ key, value, source: text(entry.source, 300), note: text(entry.note, 1000) }]
            }),
          }
        : metrics?.state === 'unreadable'
          ? { state: 'unreadable', line: Math.max(0, Number(metrics.line) || 0), why: text(metrics.why, 300), artifact: text(metrics.artifact, 300) }
          : null,
  }
}

/** One shared record's summaries, newest first. */
function readSummaries(workspace, id) {
  const { runs } = sharedPaths(workspace, id)
  let names = []
  try {
    names = fs.readdirSync(runs).filter((name) => SHARED_FILE.test(name) || /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.json$/.test(name))
  } catch {
    return []
  }
  return names
    .map((name) => summaryOf(readJsonFile(path.join(runs, name))))
    .filter(Boolean)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.runId.localeCompare(a.runId))
}

function readShared(workspace) {
  const dir = sharedDirOf(workspace)
  let names = []
  try {
    names = fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile() && SHARED_FILE.test(entry.name))
  } catch {
    return { records: [], unreadable: [], summaries: new Map() }
  }
  const records = []
  const unreadable = []
  const summaries = new Map()
  for (const entry of names.map((item) => item.name).sort()) {
    const id = SHARED_FILE.exec(entry)[1]
    const file = `${SHARED_DIR}/${entry}`
    const raw = readJsonFile(path.join(dir, entry))
    const row = raw && typeof raw === 'object' ? raw.automation : null
    const record = raw?.schema === 1 ? recordOf(row) : null
    if (!record || record.id !== id) {
      unreadable.push({
        row: 0,
        file,
        id: row && typeof row === 'object' ? text(row.id, 80) : id,
        name: row && typeof row === 'object' ? text(row.name, NAME_MAX) : '',
        why: !raw ? 'JSON.parse failed — open the file and fix it' : !record ? whyNot(row) : 'its id does not match its file name',
      })
      continue
    }
    /* Workspace records are definitions only (ENTITY-139): old server summaries
       and firing receipts are ignored on read and never attached. */
    const assigned = assigneesOf(row.assignees)
    records.push({
      ...record,
      scope: 'shared',
      sourceId: '',
      ...(assigned.length ? { assignees: assigned } : {}),
      lastRun: null,
      lastFiring: null,
    })
  }
  return { records, unreadable, summaries }
}

/**
 * A local runner is a row in `automations.json` linked to a workspace definition
 * (`sourceId`). On every read its prompt/settings are overlaid from the live
 * workspace definition, so a synced edit reaches every runner without a manual
 * update step; only its local id, state, runs and secrets stay local.
 */
function resolveRunner(record, sharedById) {
  if (!record.sourceId) return record
  const source = sharedById.get(record.sourceId)
  if (!source) {
    return {
      ...record,
      localRunner: true,
      sourceMissing: true,
      source: null,
    }
  }
  const merged = {
    ...source,
    id: record.id,
    scope: 'personal',
    status: record.status,
    statusAt: record.statusAt,
    machine: source.machine || '',
    owner: record.owner || source.owner,
    lastRun: record.lastRun,
    lastFiring: record.lastFiring,
    answeredUntil: record.answeredUntil,
    deliveries: record.deliveries,
    createdAt: record.createdAt || source.createdAt,
    createdBy: record.createdBy || source.createdBy,
    sourceId: source.id,
    source: {
      id: source.id,
      name: source.name,
      owner: source.owner,
      createdBy: source.createdBy,
      createdAt: source.createdAt,
    },
    localRunner: true,
    sourceMissing: false,
    assignees: [],
  }
  if (source.trigger?.kind === 'webhook') {
    merged.trigger = { ...source.trigger, url: urlOf(record.id), tokenRef: `${TOKEN_FILE}#${record.id}` }
  }
  return merged
}

function readFile(workspace) {
  const personal = readPersonal(workspace)
  const shared = readShared(workspace)
  const sharedById = new Map(shared.records.map((record) => [record.id, record]))
  const resolved = personal.records.map((record) => resolveRunner(record, sharedById))
  return {
    records: [...resolved, ...shared.records],
    kept: personal.kept,
    body: personal.body,
    sharedUnreadable: shared.unreadable,
    summaries: shared.summaries,
  }
}

function readRecords(workspace) {
  return readFile(workspace).records
}

/** The definition a workspace file holds: the record minus local/runtime state. */
function definitionOf(record) {
  const { lastRun, lastFiring, summaries, blocked, deliveries, answeredUntil, localRunner, source, sourceMissing, synced, sourceId, ...definition } = record
  return { ...definition, scope: 'shared' }
}

function writeRecords(workspace, automations) {
  const personal = automations
    .filter((record) => record.scope !== 'shared')
    .map(({ summaries, blocked, localRunner, source, sourceMissing, synced, ...record }) => ({ ...record, scope: 'personal' }))
  const shared = automations.filter((record) => record.scope === 'shared')
  /* The rows this build could not read go back exactly as they were: a person
     can fix a hand-edited `25:00`, and a newer build may read what this one
     cannot. They are re-read here, at the write, so no caller can forget them. */
  const { kept, body } = readPersonal(workspace)
  const next = { schema: 1, automations: [...personal, ...kept.map((entry) => entry.row)] }
  /* One record, one write: a write that only touched a shared record leaves the
     personal file alone, and a file that never existed is not created empty.
     `writeJson` is the workspace store's staged rename: a reader never sees half
     a file, and a failed write leaves the previous one whole. */
  if ((body !== null || next.automations.length) && `${JSON.stringify(next, null, 2)}\n` !== body) {
    workspaces.writeJson(fileOf(workspace), next)
  }
  for (const record of shared) {
    writeSynced(sharedPaths(workspace, record.id).file, { schema: 1, automation: definitionOf(record) })
  }
  /* A shared record that is no longer in the list was deleted, or moved back to
     its owner's personal file: its definition and its runtime go together. A file
     that could not be read is not in either list, so it is never removed here. */
  const keep = new Set(shared.map((record) => record.id))
  for (const record of readShared(workspace).records) {
    if (keep.has(record.id)) continue
    const paths = sharedPaths(workspace, record.id)
    fs.rmSync(paths.file, { force: true })
    fs.rmSync(paths.home, { recursive: true, force: true })
  }
  return automations
}

/**
 * Merge one run's facts into its summary — written by whichever process ran it:
 * the start stamp, the exit, and what the run wrote and measured
 * (`automation-shared.cjs`). Fields a later write does not carry are kept, so the
 * exit never erases the files the settle hook found, and the reverse.
 */
function writeSummary({ workspace, id, runId, patch = {} } = {}) {
  const run = String(runId || '')
  if (!RUN_ID.test(run)) throw refusal('That is not a run id.', 'invalid')
  const { runs } = sharedPaths(workspace, id)
  const file = path.join(runs, `${run}.json`)
  const current = readJsonFile(file) || {}
  const defined = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
  const merged = { ...current, ...defined, schema: 1, runId: run, automation: String(id) }
  if (!defined.caughtUpFrom && current.caughtUpFrom) merged.caughtUpFrom = current.caughtUpFrom
  if (!Array.isArray(defined.wrote) && Array.isArray(current.wrote)) merged.wrote = current.wrote
  if (defined.metrics === undefined && current.metrics) merged.metrics = current.metrics
  const summary = summaryOf(merged)
  if (!summary) throw refusal('A run summary needs a start time.', 'invalid')
  writeSynced(file, { schema: 1, ...summary })
  /* the folder keeps the newest SUMMARY_KEEP; the run logs are the runner's own */
  const all = readSummaries(workspace, id)
  for (const old of all.slice(SUMMARY_KEEP)) fs.rmSync(path.join(runs, `${old.runId}.json`), { force: true })
  return summary
}

/** A start stamp reads `running`; anything with an exit says what the exit said. */
function stateOf(entry, settled) {
  if (!settled) return 'running'
  if (entry.canceled) return 'stopped'
  return entry.ok ? 'ok' : 'failed'
}

const settledOf = (entry) => entry.ms > 0 || entry.canceled || entry.exit !== 0 || entry.ok === false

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
  const { records, kept, sharedUnreadable, summaries } = readFile(workspace)
  const items = records
    .map((record) => ({
      ...record,
      blocked: blockedOf(record, probes),
      /* Workspace definitions carry no runtime summaries (ENTITY-139); old
         summary files are not attached. */
      ...(record.scope === 'shared' && (summaries.get(record.id) || []).length
        ? { summaries: (summaries.get(record.id) || []).slice(0, 12) }
        : {}),
    }))
    .sort(compare)
  /* `unreadable` names every row the list could not draw — its position in the
     file, and its id and name when it has them — so the page can say so instead
     of a row vanishing without a word (ENTITY-96). A shared file names itself. */
  const unreadable = [
    ...kept.map(({ row, index, why }) => ({
      row: index + 1,
      id: row && typeof row === 'object' ? text(row.id, 80) : '',
      name: row && typeof row === 'object' ? text(row.name, NAME_MAX) : '',
      why,
    })),
    ...sharedUnreadable,
  ]
  return { automations: items, unreadable }
}

/**
 * One new automation. Every field is validated here, not in the dialog: a second
 * door into the same file must not be able to write half a record.
 */
/** A project an automation names must exist and not be archived/deleted. */
function projectOfRecord(workspace, value, { strict = false } = {}) {
  const slug = text(value, 60)
  if (!slug) return ''
  const found = projectStore.exists({ workspace, slug })
  if (!found) {
    if (strict) throw refusal('That project does not exist.', 'invalid')
    return ''
  }
  if (found.status === 'archived' && strict) {
    throw refusal(`${found.name} is archived — restore it before adding a run.`, 'invalid')
  }
  return found.slug
}

function create({ workspace, automation, probes, actor = null } = {}) {
  const records = readRecords(workspace)
  const name = text(automation?.name, NAME_MAX)
  if (!name) throw refusal('An automation needs a name.', 'invalid')
  /* Names are unique because the rotate confirmation asks the member to type one:
     two `Morning brief`s make that check meaningless (§10.6). */
  if (records.some((entry) => !entry.sourceId && entry.name.toLowerCase() === name.toLowerCase())) {
    throw refusal(`An automation called “${name}” already exists.`, 'conflict')
  }
  const entity = text(automation?.entity, 200)
  if (!entity) throw refusal('An automation needs an entity to run as.', 'invalid')
  const prompt = text(automation?.prompt, 20_000)
  if (!prompt) throw refusal('An automation needs a prompt.', 'invalid')
  const trigger = triggerOf(automation?.trigger)
  if (!trigger) throw refusal('An automation needs a time it can fire at.', 'invalid')
  refusePast(trigger, null)
  const output = String(automation?.output) === 'kpi' ? 'dashboard' : OUTPUTS.includes(String(automation?.output)) ? String(automation.output) : 'run_only'
  const post = postOf(automation?.post)
  if (output === 'post' && !post) throw refusal(postRefusal(automation?.post), 'invalid')
  const scope = scopeOf(automation?.scope)
  const by = ownerOf(actor) || ownerOf({ name: automation?.createdBy })
  const project = projectOfRecord(workspace, automation?.project, { strict: true })
  const projectArtifact = text(automation?.projectArtifact, 300)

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
    ...(project ? { project } : {}),
    ...(projectArtifact ? { projectArtifact } : {}),
    catchUp: catchUpOf(automation?.catchUp),
    catchUpWindow: catchUpWindowOf(automation?.catchUpWindow),
    dispatch: null,
    post,
    scope,
    /* the account the main process saw make it — what a shared record's edit and
       token rights compare against, never a name the window sent */
    owner: by,
    lastRun: null,
    lastFiring: null,
    answeredUntil: '',
    deliveries: [],
    createdBy: text(automation?.createdBy, 200) || by?.name || '',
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
function update({ workspace, id, patch, probes, actor = null } = {}) {
  let records = readRecords(workspace)
  const at = records.findIndex((entry) => entry.id === String(id || ''))
  if (at < 0) throw refusal('That automation is not in this workspace.', 'not_found')
  const record = { ...records[at] }
  const by = ownerOf(actor)
  const wasShared = record.scope === 'shared'
  let scopeMove = ''
  if (record.sourceId) {
    throw refusal('This local runner follows its workspace automation — edit the workspace definition instead.', 'forbidden')
  }

  if (patch?.name !== undefined) {
    const name = text(patch.name, NAME_MAX)
    if (!name) throw refusal('An automation needs a name.', 'invalid')
    if (records.some((entry, index) => index !== at && !entry.sourceId && entry.name.toLowerCase() === name.toLowerCase())) {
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
  if (patch?.icon !== undefined) record.icon = iconOf(patch.icon)
  if (patch?.project !== undefined) {
    const project = projectOfRecord(workspace, patch.project, { strict: true })
    if (project) record.project = project
    else delete record.project
  }
  if (patch?.projectArtifact !== undefined) {
    const artifact = text(patch.projectArtifact, 300)
    if (artifact) record.projectArtifact = artifact
    else delete record.projectArtifact
  }
  if (patch?.output !== undefined) {
    const next = String(patch.output) === 'kpi' ? 'dashboard' : String(patch.output)
    if (!OUTPUTS.includes(next)) throw refusal('That is not an output this automation can write.', 'invalid')
    record.output = next
  }
  if (patch?.post !== undefined) {
    if (patch.post !== null && !postOf(patch.post)) throw refusal(postRefusal(patch.post), 'invalid')
    record.post = postOf(patch.post)
  }
  if (record.output === 'post' && !record.post) throw refusal(postRefusal(record.post || patch?.post), 'invalid')
  if (patch?.scope !== undefined) {
    if (!SCOPES.includes(String(patch.scope))) throw refusal('That is not who an automation can be for.', 'invalid')
    const next = String(patch.scope)
    if (next === 'shared' && !wasShared) {
      scopeMove = 'to-shared'
      /* the person who shared it owns the shared record, unless it already had one */
      record.owner = record.owner || by
      /* the runs it made on this machine stay here, so a firing they answered
         must stay answered on the runner that picks it up */
      const marks = [record.answeredUntil, record.lastRun?.at, record.lastFiring?.occurrence].filter((value) =>
        Number.isFinite(Date.parse(value || '')),
      )
      record.answeredUntil = marks.sort((a, b) => Date.parse(b) - Date.parse(a))[0] || ''
    } else if (next !== 'shared' && wasShared) {
      scopeMove = 'to-personal'
    }
    record.scope = next
    if (next !== 'shared') record.assignees = []
  }
  if (patch?.machine !== undefined) record.machine = text(patch.machine, 120)
  if (patch?.dispatch !== undefined) {
    const next = patch.dispatch === null ? null : dispatchOf({ ...(record.dispatch || {}), ...patch.dispatch })
    if (next?.auto.enabled && dispatchGaps(next).length) {
      throw refusal(`Dispatch cannot run on its own yet — ${dispatchGaps(next).join(', ')}.`, 'invalid')
    }
    if (patch.dispatch?.executor?.type === 'orca' && next?.executor.type !== 'orca') {
      throw refusal('Server agents take code work only — confirm Code first.', 'invalid')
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
  if (scopeMove === 'to-shared') {
    /* Sharing an existing personal automation keeps it running here: a new shared
       definition is minted, and the existing local row becomes its linked runner
       with the same id, runtime and webhook URL. A plain move would drop the
       automation out of Local and stop it until somebody enabled it by hand. */
    const sharedId = newId()
    const shared = { ...record, id: sharedId, scope: 'shared', owner: record.owner || by }
    if (shared.trigger?.kind === 'webhook') {
      shared.trigger = { ...shared.trigger, url: urlOf(sharedId), tokenRef: `${TOKEN_FILE}#${sharedId}` }
      const tokens = readTokens(workspace)
      if (!tokens[sharedId]) {
        tokens[sharedId] = newToken()
        writeTokens(workspace, tokens)
      }
    }
    const runner = runnerRow(shared, {
      id: record.id,
      by,
      owner: record.owner || by,
      createdAt: record.createdAt,
      createdBy: record.createdBy,
      status: record.status,
      statusAt: record.statusAt,
      lastRun: record.lastRun,
      lastFiring: record.lastFiring,
      answeredUntil: record.answeredUntil,
      deliveries: record.deliveries,
    })
    records[at] = runner
    records.push(shared)
  } else if (scopeMove === 'to-personal') {
    /* Moving a definition back to Just me on a machine that already runs it detaches
       that local runner instead of leaving an orphan beside the new personal row.
       The runner keeps its id, history and token; the definition file goes away. */
    const linked = records
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry, index }) => index !== at && entry.sourceId === record.id)
    if (linked.length) {
      const survivor = linked[0].entry
      const detached = {
        ...record,
        id: survivor.id,
        scope: 'personal',
        owner: survivor.owner || record.owner || by,
        status: survivor.status,
        statusAt: survivor.statusAt,
        lastRun: survivor.lastRun || null,
        lastFiring: survivor.lastFiring || null,
        answeredUntil: survivor.answeredUntil || '',
        deliveries: survivor.deliveries || [],
        createdAt: survivor.createdAt || record.createdAt,
        createdBy: survivor.createdBy || record.createdBy,
      }
      if (detached.trigger?.kind === 'webhook') {
        detached.trigger = {
          ...detached.trigger,
          url: urlOf(detached.id),
          tokenRef: `${TOKEN_FILE}#${detached.id}`,
        }
      }
      const linkedAt = new Set(linked.map(({ index }) => index))
      const survivorAt = linked[0].index
      const next = []
      records.forEach((entry, index) => {
        if (index === at) return
        if (index === survivorAt) {
          next.push(detached)
          return
        }
        if (linkedAt.has(index)) return
        next.push(entry)
      })
      records = next
      const tokens = readTokens(workspace)
      let touched = false
      if (tokens[record.id]) {
        delete tokens[record.id]
        touched = true
      }
      for (const { entry } of linked.slice(1)) {
        if (tokens[entry.id]) {
          delete tokens[entry.id]
          touched = true
        }
      }
      if (detached.trigger?.kind === 'webhook' && !tokens[detached.id]) {
        tokens[detached.id] = newToken()
        touched = true
      }
      if (touched) writeTokens(workspace, tokens)
    } else {
      records[at] = record
    }
  } else {
    records[at] = record
  }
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

/** One local runner row linked to a workspace definition (ENTITY-139/141). */
function runnerRow(source, {
  id,
  by = null,
  owner = null,
  createdAt = '',
  createdBy = '',
  status = 'active',
  statusAt = '',
  lastRun = null,
  lastFiring = null,
  answeredUntil = '',
  deliveries = [],
} = {}) {
  const trigger = source.trigger?.kind === 'webhook'
    ? { ...source.trigger, url: urlOf(id), tokenRef: `${TOKEN_FILE}#${id}` }
    : { ...source.trigger }
  return {
    id,
    name: source.name,
    entity: source.entity,
    prompt: source.prompt,
    output: source.output,
    icon: source.icon,
    trigger,
    status: STATUSES.includes(String(status)) ? String(status) : 'active',
    machine: source.machine || '',
    model: source.model || '',
    ...(source.project ? { project: source.project } : {}),
    ...(source.projectArtifact ? { projectArtifact: source.projectArtifact } : {}),
    catchUp: source.catchUp,
    catchUpWindow: source.catchUpWindow,
    dispatch: source.dispatch,
    post: source.post,
    scope: 'personal',
    owner: owner || by,
    sourceId: source.id,
    assignees: [],
    lastRun: lastRun || null,
    lastFiring: lastFiring || null,
    answeredUntil: answeredUntil || '',
    deliveries: Array.isArray(deliveries) ? deliveries : [],
    createdBy: createdBy || by?.name || source.createdBy || '',
    createdAt: createdAt || source.createdAt || new Date().toISOString(),
    statusAt: statusAt || '',
  }
}

/**
 * Enable a workspace automation on this machine (ENTITY-139): a local runner row
 * in `automations.json` with `sourceId` pointing at the workspace definition.
 * Prompt/settings stay resolved live from the definition; this row owns only the
 * local id, state, runs and secrets. Idempotent: one runner per definition.
 */
function enableLocal({ workspace, id, probes, actor = null } = {}) {
  const records = readRecords(workspace)
  const sourceId = String(id || '')
  const existing = records.find((entry) => entry.sourceId === sourceId)
  if (existing) return read({ workspace, probes })
  const source = records.find((entry) => entry.id === sourceId && entry.scope === 'shared')
  if (!source) throw refusal('Only a workspace automation can be enabled on this machine.', 'invalid')
  const by = ownerOf(actor) || ownerOf({ name: source.createdBy })
  const localId = newId()
  const now = new Date().toISOString()
  const runner = runnerRow(source, {
    id: localId,
    by,
    createdAt: now,
    createdBy: by?.name || source.createdBy || '',
  })
  if (runner.trigger?.kind === 'webhook') {
    const tokens = readTokens(workspace)
    tokens[localId] = newToken()
    writeTokens(workspace, tokens)
  }
  writeRecords(workspace, [...records, runner])
  return read({ workspace, probes })
}

/** Assign a workspace automation to workspace members (ENTITY-139). */
function assign({ workspace, id, assignees = [], probes, actor = null } = {}) {
  const records = readRecords(workspace)
  const at = records.findIndex((entry) => entry.id === String(id || ''))
  if (at < 0) throw refusal('That automation is not in this workspace.', 'not_found')
  const record = records[at]
  if (record.scope !== 'shared') throw refusal('Only a workspace automation can be assigned to members.', 'invalid')
  const by = ownerOf(actor)
  const previous = record.assignees || []
  const seen = new Set()
  const next = []
  const now = new Date().toISOString()
  for (const entry of Array.isArray(assignees) ? assignees : []) {
    const person = ownerOf(entry)
    if (!person) continue
    const key = String(person.email || person.name).toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    const old = previous.find((item) => String(item.email || item.name).toLowerCase() === key)
    next.push({
      ...person,
      ...((old?.assignedBy || by) ? { assignedBy: old?.assignedBy || by } : {}),
      assignedAt: old?.assignedAt || now,
    })
  }
  records[at] = { ...record, assignees: next }
  writeRecords(workspace, records)
  return read({ workspace, probes })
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
function ran({ workspace, id, lastRun, probes, by = null, where = 'member' } = {}) {
  const entry = lastRunOf({ at: new Date().toISOString(), ok: true, ms: 0, ...lastRun })
  if (!entry) throw refusal('A run needs a time.', 'invalid')
  const record = readRecords(workspace).find((row) => row.id === String(id || ''))
  if (!record) throw refusal('That automation is not in this workspace.', 'not_found')
  if (record.scope === 'shared') {
    throw refusal('A workspace automation does not run directly — enable it on a machine first.', 'invalid')
  }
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
  const record = readRecords(workspace).find((row) => row.id === String(id || ''))
  if (!record) throw refusal('That automation is not in this workspace.', 'not_found')
  if (record.scope === 'shared') {
    throw refusal('A workspace automation does not run directly — enable it on a machine first.', 'invalid')
  }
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
  const record = readRecords(workspace).find((row) => row.id === String(id || ''))
  if (record?.scope === 'shared') {
    /* the summaries go with the runs; `lastRun` is the newest summary left, so
       only the mark has to be written, and only when the newest one went */
    const { runs } = sharedPaths(workspace, record.id)
    for (const runId of gone) {
      if (RUN_ID.test(runId)) fs.rmSync(path.join(runs, `${runId}.json`), { force: true })
    }
    if (record.lastRun?.runId && gone.has(record.lastRun.runId)) {
      const marks = [record.answeredUntil, record.lastRun.at].filter((value) => Number.isFinite(Date.parse(value || '')))
      const answeredUntil = marks.sort((a, b) => Date.parse(b) - Date.parse(a))[0] || ''
      writeRecords(
        workspace,
        readRecords(workspace).map((row) => (row.id === record.id ? { ...row, answeredUntil } : row)),
      )
    }
    return read({ workspace, probes })
  }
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

/** One shared record's summaries, newest first — `[]` for a personal record. */
function summaries({ workspace, id } = {}) {
  return readSummaries(workspace, safeId(id))
}

module.exports = {
  FILE,
  TOKEN_FILE,
  SHARED_DIR,
  SUMMARY_KEEP,
  SCOPES,
  STATUSES,
  OUTPUTS,
  scopeOf,
  ownerOf,
  assigneesOf,
  summaryOf,
  summaries,
  writeSummary,
  PRIORITIES,
  EXISTING_RULES,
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
  enableLocal,
  assign,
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
