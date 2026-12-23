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

import { artifactRefsIn, normaliseArtifactRef } from './artifact-refs.mjs'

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

/** `2026-12-15`, and a day the calendar actually has — `2026-02-30` is not one. */
export function isDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''))
  if (!match) return false
  const [y, m, d] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])]
  const date = new Date(Date.UTC(y, m, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m && date.getUTCDate() === d
}

/** The calendar day `ms` falls on in `tz`, as `YYYY-MM-DD` — what a date input holds. */
export function dayIn(ms, tz = '') {
  const wall = wallOf(new Date(ms).getTime(), zoneOf(tz))
  return `${wall.y}-${String(wall.m + 1).padStart(2, '0')}-${String(wall.d).padStart(2, '0')}`
}

/* Ceilings for a flexible schedule: a day has 24 readable slots, and a run
   interval shorter than 15 minutes would skip more occurrences than it fires. */
export const MAX_TIMES = 24
export const MIN_INTERVAL_MINUTES = 15
export const MAX_INTERVAL_MINUTES = 1440
/* Calendar intervals are a day mode (`days.kind: 'interval'`) on a wall clock,
   not a count of minutes: months do not have fixed lengths and DST changes a
   day's seconds. `every` is bounded per unit so a typo cannot save a schedule
   nobody meant. */
export const CALENDAR_INTERVAL_UNITS = ['days', 'weeks', 'months']
export const MAX_CALENDAR_INTERVAL = { days: 365, weeks: 52, months: 12 }

/** Canonical clock times: non-empty, <= MAX_TIMES, valid, deduped and sorted. */
function timesOf(time) {
  if (Array.isArray(time.times)) {
    if (!time.times.length || time.times.length > MAX_TIMES) return null
    const seen = new Set()
    for (const entry of time.times) {
      if (!isTime(entry)) return null
      seen.add(String(entry))
    }
    return [...seen].sort()
  }
  return isTime(time.time) ? [String(time.time)] : null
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
    /* Canonical is minutes; legacy `hours` (1..24) still reads and upgrades. */
    if (time.minutes !== undefined) {
      const minutes = Number(time.minutes)
      if (!Number.isInteger(minutes) || minutes < MIN_INTERVAL_MINUTES || minutes > MAX_INTERVAL_MINUTES) return null
      clock = { kind: 'every', minutes }
    } else {
      const hours = Number(time.hours)
      if (!Number.isInteger(hours) || hours < 1 || hours > 24) return null
      clock = { kind: 'every', minutes: hours * 60 }
    }
  } else {
    const times = timesOf(time)
    if (!times) return null
    clock = { kind: 'at', times }
  }

  const days = raw.days || {}
  const tz = String(raw.tz || timeZoneName())
  /* A once-trigger is a day mode, not a trigger kind (ENTITY-106): the clock and
     the zone stay, so the sentence, the month and the scheduler keep one path.
     It needs a real date and one clock time — an interval that fires once, or a
     once-trigger with several times of day, is not a shape anybody can read. */
  if (days.kind === 'once') {
    if (clock.kind !== 'at' || clock.times.length !== 1 || !isDate(days.date)) return null
    return { kind: 'schedule', time: clock, days: { kind: 'once', date: String(days.date) }, tz }
  }
  /* A calendar interval keeps its wall clock and names a start date: the phase
     of "every 2 weeks" has to mean the same thing on every machine that reads
     the record, and months need a calendar rather than a minute count. */
  if (days.kind === 'interval') {
    if (clock.kind !== 'at' || clock.times.length !== 1) return null
    const unit = CALENDAR_INTERVAL_UNITS.includes(String(days.unit)) ? String(days.unit) : ''
    if (!unit) return null
    const every = Number(days.every)
    if (!Number.isInteger(every) || every < 1 || every > MAX_CALENDAR_INTERVAL[unit]) return null
    if (!isDate(days.anchor)) return null
    return {
      kind: 'schedule',
      time: clock,
      days: { kind: 'interval', every, unit, anchor: String(days.anchor) },
      tz,
    }
  }
  /* An interval counts minutes from its anchor; weekdays would imply a second
     cadence nobody reads, so it always runs every day. */
  if (clock.kind === 'every') {
    return { kind: 'schedule', time: clock, days: { kind: 'every' }, tz }
  }
  const weekly = normaliseDays(days.daysOfWeek)
  /* A weekly schedule with no day ticked never fires, so it is a form gap, not
     a record: `every` is the only shape that needs no days. */
  if (days.kind === 'weekly' && !weekly.length) return null

  return {
    kind: 'schedule',
    time: clock,
    days: days.kind === 'weekly' ? { kind: 'weekly', daysOfWeek: weekly } : { kind: 'every' },
    tz,
  }
}

/** Is this trigger complete enough to fire on its own? */
export const canFire = (trigger) => Boolean(normaliseTrigger(trigger))

/** The one instant a once-model names, in its own zone. */
function onceInstant(model) {
  const [y, m, d] = model.days.date.split('-').map(Number)
  const [hour, minute] = model.time.times[0].split(':').map(Number)
  return instantOf(y, m - 1, d, hour, minute, zoneOf(model.tz))
}

/** The calendar parts of an interval trigger's anchor date. */
function anchorDateOf(days) {
  const [y, m, d] = String(days.anchor).split('-').map(Number)
  return { y, m: m - 1, d }
}

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
}

/** The calendar day of occurrence `index`, anchored at the trigger's start day. */
function intervalDate(days, index) {
  const anchor = anchorDateOf(days)
  if (days.unit === 'months') {
    const total = anchor.y * 12 + anchor.m + index * days.every
    const y = Math.floor(total / 12)
    const m = ((total % 12) + 12) % 12
    /* Jan 31 -> Feb 28, then Mar 31: clamp to the month's last day but never
       drift the anchor's own day-of-month. */
    return { y, m, d: Math.min(anchor.d, daysInMonth(y, m)) }
  }
  const step = days.unit === 'weeks' ? days.every * 7 : days.every
  const date = new Date(Date.UTC(anchor.y, anchor.m, anchor.d + index * step))
  return { y: date.getUTCFullYear(), m: date.getUTCMonth(), d: date.getUTCDate() }
}

/** The instant of occurrence `index` of a calendar interval. */
function intervalInstant(model, index) {
  const date = intervalDate(model.days, index)
  const [hour, minute] = model.time.times[0].split(':').map(Number)
  return instantOf(date.y, date.m, date.d, hour, minute, zoneOf(model.tz))
}

/** A guess at the occurrence index around `ms`, before exact adjustment. */
function intervalApproxIndex(model, ms) {
  const zone = zoneOf(model.tz)
  const wall = wallOf(ms, zone)
  const anchor = anchorDateOf(model.days)
  if (model.days.unit === 'months') {
    return Math.floor(((wall.y - anchor.y) * 12 + (wall.m - anchor.m)) / model.days.every)
  }
  const step = (model.days.unit === 'weeks' ? model.days.every * 7 : model.days.every) * 86_400_000
  const diff = Date.UTC(wall.y, wall.m, wall.d) - Date.UTC(anchor.y, anchor.m, anchor.d)
  return Math.floor(diff / step)
}

/** First occurrence whose instant is at or after `ms` (never before index 0). */
function intervalIndexAtOrAfter(model, ms) {
  let index = Math.max(0, intervalApproxIndex(model, ms))
  while (index > 0 && intervalInstant(model, index - 1).getTime() >= ms) index -= 1
  while (intervalInstant(model, index).getTime() < ms) index += 1
  return index
}

/** Last occurrence whose instant is at or before `ms`, or null before the anchor. */
function intervalIndexAtOrBefore(model, ms) {
  if (intervalInstant(model, 0).getTime() > ms) return null
  let index = Math.max(0, intervalApproxIndex(model, ms) + 1)
  while (index > 0 && intervalInstant(model, index).getTime() > ms) index -= 1
  while (intervalInstant(model, index + 1).getTime() <= ms) index += 1
  return index
}

/**
 * The instant a once-trigger fires at, or `null` for every other trigger.
 *
 * `15 Dec 09:00` in the trigger's own zone: the same arithmetic as a daily clock,
 * on one day instead of seven.
 */
export function onceAt(trigger) {
  const model = normaliseTrigger(trigger)
  if (!model || model.kind !== 'schedule' || model.days.kind !== 'once') return null
  return onceInstant(model)
}

/** The clock firings of one day-set, around `now`, in the record's own zone. */
function clockFirings(model, now, fromIndex, toIndex) {
  /* One instant, however far ahead or behind: a once-trigger set for March is
     not outside a fortnight's window, it is simply the one firing. Every caller
     filters by its own edge (`> now`, `<= now`, the month). */
  if (model.days.kind === 'once') return [onceInstant(model)]
  if (model.days.kind === 'interval') return []
  const zone = zoneOf(model.tz)
  const clocks = model.time.times.map((value) => value.split(':').map(Number))
  const wanted = model.days.kind === 'every' ? WEEKDAY_NUMBERS : model.days.daysOfWeek
  const today = wallOf(now.getTime(), zone)
  const out = []
  const step = fromIndex <= toIndex ? 1 : -1
  for (let index = fromIndex; step > 0 ? index <= toIndex : index >= toIndex; index += step) {
    const day = dayOf(today, index)
    if (!wanted.includes(day.weekday)) continue
    /* A spring-forward gap can move a later wall time behind an earlier one;
       sort and dedupe inside the day so every caller sees chronological firings. */
    const instants = clocks.map(([hour, minute]) => instantOf(day.y, day.m, day.d, hour, minute, zone))
    instants.sort((a, b) => a.getTime() - b.getTime())
    let last = null
    for (const when of instants) {
      if (last !== null && when.getTime() === last) continue
      out.push(when)
      last = when.getTime()
    }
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

  if (model.days.kind === 'interval') {
    const first = intervalIndexAtOrAfter(model, now.getTime())
    return Array.from({ length: count }, (_, index) => intervalInstant(model, first + index))
  }

  if (model.time.kind === 'every') {
    const step = model.time.minutes * 60_000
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

  if (model.days.kind === 'interval') {
    const index = intervalIndexAtOrBefore(model, now.getTime())
    return index === null ? null : intervalInstant(model, index)
  }

  if (model.time.kind === 'every') {
    /* An interval's firings are `anchor + n * step`, so without an anchor there is
       no history to be late for. */
    if (!anchor) return null
    const step = model.time.minutes * 60_000
    const start = new Date(anchor).getTime()
    if (!Number.isFinite(start)) return null
    return new Date(start + Math.floor((now.getTime() - start) / step) * step)
  }

  /* a day ahead (a zone east of this one is already tomorrow) to 8 days back.
     Multiple times a day means the latest one at or before `now` wins, not the
     first match in the window. */
  let latest = null
  for (const when of clockFirings(model, now, 1, -8)) {
    if (when.getTime() > now.getTime()) continue
    if (!latest || when.getTime() > latest.getTime()) latest = when
  }
  return latest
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

  if (model.days.kind === 'interval') {
    const out = []
    let index = intervalIndexAtOrAfter(model, start.getTime())
    for (;;) {
      const when = intervalInstant(model, index)
      if (when.getTime() >= end.getTime()) break
      out.push(when)
      index += 1
    }
    return out
  }

  if (model.time.kind === 'every') {
    const step = model.time.minutes * 60_000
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
 * the last occurrence the scheduler acted on (it may have skipped it), the mark a
 * deleted run left behind (`answeredUntil`), or the moment the record was made.
 * `null` is a record with no history at all.
 *
 * `answeredUntil` exists because deleting a run rewinds `lastRun` to an older
 * one: without the mark, the firing the deleted run answered would be owed
 * again, and the clock would run it a second time.
 */
function dischargedAt(record) {
  const marks = [
    stamp(record?.lastRun?.at),
    stamp(record?.lastFiring?.occurrence),
    stamp(record?.answeredUntil),
    stamp(record?.createdAt),
  ].filter((value) => value !== null)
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
 * Where a once-trigger stands — `''` for every other record.
 *
 * - `pending` — its instant is still ahead;
 * - `due` — the instant passed and the scheduler may still start it;
 * - `done` — it ran: the clock started its occurrence, or a run began at or
 *   after it. Nothing is scheduled again, and `Run now` still works;
 * - `missed` — it passed without running: the app was shut beyond the window,
 *   catch-up was off, the record was paused through it, or the clock skipped it.
 *   A missed once-trigger is never `done`, whatever else is true of the record.
 *
 * Derived on every read like every other firing fact: a stored `done` would
 * outlive the edit that re-arms the record with a new date.
 */
export function onceState(record, now = new Date()) {
  const at = onceAt(record?.trigger)
  if (!at) return ''
  const time = new Date(now).getTime()
  if (at.getTime() > time) return 'pending'
  const owed = owedFiring(record, now)
  if (owed) return owed.cause ? 'missed' : 'due'
  const firing = record?.lastFiring
  if (firing && stamp(firing.occurrence) === at.getTime()) return firing.outcome === 'started' ? 'done' : 'missed'
  const ran = stamp(record?.lastRun?.at)
  return ran !== null && ran >= at.getTime() ? 'done' : 'missed'
}

/** ±5 s of slack: a turn's last write can land after its exit line. */
const SLACK_MS = 5_000

/** The `artifact://` references a run named in its output — its own evidence. */
function artifactRefsOf(run) {
  const refs = new Set()
  for (const ref of Array.isArray(run?.artifactRefs) ? run.artifactRefs : []) {
    const id = normaliseArtifactRef(ref)
    if (id) refs.add(id)
  }
  for (const id of artifactRefsIn(run?.stdout || '')) refs.add(id)
  return refs
}

/**
 * What a run wrote on the shelf.
 *
 * **Evidence first:** the run's own `artifact://` references and the origin
 * stamp (`artifact.list` carries it) belong to the run even when another run
 * overlaps its clock window. Another run's stamped file never does. The time
 * window is only the fallback for a legacy or silent run that left no evidence —
 * the log records the process, not the files, so the shelf's clock is honest
 * only when there is no rival to mistake it for.
 */
export function artifactsInRun(run, items) {
  const list = items || []
  const id = String(run?.id || run?.runId || '')
  const refs = artifactRefsOf(run)
  const names = new Map()
  for (const item of list) {
    const name = String(item?.name || '')
    if (name) names.set(name, (names.get(name) || 0) + 1)
  }
  const named = (item) => refs.has(item.id) || (refs.has(item.name) && names.get(item.name) === 1)
  const mine = (item) => Boolean(id && item?.origin && item.origin === id)
  const theirs = (item) => Boolean(id && item?.origin && item.origin !== id)
  const sort = (rows) => rows.sort((a, b) => String(a.modifiedAt).localeCompare(String(b.modifiedAt)))

  if (refs.size) {
    return sort(list.filter((item) => named(item) || mine(item)))
  }

  const start = Date.parse(run?.startedAt || '')
  if (!Number.isFinite(start)) return sort(list.filter(mine))
  const end = Date.parse(run?.endedAt || '')
  const finish = Number.isFinite(end) ? end : Number.isFinite(run?.ms) ? start + run.ms : start
  const from = start - 1_000
  const to = finish + SLACK_MS
  return sort(
    list.filter((item) => {
      if (mine(item)) return true
      if (theirs(item)) return false
      const at = Date.parse(item?.modifiedAt || '')
      return Number.isFinite(at) && at >= from && at <= to
    }),
  )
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
 * What an automation whose Output is *a report with work items* is told on top of
 * the artifact rule (ENTITY-105). The report is still a page a person reads; the
 * block inside it is what Entity reads, deterministically, to draw `Dispatch N` —
 * no model re-reads the HTML. The shape lives here, once, so a member never has to
 * remember it and the reader (`electron/automation-items.cjs`) checks the same
 * keys this sentence names.
 */
export const ITEMS_RULE = [
  'This run writes a report with work items. Write the report as described above, and put **one** block inside its HTML, exactly like this:',
  '<script type="application/json" id="entity-items">{"schema":1,"repo":"owner/name","items":[{"id":"F-1","title":"…","priority":"high","kind":"bug","description":"…","acceptance":"…","location":"src/file.js:42"}]}</script>',
  'Rules for the block: plain JSON (no comments, no trailing commas, no HTML entities); `priority` is one of critical, high, medium, low, info; `id` is unique in the report; `description` and `acceptance` must stand alone as the whole spec for whoever picks the item up; `location` (`path:line`) only for code; `repo` only when the work is in one GitHub repository. A run that finds nothing writes `"items":[]`.',
].join('\n')

/* How many parts one post may chain. A sixth reply under your own post is a blog
   post in slices; the reader refuses past it rather than cutting the chain. */
export const POST_PARTS_MAX = 5

/**
 * What an automation whose Output is *Post to Threads* is told on top of the
 * artifact rule (ENTITY-107). The run writes the words; **Entity publishes them** —
 * after a person presses Publish in the Outbox, or on its own only when the record
 * says *Publish automatically*. The model is never handed the publish API, so this
 * sentence says so: a run that tries to post has nothing to post with.
 * `electron/automation-post.cjs` reads the block this names, by rule.
 */
export const POST_RULE = [
  'This run writes a Threads post. Do **not** post it yourself — Entity publishes it. Write a short HTML page as described above that says why this post (the sources, the angle), and put **one** block inside its HTML, exactly like this:',
  '<script type="application/json" id="entity-post">{"schema":1,"posts":[{"text":"…"}]}</script>',
  `Rules for the block: plain JSON (no comments, no trailing commas, no HTML entities); each \`text\` is the post itself, at most 500 characters counted as a reader counts them (an emoji is one), line breaks kept; a chain is several entries, each posted as a reply to the one before, at most ${POST_PARTS_MAX}. Write \`<\\/script>\` for a literal closing tag inside a text.`,
].join('\n')

/** What a Discord or Telegram automation run is told on top of the artifact rule. */
export const MESSAGE_RULE = (connector = 'discord', destination = '') => {
  const discord = connector === 'discord'
  const label = discord ? 'Discord' : 'Telegram'
  const limit = discord
    ? 'at most 2000 characters counted as a reader counts them (an emoji is one), line breaks kept'
    : `at most 4096 characters per part (longer text is split into parts, at most ${POST_PARTS_MAX} in total)`
  return [
    `This run writes a ${label} message${destination ? ` for ${destination}` : ''}. Do **not** post it yourself — Entity sends it after review. Write a short HTML page as described above that says why this message (the sources, the angle), and put **one** block inside its HTML, exactly like this:`,
    '<script type="application/json" id="entity-post">{"schema":1,"posts":[{"text":"…"}]}</script>',
    `Rules for the block: plain JSON (no comments, no trailing commas, no HTML entities); each \`text\` is the message itself, ${limit}; a chain is several entries, each sent in order, at most ${POST_PARTS_MAX}. Write \`<\\/script>\` for a literal closing tag inside a text.`,
  ].join('\n')
}

/**
 * A shared automation's folder on the shared shelf (ENTITY-108):
 * `automations/<slug>` under `<ws>/artifacts/`. The slug is the record's name,
 * folded — the folder a member finds by reading the list — and the id when the
 * name has no letters to fold. A rename starts a new folder; the run summaries
 * keep each run's own paths, so nothing already written is lost.
 */
export function shelfOf(record) {
  const slug = String(record?.name || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '')
  return `automations/${slug || String(record?.id || 'automation').replace(/[^A-Za-z0-9_-]/g, '')}`
}

/**
 * What a **shared** automation that writes is told on top of the artifact rule.
 * The turn's instructions also carry the personal-shelf brief ("never write on the
 * shared shelf"), which is right for a person's own work and wrong for a page the
 * whole workspace asked for — so this sentence names the exception, and the one
 * folder it covers, rather than leaving a harness to pick between two rules.
 */
export const sharedShelfRule = (record, ext = '.html') => {
  const example = ext === '.dashboard' ? '2025-03-12.dashboard' : '2025-03-12.html'
  return `This is a **shared** automation: its output is for the whole workspace. Unlike the personal-shelf rule above, write it on the workspace's SHARED shelf, inside \`${shelfOf(record)}/\` there (for example \`${shelfOf(record)}/${example}\`), and nowhere else on that shelf.`
}

/* The ceiling on how many metrics one dashboard file carries — a dashboard of
   fifty numbers is not a check anybody reads. The parser refuses past it. */
export const DASHBOARD_MAX = 50

/**
 * What an automation whose Output is *Dashboard* is told (ENTITY-108). The run
 * writes only the numbers, targets and sources in one `.dashboard` JSON file per
 * run; Entity checks it deterministically (`electron/automation-dashboard.cjs`)
 * and draws the tiles, charts and on/off-track status itself — no model decides
 * the status, and there is no HTML page or KPI sheet on the record. The targets
 * live as lines in the member's own prompt, the one place to read and change them.
 */
export const DASHBOARD_RULE = [
  'This run writes a dashboard. Do **not** write an HTML page and do not lay out prose: write **one `.dashboard` file** per run under the workspace\'s `artifacts/` folder (for example `artifacts/automations/<slug>/<period>.dashboard`) holding one JSON object, exactly this shape:',
  '{"schema":1,"title":"Weekly KPIs","period":"2026-W50","metrics":[{"key":"mrr","label":"MRR","value":24100,"unit":"USD","target":25000,"direction":"up","source":"Stripe · billing","readAt":"08:04","note":""}]}',
  `Rules for the file: plain JSON (no comments, no trailing commas, no HTML entities); one entry per KPI you were asked to measure, at most ${DASHBOARD_MAX}; \`key\` is unique in the file; \`value\` is a plain number in the KPI's unit (no unit sign, no thousands separators) or \`null\` with a \`note\` saying why it could not be measured — never guess, and never write 0 for unknown; \`target\` is the target you measured it against (a number); \`direction\` is \`up\` (higher is better) or \`down\` (lower is better); \`source\` names where the number came from; \`period\` names the window you measured. Entity checks the file and draws the tiles, target lines, trend and on/off-track status; it never asks a model to judge.`,
].join('\n')

/**
 * The note one record's turn carries — the same for `Run now` and for the clock,
 * because both call this and nothing else composes it. A shared record that writes
 * is also told where its page goes: the shared shelf, in its own folder.
 */
export const noteFor = (record) => {
  if (record?.project) {
    const target = record.projectArtifact || `artifacts/projects/${record.project}/report.html`
    const projectRule = `This run belongs to the project \`${record.project}\`. Rewrite **one pinned self-contained HTML file** on every run — never create a dated sibling: \`${target}\`. The project page links to that one file, so the newest run is always the same link.`
    const base = record.output === 'run_only' ? '' : ARTIFACT_RULE
    return [projectRule, base].filter(Boolean).join('\n\n')
  }
  const shared = record?.scope === 'shared' && record?.output && record.output !== 'run_only'
  if (record?.output === 'dashboard') {
    return [shared ? sharedShelfRule(record, '.dashboard') : '', DASHBOARD_RULE].filter(Boolean).join('\n\n')
  }
  const artifact = shared ? `${ARTIFACT_RULE}\n\n${sharedShelfRule(record)}` : ARTIFACT_RULE
  if (record?.output === 'artifact') return artifact
  if (record?.output === 'items') return `${artifact}\n\n${ITEMS_RULE}`
  if (record?.output === 'post') {
    const connector = record?.post?.connector
    if (connector === 'discord' || connector === 'telegram') {
      return `${artifact}\n\n${MESSAGE_RULE(connector, record?.post?.destination || '')}`
    }
    return `${artifact}\n\n${POST_RULE}`
  }
  return ''
}
