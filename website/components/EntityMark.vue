<script setup>
import { castSvg } from '../../src/lib/markSvg.js'

/* The app's six colours, mirrored because `entityMark.js` reaches for
   `document` and cannot come to the site; the id is the caller's, the hex is
   this component's business. */
const COLORS = {
  sun: '#f8b956',
  ember: '#ec8b55',
  lime: '#cfe36f',
  mint: '#8adfc6',
  sky: '#8db6ed',
  orchid: '#d59aeb',
}

const props = defineProps({
  shape: { type: String, default: 'squircle' },
  color: { type: String, default: 'sun' },
  mood: { type: String, default: '' },
  width: { type: Number, default: 72 },
})

const hex = COLORS[props.color] || COLORS.sun
const art = castSvg(props.shape, hex)

/* blink phase per character, so a gang does not blink as one: 0.4–1.9 s */
const phase = [...(props.shape + props.color)].reduce((n, ch) => n + ch.charCodeAt(0), 0)
const style = { '--s': `${props.width}px`, '--bd': `${(((phase % 16) / 10) + 0.4).toFixed(2)}s` }
</script>

<template>
  <span class="ent" :style="style">
    <span class="ent-art" v-html="art"></span>
    <span v-if="mood" class="mood">{{ mood }}</span>
  </span>
</template>
