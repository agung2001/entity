<script setup>
/**
 * The schedule editor: two dials and one generated sentence (§2.5).
 *
 * There is **no cron field here**, and that is the design rather than a
 * limitation: a cron expression accepts `* * * * *`, fails silently, and needs a
 * preview line to be usable anyway. A time and a set of days is the whole model,
 * so the preview is not a translation of something else — it *is* the schedule, in
 * words, recomputed on every keystroke and never stored.
 *
 * There is no "next run" datetime picker either: it would be a third control
 * meaning the same thing as the two dials, and one of the three would go stale.
 *
 * **Repeat** picks the day mode (ENTITY-106): every week (the days row), or
 * **once, on a date** — the days give way to one native date field, and the clock
 * and the zone stay. A past day is greyed out by the field's own `min`, and a
 * past day *and time* is refused at Save with a sentence (`pastOnce`).
 */
import { computed, ref, watch } from 'vue'
import {
  dayIn,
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

const hourEl = ref(null)
const minuteEl = ref(null)

const digits = (value, max) => {
  const clean = String(value ?? '').replace(/[^\d]/g, '').slice(0, 2)
  return clean === '' ? '' : String(Math.min(max, Number(clean)))
}

/* The two dials are kept as drafts while they are being typed: padding on every
   keystroke turns `7` into `07` and then eats the second digit. The model is
   updated whenever the pair is a time, so the preview never lags a keystroke. */
const hourDraft = ref(props.modelValue.time.slice(0, 2))
const minuteDraft = ref(props.modelValue.time.slice(3))

const pad = (value, max) => {
  const clean = digits(value, max)
  return String(clean === '' ? 0 : clean).padStart(2, '0')
}

watch([hourDraft, minuteDraft], () => patch({ time: `${pad(hourDraft.value, 23)}:${pad(minuteDraft.value, 59)}` }))

const settle = (which) => {
  if (which === 'hour') hourDraft.value = pad(hourDraft.value, 23)
  else minuteDraft.value = pad(minuteDraft.value, 59)
}

function patch(change) {
  emit('update:modelValue', { ...props.modelValue, ...change })
}

const trigger = computed(() => scheduleTrigger(props.modelValue, props.tz || timeZoneName()))
const once = computed(() => Boolean(props.modelValue.once))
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

/** Repeat: every week, or once on a date. A first switch to once picks tomorrow. */
function setOnce(value) {
  if (value === once.value) return
  const tomorrow = dayIn(Date.now() + 86_400_000, trigger.value.tz)
  patch({ once: value, date: props.modelValue.date || tomorrow })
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
      <button class="kind" type="button" :aria-pressed="once ? 'false' : 'true'" @click="setOnce(false)">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
          <path d="M12.4 6.2A4.6 4.6 0 0 0 3.6 6M3.6 9.8a4.6 4.6 0 0 0 8.8.2" />
          <path d="M12.6 3.4v2.9H9.7M3.4 12.6V9.7h2.9" />
        </svg>
        Every week
      </button>
      <button class="kind" type="button" :aria-pressed="once ? 'true' : 'false'" @click="setOnce(true)">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
          <rect x="2.8" y="3.6" width="10.4" height="9.6" rx="1.4" />
          <path d="M2.8 6.6h10.4M5.6 2.4v2.4M10.4 2.4v2.4" />
        </svg>
        Once, on a date
      </button>
    </div>

    <div class="sched-row">
      <span class="sched-lab">Time</span>
      <span class="time">
        <input
          ref="hourEl"
          v-model="hourDraft"
          inputmode="numeric"
          maxlength="2"
          aria-label="Hour"
          @blur="settle('hour')"
        />
        <span class="sep">:</span>
        <input
          ref="minuteEl"
          v-model="minuteDraft"
          inputmode="numeric"
          maxlength="2"
          aria-label="Minute"
          @blur="settle('minute')"
        />
        <span class="tz">{{ timeZoneLabel(trigger.tz) }}</span>
      </span>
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
