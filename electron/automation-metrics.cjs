/**
 * The KPI values a run's report names (ENTITY-108) — read deterministically, so
 * whether a KPI is on track is arithmetic, never a model's judgement.
 *
 * An automation whose Output is *KPI check* is told (`metricsRule`) to put one
 * block inside its HTML:
 *
 *   <script type="application/json" id="entity-metrics">
 *     {"schema":1,"period":"2026-W14","metrics":[{"key":"mrr","value":24100,"source":"…","note":""}]}
 *   </script>
 *
 * This file finds that block in the report the run wrote — the same report rule the
 * work items and the post use (`blockOfRun`: the run's HTML files, newest first) —
 * and answers one of three states:
 *
 *   metrics     a valid block (it may carry `null` values — "no value", with why)
 *   unreadable  a block that does not parse or check → the line, and why
 *   none        no block, no report, a run still going
 *
 * A `null` value is an answer: the run looked and could not measure, and `note`
 * says why. A missing or non-numeric value is not — it is `unreadable`, naming the
 * metric and its line, because drawing `0` for "the model wrote a string" is the
 * false alarm this contract exists to prevent.
 */
const { findBlock, lineAt, positionOf, blockOfRun } = require('./automation-items.cjs')

const MAX_BLOCK_BYTES = 64 * 1024
const MAX_METRICS = 50
const FIELD_MAX = { key: 40, period: 80, source: 300, note: 1000 }

const unreadable = (line, why) => ({ state: 'unreadable', line, why })

/** One optional text field: absent is '', anything but text is a reason. */
function textField(raw, key, at) {
  const value = raw[key]
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') return `${at}'s ${key} is not text`
  if (value.length > FIELD_MAX[key]) return `${at}'s ${key} is over ${FIELD_MAX[key]} characters`
  return { value: value.trim() }
}

/** One metric, checked. Answers the metric or a sentence naming what is wrong. */
function metricOf(raw, index) {
  const label = `metric ${index + 1}`
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return `${label} is not an object`
  if (typeof raw.key !== 'string' || !raw.key.trim()) return `${label} has no key`
  const key = raw.key.trim()
  if (key.length > FIELD_MAX.key) return `${label}'s key is over ${FIELD_MAX.key} characters`
  const at = `metric ${key}`
  if (!('value' in raw)) return `${at} has no value — write null and a note when it could not be measured`
  if (raw.value !== null && (typeof raw.value !== 'number' || !Number.isFinite(raw.value))) {
    return `${at}'s value is not a number — write a plain number, or null and a note`
  }
  const metric = { key, value: raw.value }
  for (const field of ['source', 'note']) {
    const checked = textField(raw, field, at)
    if (typeof checked === 'string' && checked) return checked
    metric[field] = typeof checked === 'object' ? checked.value : ''
  }
  return metric
}

/**
 * The block inside one HTML document. Pure — the unit pack drives it with strings.
 * `null` is "no block here", which the caller turns into `none`.
 */
function parseMetrics(html) {
  const text = String(html || '')
  const block = findBlock(text, 'entity-metrics')
  if (!block) return null
  const startLine = lineAt(text, block.start)
  if (block.wrongType) return unreadable(startLine, 'the entity-metrics block is not type="application/json"')
  if (block.unclosed) return unreadable(startLine, 'the entity-metrics block has no closing </script>')
  const body = block.body
  if (Buffer.byteLength(body, 'utf8') > MAX_BLOCK_BYTES) {
    return unreadable(startLine, `the block is over ${MAX_BLOCK_BYTES / 1024} KB`)
  }
  let raw
  try {
    raw = JSON.parse(body)
  } catch (error) {
    const line = lineAt(text, block.bodyAt + positionOf(body, error.message))
    return unreadable(line, `JSON.parse stopped: ${String(error.message).slice(0, 160)}`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return unreadable(startLine, 'the block is not an object')
  if (raw.schema !== 1) return unreadable(startLine, `schema is ${JSON.stringify(raw.schema ?? null)}, not 1`)
  if (!Array.isArray(raw.metrics)) return unreadable(startLine, 'the block has no metrics list')
  if (raw.metrics.length > MAX_METRICS) {
    return unreadable(startLine, `${raw.metrics.length} metrics — the ceiling is ${MAX_METRICS}`)
  }
  let period = ''
  if (raw.period !== undefined && raw.period !== null) {
    if (typeof raw.period !== 'string' || raw.period.length > FIELD_MAX.period) {
      return unreadable(startLine, `period is not text of at most ${FIELD_MAX.period} characters`)
    }
    period = raw.period.trim()
  }
  const metrics = []
  const seen = new Set()
  for (const [index, entry] of raw.metrics.entries()) {
    const metric = metricOf(entry, index)
    /* the line of the metric's own key in the file, when the text has it */
    const metricLine = (last = false) => {
      const key = entry && typeof entry.key === 'string' ? JSON.stringify(entry.key) : ''
      const at = key ? (last ? body.lastIndexOf(key) : body.indexOf(key)) : -1
      return at >= 0 ? lineAt(text, block.bodyAt + at) : startLine
    }
    if (typeof metric === 'string') return unreadable(metricLine(), metric)
    if (seen.has(metric.key)) return unreadable(metricLine(true), `two metrics share the key ${metric.key}`)
    seen.add(metric.key)
    metrics.push(metric)
  }
  return { state: 'metrics', period, metrics }
}

/** The metrics a run's report carries, from the files it wrote. */
const metricsOfRun = ({ workspace, run, shelf = null } = {}) => blockOfRun({ workspace, run, shelf, parse: parseMetrics })

/**
 * What a run summary keeps of one read — small enough to sync beside the record,
 * and enough to draw the KPIs panel on a machine that never had the report.
 */
function compactMetrics(read) {
  if (!read || read.state === 'none') return null
  if (read.state === 'unreadable') {
    return { state: 'unreadable', line: Number(read.line) || 0, why: String(read.why || '').slice(0, 300), artifact: read.artifact || '' }
  }
  return {
    state: 'metrics',
    period: read.period || '',
    artifact: read.artifact || '',
    metrics: (read.metrics || []).map((metric) => ({
      key: metric.key,
      value: metric.value,
      source: metric.source || '',
      note: metric.note || '',
    })),
  }
}

module.exports = { MAX_METRICS, MAX_BLOCK_BYTES, parseMetrics, metricsOfRun, compactMetrics }
