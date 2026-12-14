<script setup>
import { computed } from 'vue'
import { castSvg } from '../../src/lib/markSvg.js'
import { colorById } from '../src/marks.js'

const props = defineProps({
  shape: { type: String, default: 'squircle' },
  color: { type: String, default: 'sun' },
  mood: { type: String, default: '' },
  width: { type: Number, default: 72 },
})

/* redrawn whenever the caller changes a setting — the playground does that */
const art = computed(() => castSvg(props.shape, colorById(props.color).hex))

/* blink phase per character, so a gang does not blink as one: 0.4–1.9 s */
const style = computed(() => {
  const phase = [...(props.shape + props.color)].reduce((n, ch) => n + ch.charCodeAt(0), 0)
  return { '--s': `${props.width}px`, '--bd': `${(((phase % 16) / 10) + 0.4).toFixed(2)}s` }
})
</script>

<template>
  <span class="ent" :style="style">
    <span class="ent-art" v-html="art"></span>
    <span v-if="mood" class="mood">{{ mood }}</span>
  </span>
</template>
