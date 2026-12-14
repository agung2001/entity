<script setup>
import { svgFor } from '../../src/lib/markSvg.js'

/* The app's own drawing (src/lib/markSvg.js), with the three parts the hero's
   CSS animates marked. The outer <svg> is the page's, so the poster can size
   and label it; every rect inside comes from the shared drawing and is never
   retyped here. */
const mark = svgFor('squircle')
  .replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')
  .replace('<g class="bd">', '<g class="bd" data-part="body">')
  .replace(/<g class="ey">/g, '<g class="ey" data-part="eye">')
  .replace(/<rect class="lid/g, '<rect data-part="lid" class="lid')
</script>

<template>
  <svg
    class="hero-char"
    viewBox="-20 -20 44 44"
    shape-rendering="crispEdges"
    role="img"
    aria-label="entity — the app's voxel character"
    v-html="mark"
  />
</template>
