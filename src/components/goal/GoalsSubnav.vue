<script setup>
/**
 * The Goals sub-nav — four pages of one destination (§2.1).
 *
 * Backlog and Calendar are pages, not tabs, so the rail keeps one cell and this
 * strip is the second tier the shell does not draw for us. `aria-current` sits
 * on the one page you are on; a goal page keeps `Goals` current, because the
 * goal you opened is a page *inside* that tab.
 *
 * It is the page's own top edge, in the entity page's material: `.entp-bar` is
 * sticky glass that pays `--view-pad` itself and spans the whole content area,
 * so the band below keeps the reading measure. A strip inside the measure had a
 * hairline that stopped short of the window and did not stick.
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
    <router-link :to="link('goals-backlog')" :aria-current="at === 'goals-backlog' ? 'page' : undefined">
      Backlog
    </router-link>
    <router-link :to="link('goals-calendar')" :aria-current="at === 'goals-calendar' ? 'page' : undefined">
      Calendar
    </router-link>
    <router-link :to="link('goals-archive')" :aria-current="at === 'goals-archive' ? 'page' : undefined">
      Archive<span class="n">{{ goals.loaded ? archivedGoalCount() : '—' }}</span>
    </router-link>
  </nav>
</template>
