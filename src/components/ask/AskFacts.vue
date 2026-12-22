<script setup>
/** The small context chips at the top of an Ask rail. */
defineProps({
  facts: { type: Array, default: () => [] },
})
</script>

<template>
  <div v-if="facts.length" class="ar-facts">
    <span v-for="fact in facts" :key="fact.id" class="ar-fact" :data-tone="fact.tone">
      <i aria-hidden="true"></i>{{ fact.text }}
    </span>
  </div>
</template>
