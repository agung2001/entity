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
import { computed, nextTick, ref, watch } from 'vue'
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
/* Open on the group that holds the chosen glyph so its checked tile is in the
   first page; with no mark, start on All. */
const group = ref(EMOJI_GROUPS.find((item) => item.items.some((emoji) => emoji.glyph === props.modelValue))?.id || 'all')
const root = ref(null)
const searchInput = ref(null)
/* The full set is ~4k glyphs. Render it a page at a time so opening the drawer
   does not mount thousands of buttons; every glyph stays reachable by search or
   Show more. */
const PAGE = 160
const visibleCount = ref(PAGE)

const groups = computed(() => [
  { id: 'all', label: 'All' },
  ...EMOJI_GROUPS.map((item) => ({ id: item.id, label: item.label })),
])

function relevance(emoji, q) {
  const name = emoji.name.toLowerCase()
  const keywords = emoji.keywords.toLowerCase()
  if (emoji.glyph === q) return 0
  if (name === q) return 1
  if (name.startsWith(q)) return 2
  if (name.split(/[\s:-]+/).includes(q)) return 3
  if (name.includes(q)) return 4
  if (keywords.split(/\s+/).includes(q)) return 5
  return 6
}

const results = computed(() => {
  const q = query.value.trim().toLowerCase()
  /* Search the whole library, whatever group tab is active; the tabs narrow
     browsing only. */
  const source = q ? EMOJI_GROUPS : EMOJI_GROUPS.filter((item) => group.value === 'all' || item.id === group.value)
  const found = source
    .flatMap((item) => item.items.map((emoji) => ({ ...emoji, groupLabel: item.label })))
    .filter((emoji) => !q || emoji.glyph === q || matchesQuery(`${emoji.name} ${emoji.keywords}`, q))
  return q ? found.sort((a, b) => relevance(a, q) - relevance(b, q)) : found
})

const shown = computed(() => results.value.slice(0, visibleCount.value))

watch([query, group], () => {
  visibleCount.value = PAGE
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
        v-for="item in shown"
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
    <div v-if="results.length > shown.length" class="mk-cats" role="group" aria-label="More emoji">
      <button class="mk-cat" type="button" @click="visibleCount += PAGE">
        Show more · {{ results.length - shown.length }} left
      </button>
    </div>
  </div>
</template>
