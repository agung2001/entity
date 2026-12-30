<script setup>
import EntityMark from '../components/EntityMark.vue'
import { OS_MARKS } from '../src/os-marks.js'

const RELEASES = 'https://github.com/agung2001/entity/releases/latest'
const platforms = [
  { id: 'macos-arm', icon: 'macos', os: 'macOS', arch: 'Apple silicon', fact: 'universal · .dmg', primary: true, tag: 'Recommended' },
  { id: 'macos-intel', icon: 'macos', os: 'macOS', arch: 'Intel', fact: 'universal · .dmg' },
  { id: 'windows', icon: 'windows', os: 'Windows', arch: '11 & 10', fact: '.exe' },
  { id: 'linux', icon: 'linux', os: 'Linux', arch: 'x86_64', fact: 'AppImage' },
]
</script>

<template>
  <article class="dlp">
    <section class="dlp-hero">
      <div class="dlp-cast" aria-hidden="true">
        <EntityMark class="dlp-ent dlp-ent-a" shape="crystal" color="sky" :width="64" />
        <EntityMark class="dlp-ent dlp-ent-b" shape="blob" color="lime" mood="😄" :width="54" />
        <EntityMark class="dlp-ent dlp-ent-c" shape="hex" color="orchid" mood="😎" :width="58" />
        <EntityMark class="dlp-ent dlp-ent-d" shape="flower" color="ember" mood="😴" :width="46" />
      </div>

      <div class="wrap dlp-hero-in">
        <p class="eyebrow"><span class="pip"></span>Download</p>
        <h1>One download.<br>Then it is yours.</h1>
        <p class="lede">
          Free, AGPL-3.0, no account. Install the CLIs you already use once, and never
          open a terminal for this app again.
        </p>
        <ul class="hero-facts dlp-facts">
          <li>macOS · Windows · Linux</li>
          <li>AGPL-3.0</li>
          <li>No account needed</li>
        </ul>
      </div>

      <div class="wrap dlp-picker" aria-label="Download entity">
        <div class="dlp-grid">
          <a v-for="p in platforms" :key="p.id" class="dlp-card" :class="{ 'is-primary': p.primary }" :href="RELEASES">
            <span class="dlp-card-top">
              <span class="dlp-os">
                <svg class="dlp-icon" :viewBox="OS_MARKS[p.icon].box" fill="currentColor" aria-hidden="true"><path :d="OS_MARKS[p.icon].d"/></svg>{{ p.os }}
              </span>
              <span v-if="p.tag" class="dlp-tag">{{ p.tag }}</span>
            </span>
            <span class="dlp-arch">{{ p.arch }}</span>
            <span class="dlp-fact">{{ p.fact }}</span>
            <span class="dlp-go">Download <span aria-hidden="true">↓</span></span>
          </a>
        </div>

        <div class="dlp-release">
          <p>Version and checksums are on the release itself.</p>
          <a class="btn btn-ghost" href="https://github.com/agung2001/entity/releases">All releases and checksums →</a>
        </div>
      </div>
    </section>
  </article>
</template>
