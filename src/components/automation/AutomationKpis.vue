<script setup>
/**
 * The KPIs panel (ENTITY-108): every target of a KPI check, against what the
 * recent runs measured — KPI · target · latest · trend · status.
 *
 * Nothing here is judged by a model. The values are what the main process read
 * out of each run's `entity-metrics` block (`automations.kpis`), and on track /
 * off track / no value is `src/lib/kpi.js`'s arithmetic over them. A KPI with no
 * value says why — the run's own note, a block that did not read (with its line),
 * a report that carried none — and is never drawn as zero.
 *
 * The trend is an inline sparkline in the app's own tokens: the series, a gap
 * where a run had no value, and the target as a dashed line on the same scale.
 */
import { computed, ref, watch } from 'vue'
import { kpiCounts, kpiRows, sparkline, STATUS_WORDS, targetWord, valueWord } from '@/lib/kpi'
import { clockOf, stampOf } from '@/lib/schedule'
import { loadKpis } from '@/stores/automations'

const props = defineProps({
  automation: { type: Object, required: true },
  workspace: { type: String, default: '' },
  /** moves when a run settled or a summary landed, so the values are read again */
  tick: { type: String, default: '' },
})

const read = ref({ kpis: [], runs: [] })
const error = ref('')

async function load() {
  try {
    read.value = (await loadKpis(props.automation.id, props.workspace)) || { kpis: [], runs: [] }
    error.value = ''
  } catch (problem) {
    error.value = problem?.message || 'The KPI values could not be read.'
  }
}

watch(
  () => [props.automation.id, JSON.stringify(props.automation.kpis || []), props.tick],
  () => load(),
  { immediate: true },
)

/* the record's own targets are the truth for the table; the read's are a moment ago */
const rows = computed(() => kpiRows(props.automation.kpis || [], read.value.runs || []))
const counts = computed(() => kpiCounts(rows.value))
const spark = (row) => sparkline(row.series, row.kpi.target)
const pill = (status) => (status === 'on' ? 'ok' : status === 'off' ? 'fail' : 'sleep')
const ink = (status) => (status === 'on' ? 'var(--accent)' : status === 'off' ? 'var(--danger)' : 'var(--muted)')

/* the newest run that did measure, or tried to: what the panel's foot names */
const newest = computed(() => (read.value.runs || [])[0] || null)
const gaps = computed(() => rows.value.filter((row) => row.status === 'none'))
</script>

<template>
  <section class="panel">
    <div class="panel-h">
      <span class="t">KPIs</span>
      <span class="pact">
        <span class="state" data-s="ok"><i aria-hidden="true"></i>{{ counts.on }} on track</span>
        <span class="state" data-s="fail"><i aria-hidden="true"></i>{{ counts.off }} off track</span>
        <span class="state" data-s="sleep"><i aria-hidden="true"></i>{{ counts.none }} no value</span>
      </span>
    </div>
    <div class="panel-b">
      <div v-if="error" class="errbar" role="status">
        <div>
          <b>The KPI values could not be read</b>
          <p>{{ error }}</p>
        </div>
      </div>
      <div class="runs" data-kpis="1">
        <div class="run-h">
          <span>KPI</span><span>Target</span><span>Latest</span><span>Trend</span><span>Status</span>
        </div>
        <div v-if="!rows.length" class="runs-empty">
          No target yet. Add one under <b>KPI targets</b> — every run measures each one.
        </div>
        <div v-for="row in rows" :key="row.kpi.key" class="run-r">
          <span :title="`${row.kpi.label} · ${row.kpi.key}`">{{ row.kpi.label }}</span>
          <span>{{ targetWord(row.kpi) }}</span>
          <span :title="row.source ? `from ${row.source}` : row.why">{{ valueWord(row.latest, row.kpi.unit) }}</span>
          <span>
            <svg
              v-if="spark(row)"
              :width="spark(row).width"
              :height="spark(row).height"
              :viewBox="`0 0 ${spark(row).width} ${spark(row).height}`"
              role="img"
              :aria-label="`${row.kpi.label}: ${row.series.map((point) => valueWord(point.value, row.kpi.unit)).join(', ')}`"
            >
              <line
                v-if="spark(row).targetY !== null"
                x1="0"
                :x2="spark(row).width"
                :y1="spark(row).targetY"
                :y2="spark(row).targetY"
                stroke-width="1"
                stroke-dasharray="3 3"
                :style="{ stroke: 'var(--muted)' }"
              />
              <polyline
                v-for="(line, index) in spark(row).lines"
                :key="index"
                :points="line"
                fill="none"
                stroke-width="1.5"
                stroke-linejoin="round"
                :style="{ stroke: 'var(--ink-2)' }"
              />
              <circle
                v-for="(dot, index) in spark(row).dots"
                :key="`d${index}`"
                :cx="dot.x"
                :cy="dot.y"
                :r="index === spark(row).dots.length - 1 ? 2.4 : 1.6"
                :style="{ fill: index === spark(row).dots.length - 1 ? ink(row.status) : 'var(--ink-2)' }"
              />
            </svg>
            <template v-else>—</template>
          </span>
          <span :title="row.why || (row.at ? `measured ${stampOf(row.at)}` : '')">
            <span class="state" :data-s="pill(row.status)"><i aria-hidden="true"></i>{{ STATUS_WORDS[row.status] }}</span>
          </span>
        </div>
      </div>
      <!-- A gap is named with its reason: the trust a team puts in the green rows
           is what the grey ones say about themselves. -->
      <ul v-if="rows.length && gaps.length" class="confirm-list">
        <li v-for="row in gaps" :key="row.kpi.key">
          <b>{{ row.kpi.label }} — no value</b>
          <span>{{ row.why }}</span>
        </li>
      </ul>
      <p class="ctx-note">
        <template v-if="newest">
          Latest run {{ clockOf(newest.at) }}<template v-if="newest.period"> · period {{ newest.period }}</template>
          <template v-if="newest.read === 'unreadable'">
            · its entity-metrics block did not read{{ newest.line ? ` at line ${newest.line}` : '' }}: {{ newest.why }}</template>
          · the trend is the last {{ Math.min(read.runs.length, 8) }} runs, oldest on the left; the dashed line is the target.
        </template>
        <template v-else>No run has measured these yet. <b>Run now</b> writes the first values.</template>
      </p>
    </div>
  </section>
</template>
