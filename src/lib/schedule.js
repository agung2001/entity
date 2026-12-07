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
 * `time.kind: 'every'` exists because the drawing's data carries an interval
 * (`Every 6 h · never ran`) and a trigger line is a record's fact, not a control.
 * The dialog's two dials only ever produce `{kind: 'at'}`, so an interval is
 * readable and not creatable — a ceiling, not a feature.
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
export const WEEKDAYS_ONLY = [1, 2, 3, 4, 5]
export const WEEKEND = [6, 0]
export const DEFAULT_TIME = '07:00'
export const NAME_MAX = 96

/** The five glyphs an automation may wear (`NavIcon` keys, §2.12). */
export const ICONS = ['news', 'agent', 'artifact', 'grid', 'mcp']

/** The five events a webhook may deliver on, in the order the pill row draws them. */
export const WEBHOOK_EVENTS = [
  'pull_request.opened',
  'pull_request.synchronize',
  'pull_request.closed',
  'issue.created',
  'push',
]

export const OUTPUTS = ['run_only', 'artifact']

/* `0` is any time. The same four values `electron/automations-store.cjs` accepts,
   named once here because the dialog, the page and the derivation all read them. */
export const CATCH_UP_WINDOWS = [0, 6, 24, 72]

/** The workspace's own clock, printed beside the time dial. */
export function timeZoneName() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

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

const at = (day, hour, minute) => {
  const when = new Date(day)
  when.setHours(hour, minute, 0, 0)
  return when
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

  const [hour, minute] = model.time.time.split(':').map(Number)
  const wanted = model.days.kind === 'every' ? WEEKDAY_NUMBERS : model.days.daysOfWeek
  const runs = []
  const cursor = new Date(now)
  cursor.setDate(cursor.getDate() - 1)
  /* 8 days back to 8 days forward covers every weekday, a DST hour and a month
     boundary; a schedule that cannot fit two firings in that window is a bug in
     the model, and `[]` says so rather than inventing one. */
  for (let index = 0; index < 16 && runs.length < count; index += 1) {
    const day = new Date(cursor)
    day.setDate(cursor.getDate() + index)
    if (!wanted.includes(day.getDay())) continue
    const when = at(day, hour, minute)
    if (when.getTime() <= now.getTime()) continue
    runs.push(when)
  }
  return runs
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
       no history to be late for. `nextRuns` may answer without one because a
       cadence that never ran can start from now; a past firing cannot be invented.
       The Math.floor is where "the largest whole step" is decided, once. */
    if (!anchor) return null
    const step = model.time.hours * 3_600_000
    const start = new Date(anchor).getTime()
    if (!Number.isFinite(start)) return null
    return new Date(start + Math.floor((now.getTime() - start) / step) * step)
  }

  const [hour, minute] = model.time.time.split(':').map(Number)
  const wanted = model.days.kind === 'every' ? WEEKDAY_NUMBERS : model.days.daysOfWeek
  /* 8 days back covers every weekday, a DST hour and a month boundary; a schedule
     with no firing in that span is a bug in the model, and `null` says so. */
  for (let index = 0; index < 8; index += 1) {
    const day = new Date(now)
    day.setDate(now.getDate() - index)
    if (!wanted.includes(day.getDay())) continue
    const when = at(day, hour, minute)
    if (when.getTime() <= now.getTime()) return when
  }
  return null
}

const MISSED_WORDS = { no_machine: 'no machine', skipped: 'skipped', too_old: 'too old' }

/**
 * The firing a record owes, and why it did not run — `null` when it owes none.
 *
 * One run per record, always the most recent firing: no queue and no cap. A
 * backlog, if it is ever wanted, is a different function and not a flag here.
 *
 * The cause answers three different questions, in the order they matter: the
 * record's own setting (`skipped`), the fleet (`no_machine`), and the clock
 * (`too_old`). `""` is a firing that is owed, inside the window, with a machine
 * answering — the sweep will run it, so it is not missed yet.
 */
export function owedFiring(record, now = new Date()) {
  if (!record || record.status !== 'active') return null
  if (record.trigger?.kind !== 'schedule') return null
  const parsed = record.lastRun?.at ? Date.parse(record.lastRun.at) : Date.parse(record.createdAt)
  const since = Number.isFinite(parsed) ? parsed : null
  if (since === null) return null
  const owed = previousFiring(record.trigger, { from: now, anchor: since })
  if (!owed) return null
  /* one comparison, and the whole loop stops: a firing at or before the last run
     has already been discharged. */
  if (owed.getTime() <= since) return null

  if (record.catchUp === false) return { at: owed, cause: 'skipped' }
  if (record.blocked || record.status === 'blocked') return { at: owed, cause: 'no_machine' }
  const hours = Number(record.catchUpWindow)
  const windowHours = CATCH_UP_WINDOWS.includes(hours) ? hours : 24
  if (windowHours > 0 && new Date(now).getTime() - owed.getTime() > windowHours * 3_600_000) {
    return { at: owed, cause: 'too_old' }
  }
  return { at: owed, cause: '' }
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
  const out = []

  if (model.time.kind === 'every') {
    const step = model.time.hours * 3_600_000
    for (let when = start.getTime(); when < end.getTime(); when += step) {
      if (when >= start.getTime()) out.push(new Date(when))
    }
    return out
  }

  const [hour, minute] = model.time.time.split(':').map(Number)
  const wanted = model.days.kind === 'every' ? WEEKDAY_NUMBERS : model.days.daysOfWeek
  const cursor = new Date(start)
  cursor.setHours(0, 0, 0, 0)
  while (cursor.getTime() < end.getTime()) {
    if (wanted.includes(cursor.getDay())) {
      const when = at(cursor, hour, minute)
      if (when.getTime() >= start.getTime() && when.getTime() < end.getTime()) out.push(when)
    }
    cursor.setDate(cursor.getDate() + 1)
  }
  return out
}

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
const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short' })
const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const MONTH_DAY = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric' })

export const clockOf = (value) => CLOCK.format(new Date(value))
/** `Wed 12 Mar 07:00` — the sentence a preview reads. */
export const stampOf = (value) => `${WEEKDAY_DAY_MONTH.format(new Date(value))} ${CLOCK.format(new Date(value))}`
/** `March 2025`. */
export const monthLabel = (year, monthIndex) =>
  new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(new Date(year, monthIndex, 1))
/** `12 Mar`. */
export const monthDayOf = (value) => MONTH_DAY.format(new Date(value))

/** The word for a set of weekdays, in the person's own sentence. */
function dayWords(days) {
  if (!days || !days.length) return ''
  const long = WEEKDAYS.filter((day) => days.includes(day.n)).map((day) => day.long)
  if (long.length === 1) return long[0]
  return `${long.slice(0, -1).join(', ')} and ${long[long.length - 1]}`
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
  if (model.time.kind === 'every') return `Runs every ${model.time.hours} h.`
  if (model.days.kind === 'every') return `Runs every day at ${model.time.time}.`
  const days = normaliseDays(model.days.daysOfWeek)
  if (sameSet(days, WEEKDAYS_ONLY)) return `Runs every weekday at ${model.time.time}.`
  if (sameSet(days, WEEKEND)) return `Runs every weekend at ${model.time.time}.`
  return `Runs on ${dayWords(days)} at ${model.time.time}.`
}

/** `Next two · Wed 12 Mar 07:00 · Thu 13 Mar 07:00`. */
export function nextTwoText(runs) {
  if (!runs || !runs.length) return 'Next two · nothing scheduled'
  return `Next two · ${runs.map(stampOf).join(' · ')}`
}

/** `Daily 07:00` / `Fridays 16:30` / `Every 6 h` / `Webhook pull_request.opened`. */
export function whenText(trigger) {
  const model = normaliseTrigger(trigger)
  if (!model) return { when: '—', time: '' }
  if (model.kind === 'webhook') {
    return { when: 'Webhook', time: model.events[0] || 'no event' }
  }
  if (model.time.kind === 'every') return { when: `Every ${model.time.hours} h`, time: '' }
  if (model.days.kind === 'every') return { when: 'Daily', time: model.time.time }
  const days = normaliseDays(model.days.daysOfWeek)
  if (days.length === 5 && WEEKDAYS_ONLY.every((n) => days.includes(n))) {
    return { when: 'Weekdays', time: model.time.time }
  }
  if (days.length === 1) {
    const day = WEEKDAYS.find((entry) => entry.n === days[0])
    return { when: `${day.long}s`, time: model.time.time }
  }
  return { when: dayWords(days), time: model.time.time }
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
  let detail = ''
  if (off) detail = 'off'
  else if (blocked) detail = 'needs a machine'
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
  if (last.canceled === true) {
    return { when: stamp, detail: caughtUp ? `${caughtUp} · stopped` : 'stopped', late: true }
  }
  if (last.ok === false) {
    const failed = `failed${Number.isFinite(last.exit) && last.exit !== 0 ? ` · exit ${last.exit}` : ''}`
    return { when: stamp, detail: caughtUp ? `${caughtUp} · ${failed}` : failed, late: true }
  }
  if (caughtUp) return { when: stamp, detail: caughtUp, caught: true }
  return { when: stamp, detail: `ok · ${duration(last.ms)}` }
}

/** The sentence under the empty state's six starting points. */
export const outputWord = (output) => (output === 'artifact' ? 'writes an artifact' : 'run only')
