<script setup>
/**
 * The Tasks sub-nav — two pages of one destination.
 *
 * Backlog and Calendar are pages, not tabs, so the rail keeps one cell and this
 * strip is the second tier the shell does not draw for us. It is the goal
 * feature's bar, copied rather than re-styled: `.entp-bar` is sticky glass that
 * pays `--view-pad` itself and spans the whole content area, so the band below
 * keeps the reading measure and the first link lines up with the `h1`.
 */
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { goals, openTaskCount } from '@/stores/goals'

const route = useRoute()

const workspace = computed(() => String(route.params.workspace || ''))
const at = computed(() => String(route.name || ''))
const link = (name) => ({ name, params: { workspace: workspace.value } })
</script>

<template>
  <nav class="entp-bar subnav goals-subnav" aria-label="Tasks pages">
    <router-link :to="link('tasks')" :aria-current="at === 'tasks' ? 'page' : undefined">
      Tasks<span class="n">{{ goals.loaded ? openTaskCount() : '—' }}</span>
    </router-link>
    <router-link :to="link('tasks-calendar')" :aria-current="at === 'tasks-calendar' ? 'page' : undefined">
      Calendar
    </router-link>
  </nav>
</template>
