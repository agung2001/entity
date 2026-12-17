<script setup>
/**
 * A `.dashboard` artifact (ENTITY-108), drawn by Entity from the JSON the run
 * wrote. One file per run: the tiles, the target lines, the status, the trend
 * across the sibling dashboards in the same folder, and where each number came
 * from. A file that does not read names the entry and the line — never a guess.
 */
import { computed } from 'vue'
import {
  chartSeries,
  deltaWord,
  periodWord,
  sparkline,
  STATUS_WORDS,
  targetWord,
  valueWord,
  metricStatus,
} from '@/lib/dashboard'

const props = defineProps({
  read: { type: Object, required: true },
  name: { type: String, default: '' },
  id: { type: String, default: '' },
})
defineEmits(['source'])

const rows = computed(() =>
  (props.read.metrics || []).map((metric) => ({
    metric,
    status: metricStatus(metric),
    delta: deltaWord(metric),
  })),
)

const charts = computed(() =>
  (props.read.metrics || [])
    .map((metric) => {
      const series = chartSeries(props.read.history, metric.key)
      const present = series.filter((point) => point.value !== null).length
      if (present < 2) return null
      return { metric, series, line: sparkline(series, metric.target) }
    })
    .filter((chart) => chart && chart.line),
)

const errorText = computed(() =>
  props.read.entry ? `Entry ${props.read.entry}: ${props.read.why}` : String(props.read.why || 'The file is not valid.'),
)
const path = computed(() => props.read.path || props.id || props.name)
const title = computed(() => props.read.title || props.name || 'Dashboard')
const period = computed(() => periodWord(props.read.period))

const pill = (status) => (status === 'on' ? 'ok' : status === 'off' ? 'fail' : 'sleep')
const ink = (status) => (status === 'on' ? 'var(--ok)' : status === 'off' ? 'var(--danger)' : 'var(--muted)')

const LEGEND = [
  { key: 'on', s: 'ok', word: 'on track', text: 'the value is on the good side of its target' },
  { key: 'off', s: 'fail', word: 'off track', text: 'the value is on the wrong side — the tile says by how much' },
  { key: 'none', s: 'sleep', word: 'no value', text: 'the run wrote null and named the reason' },
  { key: 'bad', s: 'fail', word: 'does not read', text: 'the file is not valid — Entity names the entry and the line, never a guess' },
]
</script>

<template>
  <div class="dash-art">
    <template v-if="read.state !== 'ok'">
      <div class="dash-art-bad">
        <p class="eyebrow">DASHBOARD · CANNOT BE READ</p>
        <h2>This file does not read</h2>
        <p class="dash-art-why">{{ errorText }}</p>
        <p class="dash-art-meta">line {{ read.line }} · {{ path }}</p>
        <button class="btn btn-sm" type="button" @click="$emit('source')">Open the source</button>
      </div>
      <div class="dash-art-legend">
        <div v-for="entry in LEGEND" :key="entry.key" class="dash-art-leg">
          <span class="state" :data-s="entry.s"><i aria-hidden="true"></i>{{ entry.word }}</span>
          <span>{{ entry.text }}</span>
        </div>
      </div>
    </template>

    <template v-else>
      <header class="dash-art-head">
        <div>
          <p class="eyebrow">DASHBOARD<template v-if="period"> · {{ period }}</template></p>
          <h2>{{ title }}</h2>
        </div>
        <span class="sm">{{ rows.length }} {{ rows.length === 1 ? 'metric' : 'metrics' }}</span>
      </header>

      <div class="dash-art-tiles" role="list">
        <div v-for="row in rows" :key="row.metric.key" class="dash-art-tile" role="listitem" :data-status="row.status">
          <span class="dash-art-k">{{ row.metric.label }}</span>
          <b class="dash-art-v">{{ valueWord(row.metric.value, row.metric.unit) }}</b>
          <span class="dash-art-t">target {{ targetWord(row.metric) }}</span>
          <span class="dash-art-s">
            <span class="state" :data-s="pill(row.status)"><i aria-hidden="true"></i>{{ STATUS_WORDS[row.status] }}</span>
            <template v-if="row.delta"> · {{ row.delta }}</template>
          </span>
          <p v-if="row.status === 'none'" class="dash-art-note">
            {{ row.metric.note || row.metric.source || 'the run did not measure it' }}
          </p>
        </div>
      </div>

      <section v-if="charts.length" class="dash-art-charts">
        <article v-for="chart in charts" :key="chart.metric.key" class="dash-art-chart">
          <header>
            <b>{{ chart.metric.label }}</b>
            <span class="sm">{{ chart.series.length }} runs · dashed is the target</span>
          </header>
          <svg
            :width="chart.line.width"
            :height="chart.line.height"
            :viewBox="`0 0 ${chart.line.width} ${chart.line.height}`"
            role="img"
            :aria-label="`${chart.metric.label}: ${chart.series.map((point) => valueWord(point.value, chart.metric.unit)).join(', ')}`"
          >
            <line
              v-if="chart.line.targetY !== null"
              x1="0"
              :x2="chart.line.width"
              :y1="chart.line.targetY"
              :y2="chart.line.targetY"
              stroke-width="1"
              stroke-dasharray="4 4"
              :style="{ stroke: 'var(--muted)' }"
            />
            <polyline
              v-for="(line, index) in chart.line.lines"
              :key="index"
              :points="line"
              fill="none"
              stroke-width="1.8"
              stroke-linejoin="round"
              :style="{ stroke: 'var(--ink-2)' }"
            />
            <circle
              v-for="(dot, index) in chart.line.dots"
              :key="`d${index}`"
              :cx="dot.x"
              :cy="dot.y"
              :r="index === chart.line.dots.length - 1 ? 3 : 2"
              :style="{ fill: index === chart.line.dots.length - 1 ? ink(metricStatus(chart.metric)) : 'var(--ink-2)' }"
            />
          </svg>
          <div class="dash-art-x" :style="{ gridTemplateColumns: `repeat(${chart.series.length}, minmax(0, 1fr))` }">
            <span v-for="point in chart.series" :key="point.id">{{ point.label }}</span>
          </div>
          <p class="dash-art-target">target {{ targetWord(chart.metric) }}</p>
        </article>
      </section>

      <section class="dash-art-sources">
        <header>
          <b>Where these numbers came from</b>
          <span class="sm">the run names the source; Entity never fills a gap</span>
        </header>
        <div v-for="row in rows" :key="row.metric.key" class="dash-art-src">
          <span>{{ row.metric.label }}</span>
          <span>{{ row.metric.source || (row.status === 'none' ? row.metric.note : '—') }}</span>
          <span>{{ row.metric.readAt ? `read ${row.metric.readAt}` : row.status === 'none' ? 'not read' : '' }}</span>
        </div>
      </section>

      <p class="ctx-note">
        Entity compares each value with its target and draws the status. The run writes numbers, targets and sources — it
        does not decide whether a KPI is on track.
      </p>
    </template>
  </div>
</template>
