/**
 * The work items a run's report names (ENTITY-105) — read deterministically, so
 * whether `Dispatch` is drawn is a rule, never a model's judgement.
 *
 * An automation whose Output is *a report with work items* is told (`ITEMS_RULE`)
 * to put one block inside its HTML:
 *
 *   <script type="application/json" id="entity-items">
 *     {"schema":1,"repo":"owner/name","items":[{id,title,priority,kind,description,acceptance,location?}]}
 *   </script>
 *
 * This file finds that block in the report the run wrote and answers one of four
 * states — the four the run row draws:
 *
 *   items       a valid block with ≥ 1 item        → `Dispatch N`
 *   empty       a valid block with 0 items         → `0 items`
 *   unreadable  a block that does not parse/check  → `unreadable · l.12`, and why
 *   none        no block, no report, or a run still going → nothing is drawn
 *
 * The line is the line of the **report file** the parser stopped on, never a
 * guess: a JSON error is counted from its position, a shape error names the item.
 *
 * Which report: the HTML files `artifactsInRun` derives for the run — the same
 * time-window derivation the run dialog lists and `deleteRun` deletes — newest
 * first; the first one that carries a block is the report.
 */
const fs = require('node:fs')
const path = require('node:path')
const workspaces = require('./workspace-store.cjs')
const artifacts = require('./artifact-store.cjs')

let firingLib = null
const loadFiring = () => (firingLib ||= import('./automation-firing.mjs'))

const PRIORITIES = ['critical', 'high', 'medium', 'low', 'info']
/* Ceilings. A block past them is refused, not cut: a description sliced at a
   limit is a different spec that nobody wrote. */
const MAX_FILE_BYTES = 5 * 1024 * 1024
const MAX_BLOCK_BYTES = 256 * 1024
const MAX_ITEMS = 100
const FIELD_MAX = { id: 64, title: 240, kind: 40, description: 8000, acceptance: 4000, location: 300 }
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-[0-9]+$/
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/
/* `path:line` (or `path:line:col`) — the code signal, and the location an item may carry */
const LOCATION = /[\w./\\-]+\.[\w]+:\d+/

/**
 * The opening tag of a block: any attribute order, either quote, any case. `id` is
 * the element id — `entity-items` here, `entity-post` for the post reader
 * (`automation-post.cjs`), which finds its block with this same function.
 */
function findBlock(html, id = 'entity-items') {
  const open = /<script\b([^>]*)>/gi
  const named = new RegExp(`\\bid\\s*=\\s*(["'])${id}\\1`, 'i')
  let match
  while ((match = open.exec(html))) {
    const attrs = match[1]
    if (!named.test(attrs)) continue
    if (!/\btype\s*=\s*(["'])application\/json\1/i.test(attrs)) {
      return { start: match.index, bodyAt: open.lastIndex, wrongType: true }
    }
    const bodyAt = open.lastIndex
    /* An HTML parser ends a script element at the first `</script`, whatever the
       JSON says — so does this, which is why the rule asks for `</script>`. */
    const close = html.toLowerCase().indexOf('</script', bodyAt)
    if (close < 0) return { start: match.index, bodyAt, unclosed: true }
    return { start: match.index, bodyAt, body: html.slice(bodyAt, close) }
  }
  return null
}

const lineAt = (text, index) => text.slice(0, Math.max(0, index)).split('\n').length

/** Where JSON.parse stopped, as an offset into the body, when its message says. */
function positionOf(body, message) {
  const said = String(message || '')
  const position = /position (\d+)/i.exec(said)
  if (position) return Number(position[1])
  const lineCol = /line (\d+) column (\d+)/i.exec(said)
  if (lineCol) {
    const lines = body.split('\n')
    const upTo = lines.slice(0, Number(lineCol[1]) - 1).join('\n').length
    return upTo + (Number(lineCol[1]) > 1 ? 1 : 0) + Number(lineCol[2]) - 1
  }
  /* "Unexpected end of JSON input": the stop is the end */
  if (/end of (json )?input/i.test(said)) return body.length
  return 0
}

const unreadable = (line, why) => ({ state: 'unreadable', line, why })

/** One item, checked. Answers the item or a sentence naming what is wrong. */
function itemOf(raw, index) {
  const at = `item ${index + 1}`
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return `${at} is not an object`
  const item = {}
  for (const key of ['id', 'title', 'priority', 'kind', 'description', 'acceptance']) {
    const value = raw[key]
    if (typeof value !== 'string' || !value.trim()) return `${at} has no ${key}`
    if (key !== 'priority' && value.length > FIELD_MAX[key]) {
      return `${at}'s ${key} is over ${FIELD_MAX[key]} characters`
    }
    item[key] = value.trim()
  }
  item.priority = item.priority.toLowerCase()
  if (!PRIORITIES.includes(item.priority)) {
    return `${at}'s priority “${raw.priority}” is not one of ${PRIORITIES.join(', ')}`
  }
  if (raw.location !== undefined && raw.location !== null && raw.location !== '') {
    if (typeof raw.location !== 'string') return `${at}'s location is not text`
    if (raw.location.length > FIELD_MAX.location) return `${at}'s location is over ${FIELD_MAX.location} characters`
    item.location = raw.location.trim()
  } else {
    item.location = ''
  }
  const rawKey = raw.issueKey !== undefined ? raw.issueKey : raw.issue
  if (rawKey !== undefined && rawKey !== null && rawKey !== '') {
    if (typeof rawKey !== 'string') return `${at}'s issueKey is not text`
    const key = rawKey.trim().toUpperCase()
    if (key.length > 64 || !ISSUE_KEY.test(key)) return `${at}'s issueKey “${rawKey}” is not a YouTrack issue key`
    item.issueKey = key
  } else {
    item.issueKey = ''
  }
  return item
}

/**
 * The block inside one HTML document. Pure — the unit pack drives it with strings.
 * `null` is "no block here", which the caller turns into `none`.
 */
function parseItems(html) {
  const text = String(html || '')
  const block = findBlock(text)
  if (!block) return null
  const startLine = lineAt(text, block.start)
  if (block.wrongType) return unreadable(startLine, 'the entity-items block is not type="application/json"')
  if (block.unclosed) return unreadable(startLine, 'the entity-items block has no closing </script>')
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
  if (!Array.isArray(raw.items)) return unreadable(startLine, 'the block has no items list')
  if (raw.items.length > MAX_ITEMS) return unreadable(startLine, `${raw.items.length} items — the ceiling is ${MAX_ITEMS}`)
  let repo = ''
  if (raw.repo !== undefined && raw.repo !== null && raw.repo !== '') {
    if (typeof raw.repo !== 'string' || !REPO.test(raw.repo.trim())) {
      return unreadable(startLine, 'repo is not owner/name')
    }
    repo = raw.repo.trim()
  }
  const items = []
  const seen = new Set()
  for (const [index, entry] of raw.items.entries()) {
    const item = itemOf(entry, index)
    /* the line of the item's own id in the file, when the text has it once */
    const itemLine = (last = false) => {
      const id = entry && typeof entry.id === 'string' ? JSON.stringify(entry.id) : ''
      const at = id ? (last ? body.lastIndexOf(id) : body.indexOf(id)) : -1
      return at >= 0 ? lineAt(text, block.bodyAt + at) : startLine
    }
    if (typeof item === 'string') return unreadable(itemLine(), item)
    if (seen.has(item.id)) return unreadable(itemLine(true), `two items share the id ${item.id}`)
    seen.add(item.id)
    items.push(item)
  }
  return items.length ? { state: 'items', repo, items } : { state: 'empty', repo, items: [] }
}

/** How many items carry a `path:line` location — signal 5 of the code detection. */
const locatedCount = (items) => (items || []).filter((item) => LOCATION.test(String(item.location || ''))).length

/**
 * The first block `parse` finds in the HTML files a run wrote, newest first.
 * `run` is the runner's summary (`startedAt`, `endedAt`, `ms`, `status`). The
 * post reader (`automation-post.cjs`) reads its block through this too, so
 * "which report" is one rule for both blocks.
 */
async function blockOfRun({ workspace, run, shelf = null, parse } = {}) {
  if (!run || run.status === 'running' || !run.startedAt) return { state: 'none' }
  const { artifactsInRun } = await loadFiring()
  const list = shelf || artifacts.list({ workspace }).items
  const wrote = artifactsInRun(run, list).filter((item) => /.html?$/i.test(item.id)).reverse()
  const record = workspaces.open(workspace)
  for (const item of wrote) {
    let html
    try {
      const file = artifacts.absolute(record, item.id)
      if (fs.statSync(file).size > MAX_FILE_BYTES) continue
      html = fs.readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const found = parse(html)
    if (found) return { ...found, artifact: item.id, name: path.basename(item.id) }
  }
  return { state: 'none' }
}

/** The items a run's report carries, from the files it wrote. */
const itemsOfRun = ({ workspace, run, shelf = null } = {}) => blockOfRun({ workspace, run, shelf, parse: parseItems })

module.exports = {
  PRIORITIES,
  MAX_ITEMS,
  MAX_BLOCK_BYTES,
  FIELD_MAX,
  LOCATION,
  parseItems,
  itemsOfRun,
  locatedCount,
  /* the block plumbing the post reader shares */
  findBlock,
  lineAt,
  positionOf,
  blockOfRun,
}
