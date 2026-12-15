/**
 * The message a run wrote for a *Send a message* automation — read
 * deterministically, so whether a draft reaches the Outbox is a rule, never a
 * model's judgement.
 *
 * The page carries one `<script type="application/json" id="entity-message">`
 * block with `parts: [{ text }]` (a single `text` is accepted and, for Telegram,
 * split into ordered parts of at most 4096 characters). Every part goes through
 * the same limit as the connector's send verb: Discord refuses 2140 characters as
 * `over · 2140 / 2000` and never cuts it.
 */
const { findBlock, lineAt, positionOf, blockOfRun } = require('./automation-items.cjs')
const core = require('./message-core.cjs')

const MAX_PARTS = core.MAX_PARTS
const MAX_BLOCK_BYTES = 64 * 1024
const unreadable = (line, why) => ({ state: 'unreadable', line, why })

function parseMessage(html, { connector = 'discord' } = {}) {
  const name = ['discord', 'telegram'].includes(String(connector)) ? String(connector) : 'discord'
  const textOf = String(html || '')
  const block = findBlock(textOf, 'entity-message')
  if (!block) return null
  const startLine = lineAt(textOf, block.start)
  if (block.wrongType) return unreadable(startLine, 'the entity-message block is not type="application/json"')
  if (block.unclosed) return unreadable(startLine, 'the entity-message block has no closing </script>')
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
  const list = Array.isArray(raw.parts) ? raw.parts : Array.isArray(raw.posts) ? raw.posts : null
  if (list) {
    if (!list.length) return unreadable(startLine, 'the parts list is empty — a run with nothing to send writes no block')
    if (list.length > MAX_PARTS) return unreadable(startLine, `${list.length} parts — a message is at most ${MAX_PARTS}`)
    const texts = []
    for (const [index, entry] of list.entries()) {
      const part = index + 1
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return unreadable(startLine, `part ${part} is not an object`)
      if (typeof entry.text !== 'string') return unreadable(startLine, `part ${part} has no text`)
      texts.push(entry.text)
    }
    try {
      return { state: 'draft', parts: core.checkParts(name, texts) }
    } catch (problem) {
      if (problem?.code === 'message-over') {
        return {
          state: 'over',
          kind: 'message',
          connector: name,
          part: problem.part || 1,
          count: problem.count,
          limit: problem.limit,
          why: problem.message,
        }
      }
      return unreadable(startLine, problem?.message || 'it is not a message')
    }
  }
  if (typeof raw.text !== 'string') return unreadable(startLine, 'the message has no text or parts list')
  if (!raw.text.trim()) return unreadable(startLine, 'the message is empty')
  try {
    const parts = core.prepareParts(name, { text: raw.text })
    return { state: 'draft', parts }
  } catch (problem) {
    if (problem?.code === 'message-over') {
      return {
        state: 'over',
        kind: 'message',
        connector: name,
        part: 1,
        count: problem.count,
        limit: problem.limit,
        why: problem.message,
      }
    }
    return unreadable(startLine, problem?.message || 'it is not a message')
  }
}

const messageOfRun = ({ workspace, run, shelf = null, connector = 'discord' } = {}) =>
  blockOfRun({ workspace, run, shelf, parse: (html) => parseMessage(html, { connector }) })

module.exports = { MAX_PARTS, parseMessage, messageOfRun }
