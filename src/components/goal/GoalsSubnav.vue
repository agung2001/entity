<script setup>
/**
 * The Goals sub-nav — the plan and the archive.
 *
 * Backlog and Calendar left for Tasks when Tasks became a destination of its own;
 * the two names survive only as redirects on the old addresses. This strip is the
 * second tier the shell does not draw for us, and `aria-current` sits on the one
 * page you are on; a goal page keeps `Goals` current, because the goal you opened
 * is a page *inside* that tab.
 *
 * It is the page's own top edge, in the entity page's material: `.entp-bar` is
 * sticky glass that pays `--view-pad` itself and spans the whole content area,
 * so the band below keeps the reading measure. A strip inside the measure had a
 * hairline that stopped short of the window and did not stick.
 *
 * The `actions` slot is the page's own verbs (Reload, New goal) on the right of
 * the same bar, the position `.entp-bar` gives them on the roster it was drawn
 * for. A page that passes nothing — the goal detail — keeps the bar it had.
 */
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { archivedGoalCount, goals, openGoalCount } from '@/stores/goals'

const route = useRoute()

const workspace = computed(() => String(route.params.workspace || ''))
const at = computed(() => String(route.name || ''))
const link = (name) => ({ name, params: { workspace: workspace.value } })
const inGoals = computed(() => ['goals', 'goal', 'goal-new'].includes(at.value))
</script>

<template>
  <nav class="entp-bar subnav goals-subnav" aria-label="Goals pages">
    <router-link :to="link('goals')" :aria-current="inGoals ? 'page' : undefined">
      Goals<span class="n">{{ goals.loaded ? openGoalCount() : '—' }}</span>
    </router-link>
    <router-link :to="link('goals-archive')" :aria-current="at === 'goals-archive' ? 'page' : undefined">
      Archive<span class="n">{{ goals.loaded ? archivedGoalCount() : '—' }}</span>
    </router-link>
    <template v-if="$slots.actions">
      <span class="spacer"></span>
      <div class="entp-actions"><slot name="actions" /></div>
    </template>
  </nav>
</template>
