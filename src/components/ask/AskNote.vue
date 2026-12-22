<script setup>
/** The shared rail notice above the composer (failure, read-only reason). */
defineProps({
  tone: { type: String, default: '' },
  text: { type: String, default: '' },
})
</script>

<template>
  <p v-if="text" class="ar-note" :class="{ bad: tone === 'bad' }" :data-tone="tone || undefined" :role="tone === 'bad' ? 'alert' : 'status'">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
    <span>{{ text }}</span>
  </p>
</template>
