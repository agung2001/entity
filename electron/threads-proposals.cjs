/**
 * A draft a harness **proposed**, waiting for a person to send it.
 *
 * This file exists because a Threads post is the one write on that connector that a
 * stranger can see, and DESIGN.md's rule for a write an agent reaches is that *the
 * agent proposes and the card is the confirmation*:
 *
 *   "The answer is a proposal, and the card is the confirmation. … The drawer never
 *    writes: it emits `apply`, and the page that owns the plan performs one local edit."
 *
 * So the `threads_propose` tool writes **here**, never to Meta. It records text against
 * the thread it was proposed in and returns; the chat paints a card; the card's `Post`
 * runs the *same* two-step publish the Dashboard button runs, through
 * `publish.cjs`. A harness that never gets a click changes nothing on the internet.
 *
 * **The text is the harness's, and the account is not.** A proposal names no account:
 * which Threads account posts is a fact about this machine (`threads` + localpart),
 * and letting a model choose it would let a model post as somebody else. The card
 * resolves the account the same way the tab does.
 *
 * A proposal is disposable, so it lives in memory with a deadline, like a held
 * delegation: a proposal whose turn is over and whose card was never pressed is not a
 * queue a person has to clean up, and a restart is not a promise.
 */
const crypto = require('node:crypto')

/* Long enough to answer a card after reading the answer, short enough that a draft
   from three days ago does not reappear as a live button. */
const PROPOSAL_TTL_MS = 30 * 60_000
/* One thread is not a queue: a harness that proposes ten posts in one turn gets ten
   cards, and the tenth is not news. Three is enough for "here are the options" — the
   real reason a turn proposes more than one — without turning the composer into a
   scroll area. */
const MAX_PER_THREAD = 3

/* threadId → Map(proposalId → proposal) */
const book = new Map()
/* Monotonic: an insertion counter, so "newest first" is a fact and not a guess
   about two `Date.now()` calls landing in different milliseconds. */
let seq = 0

const text = (value, max = 2000) => String(value ?? '').trim().slice(0, max)

function alive(proposal) {
  return Boolean(proposal) && Date.now() - proposal.at < PROPOSAL_TTL_MS
}

/**
 * Record a draft for one thread. Answers the proposal, which is what the tool returns
 * to the harness — the id is how a card and its answer refer to the same thing.
 *
 * `source` is the harness's own name for what it did ("drafted from the README"), and
 * it rides along so the card can say where the words came from without the person
 * having to scroll back to the turn.
 */
function propose({ threadId, workspace, text: body, source = '', replyTo = '' } = {}) {
  const thread = text(threadId, 120)
  if (!thread) throw new Error('A proposal belongs to a thread, and none was named.')
  const draft = String(body ?? '').replace(/\r\n?/g, '\n').trim()
  if (!draft) throw new Error('A draft needs text before it can be proposed.')
  /* Refused, never truncated: a post sliced at an arbitrary length is a different
     post from the one the person will be shown and asked to agree to. `publish.cjs`
     owns the 500 limit; this is only a sanity ceiling for a runaway model. */
  if ([...draft].length > 2000) {
    throw new Error('That draft is too long to be a post — write it as one Thread under 500 characters.')
  }

  const list = book.get(thread) || new Map()
  /* Drop what has expired before deciding whether the cap is reached, so a spent
     slot is reusable without waiting for a sweep. */
  for (const [id, held] of list) if (!alive(held)) list.delete(id)
  if (list.size >= MAX_PER_THREAD) {
    throw new Error(
      `This thread already has ${MAX_PER_THREAD} drafts waiting. Post or dismiss one before proposing another.`,
    )
  }

  const proposal = {
    id: `th_${crypto.randomBytes(6).toString('hex')}`,
    threadId: thread,
    workspace: text(workspace, 120),
    /* The body as written, line breaks and all. `publish.cjs` owns the 500 limit
       and refuses it with a sentence; nothing here reflows or shortens it. */
    text: draft,
    source: text(source, 160),
    replyTo: text(replyTo, 40),
    at: Date.now(),
    seq: (seq += 1),
  }
  list.set(proposal.id, proposal)
  book.set(thread, list)
  return proposal
}

/**
 * Every live proposal for a thread, **newest first**.
 *
 * Newest first because the card nearest the composer has to be the one the person
 * just watched being written. Oldest-first put a draft from three proposals ago on
 * top, and the first `Post` in a stack is the one a person presses — that ordering
 * posted the wrong words during testing, which is the cheapest way to learn this.
 */
function listFor(threadId) {
  const list = book.get(text(threadId, 120))
  if (!list) return []
  const live = [...list.values()].filter(alive)
  for (const [id, held] of list) if (!alive(held)) list.delete(id)
  /* `at` alone ties when a harness proposes twice in one millisecond, and a test
     caught the order flipping. `seq` is the insertion order, which is the only
     order that is stable and means anything here. */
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

/** Remove a proposal — after it posted, or when its card is dismissed. */
function drop(threadId, proposalId) {
  const list = book.get(text(threadId, 120))
  if (!list) return false
  return list.delete(text(proposalId, 60))
}

/** Forget a thread entirely: the turn is over and the cards with it. */
function clear(threadId) {
  book.delete(text(threadId, 120))
}

/** Everything, for a test to start from nothing. */
function reset() {
  book.clear()
  seq = 0
}

module.exports = { PROPOSAL_TTL_MS, MAX_PER_THREAD, propose, listFor, take, drop, clear, reset }
