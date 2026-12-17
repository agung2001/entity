/**
 * The words a post or message Outbox draws (ENTITY-107 + Discord/Telegram) —
 * derived from what the main process answered.
 *
 * Nothing here decides anything: whether a run *has* a draft, whether a part is
 * over the limit and whether it went out are `automations.outbox`'s answers. This
 * file only turns them into the few words a row has room for, so the row and the
 * panel cannot word one fact two ways.
 */

/* Threads' own limit — the same number `publish.cjs` refuses past. */
export const TEXT_MAX = 500
/* the automatic posts one destination may make in 24 hours (`AUTO_POST_CAP`) */
export const AUTO_POST_CAP = 3

/** The character ceiling for one connector's part. */
export function limitFor(connector = 'threads') {
  if (connector === 'discord') return 2000
  if (connector === 'telegram') return 4096
  return TEXT_MAX
}

export function connectorLabel(connector = 'threads') {
  if (connector === 'discord') return 'Discord'
  if (connector === 'telegram') return 'Telegram'
  return 'Threads'
}

/** `2 140` — the count and limit as a reader reads them. */
const grouped = (value) => String(Number(value) || 0).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')

/** Code points, as a reader (and the publish's `check()`) counts them. */
export const partLength = (text) => [...String(text || '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim()].length

const REFUSED = {
  duplicate: 'refused · duplicate',
  cap: 'waiting for review · over the daily cap',
  account: 'waiting for review · the destination cannot receive',
  run: 'waiting for review · the run failed',
}

/** What one Outbox entry is, in the words its row and its card print. */
export function draftWord(entry) {
  if (!entry) return ''
  const message = entry.connector && entry.connector !== 'threads'
  if (entry.state === 'published') return message ? 'sent' : 'posted'
  if (entry.state === 'publishing') return message ? 'sending…' : 'posting…'
  if (entry.state === 'discarded') return 'discarded'
  if (entry.state === 'failed') {
    return `failed · ${entry.error || `${connectorLabel(entry.connector)} refused it`}`
  }
  const word = REFUSED[entry.refused?.reason] || 'waiting for review'
  if (entry.refused?.reason === 'account' && entry.connector === 'threads') {
    return entry.stale ? 'waiting for review · the account cannot post · stale' : 'waiting for review · the account cannot post'
  }
  return entry.stale ? `${word} · stale` : word
}

/**
 * What the run row's Wrote cell says for a post/message run.
 * `{ kind: 'posted' | 'failed' | 'waiting' | 'refused' | 'discarded' | 'over' | 'unreadable' | '', label, title, url, retry }`.
 */
export function postCell(read) {
  if (!read) return { kind: '' }
  if (read.state === 'over') {
    const message = read.connector && read.connector !== 'threads'
    return {
      kind: 'over',
      label: message
        ? `over · part ${read.part} · ${grouped(read.count)} / ${grouped(read.limit)}`
        : `over · part ${read.part} · ${read.count}/${read.limit}`,
      title: read.why || `A part is over ${connectorLabel(read.connector)}’s limit, so nothing was put in the Outbox.`,
    }
  }
  if (read.state === 'unreadable') {
    return { kind: 'unreadable', label: `unreadable · l.${read.line}`, title: read.why || 'The message block could not be read.' }
  }
  const entry = read.draft
  if (!entry) return { kind: '' }
  const label = draftWord(entry)
  if (entry.state === 'published') return { kind: 'posted', label, url: entry.url || '', title: entry.url || 'sent' }
  if (entry.state === 'failed') return { kind: 'failed', label, retry: true, title: entry.error || '' }
  if (entry.state === 'discarded') return { kind: 'discarded', label, title: 'Discarded in the Outbox — nothing was sent.' }
  if (entry.refused?.reason === 'duplicate') return { kind: 'refused', label, title: entry.refused.why || '' }
  return { kind: 'waiting', label, title: entry.refused?.why || 'The draft waits in the Outbox below.' }
}

/**
 * The one sentence *Send automatically* shows: the destination and both guards.
 * `Sends to @avery with no review after each run that finishes ok — …`
 */
export function autoSentence(account, cap = AUTO_POST_CAP, connector = 'threads') {
  const who = account ? (connector === 'threads' ? `@${account}` : account) : 'the destination above'
  const verb = connector === 'threads' ? 'Posts' : 'Sends'
  const noun = connector === 'threads' ? 'posts' : 'messages'
  const from = connector === 'threads' ? 'from' : 'to'
  return `${verb} as ${who} with no review after each run that finishes ok — never a text this automation ${connector === 'threads' ? 'posted' : 'sent'} in the last 7 days, and at most ${cap} automatic ${noun} a day ${from} ${who}; anything else waits in the Outbox.`
}
