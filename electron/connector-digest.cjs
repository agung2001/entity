/**
 * A dashboard payload, made small enough to put in front of a model.
 *
 * The dashboards are the richest thing this app has, and they are written for a page:
 * a year of daily points, every upload in the catalogue, thumbnails, account rows. A
 * prompt cannot take that — a single dashboard is tens of kilobytes — and most of it is
 * presentational rather than informative.
 *
 * So a read handed to a model is the dashboard's own answer, **bounded**, and nothing
 * else:
 *
 * | the payload | what a reader gets |
 * | ----------- | ------------------ |
 * | a list of 979 videos | the first 8, and `truncated: ["videos 979→8"]` |
 * | a 364-point daily series | the first 8 points — a series is a page's job |
 * | a token, a cookie, an API key | `[redacted]` |
 * | a thumbnail, an avatar | `[image]` |
 * | a 4 kB HTML blob | 400 characters and an ellipsis |
 *
 * **Three rules, and they are all about not lying by omission:**
 *
 * 1. **Truncation is announced.** A model that is handed 8 of 979 uploads and not told so
 *    will write "the channel has 8 videos". The `truncated` list is what makes a bounded
 *    payload still honest, and every caller prints it.
 * 2. **Nothing is computed here.** No totals, no averages, no ratios: those belong to the
 *    connector, where they have one definition and a test. This module only shortens.
 * 3. **A credential never reaches a prompt.** The classification is the call table's own
 *    (`token|secret|password|authorization|api key`), and a key that names an image
 *    becomes a placeholder rather than 900 characters of a signed URL.
 */
const MAX_ROWS = 8
const MAX_CHARS = 7_000
const MAX_STRING = 400
const MAX_DEPTH = 4

const SECRET = /token|secret|password|authorization|api[_-]?key|cookie|credential/i
const BINARY = /thumbnail|avatar|photo|image|icon|favicon|dataurl|base64|^data:/i

const clip = (text, limit) => (text.length <= limit ? text : `${text.slice(0, limit)}…`)

function walk(value, depth, rows, truncated, path) {
  if (value === null || value === undefined) return value
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value === 'string') {
    if (BINARY.test(value)) return '[image]'
    return clip(value, MAX_STRING)
  }
  if (depth >= MAX_DEPTH) return '…'
  if (Array.isArray(value)) {
    const kept = value.slice(0, rows).map((entry, index) => walk(entry, depth + 1, rows, truncated, `${path}[${index}]`))
    if (value.length > rows) truncated.push(`${path || 'rows'} ${value.length}→${rows}`)
    return kept
  }
  if (typeof value === 'object') {
    const out = {}
    for (const [key, entry] of Object.entries(value)) {
      const where = path ? `${path}.${key}` : key
      if (SECRET.test(key)) {
        out[key] = '[redacted]'
        continue
      }
      /* A key that names a picture is a signed URL of a few hundred characters, and
         nothing a reader can use — the placeholder costs one token instead. */
      if (BINARY.test(key)) {
        out[key] = entry === null || entry === undefined || entry === '' ? entry : '[image]'
        continue
      }
      out[key] = walk(entry, depth + 1, rows, truncated, where)
    }
    return out
  }
  return String(value)
}

/**
 * The payload, bounded. `truncated` is attached beside the data it describes, so a
 * reader can see that a list was cut without having to compare counts.
 */
function digest(value, { rows = MAX_ROWS } = {}) {
  const truncated = []
  const bounded = walk(value, 0, rows, truncated, '')
  if (!truncated.length) return bounded
  if (bounded && typeof bounded === 'object' && !Array.isArray(bounded)) {
    return { ...bounded, truncated: [...(Array.isArray(bounded.truncated) ? bounded.truncated : []), ...truncated] }
  }
  return { data: bounded, truncated }
}

/** The `{ rows, note, readAt, stale }` shape a routing card answers with. */
function rowsOf(payload, options = {}) {
  if (payload === null || payload === undefined) {
    return { rows: [], note: 'this connector answered with nothing to read', readAt: '', stale: false, cached: false }
  }
  const readAt = String(payload?.readAt || payload?.fetchedAt || '')
  const stale = payload?.stale === true
  const cached = payload?.cached === true
  const bounded = digest(payload, options)
  const text = JSON.stringify(bounded) || ''
  if (text.length > MAX_CHARS) {
    return {
      rows: [{ data: clip(text, MAX_CHARS), truncated: ['the payload, by size'] }],
      note: '',
      readAt,
      stale,
      cached,
    }
  }
  return { rows: [bounded], note: '', readAt, stale, cached }
}

module.exports = { digest, rowsOf, MAX_ROWS, MAX_CHARS, MAX_STRING, MAX_DEPTH }
