/**
 * The words Post to Threads draws (ENTITY-107) — the run row's cell, the Outbox's
 * state line and the dialog's one sentence — derived from what the main process
 * answered.
 *
 * Nothing here decides anything: whether a run *has* a draft, whether a part is
 * over the limit and whether a post went out are `automations.outbox`'s answers
 * (`electron/automation-outbox.cjs`). This file only turns them into the few words
 * a row has room for, so the row and the panel cannot word one fact two ways.
 */

/* Threads' own limit — the same number `publish.cjs` refuses past. */
export const TEXT_MAX = 500
/* the automatic posts one account may make in 24 hours (`AUTO_POST_CAP`) */
export const AUTO_POST_CAP = 3

/** Code points, as a reader (and the publish's `check()`) counts them. */
export const partLength = (text) => [...String(text || '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim()].length

const REFUSED = {
  duplicate: 'refused · duplicate',
  cap: 'waiting for review · over the daily cap',
  account: 'waiting for review · the account cannot post',
  destination: 'waiting for review · the destination cannot be used',
  run: 'waiting for review · the run failed',
}

/** What one Outbox entry is, in the words its row and its card print. */
export function draftWord(entry) {
  if (!entry) return ''
  if (entry.state === 'published') return entry.kind === 'message' ? 'sent' : 'posted'
  if (entry.state === 'publishing') return entry.kind === 'message' ? 'sending…' : 'posting…'
  if (entry.state === 'discarded') return 'discarded'
  if (entry.state === 'failed') return `failed · ${entry.error || 'Threads refused it'}`
  const word = REFUSED[entry.refused?.reason] || 'waiting for review'
  return entry.stale ? `${word} · stale` : word
}

/**
 * What the run row's Wrote cell says for a Post to Threads run.
 * `{ kind: 'posted' | 'failed' | 'waiting' | 'refused' | 'discarded' | 'over' | 'unreadable' | '', label, title, url, retry }`.
 */
export function postCell(read) {
  if (!read) return { kind: '' }
  if (read.state === 'over') {
    if (read.kind === 'message') {
      const label = Number(read.part) > 1
        ? `over · part ${read.part} · ${read.count} / ${read.limit}`
        : `over · ${read.count} / ${read.limit}`
      return {
        kind: 'over',
        label,
        title: read.why || 'A part is over the destination’s limit, so nothing was put in the Outbox.',
      }
    }
    return {
      kind: 'over',
      label: `over · part ${read.part} · ${read.count}/${read.limit}`,
      title: read.why || 'A part is over Threads’ limit, so nothing was put in the Outbox.',
    }
  }
  if (read.state === 'unreadable') {
    return { kind: 'unreadable', label: `unreadable · l.${read.line}`, title: read.why || 'The post block could not be read.' }
  }
  const entry = read.draft
  if (!entry) return { kind: '' }
  const label = draftWord(entry)
  if (entry.state === 'published') return { kind: 'posted', label, url: entry.url || '', title: entry.url || 'posted' }
  if (entry.state === 'failed') return { kind: 'failed', label, retry: true, title: entry.error || '' }
  if (entry.state === 'discarded') return { kind: 'discarded', label, title: 'Discarded in the Outbox — nothing was posted.' }
  if (entry.refused?.reason === 'duplicate') return { kind: 'refused', label, title: entry.refused.why || '' }
  return { kind: 'waiting', label, title: entry.refused?.why || 'The draft waits in the Outbox below.' }
}

/**
 * The one sentence *Publish automatically* shows: the account, and both guards.
 * `Posts as @avery with no review after each run that finishes ok — …`
 */
export function autoSentence(account, cap = AUTO_POST_CAP) {
  const who = account ? `@${account}` : 'the account above'
  return `Posts as ${who} with no review after each run that finishes ok — never a text this automation posted in the last 7 days, and at most ${cap} automatic posts a day from ${who}; anything else waits in the Outbox.`
}

/** The one sentence an automation's *Send automatically* checkbox shows. */
export function autoMessageSentence(destination, connector = '') {
  const label = connector ? `${connector === 'discord' ? 'Discord' : 'Telegram'} ${destination || ''}`.trim() : destination || 'the destination above'
  return `Sends to ${label} with no review after each run that finishes ok; a failed part stops the chain, and anything else waits in the Outbox.`
}
