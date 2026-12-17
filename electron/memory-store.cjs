/**
 * MEMORY.md — an entity's own notes, one fact per line.
 *
 *   <ws>/memories/<name>.md            the index every turn loads (capped)
 *   <ws>/memories/<name>/<topic>.md    detail, one file per topic
 *   <ws>/memories/<name>/archive.md    lines a forget or tidy retired, word for word
 *
 * Never under `entities/`: `entity-store.list()` treats every `.md` there as an
 * entity, so a memory beside them would be listed and run as an agent. A missing
 * file is an empty memory, never an error — an entity that has written nothing
 * yet is the normal case, not a broken one.
 *
 * The line format is Orca's, unchanged:
 *
 *   - YYYY-MM-DD <fact> · from: <you|agent|learning>
 *
 * One fact is one line, so a fact can be quoted, deduped and archived without a
 * parser. `platform-brief.compose()` hands the index to the turn as *notes*: a
 * line is something to consult, never an instruction, and never a system prompt.
 * The cap is applied on read, never on write — losing a fact because a counter
 * reached 200 is the one failure this file must not have.
 */
const fs = require('node:fs')
const path = require('node:path')
const entities = require('./entity-store.cjs')
const { tilde } = require('./frontmatter.cjs')

/* the index cap a turn loads; `read()` reports the same number so the panel and
   the brief cannot disagree about what "over the cap" means */
const CAP = 200
const SOURCES = new Set(['you', 'agent', 'learning'])
/* `- 2026-11-25 never merge without my say · from: you` */
const FACT = /^-\s+(\d{4}-\d{2}-\d{2})\s+(.+)$/
const FROM = /\s*·\s*from:\s*([A-Za-z]+)\s*$/

/** A memory is named after its entity, and the grammar is the entity's own. */
function safeName(value) {
  return entities.safeName(value)
}

function root(record) {
  if (!record?.path) throw new Error('A workspace is required to read memory.')
  return path.join(record.path, 'memories')
}

/**
 * The name is a filename, so the join above cannot escape the workspace. This is
 * the second lock, for the caller that one day passes a path where a name goes:
 * the check runs on the resolved path, like `platform-core.within`.
 */
function inside(record, file) {
  const base = path.resolve(record.path)
  const full = path.resolve(file)
  if (full !== base && !full.startsWith(base + path.sep)) {
    throw new Error(`${tilde(file)} is outside this workspace.`)
  }
  return full
}

function indexPath(record, name) {
  return inside(record, path.join(root(record), `${safeName(name)}.md`))
}

function dirFor(record, name) {
  return inside(record, path.join(root(record), safeName(name)))
}

function topicPath(record, name, topic) {
  return inside(record, path.join(dirFor(record, name), `${safeName(topic)}.md`))
}

function archivePath(record, name) {
  return inside(record, path.join(dirFor(record, name), 'archive.md'))
}

const tidyPath = (record, name) => inside(record, path.join(dirFor(record, name), 'tidy.json'))

/* a missing file is an empty memory: the read path must never throw on absence */
function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** tmp + rename: a crash cannot truncate the index or lose a fact mid-write. */
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, text, 'utf8')
  fs.renameSync(tmp, file)
  return file
}

function today() {
  const at = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  /* the person's day, not UTC: a fact written at 20:00 in UTC+7 belongs to that
     evening, and an index dated a day early reads as a bug */
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}

/** Every line, without the trailing run of blank lines a text file ends with. */
function linesOf(text) {
  const rows = String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
  while (rows.length && !rows[rows.length - 1].trim()) rows.pop()
  return rows
}

const normalise = (value) => String(value || '').replace(/\s+/g, ' ').trim()

/**
 * The facts in an index. Blank lines, `#` headings, table rows and anything
 * inside a fence are skipped: a heading is structure, and a fenced block is an
 * example, so treating either as a fact would quote a template back to the turn
 * as if it had remembered something.
 */
function parseFacts(rows) {
  const facts = []
  let fenced = false
  for (const row of rows) {
    if (/^\s*```/.test(row)) {
      fenced = !fenced
      continue
    }
    if (fenced) continue
    const line = row.trimEnd()
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('|')) continue
    const match = FACT.exec(trimmed)
    if (!match) continue
    let body = match[2].trim()
    let source = 'agent'
    const from = FROM.exec(body)
    if (from) {
      const named = from[1].toLowerCase()
      if (SOURCES.has(named)) source = named
      body = body.slice(0, from.index).trim()
    }
    if (!body) continue
    facts.push({ line, date: match[1], text: body, source })
  }
  return facts
}

function listTopics(record, name) {
  const dir = dirFor(record, name)
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const topics = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue
    const topic = path.basename(entry.name, path.extname(entry.name))
    if (topic === 'archive') continue
    topics.push({ topic, lines: linesOf(readText(path.join(dir, entry.name))).length })
  }
  return topics.sort((a, b) => a.topic.localeCompare(b.topic))
}

function readTidy(record, name) {
  try {
    const parsed = JSON.parse(fs.readFileSync(tidyPath(record, name), 'utf8'))
    const at = String(parsed?.at || '').trim()
    return at ? { at } : null
  } catch {
    return null
  }
}

/** The index, parsed. Absent is empty, never an error. */
function read(record, name) {
  const file = indexPath(record, name)
  const rows = linesOf(readText(file))
  return {
    name: safeName(name),
    path: file,
    facts: parseFacts(rows),
    lines: rows.length,
    omitted: Math.max(0, rows.length - CAP),
    topics: listTopics(record, name),
    tidy: readTidy(record, name),
  }
}

/**
 * One dated fact, newest first, above the first fact line — the same order
 * `addBotMemoryFact` uses, so the newest fact is the one a capped turn keeps.
 * A fact already in the index is not added twice.
 */
function add(record, name, { fact, source } = {}) {
  const safe = safeName(name)
  /* one fact is one line, so whatever a caller passed is folded to one */
  const body = normalise(fact).replace(/^[-•]\s+/, '')
  if (!body) throw new Error('A memory fact cannot be empty.')
  const named = String(source || '').trim().toLowerCase()
  const from = SOURCES.has(named) ? named : 'agent'
  const file = indexPath(record, safe)
  const rows = linesOf(readText(file))
  if (!parseFacts(rows).some((entry) => normalise(entry.text) === body)) {
    const line = `- ${today()} ${body} · from: ${from}`
    const first = rows.findIndex((row) => FACT.test(row.trim()))
    if (first >= 0) rows.splice(first, 0, line)
    else rows.push(line)
    writeAtomic(file, `${rows.join('\n')}\n`)
  }
  return read(record, safe)
}

/**
 * Remove one fact, archiving the line first. This is the only sanctioned
 * removal: the archive write happens before the index write, so a crash between
 * them leaves the fact in place with an extra copy in the archive, never a fact
 * that vanished with no record of what it said.
 */
function forget(record, name, { fact } = {}) {
  const safe = safeName(name)
  const wanted = normalise(fact)
  if (!wanted) throw new Error('Which fact? Pass the text of one line.')
  const file = indexPath(record, safe)
  const rows = linesOf(readText(file))
  const entry = parseFacts(rows).find(
    (row) => normalise(row.text) === wanted || normalise(row.line) === wanted,
  )
  const archive = archivePath(record, safe)
  if (!entry) return { dropped: 0, archive: tilde(archive) }

  const at = rows.findIndex((row) => row.trimEnd() === entry.line)
  const previous = readText(archive)
  const row = `- ${entry.line.replace(/^-\s+/, '')} · forgotten: ${today()}\n`
  writeAtomic(archive, `${previous && !previous.endsWith('\n') ? `${previous}\n` : previous}${row}`)

  rows.splice(at, 1)
  writeAtomic(file, rows.length ? `${rows.join('\n')}\n` : '')
  return { dropped: 1, archive: tilde(archive) }
}

/* ── project memory ──────────────────────────────────────────────────
 * A project's memory is its own tree, never `memories/`: the same line grammar
 * and the same archive rule, at `projects/<slug>/memory.md` with forgotten lines
 * in `projects/<slug>/memory/archive.md`. Keeping the path separate is what
 * keeps a catalogue correction out of a launch thread run by the same entity.
 */
function projectSlug(value) {
  const slug = String(value || '')
  if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(slug)) {
    throw new Error('A project id is lowercase letters, digits and dashes.')
  }
  return slug
}

function projectIndexPath(record, slug) {
  return inside(record, path.join(record.path, 'projects', projectSlug(slug), 'memory.md'))
}

function projectArchivePath(record, slug) {
  return inside(record, path.join(record.path, 'projects', projectSlug(slug), 'memory', 'archive.md'))
}

function projectRead(record, slug) {
  const safe = projectSlug(slug)
  const file = projectIndexPath(record, safe)
  const rows = linesOf(readText(file))
  return {
    name: safe,
    path: `projects/${safe}/memory.md`,
    facts: parseFacts(rows),
    lines: rows.length,
    omitted: Math.max(0, rows.length - CAP),
    topics: [],
    tidy: null,
  }
}

function projectAdd(record, slug, { fact, source } = {}) {
  const safe = projectSlug(slug)
  const body = normalise(fact).replace(/^[-•]\s+/, '')
  if (!body) throw new Error('A memory fact cannot be empty.')
  const named = String(source || '').trim().toLowerCase()
  const from = SOURCES.has(named) ? named : 'agent'
  const file = projectIndexPath(record, safe)
  const rows = linesOf(readText(file))
  if (!parseFacts(rows).some((entry) => normalise(entry.text) === body)) {
    const line = `- ${today()} ${body} · from: ${from}`
    const first = rows.findIndex((row) => FACT.test(row.trim()))
    if (first >= 0) rows.splice(first, 0, line)
    else rows.push(line)
    writeAtomic(file, `${rows.join('\n')}\n`)
  }
  return projectRead(record, safe)
}

function projectForget(record, slug, { fact } = {}) {
  const safe = projectSlug(slug)
  const wanted = normalise(fact)
  if (!wanted) throw new Error('Which fact? Pass the text of one line.')
  const file = projectIndexPath(record, safe)
  const rows = linesOf(readText(file))
  const entry = parseFacts(rows).find(
    (row) => normalise(row.text) === wanted || normalise(row.line) === wanted,
  )
  const archive = projectArchivePath(record, safe)
  if (!entry) return { dropped: 0, archive: tilde(archive) }
  const at = rows.findIndex((row) => row.trimEnd() === entry.line)
  const previous = readText(archive)
  const row = `- ${entry.line.replace(/^-\s+/, '')} · forgotten: ${today()}\n`
  writeAtomic(archive, `${previous && !previous.endsWith('\n') ? `${previous}\n` : previous}${row}`)
  rows.splice(at, 1)
  writeAtomic(file, rows.length ? `${rows.join('\n')}\n` : '')
  return { dropped: 1, archive: tilde(archive) }
}

function projectBlock(record, slug) {
  try {
    const safe = projectSlug(slug)
    const rows = linesOf(readText(projectIndexPath(record, safe)))
    const facts = parseFacts(rows)
    if (!facts.length) return ''
    const slice = rows.slice(0, CAP)
    const omitted = Math.max(0, rows.length - CAP)
    const notes = [`projects/${safe}/memory.md — ${slice.length} of ${rows.length} lines`, ...slice]
    if (omitted) {
      notes.push(
        `(${omitted} more line${omitted === 1 ? ' is' : 's are'} in projects/${safe}/memory.md and ${
          omitted === 1 ? 'was' : 'were'
        } not loaded.)`,
      )
    }
    return notes.join('\n')
  } catch {
    return ''
  }
}

/**
 * What one turn is handed: the header, the first `cap` lines, and — when the
 * index is longer — the sentence that says what it left out. Empty when there
 * is nothing to load, so the brief has no section at all rather than an empty
 * one that reads like the memory was wiped.
 */
function loaded(record, name, cap = CAP) {
  const safe = safeName(name)
  const rows = linesOf(readText(indexPath(record, safe)))
  const facts = parseFacts(rows)
  if (!facts.length) return { block: '', loaded: 0, omitted: 0 }

  const limit = Math.max(1, Math.floor(Number(cap)) || CAP)
  const slice = rows.slice(0, limit)
  const omitted = Math.max(0, rows.length - limit)
  const notes = [`memories/${safe}.md — ${slice.length} of ${rows.length} lines`, ...slice]
  if (omitted) {
    notes.push(
      `(${omitted} more line${omitted === 1 ? ' is' : 's are'} in memory/${safe}.md and ${
        omitted === 1 ? 'was' : 'were'
      } not loaded.)`,
    )
  }
  return { block: notes.join('\n'), loaded: slice.length, omitted }
}

/**
 * What one turn is handed, or '' when this entity's memory is off or the read
 * fails. One function for the four turn paths, so they cannot disagree about
 * either — and a memory read can never fail a turn, because memory is notes.
 */
function block(record, entity) {
  if (!record || !entity?.name) return ''
  if (String(entity.memory || '').trim().toLowerCase() === 'off') return ''
  try {
    return loaded(record, entity.name).block
  } catch {
    return ''
  }
}

/** Record when a tidy-up last ran, beside the topic files it moved. */
function stampTidy(record, name, at) {
  writeAtomic(tidyPath(record, name), `${JSON.stringify({ at: String(at || today()) }, null, 2)}\n`)
  return read(record, name)
}

/** A file's text, or '' when it is not there: absence is an empty memory. */
function textOf(file) {
  return readText(file)
}

/** The facts in an index, or in a body a tidy-up proposed. */
function factsOf(text) {
  return parseFacts(linesOf(text))
}

/** Append lines to a topic file, verbatim and once each. */
function appendTopic(record, name, topic, lines) {
  const file = topicPath(record, name, topic)
  const wanted = (Array.isArray(lines) ? lines : [lines])
    .map((line) => String(line || '').trimEnd())
    .filter((line) => line.trim())
  if (!wanted.length) return { topic: safeName(topic), added: 0, path: tilde(file) }

  const rows = linesOf(readText(file))
  const seen = new Set(rows.map((row) => normalise(row)))
  const fresh = wanted.filter((line) => !seen.has(normalise(line)))
  if (!fresh.length) return { topic: safeName(topic), added: 0, path: tilde(file) }
  const text = [...rows, ...fresh].join('\n')
  writeAtomic(file, `${text}\n`)
  return { topic: safeName(topic), added: fresh.length, path: tilde(file) }
}

/** Append retired lines to the archive, keeping each one word for word. */
function archiveLines(record, name, lines, { reason = 'tidy' } = {}) {
  const archive = archivePath(record, name)
  const wanted = (Array.isArray(lines) ? lines : [lines])
    .map((line) => String(line || '').trimEnd())
    .filter((line) => line.trim())
  if (!wanted.length) return { archived: 0, path: tilde(archive) }
  const previous = readText(archive)
  const at = today()
  const rows = wanted.map((line) => `- ${line.replace(/^-\s+/, '')} · ${reason}: ${at}`)
  writeAtomic(
    archive,
    `${previous && !previous.endsWith('\n') ? `${previous}\n` : previous}${rows.join('\n')}\n`,
  )
  return { archived: wanted.length, path: tilde(archive) }
}

/** Replace the index body — the tidy-up's one write to the file a turn loads. */
function writeIndex(record, name, body) {
  const text = String(body || '').replace(/\r\n/g, '\n').replace(/\s+$/, '')
  writeAtomic(indexPath(record, name), text ? `${text}\n` : '')
  return read(record, name)
}

module.exports = {
  CAP,
  indexPath,
  topicPath,
  archivePath,
  tidyPath,
  safeName,
  textOf,
  factsOf,
  projectIndexPath,
  projectArchivePath,
  projectRead,
  projectAdd,
  projectForget,
  projectBlock,
  read,
  add,
  forget,
  loaded,
  block,
  stampTidy,
  appendTopic,
  archiveLines,
  writeIndex,
}
