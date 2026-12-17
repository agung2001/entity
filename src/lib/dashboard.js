/**
 * The dashboard artifact's arithmetic (ENTITY-108): on track, off track, no value,
 * the delta beside each tile and the trend across the sibling `.dashboard` files.
 * Pure — no store, no `@/` import, so the unit pack drives it as it is.
 *
 *   up    (higher is better)  on track when the value is at or above the target
 *   down  (lower is better)   on track when the value is at or below the target
 *   null                      no value, with the reason the run wrote
 *
 * A value that is not there is never drawn as zero: zero is a measurement, and
 * "MRR 0 · off track" for a run that could not reach billing is the false alarm
 * this page must not raise.
 */

const isValue = (value) => typeof value === 'number' && Number.isFinite(value)

export function formatNumber(value) {
  if (!isValue(value)) return '—'
  return new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 }).format(value)
}

/** `24,100 USD`, `3.4 %` — a value as the tile prints it, never a bare `null`. */
export function valueWord(value, unit = '') {
  if (!isValue(value)) return '—'
  const number = formatNumber(value)
  if (!unit) return number
  return unit === '%' ? `${number} %` : `${number} ${unit}`
}

/** `≥ 25,000` or `≤ 3` — which side of the target is good, in one glyph. */
export const targetWord = (metric) =>
  `${metric?.direction === 'down' ? '≤' : '≥'} ${formatNumber(Number(metric?.target))}`

/** `on` · `off` · `none` for one metric. */
export function metricStatus(metric) {
  if (!metric || !isValue(metric.value) || !isValue(Number(metric.target))) return 'none'
  const target = Number(metric.target)
  return metric.direction === 'down' ? (metric.value <= target ? 'on' : 'off') : metric.value >= target ? 'on' : 'off'
}

export const STATUS_WORDS = { on: 'on track', off: 'off track', none: 'no value' }

/** `900 short`, `0.2 inside`, `1 over` — the distance from the target, as the tile says it. */
export function deltaWord(metric) {
  if (metricStatus(metric) === 'none') return ''
  const diff = Number(metric.direction === 'down' ? metric.value - metric.target : metric.target - metric.value)
  const size = formatNumber(Math.abs(diff))
  if (Math.abs(diff) === 0) return 'exactly on target'
  if (metricStatus(metric) === 'on') return metric.direction === 'down' ? `${size} inside` : `${size} over`
  return metric.direction === 'down' ? `${size} over` : `${size} short`
}

export function metricCounts(metrics) {
  const counts = { on: 0, off: 0, none: 0 }
  for (const metric of metrics || []) counts[metricStatus(metric)] += 1
  return counts
}

/** One trend per metric: its points across the valid sibling files, oldest left. */
export function chartSeries(history, key, { max = 12 } = {}) {
  const list = Array.isArray(history) ? history.slice(-max) : []
  return list.map((file) => {
    const metric = (file.metrics || []).find((entry) => entry.key === key) || null
    return {
      id: file.id,
      label: file.label || file.period || '',
      value: metric && isValue(metric.value) ? metric.value : null,
      target: metric && isValue(Number(metric.target)) ? Number(metric.target) : null,
      direction: metric?.direction === 'down' ? 'down' : 'up',
    }
  })
}

/**
 * A sparkline's geometry in a `width × height` box: the points that exist (a gap
 * stays a gap) and the target's y, so the dashed line and the series share one
 * scale. `null` when there is nothing to draw.
 */
export function sparkline(series, target, { width = 320, height = 96, pad = 12 } = {}) {
  const values = (series || []).map((point) => point.value)
  const present = values.filter(isValue)
  if (!present.length) return null
  const goal = target !== null && target !== undefined && target !== '' && isValue(Number(target)) ? Number(target) : null
  const all = goal === null ? present : [...present, goal]
  let low = Math.min(...all)
  let high = Math.max(...all)
  if (low === high) {
    low -= 1
    high += 1
  }
  const step = values.length > 1 ? (width - pad * 2) / (values.length - 1) : 0
  const y = (value) => Number((height - pad - ((value - low) / (high - low)) * (height - pad * 2)).toFixed(2))
  const dots = values
    .map((value, index) => (isValue(value) ? { x: Number((pad + index * step).toFixed(2)), y: y(value), value } : null))
    .filter(Boolean)
  const segments = []
  let current = []
  values.forEach((value, index) => {
    if (!isValue(value)) {
      if (current.length) segments.push(current)
      current = []
      return
    }
    current.push(`${Number((pad + index * step).toFixed(2))},${y(value)}`)
  })
  if (current.length) segments.push(current)
  return {
    width,
    height,
    lines: segments.filter((segment) => segment.length > 1).map((segment) => segment.join(' ')),
    dots,
    targetY: goal === null ? null : y(goal),
  }
}

/** `2026-W50` → `W50`; anything else as written. */
export function periodWord(period) {
  const raw = String(period || '').trim()
  const week = /(\d{4})-W(\d+)/i.exec(raw)
  return week ? `W${week[2]}` : raw
}
