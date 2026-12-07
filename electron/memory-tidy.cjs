/**
 * Tidy-up: one night's pass over an entity's memory.
 *
 * The index a turn loads is capped at 200 lines, so memory has to be folded
 * down as it grows: duplicates merged, detail filed into the topic files, and
 * only then — with a copy already in the archive — a fact retired. This is the
 * same shape as `learn.cjs`, on purpose: one `runOneShot`, a review that writes
 * nothing, and an `apply` that re-reads the file before it touches it.
 *
 * The rule this file exists to keep: **nothing leaves the index without a copy
 * in `memories/<name>/archive.md` first.** Which lines those are is derived from
 * the diff between the index as it was read and the index being applied — never
 * from a list a model asked to be trusted. A model that forgets to mention what
 * it dropped still cannot make a fact disappear.
 *
 * There is no timer here and no scheduler. The nightly trigger is somebody's
 * automation calling the same button the entity page draws; this module only has
 * to be safe to call and to say when it last ran (`memories/<name>/tidy.json`).
 */
const fs = require('node:fs')
const memory = require('./memory-store.cjs')
const entities = require('./entity-store.cjs')
const workspaces = require('./workspace-store.cjs')
const audit = require('./platform-audit.cjs')
const learning = require('./learn.cjs')
const { runOneShot, lastJson } = require('./oneshot.cjs')

/* The tidy-up reads titles, not transcripts: what a conversation was about is
   enough to judge whether a fact is still true, and a whole transcript is the
   learning review's job. */
const CHAT_TITLES = 30
/* ponytail: the ceilings below are the number a caller may not raise. A tidy-up
   answer is a smaller index than the one it read, so the prompt is bounded by
   the index; the upgrade path if an index ever outgrows 20k is chunked folding,
   not a bigger ceiling. */
const MAX_CHATS = 200
const MAX_TOPICS = 60
const MAX_TOPIC = 4_000
const MAX_INDEX = 20_000
const MAX_BODY = 40_000
/* A tidy-up reads a file and rewrites it — far less than a whole instructions
   review (300s), and more than a suggestion (45s). */
const TIMEOUT_MS = 180_000

const INSTRUCTION = [
  "You maintain an AI entity's memory: its own notes on a workspace, kept as one",
  'dated fact per line in a Markdown file. You are given that file, the topic files',
  'it points at, and the titles of recent conversations with this entity.',
  '',
  'Rewrite the index so it stays short and true:',
  '- keep every fact that still matters; merge duplicates into one line rather than',
  '  dropping either;',
  '- never invent a fact that is not in the index or a topic file;',
  '- keep the line format exactly: `- YYYY-MM-DD <fact> · from: <you|agent|learning>`,',
  '  with the original date and source, one fact per line, newest first;',
  '- fold detail that is longer than a sentence into a topic file and leave one',
  '  pointer fact whose text names it as `memory/<topic>.md`;',
  '- retire only a fact nothing recent supports; retired lines are archived, so',
  '  dropping something useful costs a person a restore;',
  '- keep a `# Memory` heading at the top if the file already has one, and put',
  '  nothing else in the file that is not a fact line.',
  '',
  'Answer with JSON only, no prose and no code fences:',
  '{"summary":"<2-4 sentences: what you merged, folded or retired, and why>",',
  ' "instructions":"<the complete replacement index body in Markdown>",',
  ' "moved":[{"line":"<a fact line copied exactly from the index>","topic":"<topic name, no .md>"}],',
  ' "retired":["<a fact line copied exactly from the index>"]}',
].join('\n')

function trim(text, limit) {
  const value = String(text || '').replace(/\r\n/g, '\n').trim()
  if (value.length <= limit) return value
  const head = Math.round(limit * 0.7)
  const tail = limit - head
  return `${value.slice(0, head)}\n\n… (trimmed) …\n\n${value.slice(-tail)}`
}

const normalise = (value) => String(value || '').replace(/\s+/g, ' ').trim()

function stamp(file) {
  try {
    const stat = fs.statSync(file)
    return { mtimeMs: stat.mtimeMs, bytes: stat.size }
  } catch {
    return { mtimeMs: 0, bytes: 0 }
  }
}

function chatLimit(scope) {
  const value = Number(scope?.chats)
  if (!Number.isInteger(value) || value < 1) return CHAT_TITLES
  return Math.min(value, MAX_CHATS)
}

function cleanIndex(value) {
  let text = String(value || '').replace(/\r\n/g, '\n').trim()
  const fenced = text.match(/^```(?:markdown|md)?\n([\s\S]*?)\n```$/i)
  if (fenced) text = fenced[1].trim()
  if (text.length > MAX_BODY) text = text.slice(0, MAX_BODY)
  return text
}

/**
 * Everything one tidy-up reads, in one prompt: the index, the topic files it
 * points at, and the titles of recent conversations. Reads only.
 */
function build(record, name, scope = {}) {
  const safe = memory.safeName(name)
  const current = memory.read(record, safe)
  const topics = current.topics.slice(0, MAX_TOPICS).map((entry) => ({
    topic: entry.topic,
    lines: entry.lines,
    text: trim(memory.textOf(memory.topicPath(record, safe, entry.topic)), MAX_TOPIC),
  }))
  const threads = learning.recentFor(record, safe, { limit: chatLimit(scope) })
  const indexText = trim(memory.textOf(memory.indexPath(record, safe)), MAX_INDEX)

  const parts = [
    `Entity: ${safe}`,
    `Index: memories/${safe}.md · ${current.facts.length} facts · ${current.lines} lines · cap ${memory.CAP}`,
    `Last tidy-up: ${current.tidy?.at || 'never'}`,
    '',
    `### memories/${safe}.md`,
    indexText || '(empty)',
  ]
  if (topics.length) {
    parts.push('', `### Topic files (${topics.length})`)
    for (const topic of topics) {
      parts.push('', `#### memories/${safe}/${topic.topic}.md`, topic.text || '(empty)')
    }
  }
  if (threads.length) {
    parts.push('', `### Recent conversations (${threads.length}, titles only)`)
    for (const thread of threads) {
      const day = String(thread.updatedAt || '').slice(0, 10)
      parts.push(`- ${day ? `${day} ` : ''}${thread.title}`)
    }
  }

  return {
    prompt: parts.join('\n'),
    current,
    topics,
    threads: threads.map((thread) => ({ id: thread.id, title: thread.title, updatedAt: thread.updatedAt })),
  }
}

/**
 * Ask the entity's own harness for a tidier index. Writes nothing: `apply` is the
 * only place a file changes, and it will refuse if the index moved meanwhile.
 */
async function review({ workspace, name, scope } = {}) {
  const safe = memory.safeName(name)
  const record = workspaces.open(workspace)
  const entity = entities.read(record.id, safe)
  if (!entity) throw new Error(`No entity called "${safe}" in this workspace.`)
  const current = memory.read(record, safe)
  if (!current.facts.length) {
    throw new Error(`${safe} has not remembered anything yet, so there is nothing to tidy.`)
  }
  if (!entity.harness) throw new Error(`${safe} has no harness, so it cannot tidy its own memory.`)

  const planned = build(record, safe, scope)
  const started = Date.now()
  const result = await runOneShot({
    harness: entity.harness,
    model: entity.model,
    instruction: INSTRUCTION,
    prompt: planned.prompt,
    timeoutMs: TIMEOUT_MS,
    label: `memory tidy-up (${safe})`,
  })

  const parsed = lastJson(result.text)
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('The tidy-up came back without the JSON summary. Nothing was changed.')
  }
  const proposed = cleanIndex(parsed.instructions)
  if (!proposed) {
    throw new Error('The tidy-up did not propose an index. Nothing was changed.')
  }

  const moved = (Array.isArray(parsed.moved) ? parsed.moved : [])
    .map((entry) => ({
      line: String(entry?.line || '').trim(),
      topic: String(entry?.topic || '').trim(),
    }))
    .filter((entry) => entry.line && entry.topic)
  const retired = (Array.isArray(parsed.retired) ? parsed.retired : [])
    .map((line) => String(line || '').trim())
    .filter(Boolean)

  return {
    name: safe,
    harness: result.harness,
    model: result.model,
    ms: Date.now() - started,
    at: new Date().toISOString(),
    summary: String(parsed.summary || '').trim() || 'The tidy-up proposed a shorter index.',
    instructions: proposed,
    changes: { moved, retired },
    /* The index this proposal was read from. `apply` compares it before writing:
       a fact added while the model was thinking must not be overwritten. */
    stamp: stamp(memory.indexPath(record, safe)),
    threads: planned.threads.map((thread) => thread.id),
  }
}

/**
 * Land a proposal. Moved lines go into their topic file, every line the new index
 * no longer carries goes into the archive, one audit row is appended, and only
 * then does the index change.
 */
function apply({ workspace, name, summary = '', changes = {}, instructions = '', stamp: expected = null } = {}) {
  const safe = memory.safeName(name)
  const record = workspaces.open(workspace)
  const file = memory.indexPath(record, safe)
  const current = memory.read(record, safe)
  const currentStamp = stamp(file)
  if (expected && (Number(expected.mtimeMs) !== currentStamp.mtimeMs || Number(expected.bytes) !== currentStamp.bytes)) {
    throw new Error(`${safe}.md changed since the tidy-up read it. Run it again; nothing was moved.`)
  }

  const body = cleanIndex(instructions)
  if (!body) throw new Error('The tidy-up proposed no index. Nothing was changed.')
  const before = current.facts
  const after = memory.factsOf(body)
  if (before.length && !after.length) {
    throw new Error('That proposal would empty the index. Nothing was changed; forget a fact one at a time instead.')
  }

  /* The truth is the diff, not the model's list: whatever the new index no
     longer carries is archived, whether or not it was named. A line that was
     filed into a topic file is not gone, so it is not archived: it still exists,
     under `memories/<name>/`. */
  const kept = new Set(after.map((fact) => normalise(fact.text)))

  const moved = []
  const filedText = new Set()
  for (const entry of Array.isArray(changes?.moved) ? changes.moved : []) {
    const line = String(entry?.line || '').trim()
    if (!line) continue
    const fact = before.find(
      (candidate) => normalise(candidate.line) === normalise(line) || normalise(candidate.text) === normalise(line),
    )
    if (!fact || kept.has(normalise(fact.text))) continue
    let topic
    try {
      topic = memory.safeName(String(entry?.topic || '').trim().toLowerCase().replace(/\.md$/, ''))
    } catch {
      continue
    }
    moved.push({ line: fact.line, topic })
    filedText.add(normalise(fact.text))
  }
  const retired = before.filter(
    (fact) => !kept.has(normalise(fact.text)) && !filedText.has(normalise(fact.text)),
  )

  /* Topic copies first, then the archive, then the index: at every point a
     crash leaves the fact still in the file a turn loads. */
  const filed = new Map()
  for (const entry of moved) {
    const result = memory.appendTopic(record, safe, entry.topic, entry.line)
    filed.set(entry.topic, (filed.get(entry.topic) || 0) + result.added)
  }
  const archived = memory.archiveLines(record, safe, retired.map((fact) => fact.line), { reason: 'tidy' })

  memory.writeIndex(record, safe, body)
  memory.stampTidy(record, safe, new Date().toISOString())
  audit.append(record, {
    verb: 'memory.tidy',
    target: safe,
    moved: [...filed].map(([topic, lines]) => ({ topic, lines })),
    retired: archived.archived,
    summary: String(summary || '').replace(/\s+/g, ' ').slice(0, 240),
  })
  return memory.read(record, safe)
}

module.exports = { build, review, apply, INSTRUCTION }
