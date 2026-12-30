<script setup>
import EntityMark from './EntityMark.vue'
import { OS_MARKS } from '../src/os-marks.js'
</script>

<template>
<!-- ── download ──────────────────────────────────────────────────── -->
<section class="download lit" id="download">
  <div class="lit-grid" aria-hidden="true"></div>
  <!-- three of the cast, out in the gutters a wide screen has to spare -->
  <div class="dl-cast" aria-hidden="true">
    <EntityMark class="dl-ent" shape="crystal" color="sky" :width="104" />
    <EntityMark class="dl-ent" shape="cloud" color="lime" :width="76" />
    <EntityMark class="dl-ent" shape="hex" color="ember" mood="😴" :width="56" />
  </div>
  <div class="wrap dl-in">
    <div class="dl-copy reveal">
      <p class="eyebrow"><span class="pip"></span>Download</p>
      <h2>One download.<br>Then it is yours.</h2>
      <p class="dl-lede">
        Free, AGPL-3.0, no account. Install the CLIs you already use once, and never open
        a terminal for this app again.
      </p>
      <p class="dl-req">macOS 14+ · Windows 11 &amp; 10 · Linux x86_64 · 260 MB of disk</p>
    </div>

    <div class="dl-grid reveal">
      <a class="dl-card is-primary" href="https://github.com/agung2001/entity/releases/latest">
        <span class="dl-os"><svg class="dl-icon" :viewBox="OS_MARKS.macos.box" fill="currentColor" aria-hidden="true"><path :d="OS_MARKS.macos.d"/></svg>macOS</span>
        <span class="dl-arch">Apple silicon</span>
        <span class="dl-fact">universal · .dmg</span>
        <span class="dl-go">Download <span aria-hidden="true">↓</span></span>
      </a>
      <a class="dl-card" href="https://github.com/agung2001/entity/releases/latest">
        <span class="dl-os"><svg class="dl-icon" :viewBox="OS_MARKS.macos.box" fill="currentColor" aria-hidden="true"><path :d="OS_MARKS.macos.d"/></svg>macOS</span>
        <span class="dl-arch">Intel</span>
        <span class="dl-fact">universal · .dmg</span>
        <span class="dl-go">Download <span aria-hidden="true">↓</span></span>
      </a>
      <a class="dl-card" href="https://github.com/agung2001/entity/releases/latest">
        <span class="dl-os"><svg class="dl-icon" :viewBox="OS_MARKS.windows.box" fill="currentColor" aria-hidden="true"><path :d="OS_MARKS.windows.d"/></svg>Windows</span>
        <span class="dl-arch">11 &amp; 10</span>
        <span class="dl-fact">.exe</span>
        <span class="dl-go">Download <span aria-hidden="true">↓</span></span>
      </a>
      <a class="dl-card" href="https://github.com/agung2001/entity/releases/latest">
        <span class="dl-os"><svg class="dl-icon" :viewBox="OS_MARKS.linux.box" fill="currentColor" aria-hidden="true"><path :d="OS_MARKS.linux.d"/></svg>Linux</span>
        <span class="dl-arch">x86_64</span>
        <span class="dl-fact">AppImage</span>
        <span class="dl-go">Download <span aria-hidden="true">↓</span></span>
      </a>
    </div>

    <p class="dl-foot">
      <span>Version and checksums are on the release itself.</span>
      <a href="https://github.com/agung2001/entity/releases">All releases and checksums →</a>
    </p>
  </div>
</section>
</template>
