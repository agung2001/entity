<script setup>
/**
 * The Automations sub-nav — the list and the calendar.
 *
 * Two pages of one destination, so the calendar is a page and not a tab of the
 * list: the rail keeps one cell, and this strip is the second tier the shell does
 * not draw for us. It is the goals bar's material (`.entp-bar`): sticky glass
 * that pays `--view-pad` itself and spans the whole content area, so the band
 * below keeps the reading measure and the first link lines up with the `h1`.
 *
 * The `actions` slot is the page's own verbs on the right of the same bar — the
 * position `.entp-bar` gives them on the roster it was drawn for.
 */
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { automations, statusCounts } from '@/stores/automations'

const route = useRoute()

const workspace = computed(() => String(route.params.workspace || ''))
const at = computed(() => String(route.name || ''))
const link = (name) => ({ name, params: { workspace: workspace.value } })
const total = computed(() => statusCounts().all)
</script>

<template>
  <nav class="entp-bar subnav goals-subnav automations-subnav" aria-label="Automations pages">
    <router-link :to="link('automations')" :aria-current="at === 'automations' ? 'page' : undefined">
      Automations<span class="n">{{ automations.loaded ? total : '—' }}</span>
    </router-link>
    <router-link
      :to="link('automations-calendar')"
      :aria-current="at === 'automations-calendar' ? 'page' : undefined"
    >
      Calendar
    </router-link>
    <template v-if="$slots.actions">
      <span class="spacer"></span>
      <div class="entp-actions"><slot name="actions" /></div>
    </template>
  </nav>
</template>
