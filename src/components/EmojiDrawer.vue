<script setup>
/**
 * The emoji library, and nothing else: one search field, the standard Unicode
 * groups, a grid that the arrow keys walk.
 *
 * It was `MarkPicker`'s drawer before it was its own component. It moved out when a
 * second surface wanted exactly this box — the automation's icon — because the
 * alternative was a second picker with the same search and a different idea of what
 * "cat" matches. What it deliberately does **not** carry is the shape, mood and
 * colour wheel: those belong to an entity's face, and an automation wears one
 * glyph, not a character.
 *
 * The parent owns where and when it appears, so Esc, the scrim and the focus are
 * the parent's too — this only answers "which emoji".
 */
import { computed, nextTick, ref } from 'vue'
import { EMOJI_GROUPS } from '@/composables/entityMark'
import { matchesQuery } from '@/composables/search'

const props = defineProps({
  /** the glyph currently chosen, so exactly one tile is `aria-checked` */
  modelValue: { type: String, default: '' },
  placeholder: { type: String, default: 'Find an emoji — cat, rocket, brain…' },
  label: { type: String, default: 'Emoji' },
})
const emit = defineEmits(['pick'])

const query = ref('')
const group = ref('all')
const root = ref(null)
const searchInput = ref(null)

const groups = computed(() => [
  { id: 'all', label: 'All' },
  ...EMOJI_GROUPS.map((item) => ({ id: item.id, label: item.label })),
])

const results = computed(() => {
  const q = query.value.trim().toLowerCase()
  return EMOJI_GROUPS.filter((item) => group.value === 'all' || item.id === group.value)
    .flatMap((item) => item.items.map((emoji) => ({ ...emoji, groupLabel: item.label })))
    .filter((emoji) => !q || emoji.glyph === q || matchesQuery(`${emoji.name} ${emoji.keywords}`, q))
})

/** The parent opens the box and then asks for the caret; the query stays here. */
function focus() {
  nextTick(() => searchInput.value?.focus())
}

function take(item) {
  emit('pick', item)
}

/** A grid is a radiogroup, so arrows move between tiles. */
function arrowNav(event) {
  if (!/^Arrow(Left|Right|Up|Down)$/.test(event.key)) return
  const items = [...(root.value?.querySelectorAll('.mk-emoji') || [])]
  const at = items.indexOf(document.activeElement)
  if (at < 0) return
  event.preventDefault()
  const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown'
  items[(at + (forward ? 1 : items.length - 1)) % items.length].focus()
}

defineExpose({ focus })
</script>

<template>
  <div ref="root" class="mk-finder">
    <label class="mk-find">
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
        <circle cx="7" cy="7" r="4.6" />
        <path d="M10.5 10.5L14 14" />
      </svg>
      <input
        ref="searchInput"
        v-model="query"
        type="text"
        :placeholder="placeholder"
        spellcheck="false"
        :aria-label="`Find an emoji for ${label}`"
      />
      <button v-if="query" class="mk-clear" type="button" aria-label="Clear the emoji search" @click="query = ''">
        <svg width="10" height="10" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M2 2l8 8M10 2l-8 8" />
        </svg>
      </button>
    </label>

    <div class="mk-cats" role="group" aria-label="Emoji groups">
      <button
        v-for="entry in groups"
        :key="entry.id"
        class="mk-cat"
        type="button"
        :aria-pressed="group === entry.id ? 'true' : 'false'"
        @click="group = entry.id"
      >
        {{ entry.label }}
      </button>
    </div>

    <div v-if="results.length" class="mk-emoji-grid" role="radiogroup" :aria-label="label" @keydown="arrowNav">
      <button
        v-for="item in results"
        :key="item.glyph"
        class="mk-emoji"
        type="button"
        role="radio"
        :aria-checked="modelValue === item.glyph ? 'true' : 'false'"
        :aria-label="item.name"
        :title="`${item.name} · ${item.groupLabel}`"
        @click="take(item)"
      >
        {{ item.glyph }}
      </button>
    </div>
    <p v-else class="mk-none">No emoji matches “{{ query }}”. Try a mood, an animal or a tool.</p>
  </div>
</template>
