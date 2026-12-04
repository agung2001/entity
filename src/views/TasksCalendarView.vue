<script setup>
/**
 * Tasks — the month (filled in by task 5 of ENTITY-90).
 *
 * The route lands here first so `/tasks/calendar` and a saved `/goals/calendar`
 * link both resolve while the calendar is moved.
 */
import { computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import GoalBackdrop from '@/components/goal/GoalBackdrop.vue'
import TasksSubnav from '@/components/goal/TasksSubnav.vue'
import { goals, loadGoals } from '@/stores/goals'

const route = useRoute()
const workspace = computed(() => String(route.params.workspace || ''))

onMounted(() => {
  if (!goals.loaded || goals.workspace !== workspace.value) loadGoals(workspace.value)
})
</script>

<template>
  <div class="view detail-view goals-stage">
    <GoalBackdrop variant="sky" />
    <TasksSubnav />
    <div class="goals-page">
      <header class="page-head">
        <div>
          <div class="board-eyebrow">Calendar <b aria-hidden="true">·</b> reading</div>
          <h1>Calendar</h1>
        </div>
      </header>
      <div v-if="!goals.loaded" class="glist" aria-busy="true" aria-label="Reading the calendar">
        <div v-for="n in 4" :key="n" class="grow"><span class="skel" :style="{ width: `${68 - n * 6}%`, height: '10px' }"></span></div>
      </div>
    </div>
  </div>
</template>
