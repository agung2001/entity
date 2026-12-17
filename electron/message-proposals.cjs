/**
 * A message a harness **proposed** for Discord or Telegram, waiting for a person
 * to press Send on the card.
 *
 * The agent never sends to a room by itself: `message_propose` writes here, the
 * chat paints a card that shows every word and names the destination, and the
 * card's Send button is the only door to `discord.sendProposal` /
 * `telegram.sendProposal`. A failed send keeps the proposal, because the words
 * are still on the card and retrying is the person's call.
 *
 * Disposable like Threads' proposal store: in memory with a deadline, keyed by
 * thread, newest first, at most three per thread.
 */
const crypto = require('node:crypto')

const PROPOSAL_TTL_MS = 30 * 60_000
const MAX_PER_THREAD = 3
const CONNECTORS = ['discord', 'telegram']

const book = new Map()
let seq = 0

const text = (value, max = 2000) => String(value ?? '').trim().slice(0, max)

function alive(proposal) {
  return Boolean(proposal) && Date.now() - proposal.at < PROPOSAL_TTL_MS
}

function propose({ threadId, workspace, connector, destination, text: body, source = '' } = {}) {
  const thread = text(threadId, 120)
  if (!thread) throw new Error('A message proposal belongs to a thread, and none was named.')
  const kind = text(connector, 40).toLowerCase()
  if (!CONNECTORS.includes(kind)) {
    throw new Error('A message proposal names Discord or Telegram.')
  }
  const dest = text(destination, 80)
  if (!dest) throw new Error('A message proposal needs a destination.')
  const draft = String(body ?? '').replace(/\r\n?/g, '\n').trim()
  if (!draft) throw new Error('A message proposal needs text.')
  if ([...draft].length > 20_000) {
    throw new Error('That draft is too long for one message.')
  }

  const list = book.get(thread) || new Map()
  for (const [id, held] of list) if (!alive(held)) list.delete(id)
  if (list.size >= MAX_PER_THREAD) {
    throw new Error(
      `This thread already has ${MAX_PER_THREAD} message drafts waiting. Send or dismiss one before proposing another.`,
    )
  }

  const proposal = {
    id: `ms_${crypto.randomBytes(6).toString('hex')}`,
    threadId: thread,
    workspace: text(workspace, 120),
    connector: kind,
    destination: dest,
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

module.exports = { PROPOSAL_TTL_MS, MAX_PER_THREAD, CONNECTORS, propose, listFor, take, drop, clear, reset }
