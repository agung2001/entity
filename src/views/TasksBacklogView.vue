<script setup>
/**
 * Tasks — the backlog (filled in by task 3 of ENTITY-90).
 *
 * The route, the stage and the sub-nav land here first so `/tasks` and a saved
 * `/goals/backlog` link both resolve while the table is built.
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
          <div class="board-eyebrow">Tasks <b aria-hidden="true">·</b> {{ goals.loaded ? 'reading the backlog' : 'reading' }}</div>
          <h1>Tasks</h1>
        </div>
      </header>
      <div v-if="!goals.loaded" class="bt" aria-busy="true" aria-label="Reading the tasks">
        <div v-for="n in 5" :key="n" class="bt-row"><span class="skel" :style="{ width: `${68 - n * 6}%`, height: '10px' }"></span></div>
      </div>
    </div>
  </div>
</template>
