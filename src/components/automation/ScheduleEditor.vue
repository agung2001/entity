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
 */
import { computed, ref, watch } from 'vue'
import { nextRuns, nextTwoText, previewSentence, timeZoneLabel, timeZoneName, WEEKDAYS } from '@/lib/schedule'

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

const allDays = computed(() => props.modelValue.days.length === 7)
const trigger = computed(() => ({
  kind: 'schedule',
  time: { kind: 'at', time: props.modelValue.time },
  days: allDays.value ? { kind: 'every' } : { kind: 'weekly', daysOfWeek: props.modelValue.days },
  tz: props.tz || timeZoneName(),
}))

const sentence = computed(() => previewSentence(trigger.value))
const next = computed(() => nextTwoText(nextRuns(trigger.value), trigger.value.tz))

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

    <div class="sched-row">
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
