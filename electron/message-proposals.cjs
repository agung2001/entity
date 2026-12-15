/**
 * A message a harness proposed, waiting for a person to send it.
 *
 * The same rule as Threads drafts: the tool writes here, never to Discord or
 * Telegram. A chat card paints the destination and the exact words; its Send
 * button runs the one `message.send` verb. Nothing leaves this machine until the
 * person presses it.
 */
const crypto = require('node:crypto')
const core = require('./message-core.cjs')

const TTL_MS = 30 * 60_000
const MAX_PER_THREAD = 3
const book = new Map()
let seq = 0

const text = (value, max = 2000) => String(value ?? '').trim().slice(0, max)

function alive(proposal) {
  return Boolean(proposal) && Date.now() - proposal.at < TTL_MS
}

function propose({ threadId, workspace, connector, destination, text: body, source = '' } = {}) {
  const thread = text(threadId, 120)
  if (!thread) throw new Error('A message proposal belongs to a thread, and none was named.')
  const kind = String(connector || '').trim().toLowerCase()
  if (!core.CONNECTORS.includes(kind)) {
    throw new Error('Name the connector — Discord or Telegram — this message is for.')
  }
  const draft = String(body ?? '').replace(/\r\n?/g, '\n').trim()
  if (!draft) throw new Error('A message needs text before it can be proposed.')
  const found = core.destinations({ workspace: String(workspace || ''), connector: kind }).destinations
  const wanted = String(destination || '').trim()
  const hit = found.find((row) => row.id === wanted || row.name === wanted)
  if (!hit) {
    const names = found.filter((row) => row.selectable).map((row) => row.name)
    throw new Error(
      names.length
        ? `No ${kind} destination called “${wanted || '(blank)'}”. This workspace has: ${names.join(', ')}.`
        : `No ${kind} destination is set up — add one on the ${kind === 'discord' ? 'Discord' : 'Telegram'} connector page first.`,
    )
  }
  if (!hit.selectable) {
    throw new Error(`${hit.name} is ${hit.word} and cannot be selected — pick another destination.`)
  }
  const list = book.get(thread) || new Map()
  for (const [id, held] of list) if (!alive(held)) list.delete(id)
  if (list.size >= MAX_PER_THREAD) {
    throw new Error(`This thread already has ${MAX_PER_THREAD} message drafts waiting. Send or dismiss one before proposing another.`)
  }
  const proposal = {
    id: `msg_${crypto.randomBytes(6).toString('hex')}`,
    threadId: thread,
    workspace: String(workspace || ''),
    connector: kind,
    destination: hit.id,
    destinationName: hit.name,
    text: draft,
    source: text(source, 160),
    at: Date.now(),
    seq: (seq += 1),
  }
  list.set(proposal.id, proposal)
  book.set(thread, list)
  return proposal
}

function listFor(threadId) {
  const list = book.get(text(threadId, 120))
  if (!list) return []
  const live = [...list.values()].filter(alive)
  for (const [id, held] of list) if (!alive(held)) list.delete(id)
  return live.sort((a, b) => b.seq - a.seq)
}

function take(threadId, proposalId) {
  const list = book.get(text(threadId, 120))
  if (!list) return null
  const held = list.get(text(proposalId, 60))
  if (!alive(held)) {
    list.delete(text(proposalId, 60))
    return null
  }
  return held
}

function drop(threadId, proposalId) {
  const list = book.get(text(threadId, 120))
  if (!list) return false
  return list.delete(text(proposalId, 60))
}

function clear(threadId) {
  book.delete(text(threadId, 120))
}

function reset() {
  book.clear()
  seq = 0
}

module.exports = { TTL_MS, MAX_PER_THREAD, propose, listFor, take, drop, clear, reset }
