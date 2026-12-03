<script setup>
/**
 * The deliveries a webhook made (§2.7): five columns, the same grammar as a row.
 *
 * This panel is the whole argument for a webhook trigger. Without the 401 row, a
 * webhook that stopped working looks identical to a repository that stopped
 * opening pull requests — a silence with two very different causes. `204 ·
 * filtered` is the other half: a delivery that arrived, was understood and was
 * correctly ignored.
 *
 * The result is a `.state` dot **and** a word, never colour alone. The rows are
 * read from the record the list already carries: five at most, seven days at most
 * (`automations-store.cjs`).
 */
import { computed } from 'vue'
import { clockOf } from '@/lib/schedule'

const props = defineProps({
  deliveries: { type: Array, default: () => [] },
})
const rows = computed(() =>
  [...props.deliveries]
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .map((row) => ({
      ...row,
      when: clockOf(row.at),
      tone: row.status === 200 ? 'ok' : row.status === 204 ? 'sleep' : 'fail',
      word:
        row.status === 200
          ? '200 · ran'
          : row.status === 204
            ? '204 · filtered'
            : row.status === 401
              ? '401 · bad token'
              : `${row.status} · refused`,
      latency: row.ms ? `${row.ms} ms` : '—',
      label: `${clockOf(row.at)} ${row.event}: ${row.status}`,
    })),
)
</script>

<template>
  <div class="dl">
    <div class="dl-h">
      <span>When</span><span>Event</span><span class="c-lat">Latency</span><span>Result</span><span></span>
    </div>
    <div v-if="!rows.length" class="dl-empty">
      No request has arrived yet. A delivery is written when a sender pushes one — the panel is not a log of
      runs.
    </div>
    <div v-for="row in rows" :key="`${row.at}-${row.event}`" class="dl-r" :aria-label="row.label">
      <span>{{ row.when }}</span>
      <span class="ev-n">{{ row.event }}</span>
      <span class="c-lat">{{ row.latency }}</span>
      <span class="state" :data-s="row.tone"><i aria-hidden="true"></i>{{ row.word }}</span>
      <span></span>
    </div>
  </div>
</template>
