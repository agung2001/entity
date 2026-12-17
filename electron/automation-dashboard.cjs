/**
 * The numbers a run writes on a dashboard (ENTITY-108) — read deterministically,
 * so on track / off track / no value is arithmetic, never a model's judgement.
 *
 * An automation whose Output is *Dashboard* is told (`DASHBOARD_RULE`) to write
 * one `.dashboard` file per run: plain JSON, no HTML, no prose:
 *
 *   {
 *     "schema": 1,
 *     "title": "Weekly KPIs",
 *     "period": "2026-W50",
 *     "metrics": [
 *       { "key": "mrr", "label": "MRR", "value": 24100, "unit": "USD",
 *         "target": 25000, "direction": "up", "source": "Stripe · billing",
 *         "readAt": "08:04", "note": "" }
 *     ]
 *   }
 *
 * A `null` value is an answer: the run looked and could not measure, and `note`
 * says why. A missing or non-numeric value is not — it is `unreadable`, naming
 * the entry, the path inside the JSON (`metrics[2].value`) and the line of the
 * file it failed on, because drawing `0` for "the model wrote a string" is the
 * false alarm this contract exists to prevent.
 *
 * Entity also reads the sibling `.dashboard` files in the same folder to draw a
 * metric's trend. Those files are not modified: every run keeps the target it
 * measured against, so changing a target in the prompt never re-grades old runs.
 */
const fs = require('node:fs')
const path = require('node:path')
const workspaces = require('./workspace-store.cjs')
const artifacts = require('./artifact-store.cjs')

const MAX_FILE_BYTES = 256 * 1024
const MAX_METRICS = 50
const FIELD_MAX = {
  key: 40,
  label: 80,
  unit: 16,
  period: 80,
  title: 120,
  source: 300,
  note: 1000,
  readAt: 40,
}
const DIRECTIONS = ['up', 'down']

const unreadable = (line, why, entry = 0) => ({
  state: 'unreadable',
  line: Math.max(1, Number(line) || 1),
  why,
  entry: Number(entry) || 0,
})

const lineAt = (text, index) => text.slice(0, Math.max(0, index)).split('\n').length

/** Where JSON.parse stopped, as an offset into the text, when its message says. */
function positionOf(text, message) {
  const said = String(message || '')
  const position = /position (\d+)/i.exec(said)
  if (position) return Number(position[1])
  const lineCol = /line (\d+) column (\d+)/i.exec(said)
  if (lineCol) {
    const lines = text.split('\n')
    const upTo = lines.slice(0, Number(lineCol[1]) - 1).join('\n').length
    return upTo + (Number(lineCol[1]) > 1 ? 1 : 0) + Number(lineCol[2]) - 1
  }
  if (/end of (json )?input/i.test(said)) return text.length
  return 0
}

function textField(raw, field, where) {
  const value = raw[field]
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') return `${where}.${field} is not text`
  const trimmed = value.trim()
  if (trimmed.length > FIELD_MAX[field]) return `${where}.${field} is over ${FIELD_MAX[field]} characters`
  return trimmed
}

/** One metric, checked. Answers the metric or a sentence naming what is wrong. */
function metricOf(raw, index) {
  const where = `metrics[${index}]`
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return `${where} is not an object`
  if (typeof raw.key !== 'string' || !raw.key.trim()) return `${where}.key is missing`
  const key = raw.key.trim()
  if (key.length > FIELD_MAX.key) return `${where}.key is over ${FIELD_MAX.key} characters`
  if (typeof raw.label !== 'string' || !raw.label.trim()) return `${where}.label is missing`
  const label = raw.label.trim()
  if (label.length > FIELD_MAX.label) return `${where}.label is over ${FIELD_MAX.label} characters`
  if (!('value' in raw)) {
    return `${where}.value is missing — write a number, or null and a note saying why it could not be measured`
  }
  const value = raw.value
  const hint = 'Write a number, or null and a note saying why it could not be measured.'
  if (value !== null) {
    if (typeof value === 'string') return `${where}.value is the text ${JSON.stringify(value)}. ${hint}`
    if (typeof value !== 'number' || !Number.isFinite(value)) return `${where}.value is not a number. ${hint}`
  }
  const target = typeof raw.target === 'string' && raw.target.trim() ? Number(raw.target) : raw.target
  if (typeof target !== 'number' || !Number.isFinite(target)) {
    return `${where}.target is not a number — write the target you measured against`
  }
  if (!DIRECTIONS.includes(raw.direction)) {
    return `${where}.direction is ${JSON.stringify(raw.direction ?? null)}, not up or down`
  }
  const metric = { key, label, value, target, direction: raw.direction }
  for (const field of ['unit', 'source', 'readAt', 'note']) {
    const checked = textField(raw, field, where)
    if (typeof checked === 'string' && checked.startsWith(`${where}.`)) return checked
    metric[field] = checked
  }
  if (value === null && !metric.note) {
    return `${where}.value is null with no note — say why it could not be measured`
  }
  return metric
}

/**
 * One `.dashboard` file. Pure — the unit pack drives it with strings.
 */
function parseDashboard(text) {
  const source = String(text || '')
  if (Buffer.byteLength(source, 'utf8') > MAX_FILE_BYTES) {
    return unreadable(1, `the file is over ${MAX_FILE_BYTES / 1024} KB`)
  }
  let raw
  try {
    raw = JSON.parse(source)
  } catch (error) {
    const line = lineAt(source, positionOf(source, error.message))
    return unreadable(line, `JSON.parse stopped: ${String(error.message).slice(0, 160)}`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return unreadable(1, 'the dashboard is not an object')
  if (raw.schema !== 1) return unreadable(1, `schema is ${JSON.stringify(raw.schema ?? null)}, not 1`)
  if (!Array.isArray(raw.metrics)) return unreadable(1, 'the dashboard has no metrics list')
  if (raw.metrics.length > MAX_METRICS) {
    return unreadable(1, `${raw.metrics.length} metrics — the ceiling is ${MAX_METRICS}`)
  }
  let title = ''
  if (raw.title !== undefined && raw.title !== null) {
    if (typeof raw.title !== 'string' || raw.title.length > FIELD_MAX.title) {
      return unreadable(1, `title is not text of at most ${FIELD_MAX.title} characters`)
    }
    title = raw.title.trim()
  }
  let period = ''
  if (raw.period !== undefined && raw.period !== null) {
    if (typeof raw.period !== 'string' || raw.period.length > FIELD_MAX.period) {
      return unreadable(1, `period is not text of at most ${FIELD_MAX.period} characters`)
    }
    period = raw.period.trim()
  }
  const metrics = []
  const seen = new Set()
  let cursor = 0
  for (const [index, entry] of raw.metrics.entries()) {
    const where = `metrics[${index}]`
    const metric = metricOf(entry, index)
    /* The line of this entry's own key in the file, when the text carries it. */
    const key = entry && typeof entry.key === 'string' ? JSON.stringify(entry.key.trim()) : ''
    const found = key ? source.indexOf(key, cursor) : -1
    const line = found >= 0 ? lineAt(source, found) : 1
    if (found >= 0) cursor = found + key.length
    if (typeof metric === 'string') return unreadable(line, metric, index + 1)
    if (seen.has(metric.key)) return unreadable(line, `${where}.key duplicates the key ${metric.key}`, index + 1)
    seen.add(metric.key)
    metrics.push(metric)
  }
  return { state: 'ok', title, period, metrics }
}

/** A label for one run on a chart: `w50` from `2026-W50` or `2026-W50.dashboard`. */
function labelFor(period, id) {
  const fromPeriod = /W(\d+)/i.exec(String(period || ''))
  if (fromPeriod) return `w${fromPeriod[1]}`
  const fromName = /W(\d+)/i.exec(path.basename(String(id || '')))
  if (fromName) return `w${fromName[1]}`
  const raw = String(period || path.basename(String(id || ''), '.dashboard') || '').trim()
  if (!raw) return '—'
  return raw.length > 10 ? raw.slice(-10) : raw
}

function readFileText(workspace, id) {
  const record = workspaces.open(workspace)
  const file = artifacts.absolute(record, id)
  const stat = fs.statSync(file)
  if (!stat.isFile()) throw new Error('That artifact is not a file.')
  if (stat.size > MAX_FILE_BYTES) throw new Error(`That dashboard is over ${MAX_FILE_BYTES / 1024} KB.`)
  return fs.readFileSync(file, 'utf8')
}

/**
 * One dashboard artifact, plus the sibling `.dashboard` files in its folder as
 * the history the page draws a trend from.
 */
function dashboardOfArtifact({ workspace, id } = {}) {
  const rel = String(id || '')
  const current = parseDashboard(readFileText(workspace, rel))
  if (current.state !== 'ok') return { ...current, path: rel }
  const dir = path.posix.dirname(rel)
  const items = artifacts.list({ workspace }).items || []
  const siblings = items
    .filter(
      (item) =>
        String(item.id).toLowerCase().endsWith('.dashboard') &&
        path.posix.dirname(String(item.id)) === dir,
    )
    .map((item) => item.id)
  if (!siblings.includes(rel)) siblings.push(rel)
  const history = []
  for (const file of [...new Set(siblings)].sort()) {
    let parsed
    try {
      parsed = file === rel ? current : parseDashboard(readFileText(workspace, file))
    } catch {
      continue
    }
    if (parsed.state !== 'ok') continue
    history.push({
      id: file,
      name: path.basename(file),
      title: parsed.title,
      period: parsed.period,
      label: labelFor(parsed.period, file),
      metrics: parsed.metrics,
    })
  }
  history.sort((a, b) => String(a.period || a.id).localeCompare(String(b.period || b.id)))
  return {
    state: 'ok',
    path: rel,
    title: current.title || path.basename(rel, '.dashboard'),
    period: current.period,
    metrics: current.metrics,
    history,
  }
}

module.exports = {
  MAX_METRICS,
  MAX_FILE_BYTES,
  FIELD_MAX,
  DIRECTIONS,
  parseDashboard,
  dashboardOfArtifact,
  labelFor,
}
