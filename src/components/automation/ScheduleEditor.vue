<script setup>
/**
 * The schedule editor: flexible dials and one generated sentence (§2.5).
 *
 * There is **no cron field here**, and that is the design rather than a
 * limitation: a cron expression accepts `* * * * *`, fails silently, and needs a
 * preview line to be usable anyway. A day mode, a list of clock times and an
 * interval are the whole model, so the preview is not a translation of something
 * else — it *is* the schedule, in words, recomputed on every keystroke and never
 * stored.
 *
 * There is no "next run" datetime picker either: it would be a third control
 * meaning the same thing as the dials, and one of the three would go stale.
 *
 * **Repeat** picks the mode (ENTITY-106, ENTITY-124): every week (weekday chips
 * plus one or more times of day), an interval of minutes/hours, or **once, on a
 * date** — the days give way to one native date field, and the time and zone
 * stay. A past day is greyed out by the field's own `min`, and a past day *and
 * time* is refused at Save with a sentence (`pastOnce`).
 */
import { computed, ref, watch } from 'vue'
import {
  CALENDAR_INTERVAL_UNITS,
  dayIn,
  MAX_CALENDAR_INTERVAL,
  MAX_INTERVAL_MINUTES,
  MAX_TIMES,
  MIN_INTERVAL_MINUTES,
  nextRuns,
  nextTwoText,
  pastOnce,
  previewSentence,
  scheduleTrigger,
  stampOf,
  timeZoneLabel,
  timeZoneName,
  WEEKDAYS,
} from '@/lib/schedule'

const props = defineProps({
  modelValue: { type: Object, required: true },
  /** the zone the dials mean — the record's own on an edit, this machine's on a create */
  tz: { type: String, default: '' },
})
const emit = defineEmits(['update:modelValue'])

const digits = (value, max) => {
  const clean = String(value ?? '').replace(/[^\d]/g, '').slice(0, 2)
  return clean === '' ? '' : String(Math.min(max, Number(clean)))
}

const pad = (value, max) => {
  const clean = digits(value, max)
  return String(clean === '' ? 0 : clean).padStart(2, '0')
}

const repeat = computed(() =>
  props.modelValue.repeat === 'interval'
    ? 'interval'
    : props.modelValue.repeat === 'once'
      ? 'once'
      : 'week',
)
const once = computed(() => repeat.value === 'once')

/* Each clock time keeps its two fields as drafts while being typed: padding on
   every keystroke turns `7` into `07` and then eats the second digit. The model
   updates whenever the pair is a time, so the preview never lags a keystroke. */
const rowsFromTimes = (times) => {
  const list = Array.isArray(times) && times.length ? times : ['07:00']
  return list.map((time) => ({ hour: String(time).slice(0, 2), minute: String(time).slice(3, 5) }))
}
const rows = ref(rowsFromTimes(props.modelValue.times))
let lastTimes = (props.modelValue.times || []).join(',')

watch(
  () => (props.modelValue.times || []).join(','),
  (joined) => {
    if (joined === lastTimes) return
    lastTimes = joined
    rows.value = rowsFromTimes(props.modelValue.times)
  },
)

function patch(change) {
  emit('update:modelValue', { ...props.modelValue, ...change })
}

const timeOf = (row) => `${pad(row.hour, 23)}:${pad(row.minute, 59)}`

function emitTimes() {
  /* A calendar interval is one wall clock on one start date — the weekly
     dialog's extra times are not part of that shape. */
  const times = calendar.value ? [timeOf(rows.value[0])] : rows.value.map(timeOf)
  lastTimes = times.join(',')
  patch({ times })
}

function setPart(row, which, value) {
  const max = which === 'hour' ? 23 : 59
  row[which] = digits(value, max)
  emitTimes()
}

function settle(row, which) {
  const max = which === 'hour' ? 23 : 59
  row[which] = pad(row[which], max)
  emitTimes()
}

const visibleRows = computed(() => (once.value ? rows.value.slice(0, 1) : rows.value))

function nextTime() {
  const used = new Set((props.modelValue.times || []).map(String))
  for (let hour = 7; hour < 24; hour += 1) {
    const candidate = `${String(hour).padStart(2, '0')}:00`
    if (!used.has(candidate)) return candidate
  }
  return '07:00'
}

function addTime() {
  if (once.value || rows.value.length >= MAX_TIMES) return
  const next = nextTime()
  rows.value.push({ hour: next.slice(0, 2), minute: next.slice(3) })
  emitTimes()
}

function removeTime(index) {
  if (once.value || rows.value.length <= 1) return
  rows.value.splice(index, 1)
  emitTimes()
}

/* Interval value and unit: the draft is clamped on blur, while the preview
   stays honest (and Create stays disabled) for an out-of-range number. */
const every = computed(() => props.modelValue.every || { value: 6, unit: 'hours' })
const calendar = computed(
  () => repeat.value === 'interval' && CALENDAR_INTERVAL_UNITS.includes(every.value.unit),
)
const everyBounds = (unit) => {
  if (unit === 'hours') return { min: 1, max: MAX_INTERVAL_MINUTES / 60 }
  if (CALENDAR_INTERVAL_UNITS.includes(unit)) return { min: 1, max: MAX_CALENDAR_INTERVAL[unit] }
  return { min: MIN_INTERVAL_MINUTES, max: MAX_INTERVAL_MINUTES }
}
const isSubDay = (unit) => unit === 'minutes' || unit === 'hours'
function setEveryValue(raw) {
  const clean = String(raw ?? '').replace(/[^\d]/g, '').slice(0, 4)
  patch({ every: { ...every.value, value: clean === '' ? 0 : Number(clean) } })
}

function settleEvery() {
  const unit = CALENDAR_INTERVAL_UNITS.includes(every.value.unit)
    ? every.value.unit
    : every.value.unit === 'hours'
      ? 'hours'
      : 'minutes'
  const { min, max } = everyBounds(unit)
  const n = Number(every.value.value)
  const value = Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : min
  patch({ every: { unit, value } })
}

function setEveryUnit(unit) {
  const allowed = ['minutes', 'hours', ...CALENDAR_INTERVAL_UNITS]
  const next = allowed.includes(unit) ? unit : 'minutes'
  const prev = allowed.includes(every.value.unit) ? every.value.unit : 'minutes'
  if (next === prev) return
  const current = Number(every.value.value) || 0
  const { min, max } = everyBounds(next)
  /* Minutes and hours convert into each other by arithmetic. Crossing into or
     out of calendar units is a different question (a month has no minute
     count), so the dial starts from a sensible value instead of a clamp. */
  let value
  if (isSubDay(prev) && isSubDay(next)) {
    const old = everyBounds(prev)
    const wasValid = Number.isFinite(current) && current >= old.min && current <= old.max
    const minutes = prev === 'hours' ? current * 60 : current
    const raw = wasValid ? (next === 'hours' ? minutes / 60 : minutes) : current
    value = Math.min(max, Math.max(min, Math.round(raw) || min))
  } else if (isSubDay(next)) {
    value = next === 'hours' ? 6 : min
  } else if (isSubDay(prev)) {
    value = 1
  } else {
    value = Math.min(max, Math.max(min, Math.round(current) || 1))
  }
  const change = { every: { value, unit: next } }
  /* Every calendar interval needs a phase: default the start date to today so
     the preview and the saved record agree the moment a calendar unit is picked. */
  if (CALENDAR_INTERVAL_UNITS.includes(next) && !props.modelValue.anchor) {
    change.anchor = dayIn(Date.now(), props.tz || timeZoneName())
  }
  patch(change)
}

const trigger = computed(() => scheduleTrigger(props.modelValue, props.tz || timeZoneName()))
/* the zone's own today: a date field in Jakarta and a record in UTC disagree
   about which day it is for seven hours of every day */
const today = computed(() => dayIn(Date.now(), trigger.value.tz))

const sentence = computed(() => previewSentence(trigger.value))
const next = computed(() => {
  if (!once.value) return nextTwoText(nextRuns(trigger.value), trigger.value.tz)
  const past = pastOnce(trigger.value)
  if (past) return past
  const [when] = nextRuns(trigger.value)
  return when ? `Fires ${stampOf(when, trigger.value.tz)}, then it is done — nothing is scheduled again.` : ''
})

/** Repeat: every week, an interval, or once on a date. First once picks tomorrow. */
function setRepeat(mode) {
  if (mode === repeat.value) return
  if (mode === 'once') {
    const tomorrow = dayIn(Date.now() + 86_400_000, trigger.value.tz)
    const first = props.modelValue.times?.[0] || '07:00'
    rows.value = rowsFromTimes([first])
    lastTimes = first
    patch({ repeat: 'once', times: [first], date: props.modelValue.date || tomorrow })
    return
  }
  if (mode === 'interval') {
    const every = props.modelValue.every || { value: 6, unit: 'hours' }
    const change = { repeat: 'interval', every, times: [(props.modelValue.times || [])[0] || '07:00'] }
    if (CALENDAR_INTERVAL_UNITS.includes(every.unit) && !props.modelValue.anchor) {
      change.anchor = dayIn(Date.now(), props.tz || timeZoneName())
    }
    patch(change)
    return
  }
  patch({ repeat: 'week' })
}

function toggleDay(day) {
  const days = props.modelValue.days.includes(day)
    ? props.modelValue.days.filter((n) => n !== day)
    : [...props.modelValue.days, day]
  /* A weekly schedule with nothing ticked never fires, so the last day cannot be
     unticked: the dial says *when*, and "never" is not one of the answers. */
  patch({ days: days.length ? days : props.modelValue.days })
}
</script>

<template>
  <div class="sched">
    <div class="kinds" role="group" aria-label="Repeat">
      <button class="kind" type="button" :aria-pressed="repeat === 'week' ? 'true' : 'false'" @click="setRepeat('week')">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
          <path d="M12.4 6.2A4.6 4.6 0 0 0 3.6 6M3.6 9.8a4.6 4.6 0 0 0 8.8.2" />
          <path d="M12.6 3.4v2.9H9.7M3.4 12.6V9.7h2.9" />
        </svg>
        Every week
      </button>
      <button class="kind" type="button" :aria-pressed="repeat === 'interval' ? 'true' : 'false'" @click="setRepeat('interval')">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
          <circle cx="8" cy="8" r="5.6" />
          <path d="M8 4.9V8l2.2 1.6" />
        </svg>
        Interval
      </button>
      <button class="kind" type="button" :aria-pressed="repeat === 'once' ? 'true' : 'false'" @click="setRepeat('once')">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
          <rect x="2.8" y="3.6" width="10.4" height="9.6" rx="1.4" />
          <path d="M2.8 6.6h10.4M5.6 2.4v2.4M10.4 2.4v2.4" />
        </svg>
        Once, on a date
      </button>
    </div>

    <div v-if="repeat === 'interval'" class="sched-row">
      <span class="sched-lab">Every</span>
      <span class="sched-every">
        <input
          class="acct-input every-val"
          inputmode="numeric"
          maxlength="4"
          aria-label="Interval value"
          :value="every.value"
          @input="setEveryValue($event.target.value)"
          @blur="settleEvery"
        />
        <select
          class="acct-input every-unit"
          aria-label="Interval unit"
          :value="every.unit"
          @change="setEveryUnit($event.target.value)"
        >
          <option value="minutes">Minutes</option>
          <option value="hours">Hours</option>
          <option value="days">Days</option>
          <option value="weeks">Weeks</option>
          <option value="months">Months</option>
        </select>
        <span v-if="!calendar" class="tz">{{ timeZoneLabel(trigger.tz) }}</span>
      </span>
    </div>

    <template v-if="calendar">
      <div class="sched-row">
        <span class="sched-lab">Time</span>
        <span class="time">
          <input
            inputmode="numeric"
            maxlength="2"
            aria-label="Hour"
            :value="rows[0].hour"
            @input="setPart(rows[0], 'hour', $event.target.value)"
            @blur="settle(rows[0], 'hour')"
          />
          <span class="sep">:</span>
          <input
            inputmode="numeric"
            maxlength="2"
            aria-label="Minute"
            :value="rows[0].minute"
            @input="setPart(rows[0], 'minute', $event.target.value)"
            @blur="settle(rows[0], 'minute')"
          />
          <span class="tz">{{ timeZoneLabel(trigger.tz) }}</span>
        </span>
      </div>
      <div class="sched-row">
        <label class="sched-lab" for="automation-anchor">Starts</label>
        <input
          id="automation-anchor"
          class="acct-input"
          type="date"
          :value="modelValue.anchor || today"
          @input="patch({ anchor: $event.target.value })"
        />
      </div>
    </template>

    <template v-else>
      <div class="sched-row">
        <span class="sched-lab">{{ visibleRows.length > 1 ? 'Times' : 'Time' }}</span>
        <div class="sched-clock">
          <span v-for="(row, index) in visibleRows" :key="index" class="time">
            <input
              inputmode="numeric"
              maxlength="2"
              aria-label="Hour"
              :value="row.hour"
              @input="setPart(row, 'hour', $event.target.value)"
              @blur="settle(row, 'hour')"
            />
            <span class="sep">:</span>
            <input
              inputmode="numeric"
              maxlength="2"
              aria-label="Minute"
              :value="row.minute"
              @input="setPart(row, 'minute', $event.target.value)"
              @blur="settle(row, 'minute')"
            />
            <button
              v-if="repeat === 'week' && rows.length > 1"
              class="time-x"
              type="button"
              :aria-label="`Remove time ${timeOf(row)}`"
              @click="removeTime(index)"
            >
              ×
            </button>
            <span v-if="index === visibleRows.length - 1" class="tz">{{ timeZoneLabel(trigger.tz) }}</span>
          </span>
          <button
            v-if="repeat === 'week' && rows.length < MAX_TIMES"
            class="time-add"
            type="button"
            @click="addTime"
          >
            + Add time
          </button>
        </div>
      </div>

      <div v-if="once" class="sched-row">
        <label class="sched-lab" for="automation-date">Date</label>
        <input
          id="automation-date"
          class="acct-input"
          type="date"
          :min="today"
          :value="modelValue.date"
          @input="patch({ date: $event.target.value })"
        />
      </div>

      <div v-else class="sched-row">
        <span class="sched-lab">Days</span>
        <span class="days" role="group" aria-label="Days of the week">
          <button
            v-for="day in WEEKDAYS"
            :key="day.n"
            class="day"
            type="button"
            :aria-pressed="modelValue.days.includes(day.n) ? 'true' : 'false'"
            @click="toggleDay(day.n)"
          >
            {{ day.short }}
          </button>
        </span>
      </div>
    </template>

    <div class="preview">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
        <circle cx="8" cy="8" r="5.6" />
        <path d="M8 4.9V8l2.2 1.6" />
      </svg>
      <p>
        {{ sentence }}
        <span class="next">{{ next }}</span>
      </p>
    </div>
  </div>
</template>
