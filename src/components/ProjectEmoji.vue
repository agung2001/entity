<script setup>
/**
 * A project's emoji tile. Sizes are the five places a project appears: 22 px in
 * a rail row, 24 px in the index table, 30 px in a conversation header, 44 px
 * in the project hero, and 34 px in the create dialog preview. It is never an
 * entity's pixel mark — those belong to people, not pieces of work.
 */
defineProps({
  emoji: { type: String, default: '🌱' },
  size: { type: Number, default: 24 },
  label: { type: String, default: '' },
})
</script>

<template>
  <span
    class="proj-emoji"
    :data-size="size"
    :style="{ '--pe-size': `${size}px` }"
    :role="label ? 'img' : undefined"
    :aria-label="label || undefined"
    :aria-hidden="label ? undefined : 'true'"
  >{{ emoji || '🌱' }}</span>
</template>
