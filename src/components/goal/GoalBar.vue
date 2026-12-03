<script setup>
/**
 * The goal's one figure (§2.4).
 *
 * The card answers two questions at once, so the bar carries two marks. The
 * **fill** is work: the share of the plan's dated tasks that are closed, taken
 * from the rows on this page, so a tick moves it and it always matches the
 * fraction printed beside it. The **tick** (and the faint band behind it) is
 * time: where today sits between start and deadline. Read together they say
 * whether the work is ahead of the calendar — a fill left of the tick is a plan
 * under its own clock.
 *
 * The words are the last read's: `ahead` / `behind` / `met` / `missed` / `unread`
 * come from GOAL.js and the deadline, never from the tick count, and `.big` is the
 * same fraction as the fill. `Refresh` is what moves the words and the pace band's
 * reading; it is no longer the only thing that may move the figure.
 */
import { computed } from 'vue'
import { ago } from '@/stores/hub'
import { barOf, day, paceOf, shortDay, today } from '@/lib/goals'

const props = defineProps({ goal: { type: Object, required: true } })

const bar = computed(() => barOf(props.goal))
const pace = computed(() => paceOf(props.goal))
const percent = computed(() => (bar.value.percent === null ? '—' : `${bar.value.percent}%`))
const paceWord = computed(() => {
  if (bar.value.state === 'stale' && props.goal.readAt) return `read ${ago(props.goal.readAt)} · Refresh`
  return bar.value.pace
})
const label = computed(() => {
  const counts = bar.value.counts
  const how = bar.value.state === 'unread' ? 'not read yet' : paceWord.value
  return `${counts.done} of ${counts.total} dated tasks closed — the fill is rows closed, the tick is today — ${how}`
})
</script>

<template>
  <div class="goalbar">
    <div class="top">
      <span class="big">{{ percent }}</span>
      <span class="of">{{ bar.counts.done }} of {{ bar.counts.total }} dated tasks<span class="rule"> · the fill is rows closed, the tick is today</span></span>
      <span class="pace" :data-late="bar.state === 'missed' || bar.state === 'behind' ? '1' : undefined">{{ paceWord }}</span>
    </div>
    <div class="bar" role="img" :aria-label="label" :data-state="bar.state">
      <span class="proj" :style="{ width: `${pace}%` }"></span>
      <span class="fill" :style="{ width: `${bar.percent ?? 0}%` }"></span>
      <span class="tick" :style="{ left: `${pace}%` }"></span>
    </div>
    <div class="axis">
      <span>{{ day(goal.createdAt?.slice(0, 10) || goal.deadline) }} start</span>
      <span class="sp"></span>
      <span>▲ today, {{ shortDay(today()) }}</span>
      <span class="sp"></span>
      <span>{{ day(goal.deadline) }} deadline</span>
    </div>
  </div>
</template>
