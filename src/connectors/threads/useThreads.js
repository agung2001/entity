import { reactive } from 'vue'
import { call } from '@/composables/localBridge'
import { paintedStale } from '@/connectors/parts/stalePaint'
import { loadAccounts } from '@/stores/connectors'

/**
 * The Threads connector's own state, in the renderer.
 *
 * Two reads and nothing else: the account rows this machine holds (the same store
 * every account-bearing connector uses — `connector.accounts`), and one account's
 * 30-day report from `threads.dashboard`. **No token reaches this file**: the main
 * process mints one per read out of `oauth-secrets.cjs`, so a page that is
 * screenshotted or opened from disk cannot leak one.
 *
 * **Nothing here invents a number.** No account, a refused token and a window with no
 * posts each leave the figures as they were and set `problem`; the tab prints that
 * sentence instead of a row of zeroes, because `0 views` is a claim about a month and
 * "nothing was read" is not one.
 *
 * The window and `readAt` come back on the payload for the same reason the day does on
 * Fitbit's: "which 30 days" is arithmetic, and a second copy of it here would disagree
 * with the first.
 */
export const threads = reactive({
  /* the gate: one row per account, from the account store */
  accounts: [],
  loaded: false,
  /* the account on screen, by localpart — the mention's own word for it */
  account: '',
  /* the report */
  totals: { posts: 0, views: 0, likes: 0, replies: 0, reposts: 0 },
  rates: { likeRate: 0, replyRate: 0, repostRate: 0 },
  posts: [],
  /* one bucket per day in the window, zero-filled, from the main process */
  daily: [],
  window: { since: '', until: '' },
  readAt: '',
  /* Served from the ten-minute memory, past it: painted first, re-read at once. */
  stale: false,
  reading: false,
  /* the sentence to print instead of numbers, or '' */
  problem: '',
  /* Which accounts refused, by localpart. The tab keeps one account on screen but
     still has to say that the *other* one is the reason a picker is worth pressing —
     a chip with no word on it sent people to a dead read twice. */
  problemOf: {},
})

/** The accounts a read may use: the connected ones, in the store's order. */
export function usableAccounts() {
  return (Array.isArray(threads.accounts) ? threads.accounts : []).filter(
    (entry) => entry.status === 'connected',
  )
}

/**
 * The account rows, and the one on screen.
 *
 * The selection is sticky until its row disappears: re-reading the state after a
 * remove must not leave the tab pointed at an account that is no longer here.
 */
export async function readState() {
  try {
    const rows = await loadAccounts('threads')
    threads.accounts = Array.isArray(rows) ? rows : []
  } catch {
    threads.accounts = []
  } finally {
    threads.loaded = true
    const usable = usableAccounts()
    if (!usable.some((entry) => entry.localpart === threads.account)) {
      threads.account = usable[0]?.localpart || ''
    }
  }
}

/**
 * One account's 30-day read.
 *
 * `force` is the Refresh button and the only thing that skips the main process's
 * ten-minute cache. A refusal arrives as an `Error` whose `message` is the sentence
 * the tab prints — the code behind it is `threads-upstream` — so it is kept as text
 * rather than re-worded here.
 */
export async function readReport({ account = threads.account, days = 30, force = false } = {}) {
  if (threads.reading) return
  if (!account) {
    threads.problem = 'No Threads account on this machine yet — add one on the connector page.'
    return
  }
  threads.reading = true
  let again = false
  try {
    const answer = await call('threads.dashboard', { account, days, force })
    threads.account = String(answer?.account || account)
    threads.totals = {
      posts: Number(answer?.totals?.posts) || 0,
      views: Number(answer?.totals?.views) || 0,
      likes: Number(answer?.totals?.likes) || 0,
      replies: Number(answer?.totals?.replies) || 0,
      reposts: Number(answer?.totals?.reposts) || 0,
    }
    threads.rates = {
      likeRate: Number(answer?.rates?.likeRate) || 0,
      replyRate: Number(answer?.rates?.replyRate) || 0,
      repostRate: Number(answer?.rates?.repostRate) || 0,
    }
    threads.posts = Array.isArray(answer?.posts) ? answer.posts : []
    threads.daily = Array.isArray(answer?.daily) ? answer.daily : []
    threads.window = {
      since: String(answer?.window?.since || ''),
      until: String(answer?.window?.until || ''),
    }
    threads.readAt = String(answer?.readAt || '')
    threads.problem = ''
    delete threads.problemOf[account]
    again = paintedStale(threads, answer, { force })
  } catch (problem) {
    threads.readAt = ''
    threads.posts = []
    threads.daily = []
    threads.problem = String(problem?.message || problem)
    /* Remembered against the account that refused, so the chip can say so. Cleared
       on the next good read of that account, below. */
    if (account) threads.problemOf[account] = threads.problem
  } finally {
    threads.reading = false
  }
  if (again) readReport({ account: threads.account, days, force: true }).catch(() => {})
}

/* ── posting ────────────────────────────────────────────────────────────
   The one write on this connector, and the only thing here that a stranger can see.
   It is **not a mention**: a mention is context an agent reads, and a post speaks to
   an audience in the account holder's name. So it is a dialog a person opens, reads
   the exact characters in, and commits. Nothing in this file posts on mount, on a
   keystroke or from a model's answer.

   The draft is held here rather than in the dialog so a refused publish keeps the
   text: closing and reopening must not lose what someone wrote. */
export const composer = reactive({
  open: false,
  /* `draft` → `confirm` → (sent) `result`. Three steps because a form is not a
     confirmation: the field is the editor, and a separate read-back step is the
     consent. DESIGN.md has the argument — "a form in a dialog is not a confirmation,
     it is the same form twice". */
  step: 'draft',
  /* The account this draft posts as, by localpart. */
  account: '',
  text: '',
  /* A post id when this is a reply rather than a new post. */
  replyTo: '',
  /* Published, so the tab can say so and offer the link. */
  result: null,
  /* The sentence a refusal printed, or '' */
  problem: '',
  sending: false,
})

/** The hard limit, mirrored from `publish.cjs` so the counter can warn before a
    round trip. The main process still refuses an over-long draft — this is the
    hint, not the gate. */
export const TEXT_MAX = 500

/** Open the composer for one account, or as a reply to one post. */
export function openComposer({ account = threads.account, replyTo = '', text = '' } = {}) {
  composer.account = String(account || threads.account || '')
  composer.replyTo = String(replyTo || '')
  composer.text = String(text || '')
  composer.step = 'draft'
  composer.result = null
  composer.problem = ''
  composer.open = true
}

/** The confirm step's `Back`: the draft is untouched, so this is a step, not a loss. */
export function backToDraft() {
  composer.step = 'draft'
  composer.problem = ''
}

export function closeComposer() {
  composer.open = false
  /* Kept on purpose: a dismissal is not a discard. `resetComposer` is the discard. */
}

export function resetComposer() {
  composer.text = ''
  composer.replyTo = ''
  composer.step = 'draft'
  composer.result = null
  composer.problem = ''
}

/**
 * Send it. Resolves `true` when a post landed.
 *
 * The capture is the point: the answer carries the id and the permalink, and the tab
 * shows them, because "posted" with nothing to click is indistinguishable from a lie.
 * A refusal leaves the draft alone and keeps the sentence.
 */
export async function sendPost() {
  if (composer.sending) return false
  const body = String(composer.text || '')
  if (!body.trim()) {
    composer.problem = 'A Thread cannot be empty.'
    return false
  }
  composer.sending = true
  composer.problem = ''
  try {
    const answer = await call('threads.post', {
      account: composer.account,
      text: body,
      replyTo: composer.replyTo || '',
    })
    composer.result = {
      id: String(answer?.id || ''),
      url: String(answer?.url || ''),
      text: String(answer?.text || body),
    }
    composer.text = ''
    /* A new post changes the report it would appear in, so the tab re-reads rather
       than showing a month that is already out of date. `force` because the main
       process holds that answer for ten minutes. */
    readReport({ account: composer.account || threads.account, force: true }).catch(() => {})
    return true
  } catch (problem) {
    composer.problem = String(problem?.message || problem)
    return false
  } finally {
    composer.sending = false
  }
}
