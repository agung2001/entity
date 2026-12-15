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
function parsePost(html) {
  const textOf = String(html || '')
  const block = findBlock(textOf, 'entity-post')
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
    if (entry.replyToPrevious !== undefined && typeof entry.replyToPrevious !== 'boolean') {
      return unreadable(startLine, `part ${part} replyToPrevious is not true or false`)
    }
    try {
      posts.push({
        text: check({ text: entry.text }),
        /* the first part has nothing to reply to; a later one chains unless told not to */
        replyToPrevious: index > 0 && entry.replyToPrevious !== false,
      })
    } catch (problem) {
      if (problem?.code === 'threads-too-long') {
        return { state: 'over', part, count: lengthOf(bodyOf({ text: entry.text })), limit: TEXT_MAX, why: problem.message }
      }
      return unreadable(startLine, `part ${part}: ${problem?.message || 'it is not a post'}`)
    }
  }
  return { state: 'draft', posts }
}

/** The post a run's page carries, from the files it wrote. */
const postOfRun = ({ workspace, run, shelf = null } = {}) => blockOfRun({ workspace, run, shelf, parse: parsePost })

/**
 * A draft's parts after a person edited them — every part through `check()` again,
 * the same gate the reader used. Answers the parts or throws the first refusal,
 * naming the part.
 */
function checkParts(texts) {
  const list = Array.isArray(texts) ? texts : []
  if (!list.length) throw Object.assign(new Error('A post needs at least one part.'), { code: 'invalid' })
  if (list.length > MAX_PARTS) {
    throw Object.assign(new Error(`A chain is at most ${MAX_PARTS} parts.`), { code: 'invalid' })
  }
  return list.map((value, index) => {
    try {
      return check({ text: value })
    } catch (problem) {
      throw Object.assign(new Error(`Part ${index + 1}: ${problem?.message || 'it is not a post'}`), {
        code: problem?.code || 'invalid',
      })
    }
  })
}

module.exports = { MAX_PARTS, parsePost, postOfRun, checkParts, lengthOf }
