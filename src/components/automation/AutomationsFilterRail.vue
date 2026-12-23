<script setup>
/**
 * Automations — the list page's filters in the shell's second-tier rail.
 *
 * The rail is the same `.rail-t2` column Chat, Entities and Artifacts use:
 * full height from the app's top edge. The list in the page reads the shared
 * filter state from `useAutomationsFilters`.
 */
import {
  VIEWS,
  applyView,
  chips,
  facetGroups,
  isView,
  reading,
  selected,
  shownCount,
  toggleFacet,
  total,
} from '@/composables/useAutomationsFilters'
</script>

<template>
  <div class="arail-body">
    <span v-if="chips.length" class="ashow">{{ reading ? '—' : `${shownCount} of ${total} shown` }}</span>

    <div class="arail-sec">
      <p class="arail-h">Views</p>
      <div class="aviews">
        <button
          v-for="view in VIEWS"
          :key="view.id"
          type="button"
          :aria-pressed="isView(view) ? 'true' : 'false'"
          @click="applyView(view)"
        >
          {{ view.label }}
        </button>
      </div>
    </div>

    <fieldset v-for="facet in facetGroups" :key="facet.id" class="afacet">
      <legend>{{ facet.label }}</legend>
      <label
        v-for="option in facet.options"
        :key="option.id"
        class="afacet-row"
        :class="{ 'is-on': selected[facet.id].includes(option.id) }"
      >
        <input
          type="checkbox"
          :checked="selected[facet.id].includes(option.id)"
          @change="toggleFacet(facet.id, option.id)"
        />
        <span class="afacet-name">{{ option.label }}</span>
        <span class="afacet-n">{{ option.count }}</span>
      </label>
    </fieldset>
  </div>
</template>
