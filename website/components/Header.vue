<script setup>
import { ref } from 'vue'
import { sfx } from '../src/sfx.js'
import { GITHUB_MARK } from '../src/os-marks.js'

const soundOn = ref(sfx.on)

function toggleSound() {
  /* muting is audible *before* it goes quiet; unmuting is the page's own tick */
  if (soundOn.value) sfx.tick()
  soundOn.value = !soundOn.value
  sfx.set(soundOn.value)
}
</script>

<template>
<!-- ── top bar ─────────────────────────────────────────────────────── -->
<header class="top" id="top-bar">
  <div class="top-in">
    <a class="brand" href="/" aria-label="entity — home">
      <img class="brand-mark" decoding="async" src="/assets/mark.svg" alt="" width="26" height="26">
      <span class="brand-name">entity</span>
    </a>

    <nav class="top-nav" id="primary-nav" aria-label="Primary">
      <a href="/#file">Product</a>
      <a href="/#rooms">Workspaces</a>
      <a href="/download/">Download</a>
      <a href="/blog/">Blog</a>
      <a href="https://github.com/agung2001/entity/tree/main/docs" class="is-doc">Docs</a>
      <a href="https://github.com/agung2001/entity/releases" class="is-doc">Changelog</a>
    </nav>

    <div class="top-act">
      <a class="icon-btn" href="https://github.com/agung2001/entity" aria-label="entity on GitHub — source, AGPL-3.0"
         title="Source on GitHub">
        <svg :viewBox="GITHUB_MARK.box" fill="currentColor" aria-hidden="true"><path :d="GITHUB_MARK.d"/></svg>
      </a>
      <button class="icon-btn" id="sfx-btn" type="button" :aria-pressed="String(soundOn)"
              :aria-label="soundOn ? 'Sound effects on' : 'Sound effects off'" :title="soundOn ? 'Sound effects on' : 'Sound effects off'"
              @click="toggleSound">
        <svg v-if="soundOn" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.4 9.4h3l4.1-3.5v12.2l-4.1-3.5h-3z"/><path d="M15.2 8.7a4.7 4.7 0 0 1 0 6.6M17.8 6a8.2 8.2 0 0 1 0 12"/></svg>
        <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.4 9.4h3l4.1-3.5v12.2l-4.1-3.5h-3z"/><path d="M15.4 9.6l5 4.8M20.4 9.6l-5 4.8"/></svg>
      </button>
      <button class="icon-btn" id="theme-btn" type="button" aria-label="Switch to dark theme" aria-pressed="false">
        <svg class="i-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/></svg>
        <svg class="i-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.2A8.2 8.2 0 1 1 9.8 4a6.6 6.6 0 0 0 10.2 10.2Z"/></svg>
      </button>
      <a class="btn btn-accent top-cta" href="/download/">Download</a>
      <button class="icon-btn nav-toggle" id="nav-toggle" type="button" aria-label="Open menu"
              aria-controls="primary-nav" aria-expanded="false">
        <span class="nav-toggle-bars" aria-hidden="true"><i></i><i></i><i></i></span>
      </button>
    </div>
  </div>
</header>
</template>
