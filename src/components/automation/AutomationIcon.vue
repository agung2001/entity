<script setup>
/**
 * The 22 px tile an automation wears (§2.12), and the same tile at 16 px in a
 * month cell or the agenda.
 *
 * It holds an **emoji**, because that is what the picker offers — the emoji drawer
 * the entity page already opens. A record written before that picker holds one of
 * `ICONS`' glyph keys instead, and it keeps drawing the glyph it named: a file the
 * reader can still read does not need a migration to be shown.
 *
 * The tile is decorative (`aria-hidden`): the name beside it says what the
 * automation is, and the glyph is the fast second way to recognise it.
 */
import NavIcon from '@/components/NavIcon.vue'
import { ICONS } from '@/lib/schedule'

defineProps({
  icon: { type: String, default: '' },
  xs: { type: Boolean, default: false },
  lg: { type: Boolean, default: false },
})
</script>

<template>
  <span class="ico" :class="{ 'ico--xs': xs, 'ico--lg': lg }" aria-hidden="true">
    <NavIcon v-if="ICONS.includes(icon)" :name="icon" />
    <span v-else class="ico-em">{{ icon }}</span>
  </span>
</template>
