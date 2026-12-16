/**
 * The post a run wrote (ENTITY-107) — read deterministically, so whether a draft
 * reaches the Outbox is a rule, never a model's judgement.
 *
 * An automation whose Output is *Post to Threads* is told (`POST_RULE`) to put one
 * block inside the HTML page it writes:
 *
 *   <script type="application/json" id="entity-post">
 *     {"schema":1,"posts":[{"text":"…"},{"text":"…"}]}
 *   </script>
 *
 * Several entries are a **chain**: part 2 is posted as a reply to part 1, and so
 * on. This file finds the block in the page the run wrote (the same report rule
 * the work-items reader uses, `blockOfRun`) and answers one of four states:
 *
 *   draft       every part passes `check()`        → the Outbox
 *   over        a part is over Threads' limit      → `over · part 2 · 612/500`
 *   unreadable  a block that does not parse/check  → `unreadable · l.12`, and why
 *   none        no block, no page, a run still going → nothing is drawn
 *
 * Every part goes through `check()` from `connectors/threads/publish.cjs` — the
 * exact function the publish itself runs — so a draft that is shown is a draft
 * Meta's limit would accept. Nothing is truncated: a part over the limit is a
 * refusal with its count, because a post cut at 500 characters is a post nobody
 * wrote.
 */
const { findBlock, lineAt, positionOf, blockOfRun } = require('./automation-items.cjs')
const { bodyOf, check, TEXT_MAX } = require('./connectors/threads/publish.cjs')
const discordApi = require('./connectors/discord/api.cjs')
const telegramApi = require('./connectors/telegram/api.cjs')

/* the same ceiling the rule states (`POST_PARTS_MAX` in automation-firing.mjs) */
const MAX_PARTS = 5
const MAX_BLOCK_BYTES = 64 * 1024

const unreadable = (line, why) => ({ state: 'unreadable', line, why })

/** Code points, as a reader (and `check()`) counts them. */
const lengthOf = (body) => [...String(body || '')].length

/**
 * The block inside one HTML document. Pure — the unit pack drives it with strings.
 * `null` is "no block here", which the caller turns into `none`.
 */
function parsePost(html, { connector = 'threads' } = {}) {
  const kind = ['discord', 'telegram'].includes(String(connector)) ? String(connector) : 'threads'
  const textOf = String(html || '')
  const block = findBlock(textOf, 'entity-post') || (kind !== 'threads' ? findBlock(textOf, 'entity-message') : null)
  if (!block) return null
  const startLine = lineAt(textOf, block.start)
  if (block.wrongType) return unreadable(startLine, 'the entity-post block is not type="application/json"')
  if (block.unclosed) return unreadable(startLine, 'the entity-post block has no closing </script>')
  const body = block.body
  if (Buffer.byteLength(body, 'utf8') > MAX_BLOCK_BYTES) {
    return unreadable(startLine, `the block is over ${MAX_BLOCK_BYTES / 1024} KB`)
  }
  let raw
  try {
    raw = JSON.parse(body)
  } catch (error) {
    const line = lineAt(textOf, block.bodyAt + positionOf(body, error.message))
    return unreadable(line, `JSON.parse stopped: ${String(error.message).slice(0, 160)}`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return unreadable(startLine, 'the block is not an object')
  if (raw.schema !== 1) return unreadable(startLine, `schema is ${JSON.stringify(raw.schema ?? null)}, not 1`)
  if (!Array.isArray(raw.posts)) return unreadable(startLine, 'the block has no posts list')
  if (!raw.posts.length) return unreadable(startLine, 'the posts list is empty — a run with nothing to post writes no block')
  if (raw.posts.length > MAX_PARTS) {
    return unreadable(startLine, `${raw.posts.length} parts — a chain is at most ${MAX_PARTS}`)
  }
  const posts = []
  for (const [index, entry] of raw.posts.entries()) {
    const part = index + 1
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return unreadable(startLine, `part ${part} is not an object`)
    if (typeof entry.text !== 'string') return unreadable(startLine, `part ${part} has no text`)
    if (kind === 'threads') {
      try {
        posts.push({ text: check({ text: entry.text }) })
      } catch (problem) {
        if (problem?.code === 'threads-too-long') {
          return { state: 'over', part, count: lengthOf(bodyOf({ text: entry.text })), limit: TEXT_MAX, why: problem.message, connector: kind }
        }
        return unreadable(startLine, `part ${part}: ${problem?.message || 'it is not a post'}`)
      }
      continue
    }
    if (kind === 'discord') {
      try {
        posts.push({ text: discordApi.checkText(entry.text) })
      } catch (problem) {
        if (problem?.code === 'discord-too-long') {
          return {
            state: 'over',
            part,
            count: Number(problem.length) || lengthOf(entry.text),
            limit: Number(problem.limit) || discordApi.TEXT_MAX,
            why: problem.message,
            connector: kind,
          }
        }
        return unreadable(startLine, `part ${part}: ${problem?.message || 'it is not a message'}`)
      }
      continue
    }
    try {
      const chunks = telegramApi.splitMessage(entry.text)
      if (posts.length + chunks.length > MAX_PARTS) {
        return {
          state: 'over',
          part: posts.length + chunks.length,
          count: lengthOf(entry.text),
          limit: telegramApi.TEXT_MAX,
          why: `That message becomes ${posts.length + chunks.length} parts and Telegram sends at most ${MAX_PARTS}.`,
          connector: kind,
        }
      }
      for (const chunk of chunks) posts.push({ text: chunk })
    } catch (problem) {
      if (problem?.code === 'telegram-too-long') {
        return {
          state: 'over',
          part: Number(problem.parts) || part,
          count: lengthOf(entry.text),
          limit: telegramApi.TEXT_MAX,
          why: problem.message,
          connector: kind,
        }
      }
      return unreadable(startLine, `part ${part}: ${problem?.message || 'it is not a message'}`)
    }
  }
  return { state: 'draft', posts, connector: kind }
}

/** The post a run's page carries, from the files it wrote. */
const postOfRun = ({ workspace, run, shelf = null, connector = 'threads' } = {}) =>
  blockOfRun({ workspace, run, shelf, parse: (html) => parsePost(html, { connector }) })

/**
 * A draft's parts after a person edited them — every part through `check()` again,
 * the same gate the reader used. Answers the parts or throws the first refusal,
 * naming the part.
 */
function checkParts(texts, { connector = 'threads' } = {}) {
  const kind = ['discord', 'telegram'].includes(String(connector)) ? String(connector) : 'threads'
  const list = Array.isArray(texts) ? texts : []
  if (!list.length) throw Object.assign(new Error('A post needs at least one part.'), { code: 'invalid', length: 0, limit: TEXT_MAX })
  if (list.length > MAX_PARTS) {
    throw Object.assign(new Error(`A chain is at most ${MAX_PARTS} parts.`), { code: 'invalid' })
  }
  if (kind === 'telegram') {
    const parts = []
    for (const [index, value] of list.entries()) {
      try {
        for (const chunk of telegramApi.splitMessage(value)) parts.push(chunk)
      } catch (problem) {
        throw Object.assign(new Error(`Part ${index + 1}: ${problem?.message || 'it is not a message'}`), {
          code: problem?.code || 'invalid',
          parts: problem?.parts,
          max: problem?.max,
        })
      }
      if (parts.length > MAX_PARTS) {
        throw Object.assign(new Error(`Telegram sends at most ${MAX_PARTS} parts.`), {
          code: 'telegram-too-long',
          parts: parts.length,
          max: MAX_PARTS,
        })
      }
    }
    return parts
  }
  return list.map((value, index) => {
    try {
      if (kind === 'discord') return discordApi.checkText(value)
      return check({ text: value })
    } catch (problem) {
      throw Object.assign(new Error(`Part ${index + 1}: ${problem?.message || 'it is not a post'}`), {
        code: problem?.code || 'invalid',
        length: problem?.length,
        limit: problem?.limit,
        part: index + 1,
      })
    }
  })
}

module.exports = { MAX_PARTS, parsePost, postOfRun, checkParts, lengthOf }
