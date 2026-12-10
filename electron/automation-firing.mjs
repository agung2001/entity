/**
 * When an automation fires — the one arithmetic the scheduler and the page share.
 *
 * Two processes ask the same question. The main process asks it on a clock
 * (`electron/automation-scheduler.cjs`), to decide whether a record is due; the
 * renderer asks it on every read, to draw Next firings, the month grid and the
 * `missed` chip (`src/lib/schedule.js` re-exports everything here). If the two had
 * their own copies, the page could promise 07:00 while the scheduler fired at
 * 00:00, which is the bug this file exists to make impossible (ENTITY-94).
 *
 * It lives in `electron/` because that is the folder the packaged app ships, and
 * it is ESM with no imports so the renderer can bundle it as it is. The main
 * process reaches it with `import()`.
 *
 * **The stored zone is the clock.** A schedule says `07:00` in `trigger.tz`, so
 * a firing is 07:00 *in that zone* on every machine that reads the record. A
 * record with no zone (or one this runtime does not know) falls back to the
 * runtime's own zone, which is what every record meant before the zone was read.
 */

export const WEEKDAYS = [
  { n: 1, short: 'Mon', long: 'Monday' },
  { n: 2, short: 'Tue', long: 'Tuesday' },
  { n: 3, short: 'Wed', long: 'Wednesday' },
  { n: 4, short: 'Thu', long: 'Thursday' },
  { n: 5, short: 'Fri', long: 'Friday' },
  { n: 6, short: 'Sat', long: 'Saturday' },
  { n: 0, short: 'Sun', long: 'Sunday' },
]
const WEEKDAY_NUMBERS = WEEKDAYS.map((day) => day.n)

/** The five events a webhook may deliver on, in the order the pill row draws them. */
export const WEBHOOK_EVENTS = [
  'pull_request.opened',
  'pull_request.synchronize',
  'pull_request.closed',
  'issue.created',
  'push',
]

/* `0` is any time. The same four values `electron/automations-store.cjs` accepts. */
export const CATCH_UP_WINDOWS = [0, 6, 24, 72]

/**
 * How late a firing may start and still be *on time*: four of the scheduler's
 * 30 s ticks. Inside it a firing runs whatever the catch-up setting says — the
 * setting is about a firing that was **missed**, and a tick that lands at
 * 07:00:20 missed nothing.
 */
export const ON_TIME_MS = 2 * 60_000

/** The runtime's own zone — what a new record is stamped with. */
export function timeZoneName() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

const ZONES = new Map()
/** A zone this runtime can compute in, or `''` for the runtime's own. */
export function zoneOf(tz) {
  const zone = String(tz || '').trim()
  if (!zone) return ''
  if (!ZONES.has(zone)) {
    let ok = false
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: zone })
      ok = true
    } catch {
      ok = false
    }
    ZONES.set(zone, ok)
  }
  return ZONES.get(zone) ? zone : ''
}

const PARTS = new Map()
/** The wall clock of `ms` in `zone`: `{ y, m, d, h, min, s }`, month 0-based. */
function wallOf(ms, zone) {
  let format = PARTS.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      ...(zone ? { timeZone: zone } : {}),
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    PARTS.set(zone, format)
  }
  const parts = {}
  for (const { type, value } of format.formatToParts(new Date(ms))) parts[type] = value
  return {
    y: Number(parts.year),
    m: Number(parts.month) - 1,
    d: Number(parts.day),
    h: Number(parts.hour) % 24,
    min: Number(parts.minute),
    s: Number(parts.second),
  }
}

/** How far `zone` is ahead of UTC at the instant `ms`. */
function offsetAt(ms, zone) {
  const wall = wallOf(ms, zone)
  return Date.UTC(wall.y, wall.m, wall.d, wall.h, wall.min, wall.s) - (ms - (((ms % 1000) + 1000) % 1000))
}

/**
 * The instant a wall clock names in `zone`. Two passes, because the offset at the
 * guess can differ from the offset at the answer across a DST change. A clock
 * inside a spring-forward gap (02:30 on the night 02:00 becomes 03:00) does not
 * exist, so it fires an hour later on the wall, the way calendars do it.
 */
function instantOf(y, m, d, h, min, zone) {
  const wanted = Date.UTC(y, m, d, h, min)
  const first = wanted - offsetAt(wanted, zone)
  const second = wanted - offsetAt(first, zone)
  const wall = wallOf(second, zone)
  return new Date(wall.h === h && wall.min === min ? second : first)
}

/**
 * The calendar day `index` days after the zone's own today: its date and weekday.
 * Date arithmetic in UTC never meets a DST hour, so stepping a day is exact.
 */
function dayOf(today, index) {
  const date = new Date(Date.UTC(today.y, today.m, today.d + index))
  return { y: date.getUTCFullYear(), m: date.getUTCMonth(), d: date.getUTCDate(), weekday: date.getUTCDay() }
}

export const isTime = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''))

const hoursOf = (value) => {
  const n = Math.round(Number(value))
  return Number.isInteger(n) && n >= 1 && n <= 24 ? n : 0
}

/** Days Monday-first, deduplicated, bounded to the seven that exist. */
export function normaliseDays(list) {
  const seen = new Set()
  for (const entry of Array.isArray(list) ? list : []) {
    const n = Math.round(Number(entry))
    if (WEEKDAY_NUMBERS.includes(n)) seen.add(n)
  }
  /* Sunday first in the sort so `[0,3,5]` reads `Mon, Wed, Sun` in the week's
     own order rather than in the order a caller happened to send. */
  return WEEKDAYS.filter((day) => seen.has(day.n)).map((day) => day.n)
}

/**
 * A trigger, validated and normalised — or `null` when it cannot fire.
 *
 * `null` is the answer the dialog's Create button reads: an automation with no
 * valid time is a form with a gap, not a record with a guess in it.
 */
export function normaliseTrigger(raw) {
  if (!raw || typeof raw !== 'object') return null
  const kind = raw.kind === 'webhook' ? 'webhook' : raw.kind === 'schedule' ? 'schedule' : ''
  if (kind === 'webhook') {
    const events = (Array.isArray(raw.events) ? raw.events : []).filter((event) =>
      WEBHOOK_EVENTS.includes(String(event)),
    )
    return {
      kind: 'webhook',
      url: String(raw.url || ''),
      events: [...new Set(events)],
      tokenRef: String(raw.tokenRef || ''),
    }
  }
  if (kind !== 'schedule') return null

  const time = raw.time || {}
  let clock = null
  if (time.kind === 'every') {
    const hours = hoursOf(time.hours)
    if (!hours) return null
    clock = { kind: 'every', hours }
  } else {
    if (!isTime(time.time)) return null
    clock = { kind: 'at', time: String(time.time) }
  }

  const days = raw.days || {}
  const weekly = normaliseDays(days.daysOfWeek)
  /* A weekly schedule with no day ticked never fires, so it is a form gap, not
     a record: `every` is the only shape that needs no days. */
  if (days.kind === 'weekly' && !weekly.length) return null

  return {
    kind: 'schedule',
    time: clock,
    days: days.kind === 'weekly' ? { kind: 'weekly', daysOfWeek: weekly } : { kind: 'every' },
    tz: String(raw.tz || timeZoneName()),
  }
}

/** Is this trigger complete enough to fire on its own? */
export const canFire = (trigger) => Boolean(normaliseTrigger(trigger))

/** The clock firings of one day-set, around `now`, in the record's own zone. */
function clockFirings(model, now, fromIndex, toIndex) {
  const zone = zoneOf(model.tz)
  const [hour, minute] = model.time.time.split(':').map(Number)
  const wanted = model.days.kind === 'every' ? WEEKDAY_NUMBERS : model.days.daysOfWeek
  const today = wallOf(now.getTime(), zone)
  const out = []
  const step = fromIndex <= toIndex ? 1 : -1
  for (let index = fromIndex; step > 0 ? index <= toIndex : index >= toIndex; index += step) {
    const day = dayOf(today, index)
    if (!wanted.includes(day.weekday)) continue
    out.push(instantOf(day.y, day.m, day.d, hour, minute, zone))
  }
  return out
}

/**
 * The next `count` firings, exactly `count` of them or none.
 *
 * Derived on every read and never stored (§8): a saved next-run goes stale the
 * moment the clock moves, and then the list lies about the one thing it is for.
 *
 * `anchor` is what a paused automation resumes from — an interval counts on from
 * the last run rather than from "now", so pausing and resuming does not slide the
 * cadence (`§F5a`). For a clock schedule the anchor is irrelevant: 07:00 is 07:00.
 */
export function nextRuns(trigger, { from = new Date(), anchor = null, count = 2 } = {}) {
  const model = normaliseTrigger(trigger)
  if (!model || model.kind !== 'schedule') return []
  const now = new Date(from)

  if (model.time.kind === 'every') {
    const step = model.time.hours * 3_600_000
    const start = anchor ? new Date(anchor) : now
    let when = start.getTime() + step
    /* an anchor far in the past (a paused automation, a long sleep) steps forward
       instead of returning a row in the past */
    while (when <= now.getTime()) when += step
    return Array.from({ length: count }, (_, index) => new Date(when + index * step))
  }

  /* a day back to a fortnight forward covers every weekday, a DST hour and a
     month boundary; a schedule that cannot fit its firings in that window is a
     bug in the model, and `[]` says so rather than inventing one. */
  const runs = clockFirings(model, now, -1, 15 + count * 7).filter((when) => when.getTime() > now.getTime())
  return runs.length >= count ? runs.slice(0, count) : runs
}

/**
 * The most recent firing at or before `from`, or `null`.
 *
 * The same schedule as `nextRuns`, in the direction a missed firing needs: a
 * laptop shut over 07:00 owes *that* firing, and which one it was is a derivation
 * like every other firing here, never a stored fact.
 */
export function previousFiring(trigger, { from = new Date(), anchor = null } = {}) {
  const model = normaliseTrigger(trigger)
  if (!model || model.kind !== 'schedule') return null
  const now = new Date(from)

  if (model.time.kind === 'every') {
    /* An interval's firings are `anchor + n * step`, so without an anchor there is
       no history to be late for. */
    if (!anchor) return null
    const step = model.time.hours * 3_600_000
    const start = new Date(anchor).getTime()
    if (!Number.isFinite(start)) return null
    return new Date(start + Math.floor((now.getTime() - start) / step) * step)
  }

  /* a day ahead (a zone east of this one is already tomorrow) to 8 days back */
  return clockFirings(model, now, 1, -8).find((when) => when.getTime() <= now.getTime()) || null
}

/**
 * Every firing inside a window — what the month grid draws (§2.13).
 *
 * The same arithmetic as `nextRuns`, in the other direction: the month is a
 * projection of the one trigger, never a second store, so a chip and its row
 * cannot disagree. `from` is inclusive, `to` is exclusive.
 */
export function runsBetween(trigger, from, to) {
  const model = normaliseTrigger(trigger)
  if (!model || model.kind !== 'schedule') return []
  const start = new Date(from)
  const end = new Date(to)
  if (!(end.getTime() > start.getTime())) return []

  if (model.time.kind === 'every') {
    const step = model.time.hours * 3_600_000
    const out = []
    for (let when = start.getTime(); when < end.getTime(); when += step) out.push(new Date(when))
    return out
  }

  /* one day either side of the window, in the record's zone, and nothing longer
     than a year: the grid asks for a month */
  const days = Math.min(400, Math.ceil((end.getTime() - start.getTime()) / 86_400_000) + 2)
  return clockFirings(model, start, -1, days).filter(
    (when) => when.getTime() >= start.getTime() && when.getTime() < end.getTime(),
  )
}

const stamp = (value) => {
  const ms = Date.parse(String(value || ''))
  return Number.isFinite(ms) ? ms : null
}

/**
 * What an interval counts on from: the occurrence the scheduler fired when the
 * last run was the scheduler's, else the last run itself (`Run now` restarts the
 * cadence), else the moment the record was made. The occurrence rather than the
 * run's own start, so a tick that lands 20 s late does not slide every later
 * firing by 20 s.
 */
export function anchorOf(record) {
  const firing = record?.lastFiring
  if (firing?.occurrence && firing.runId && firing.runId === record?.lastRun?.runId) return firing.occurrence
  return record?.lastRun?.at || record?.createdAt || null
}

/**
 * The instant before which every firing is already answered for: the last run,
 * the last occurrence the scheduler acted on (it may have skipped it), or the
 * moment the record was made. `null` is a record with no history at all.
 */
function dischargedAt(record) {
  const marks = [stamp(record?.lastRun?.at), stamp(record?.lastFiring?.occurrence), stamp(record?.createdAt)]
    .filter((value) => value !== null)
  return marks.length ? Math.max(...marks) : null
}

/**
 * The firing a record owes, and why it did not run — `null` when it owes none.
 *
 * One run per record, always the most recent firing: no queue and no cap. A
 * laptop shut for three days owes **one** run, never three.
 *
 * `late` says whether the firing is still on time (`ON_TIME_MS`). An on-time
 * firing runs whatever the catch-up setting says. A late one answers to it, in
 * the order the causes matter: the record's own setting (`skipped`), the fleet
 * (`no_machine`), and the clock (`too_old`). `cause: ''` is a firing that is owed
 * and may run now — the scheduler will start it, so it is not missed yet.
 */
export function owedFiring(record, now = new Date()) {
  if (!record || record.status !== 'active') return null
  if (record.trigger?.kind !== 'schedule') return null
  const at = new Date(now).getTime()
  const since = dischargedAt(record)
  const owed = previousFiring(record.trigger, { from: at, anchor: anchorOf(record) })
  if (!owed) return null
  /* one comparison, and the whole loop stops: a firing at or before the last
     answer has already been discharged. */
  if (since !== null && owed.getTime() <= since) return null
  const late = at - owed.getTime() > ON_TIME_MS
  /* a record with no history at all owes no past firing, only the one on the clock */
  if (since === null && late) return null

  const blocked = record.blocked === true || record.status === 'blocked'
  if (!late) return { at: owed, late, cause: blocked ? 'no_machine' : '' }
  if (record.catchUp === false) return { at: owed, late, cause: 'skipped' }
  if (blocked) return { at: owed, late, cause: 'no_machine' }
  const hours = Number(record.catchUpWindow)
  const windowHours = CATCH_UP_WINDOWS.includes(hours) ? hours : 24
  if (windowHours > 0 && at - owed.getTime() > windowHours * 3_600_000) {
    return { at: owed, late, cause: 'too_old' }
  }
  return { at: owed, late, cause: '' }
}

/**
 * What an automation that writes is told, once, in the instructions it is given.
 *
 * A page an automation produces is read on the shelf, and the shelf renders Markdown
 * as **source** (the brief rule, `DESIGN.md` → *A brief is HTML*). So a run that
 * writes must write HTML, and this sentence is how the rule reaches the harness: it
 * rides on the turn's own instruction block, not on the member's prompt, which stays
 * theirs to edit. `output: 'run_only'` never carries it — a run that writes nothing is
 * not told how to write.
 */
export const ARTIFACT_RULE =
  'This is an automation run. If it produces a page, write it as **one self-contained HTML file** under the workspace\'s `artifacts/` folder (for example `artifacts/reports/2025-03-12.html`) — the shelf renders Markdown as source, so a `.md` page is unreadable there. One file per run, named so runs sort in order; do not rewrite an older run\'s page.'

/**
 * The note one record's turn carries — the same for `Run now` and for the clock,
 * because both call this and nothing else composes it.
 */
export const noteFor = (record) => (record?.output === 'artifact' ? ARTIFACT_RULE : '')
