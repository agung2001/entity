/**
 * One entity turn about one connector — its setup and the read its page holds.
 *
 * The rail has no question set and no template: whatever a person types goes to
 * the entity they already have, with the connector row and the payload the open
 * tab is showing as the whole context. One prompt, one answer, no thread — the
 * conversation the rail shows is the `history` passed back on the next turn.
 *
 * The model is told what it may not do: invent a number, invent a setting, or
 * claim it changed something. It can only explain what is in the context.
 */
const { runOneShot } = require('./oneshot.cjs')

const TIMEOUT_MS = 45_000
const MAX_MESSAGE = 4_000
const MAX_REPLY = 6_000
const MAX_CONNECTOR = 8_000
const MAX_PAYLOAD = 24_000
const MAX_FACTS = 4_000

function trim(text, limit) {
  const value = String(text ?? '').trim()
  return value.length <= limit ? value : `${value.slice(0, limit)}…`
}

const INSTRUCTION = [
  'You are an entity answering a person inside the Ask rail on a connector page.',
  'The context below is everything you know: the connector row (how it is set up)',
  'and, when the Dashboard tab is open, the read that tab is holding.',
  '',
  'Rules:',
  '- Answer from that context. Use its numbers and names exactly.',
  '- If the answer is not in the context, say so in one sentence and name what',
  '  would be needed. Never invent a number, a person, a project or a setting.',
  '- Plain prose, one to five sentences. No headings, no bullet lists, no code.',
  '- A greeting gets a short answer and an offer to ask about this connector.',
  '- You can only explain: never say you changed, saved, verified or opened anything.',
  '- If the context carries a failure, name its code and time when they are there.',
  '- When the person asks about “this week” or “the team”, the payload is the read',
  '  on screen; when there is no payload, answer about setup instead.',
].join('\n')

/* A context value is data, never a credential: any key that names one is
   replaced before the value reaches the prompt, and a long string is bounded. */
function safeValue(key, value) {
  if (/token|secret|password|authorization|api[_-]?key/i.test(String(key || ''))) return '[redacted]'
  if (typeof value === 'string' && value.length > 2_000) return `${value.slice(0, 2_000)}…`
  return value
}

function clipJson(value, cap) {
  if (value === null || value === undefined) return ''
  try {
    const text = JSON.stringify(value, safeValue)
    if (!text) return ''
    return text.length > cap ? `${text.slice(0, cap)}\n…(truncated)` : text
  } catch {
    return ''
  }
}

function promptFor({
  workspace,
  entity,
  scope,
  connector,
  facts,
  payload,
  history,
  message,
}) {
  const who = String(entity || '').trim()
  const read = clipJson(payload, MAX_PAYLOAD)
  const lines = [
    `You are: ${who || '(unnamed entity)'}`,
    `Workspace: ${String(workspace || '(unknown)')}`,
    `Scope: ${scope === 'dashboard' ? 'the Dashboard tab' : 'the Overview tab'}`,
    '',
    'The connector row:',
    '```json',
    clipJson(connector, MAX_CONNECTOR) || '{}',
    '```',
    '',
    'The facts the rail is showing:',
    '```json',
    clipJson(facts, MAX_FACTS) || '{}',
    '```',
    '',
    read
      ? 'The read this tab is holding:'
      : 'No dashboard read is in reach right now — answer about setup, or say the read is missing.',
    ...(read ? ['```json', read, '```'] : []),
  ]
  const turns = (Array.isArray(history) ? history : [])
    .slice(-10)
    .map((turn) => `${turn?.role === 'agent' ? who || 'Entity' : 'Person'}: ${trim(turn?.text, 1_500)}`)
  if (turns.length) lines.push('', 'The conversation so far:', ...turns)
  lines.push('', 'The person just said:', '"""', trim(message, MAX_MESSAGE), '"""')
  return lines.join('\n')
}

async function ask({
  workspace,
  entity,
  harness,
  model,
  message,
  scope = 'connector',
  connector = {},
  facts = {},
  payload = null,
  history = [],
} = {}) {
  const text = String(message || '').trim()
  if (!text) throw new Error('Write a question first. Nothing was sent.')
  const id = String(harness || '').trim()
  if (!id) throw new Error('No entity in this workspace has a harness to answer with.')

  const answer = await runOneShot({
    harness: id,
    model: String(model || ''),
    instruction: INSTRUCTION,
    prompt: promptFor({ workspace, entity, scope, connector, facts, payload, history, message: text }),
    timeoutMs: TIMEOUT_MS,
    label: 'connector question',
  })

  const reply = trim(answer.text, MAX_REPLY)
  if (!reply) throw new Error(`${answer.harness || id} answered nothing.`)
  return { reply, entity: String(entity || ''), harness: answer.harness, model: answer.model }
}

module.exports = { ask, INSTRUCTION }
