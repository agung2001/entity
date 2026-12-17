<script setup>
defineProps({ name: { type: String, default: 'pulse' } })
</script>

<template>
  <svg v-if="name === 'grid'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <rect x="1.5" y="1.5" width="5.4" height="5.4" rx="1.4" />
    <rect x="9.1" y="1.5" width="5.4" height="5.4" rx="1.4" />
    <rect x="1.5" y="9.1" width="5.4" height="5.4" rx="1.4" />
    <rect x="9.1" y="9.1" width="5.4" height="5.4" rx="1.4" />
  </svg>
  <svg v-else-if="name === 'chat'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <rect x="1.6" y="2.4" width="12.8" height="8.8" rx="1.6" />
    <path d="M5.2 11.2v2.7l3.1-2.7" />
  </svg>
  <!-- Projects: one more 16-box folder glyph in the same stroke weight as the
       rest of the rail family — never an emoji inside the icon tier. -->
  <svg v-else-if="name === 'folder'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <path d="M1.8 4.2h4.1l1.5 1.6h6.8v6.4a1.4 1.4 0 01-1.4 1.4H3.2a1.4 1.4 0 01-1.4-1.4z" />
    <path d="M1.8 6.4h12.4" />
  </svg>
  <svg v-else-if="name === 'agent'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <circle cx="8" cy="5.4" r="2.9" />
    <path d="M2.6 14c.5-2.6 2.7-4.2 5.4-4.2s4.9 1.6 5.4 4.2" />
  </svg>
  <svg v-else-if="name === 'star'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <path d="M8 1.8l1.9 4.1 4.3.5-3.2 3 .9 4.3L8 11.5 4.1 13.7l.9-4.3-3.2-3 4.3-.5z" />
  </svg>
  <svg v-else-if="name === 'mcp'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <path d="M4.4 9.2V5.5a1.4 1.4 0 012.8 0v3.4a1.4 1.4 0 002.8 0V5.5a1.4 1.4 0 012.8 0v3.7" />
    <path d="M3.4 9.2h9.2v1.3a4.6 4.6 0 01-9.2 0z" />
    <path d="M8 14.3v.8" />
  </svg>
  <svg v-else-if="name === 'artifact'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <path d="M3 2.4h6l4 4v7.2H3z" />
    <path d="M9 2.4v4h4M5.4 9.4h5.2M5.4 11.6h3.4" />
  </svg>
  <svg v-else-if="name === 'sliders'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <path d="M2.2 4.4h11.6M2.2 8h11.6M2.2 11.6h11.6" />
    <circle cx="5.4" cy="4.4" r="1.35" fill="var(--rail-bg)" />
    <circle cx="10.6" cy="8" r="1.35" fill="var(--rail-bg)" />
    <circle cx="6.6" cy="11.6" r="1.35" fill="var(--rail-bg)" />
  </svg>
  <svg v-else-if="name === 'news'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <path d="M3 4.2h10v8.4H3z" />
    <path d="M5 7h6M5 9.4h4M5 4.2h1.4" />
    <path d="M11.4 2.6a1.6 1.6 0 0 1 1.6 1.6M11.4 2.6v1.6" />
  </svg>
  <!-- the goal mark: a target. The drawing's flag-on-a-pole read as a map pin at
       17 px, so this is the one silhouette everybody already calls a goal. -->
  <svg v-else-if="name === 'goal'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <circle cx="8" cy="8" r="5.4" />
    <circle cx="8" cy="8" r="2.2" />
    <circle cx="8" cy="8" r="0.7" fill="currentColor" stroke="none" />
  </svg>
  <svg v-else-if="name === 'clock'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <circle cx="8" cy="8" r="5.6" />
    <path d="M8 4.9V8l2.2 1.6" />
  </svg>
  <!-- the task mark: a rounded square with a tick, the same 16-box family as
       goal, grid and news. No second pixel language for a checkbox. -->
  <svg v-else-if="name === 'task'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2.2" />
    <path d="M5.4 8.2l1.8 1.8 3.6-4.1" />
  </svg>
  <svg v-else-if="name === 'screen'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <rect x="1.6" y="2.6" width="12.8" height="8.2" rx="1.6" />
    <path d="M5.4 13.6h5.2" />
  </svg>
  <svg v-else viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <path d="M2 11.4l3.2-4.5 2.6 2.4L10.6 4l3.4 4.2" />
    <path d="M2 14h12" />
  </svg>
</template>
