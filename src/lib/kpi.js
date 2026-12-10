/**
 * The KPIs panel's arithmetic (ENTITY-108) — on track, off track, no value, and
 * the trend across runs — derived from what the main process read out of each
 * run's `entity-metrics` block. Pure: no store, no `@/` import, so the unit pack
 * drives it as it is.
 *
 * The rule is deliberately small, because a status a team argues about is a status
 * nobody trusts:
 *
 *   up    (higher is better)  on track when the value is at or above the target
 *   down  (lower is better)   on track when the value is at or below the target
 *   null, a missing key, a run whose block did not read → **no value**, with why
 *
 * A value that is not there is never drawn as zero: zero is a measurement, and
 * "MRR 0 · off track" for a run that could not reach the billing connector is the
 * false alarm this panel must not raise.
 */

export const DIRECTIONS = ['up', 'down']

/** `mrr` from `MRR`, `churn-rate` from `Churn rate` — the key a new target gets. */
export function keyOf(label) {
  const key = String(label || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .replace(/-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
  return key
}

const isValue = (value) => typeof value === 'number' && Number.isFinite(value)

/** `on` · `off` · `none` for one value against one target. */
export function kpiStatus(kpi, value) {
  if (!isValue(value) || !isValue(Number(kpi?.target))) return 'none'
  const target = Number(kpi.target)
  return kpi.direction === 'down' ? (value <= target ? 'on' : 'off') : value >= target ? 'on' : 'off'
}

export const STATUS_WORDS = { on: 'on track', off: 'off track', none: 'no value' }

/** `24,100 USD`, `3.4 %` — a value as the panel prints it, never a bare `null`. */
export function valueWord(value, unit = '') {
  if (!isValue(value)) return '—'
  const number = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 }).format(value)
  if (!unit) return number
  return unit === '%' ? `${number} %` : `${number} ${unit}`
}

/** `≥ 25,000 USD` or `≤ 3 %` — which side of the target is good, in one glyph. */
export const targetWord = (kpi) => `${kpi?.direction === 'down' ? '≤' : '≥'} ${valueWord(Number(kpi?.target), kpi?.unit)}`

/**
 * Why one run gave a KPI no value — the reason a person needs before they trust
 * the gap: the run's own note, a block that did not read (with its line), or a
 * report that carried no block.
 */
function reasonOf(run, metric) {
  if (!run) return 'no run has measured it yet'
  if (run.read === 'unreadable') return `the report's block did not read${run.line ? ` · l.${run.line}` : ''}${run.why ? ` — ${run.why}` : ''}`
  if (run.read !== 'metrics') return run.state === 'ok' ? 'the run wrote no entity-metrics block' : `the run ${run.state === 'stopped' ? 'was stopped' : 'failed'} before it measured`
  if (!metric) return 'the run did not name this KPI'
  return metric.note ? metric.note : 'the run could not measure it and gave no reason'
}

/**
 * One row per KPI: the target, the latest value (the newest run's), the trend
 * (oldest → newest, at most `points`), and the status with its reason.
 * `runs` is `automations.kpis`'s answer, newest first.
 */
export function kpiRows(kpis, runs, { points = 8 } = {}) {
  const ordered = Array.isArray(runs) ? runs : []
  return (Array.isArray(kpis) ? kpis : []).map((kpi) => {
    const series = ordered
      .slice(0, points)
      .map((run) => {
        const metric = run.read === 'metrics' ? (run.values || []).find((entry) => entry.key === kpi.key) : null
        const value = isValue(metric?.value) ? metric.value : null
        return { runId: run.runId, at: run.at, value, status: kpiStatus(kpi, value), why: value === null ? reasonOf(run, metric) : '', source: metric?.source || '' }
      })
      .reverse()
    const latest = series[series.length - 1] || null
    return {
      kpi,
      series,
      latest: latest?.value ?? null,
      at: latest?.at || '',
      source: latest?.source || '',
      status: latest ? latest.status : 'none',
      why: latest ? latest.why : reasonOf(null),
    }
  })
}

/** The pills over the panel: how many KPIs sit in each state now. */
export function kpiCounts(rows) {
  const counts = { on: 0, off: 0, none: 0 }
  for (const row of rows || []) counts[row.status] += 1
  return counts
}

/**
 * A sparkline's geometry, in a `width × height` box: the points of the values
 * that exist (a gap stays a gap), and the target's y, so the dashed line and the
 * series share one scale. `null` when there is nothing to draw.
 */
export function sparkline(series, target, { width = 120, height = 28, pad = 3 } = {}) {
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
    .map((value, index) => (isValue(value) ? { x: Number((pad + index * step).toFixed(2)), y: y(value) } : null))
    .filter(Boolean)
  /* a run with no value breaks the line rather than bridging it with a guess */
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
