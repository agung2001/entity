/**
 * The trigger model, and the words derived from it.
 *
 * One object is written by the dialog and read by five places: the list row, the
 * page's Triggers panel, its Next-firings panel, the month grid and the schedule
 * preview. Every one of them asks *this* file, so they cannot disagree.
 *
 * There is **no cron string anywhere**. A cron field accepts `* * * * *`, fails
 * silently, and needs a preview line to be usable — so the model is the preview's
 * own input: a time and a set of days, plus the timezone's label. There is
 * nowhere in the dialog to type `*`, which is the point of the feature.
 *
 * The dialog writes every shape the model can express: one or more times of
 * day on a daily/weekly schedule, a minute/hour interval (`time.kind: 'every'`),
 * and a once-on-a-date day mode. Legacy single `time` and `hours` triggers are
 * still accepted on read and normalise to `times` and `minutes`.
 */
import {
  CATCH_UP_WINDOWS,
  WEBHOOK_EVENTS,
  WEEKDAYS,
  CALENDAR_INTERVAL_UNITS,
  anchorOf,
  canFire,
  dayIn,
  isDate,
  isTime,
  MAX_CALENDAR_INTERVAL,
  MAX_INTERVAL_MINUTES,
  MAX_TIMES,
  MIN_INTERVAL_MINUTES,
  nextRuns,
  normaliseDays,
  normaliseTrigger,
  onceAt,
  onceState,
  owedFiring,
  previousFiring,
  runsBetween,
  timeZoneName,
  zoneOf,
} from '../../electron/automation-firing.mjs'

/* The firing arithmetic is shared with the main process's scheduler, so the page
   and the clock cannot disagree about when 07:00 is (ENTITY-94). Everything a
   firing *is* lives there; the words a firing is read in live here. */
export {
  CATCH_UP_WINDOWS,
  WEBHOOK_EVENTS,
  WEEKDAYS,
  CALENDAR_INTERVAL_UNITS,
  anchorOf,
  canFire,
  dayIn,
  isDate,
  isTime,
  MAX_CALENDAR_INTERVAL,
  MAX_INTERVAL_MINUTES,
  MAX_TIMES,
  MIN_INTERVAL_MINUTES,
  nextRuns,
  normaliseDays,
  normaliseTrigger,
  onceAt,
  onceState,
  owedFiring,
  previousFiring,
  runsBetween,
  timeZoneName,
}

export const WEEKDAYS_ONLY = [1, 2, 3, 4, 5]
export const WEEKEND = [6, 0]
export const DEFAULT_TIME = '07:00'
export const NAME_MAX = 96

/** The five glyphs an automation may wear (`NavIcon` keys, §2.12). */
export const ICONS = ['news', 'agent', 'artifact', 'grid', 'mcp']

export const OUTPUTS = ['run_only', 'artifact']

/** `Asia/Jakarta · WIB` — the zone a person recognises, not an IANA id alone. */
export function timeZoneLabel(zone = timeZoneName()) {
  let short = ''
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'short' })
      .formatToParts(new Date())
    short = parts.find((part) => part.type === 'timeZoneName')?.value || ''
  } catch {
    short = ''
  }
  return short && short !== zone ? `${zone} · ${short}` : zone
}

const MISSED_WORDS = { no_machine: 'no machine', skipped: 'skipped', too_old: 'too old' }

/** `in 2 h`, `in 3 d`, `in 1 d 2 h`, `in 45 m`, `now`. */
export function gap(from, to) {
  const ms = new Date(to).getTime() - new Date(from).getTime()
  if (!Number.isFinite(ms) || ms <= 0) return 'now'
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 60) return `in ${Math.max(1, minutes)} m`
  const hours = Math.floor(minutes / 60)
  const restMinutes = minutes % 60
  if (hours < 24) return restMinutes ? `in ${hours} h ${restMinutes} m` : `in ${hours} h`
  const days = Math.floor(hours / 24)
  const restHours = hours % 24
  return restHours ? `in ${days} d ${restHours} h` : `in ${days} d`
}

/* Composed from two formats rather than one: `en-GB` puts a comma between a date
   and a time (`Wed 12 Mar, 07:00`), and every sentence in this feature reads
   `Wed 12 Mar 07:00`. */
const CLOCK = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })
const WEEKDAY_DAY_MONTH = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
/* The same two formats in a record's own zone, built once per zone. */
const ZONED = new Map()
function zoned(tz) {
  const zone = zoneOf(tz)
  if (!zone) return { clock: CLOCK, date: WEEKDAY_DAY_MONTH }
  if (!ZONED.has(zone)) {
    ZONED.set(zone, {
      clock: new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: zone }),
      date: new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone }),
    })
  }
  return ZONED.get(zone)
}
const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short' })
const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const MONTH_DAY = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric' })

/** `07:00`. With a zone, the clock *that zone* reads — a schedule's own time is
    printed beside its zone's name, so it is printed in that zone. */
export const clockOf = (value, tz = '') => zoned(tz).clock.format(new Date(value))
/** `Wed 12 Mar 07:00` — the sentence a preview reads. */
export const stampOf = (value, tz = '') => {
  const format = zoned(tz)
  return `${format.date.format(new Date(value))} ${format.clock.format(new Date(value))}`
}
/** `March 2025`. */
export const monthLabel = (year, monthIndex) =>
  new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(new Date(year, monthIndex, 1))
/** `12 Mar`. */
export const monthDayOf = (value) => MONTH_DAY.format(new Date(value))

/** `a`, `a and b`, `a, b and c` — the sentence list shared by days and times. */
const listWords = (items) => {
  if (!items.length) return ''
  if (items.length === 1) return items[0]
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** The word for a set of weekdays, in the person's own sentence. */
function dayWords(days) {
  if (!days || !days.length) return ''
  const long = WEEKDAYS.filter((day) => days.includes(day.n)).map((day) => day.long)
  return listWords(long)
}

const timeWords = (times) => listWords(times || [])

/** `6 h` / `15 min` — an interval in the unit a person would say it in. */
const intervalWords = (minutes) => {
  const value = Number(minutes) || 0
  return value % 60 === 0 ? `${value / 60} h` : `${value} min`
}

/** `every 2 weeks` / `every week` / `every 2 months` — the calendar cadence. */
const calendarWords = (days) => {
  const value = Number(days?.every) || 1
  const unit = String(days?.unit || 'days')
  return value === 1 ? `every ${unit.replace(/s$/, '')}` : `every ${value} ${unit}`
}

/** `Wednesday` for an anchor date (`YYYY-MM-DD`), in its own calendar. */
const anchorWeekday = (date) => {
  const [y, m, d] = String(date || '').split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return WEEKDAYS.find((entry) => entry.n === day)?.long || ''
}

/** `Runs every 2 weeks on Wednesday at 06:00.` */
const calendarSentence = (days, at) => {
  const head = `Runs ${calendarWords(days)}`
  if (days.unit === 'weeks') return `${head} on ${anchorWeekday(days.anchor)} at ${at}.`
  if (days.unit === 'months') return `${head} on day ${Number(String(days.anchor).slice(8, 10))} at ${at}.`
  return `${head} at ${at}.`
}

/** `Every 2 weeks` / `Every week` / `Every 3 months` — the trigger cell. */
const calendarWhen = (days) => {
  const value = Number(days?.every) || 1
  const unit = String(days?.unit || 'days')
  return value === 1 ? `Every ${unit.replace(/s$/, '')}` : `Every ${value} ${unit}`
}

/**
 * The dials' own model — `{ repeat, times, days, date, every }` — as the trigger
 * it saves. One composition for the editor's preview and the dialog's write, so
 * the sentence under the dials is the record that gets written.
 */
export function scheduleTrigger(dials, tz = timeZoneName()) {
  const repeat =
    dials?.repeat === 'interval'
      ? 'interval'
      : dials?.repeat === 'once' || (!dials?.repeat && dials?.once)
        ? 'once'
        : 'week'
  if (repeat === 'interval') {
    const every = dials?.every || {}
    const value = Number(every.value)
    if (CALENDAR_INTERVAL_UNITS.includes(every.unit)) {
      const times = Array.isArray(dials?.times) ? dials.times : [DEFAULT_TIME]
      const anchor = isDate(dials?.anchor) ? dials.anchor : dayIn(Date.now(), tz)
      return {
        kind: 'schedule',
        time: { kind: 'at', times: [times[0] || DEFAULT_TIME] },
        days: { kind: 'interval', every: Math.round(value), unit: every.unit, anchor },
        tz,
      }
    }
    const minutes = every.unit === 'hours' ? Math.round(value * 60) : Math.round(value)
    return { kind: 'schedule', time: { kind: 'every', minutes }, days: { kind: 'every' }, tz }
  }
  const times = Array.isArray(dials?.times) ? dials.times.map(String) : [DEFAULT_TIME]
  if (repeat === 'once') {
    return {
      kind: 'schedule',
      time: { kind: 'at', times: [times[0] || DEFAULT_TIME] },
      days: { kind: 'once', date: String(dials?.date || '') },
      tz,
    }
  }
  const days = Array.isArray(dials?.days) ? dials.days : WEEKDAYS.map((day) => day.n)
  const daysMode =
    days.length === 7 ? { kind: 'every' } : { kind: 'weekly', daysOfWeek: [...days] }
  return { kind: 'schedule', time: { kind: 'at', times: [...times] }, days: daysMode, tz }
}

/**
 * The reverse of `scheduleTrigger`: a stored trigger (legacy or canonical) as the
 * dials model. Used to seed an edit, so a hand-edited interval opens as an
 * interval instead of silently turning into a daily 07:00 on the next save.
 */
export function dialsFromTrigger(trigger) {
  const allDays = WEEKDAYS.map((day) => day.n)
  const fallbackEvery = { value: 6, unit: 'hours' }
  const model = normaliseTrigger(trigger)
  if (!model || model.kind !== 'schedule') {
    return { repeat: 'week', times: [DEFAULT_TIME], days: allDays, date: '', anchor: '', every: fallbackEvery }
  }
  if (model.days.kind === 'interval') {
    return {
      repeat: 'interval',
      times: [...model.time.times],
      days: allDays,
      date: '',
      anchor: model.days.anchor,
      every: { value: model.days.every, unit: model.days.unit },
    }
  }
  if (model.time.kind === 'every') {
    const minutes = model.time.minutes
    const every =
      minutes % 60 === 0
        ? { value: minutes / 60, unit: 'hours' }
        : { value: minutes, unit: 'minutes' }
    return { repeat: 'interval', times: [DEFAULT_TIME], days: allDays, date: '', every }
  }
  if (model.days.kind === 'once') {
    return {
      repeat: 'once',
      times: [...model.time.times],
      days: allDays,
      date: model.days.date,
      anchor: '',
      every: fallbackEvery,
    }
  }
  return {
    repeat: 'week',
    times: [...model.time.times],
    days: model.days.kind === 'weekly' ? [...model.days.daysOfWeek] : allDays,
    date: '',
    anchor: '',
    every: fallbackEvery,
  }
}

/** A once-trigger already behind `now` — the sentence `Save` refuses with. */
export function pastOnce(trigger, now = new Date()) {
  const at = onceAt(trigger)
  return at && at.getTime() <= new Date(now).getTime()
    ? `${stampOf(at, trigger.tz)} has already passed — pick a date and time ahead of now.`
    : ''
}

const sameSet = (days, set) => days.length === set.length && set.every((n) => days.includes(n))

/**
 * The one sentence generated from the dials, every keystroke, and never stored.
 *
 * It is the whole reason there is no cron field: this is the part anyone reads.
 */
export function previewSentence(trigger) {
  const model = normaliseTrigger(trigger)
  if (!model) return 'Pick a time, and the sentence writes itself.'
  if (model.kind === 'webhook') {
    const events = model.events
    if (!events.length) return 'No event is ticked, so nothing starts a run.'
    return `Runs when ${events.length === 1 ? 'this event arrives' : 'one of these events arrives'}: ${events.join(', ')}.`
  }
  if (model.time.kind === 'every') return `Runs every ${intervalWords(model.time.minutes)}.`
  if (model.days.kind === 'once') {
    return `Runs once, on ${zoned(model.tz).date.format(onceAt(model))} at ${model.time.times[0]}.`
  }
  const at = timeWords(model.time.times)
  if (model.days.kind === 'interval') return calendarSentence(model.days, at)
  if (model.days.kind === 'every') return `Runs every day at ${at}.`
  const days = normaliseDays(model.days.daysOfWeek)
  if (sameSet(days, WEEKDAYS_ONLY)) return `Runs every weekday at ${at}.`
  if (sameSet(days, WEEKEND)) return `Runs every weekend at ${at}.`
  return `Runs on ${dayWords(days)} at ${at}.`
}

/** `Next two · Wed 12 Mar 07:00 · Thu 13 Mar 07:00`. */
export function nextTwoText(runs, tz = '') {
  if (!runs || !runs.length) return 'Next two · nothing scheduled'
  return `Next two · ${runs.map((when) => stampOf(when, tz)).join(' · ')}`
}

/** `Daily 07:00` / `Fridays 16:30` / `Every 6 h` / `Webhook pull_request.opened`. */
export function whenText(trigger) {
  const model = normaliseTrigger(trigger)
  if (!model) return { when: '—', time: '' }
  if (model.kind === 'webhook') {
    return { when: 'Webhook', time: model.events[0] || 'no event' }
  }
  if (model.time.kind === 'every') {
    return { when: `Every ${intervalWords(model.time.minutes)}`, time: '' }
  }
  if (model.days.kind === 'once') return { when: 'Once', time: stampOf(onceAt(model), model.tz) }
  const at = model.time.times.join(', ')
  if (model.days.kind === 'interval') return { when: calendarWhen(model.days), time: at }
  if (model.days.kind === 'every') return { when: 'Daily', time: at }
  const days = normaliseDays(model.days.daysOfWeek)
  if (days.length === 5 && WEEKDAYS_ONLY.every((n) => days.includes(n))) {
    return { when: 'Weekdays', time: at }
  }
  if (days.length === 1) {
    const day = WEEKDAYS.find((entry) => entry.n === days[0])
    return { when: `${day.long}s`, time: at }
  }
  return { when: dayWords(days), time: at }
}

/**
 * The row's trigger cell and the page's Triggers panel, from one record.
 *
 * `off` is paused and archived — the word says the schedule is still there and
 * the reason nothing fires is a person, not a missing time. `never ran` is a
 * record with no last run, which is a fact and not an em dash.
 */
export function triggerLine(record, now = new Date()) {
  const { when, time } = whenText(record?.trigger)
  /* `blocked` is the derived state (`src/stores/automations.js`), never a stored
     status: a record it is true for is still `active` on disk. */
  const blocked = record?.blocked === true || record?.status === 'blocked'
  const status = blocked ? 'blocked' : String(record?.status || 'active')
  const off = status === 'paused' || status === 'archived'
  const runs = off || blocked ? [] : nextRuns(record?.trigger, { from: now })
  const once = onceState(record, now)
  let detail = ''
  if (off) detail = 'off'
  else if (blocked) detail = 'needs a machine'
  /* a once-trigger that ran is finished, not "no next firing": nothing is wrong */
  else if (once === 'done') detail = 'done'
  else if (once === 'missed' || once === 'due') detail = ''
  /* a webhook has no clock to be "in 2 h" from — the event decides when it runs */
  else if (record?.trigger?.kind === 'webhook') detail = ''
  else if (!runs.length) detail = record?.lastRun ? 'no next firing' : 'never ran'
  else if (!record?.lastRun) detail = 'never ran'
  else detail = gap(now, runs[0])
  return { when, time, detail }
}

/** `41 s`, `1 m 12 s`, `2 m 05 s` — never more precision than a second. */
export function duration(ms) {
  const total = Math.max(0, Math.round(Number(ms) || 0) / 1000)
  if (total < 60) return `${Math.round(total)} s`
  const minutes = Math.floor(total / 60)
  const seconds = Math.round(total % 60)
  if (minutes < 60) return `${minutes} m ${String(seconds).padStart(2, '0')} s`
  const hours = Math.floor(minutes / 60)
  return `${hours} h ${String(minutes % 60).padStart(2, '0')} m`
}

/**
 * The last-run cell: `Today 07:00` + `ok · 41 s`, or the sentence that says why
 * there is no duration. Never `null`, never `Never`, never a raw ISO stamp.
 */
export function lastRunText(record, now = new Date()) {
  const owed = owedFiring(record, now)
  /* A once-trigger says which day it was missed on — there is no next one to
     make up for it — and a done one says it ran once, in the words the list
     reads (ENTITY-106). Blocked still wins below: nothing could run there. */
  const once = record?.blocked === true || record?.status === 'blocked' ? '' : onceState(record, now)
  if (once === 'missed') {
    const at = stampOf(onceAt(record.trigger), record.trigger?.tz)
    const why = owed?.cause ? ` · ${MISSED_WORDS[owed.cause]}` : ''
    return { when: '—', detail: `missed · ${at}${why}`, late: true }
  }
  if (record?.blocked === true || record?.status === 'blocked') {
    /* a blocked row keeps its own words — nothing can run here — unless a firing
       was actually missed, which is the fact this cell must not swallow. */
    return owed?.cause
      ? { when: '—', detail: `missed · ${MISSED_WORDS[owed.cause]}`, late: true }
      : { when: '—', detail: 'needs a machine' }
  }
  /* a record that never ran can still owe its first firing: the chip says
     `Missed`, so the cell must say why rather than `never ran` at it. */
  if (owed?.cause) return { when: '—', detail: `missed · ${MISSED_WORDS[owed.cause]}`, late: true }
  const last = record?.lastRun
  if (!last || !last.at) return { when: '—', detail: 'never ran' }
  const when = new Date(last.at)
  const today = new Date(now)
  const days = Math.round(
    (new Date(today).setHours(0, 0, 0, 0) - new Date(when).setHours(0, 0, 0, 0)) / 86_400_000,
  )
  const stamp =
    days <= 0
      ? `Today ${clockOf(when)}`
      : days <= 6
        ? `${WEEKDAY.format(when)} ${clockOf(when)}`
        : `${DAY_MONTH.format(when)} ${clockOf(when)}`
  /* The receipt is the good outcome: this run was late, and it ran. Without it a
     09:08 run on a 07:00 automation reads as a schedule change. */
  const caughtUp = Number.isFinite(Date.parse(last.caughtUpFrom || ''))
    ? `caught up ${clockOf(last.caughtUpFrom)}`
    : ''
  /* a cause is the record's own answer (`skipped`) or the window's (`too_old`)
     winning over `ok · 41 s`: the cell says what did not happen yet. */
  if (owed?.cause) return { when: stamp, detail: `missed · ${MISSED_WORDS[owed.cause]}`, late: true }
  /* A run this app stopped is not a failure — `stopped` is the word the run panel
     already uses — and it outranks the caught-up receipt, because a cell that
     says `caught up 07:00` over a run that never finished is the contradiction
     this cell exists to avoid. The receipt is kept, second. */
  /* a once-trigger that ran says so first: the row has no next firing to show */
  const ran = once === 'done' ? 'ran once · ' : ''
  if (last.canceled === true) {
    return { when: stamp, detail: `${ran}${caughtUp ? `${caughtUp} · stopped` : 'stopped'}`, late: true }
  }
  if (last.ok === false) {
    const failed = `failed${Number.isFinite(last.exit) && last.exit !== 0 ? ` · exit ${last.exit}` : ''}`
    return { when: stamp, detail: `${ran}${caughtUp ? `${caughtUp} · ${failed}` : failed}`, late: true }
  }
  if (caughtUp) return { when: stamp, detail: `${ran}${caughtUp}`, caught: true }
  return { when: stamp, detail: `${ran}ok · ${duration(last.ms)}` }
}

/**
 * The one status word a record wears in the list, the page and the filters.
 *
 * `blocked` and `missed` are the derived faults and win; `done` is a once-trigger
 * that ran — it is neither paused (nobody stopped it) nor a fault, and it can no
 * longer fire. Everything else is the stored status.
 */
export function statusOf(record, now = new Date()) {
  if (record?.blocked) return 'blocked'
  const cause = owedFiring(record, now)?.cause
  if (cause === 'skipped' || cause === 'too_old') return 'missed'
  if (record?.status === 'active') {
    const once = onceState(record, now)
    if (once === 'done') return 'done'
    if (once === 'missed') return 'missed'
  }
  return String(record?.status || 'active')
}

export const STATUS_WORDS = {
  active: 'Active',
  paused: 'Paused',
  blocked: 'Blocked',
  archived: 'Archived',
  missed: 'Missed',
  done: 'Done',
}

/** The sentence under the empty state's six starting points. */
export const outputWord = (output, connector = 'threads') =>
  output === 'artifact'
    ? 'writes an artifact'
    : output === 'items'
      ? 'writes a report with work items'
      : output === 'post'
        ? connector === 'discord'
          ? 'sends to Discord'
          : connector === 'telegram'
            ? 'sends to Telegram'
            : 'posts to Threads'
        : output === 'dashboard'
          ? 'draws a dashboard'
          : 'run only'
