import { reactive } from 'vue'
import { call } from '@/composables/localBridge'

/**
 * The YouTube Studio dashboard's read layer, in the renderer.
 *
 * Four calls, all answered by `electron/connectors/youtube-studio/dashboard.cjs`, and
 * one shared object because the tab strip and the tab body ask different halves of
 * the same question: the strip needs to know whether any account answers before
 * it can offer the Dashboard at all, and the body needs the numbers that account
 * produces. Two objects would let the strip say "locked" while the body was
 * reading — the bug `githubDashboard.js` already paid for.
 *
 * The last two are the channel bindings (`youtube.channel.add` / `.remove`): one
 * Google login can manage several channels and Google lists one, so the ones it does
 * not list are named once on this page and remembered on the account row.
 *
 * **Nothing here invents an account or a number.** No account is an empty roster,
 * a grant with no analytics scope is a `null` field (never a `0`), and a refused
 * token is a row carrying Google's own sentence. The page draws the state it was
 * handed.
 *
 * `call()` already unwraps the `{ ok, data }` envelope and throws on `{ ok:false }`,
 * so a failure arrives as an `Error` and lands in `state.error` verbatim.
 *
 * **A stored answer is painted, then re-read in the background.** The main process
 * serves the file it already has — marked `cached` and, past its day or its window,
 * `stale` — and a stale one triggers exactly one `force` read here. That is the
 * difference between a tab that opens on numbers and one that opens on a skeleton
 * while Google is asked five questions: the numbers are on screen first, and the
 * fresh ones replace them when they arrive.
 */
export const studio = reactive({
  /* Who is signed in, and which channels each one owns. The strip reads only this
     much, so it is cheap enough to run on every visit. */
  rosterReadAt: '',
  accounts: [],
  /* What is being asked for. `days` is one of the three chips; `account` and
     `channel` are ids, empty meaning "the first one that answers". */
  picked: { account: '', channel: '', days: 28 },
  /* The dashboard's own answer. Everything below `readAt` is empty until
     something was read, which is what the body keys its skeleton off — never a
     spinner over numbers it does not have. */
  payload: null,
  readAt: '',
  cached: false,
  /* Served from the file, but past the day it was read for (or read for a window
     that has since moved). The numbers are real and the page stamps their own
     `readAt`; `readDashboard` answers it with one background read. */
  stale: false,
  /* The main process's own TTL. The page prints this instead of hardcoding "24
     hours": a copy that drifted from the constant is a bug this repository has
     already paid for once. */
  cacheTtlMs: 0,
  loading: false,
  reading: false,
  loaded: false,
  error: '',
  /* ── adding a channel Google does not enumerate ─────────────────
     One login can manage several channels and Google lists one, so the rest are
     bound by name: `binding` is a write in flight, and the two sentences are the
     answer — Google's own refusal went into `bindError` verbatim, never a guess
     about which account owns what. */
  binding: false,
  bindError: '',
  bindNotice: '',
  /* A refusal is not an exception: `youtube.channelAdd` answers `ok:false` with a
     sentence (Google refused, or the paste named nothing). The strip colours that
     sentence as a problem, which is what it is. */
  bindBad: false,
})

/** The channel rows, flattened, for a page that only wants to name them. */
export function studioChannels() {
  return studio.accounts.flatMap((account) =>
    (account.channels || []).map((channel) => ({
      ...channel,
      account: account.localpart,
      email: account.email,
    })),
  )
}

/** The channels that were **added by hand** — the ones Google did not enumerate.
 *  Only these can be removed: a live channel is answered on every visit, so
 *  dropping it here would be undone by the next roster read. */
export function studioBoundChannels() {
  return studioChannels().filter((channel) => channel.bound === true)
}

/** Whether any account on this machine can answer at all — the tab's gate. */
export function studioUsable() {
  return studio.accounts.some((account) => (account.channels || []).length > 0)
}

function adoptRoster(answer) {
  studio.accounts = Array.isArray(answer?.accounts) ? answer.accounts : []
  studio.rosterReadAt = String(answer?.readAt || '')
  /* A pick that no longer exists (signed out, a channel moved to another login)
     must not pin the page to a dead id: fall back to whatever answers first. */
  const channels = studioChannels()
  if (!channels.some((channel) => channel.id === studio.picked.channel)) {
    studio.picked.channel = channels[0]?.id || ''
    studio.picked.account = channels[0]?.account || ''
  }
}

/**
 * Who is signed in.
 *
 * Runs on the page whether or not the Dashboard is open, because the tab strip
 * needs the answer to decide whether it may offer the tab. Never throws: a broken
 * store is an empty roster and an error string, which is a locked tab and a
 * sentence, not a blank page.
 */
export async function readRoster() {
  try {
    adoptRoster(await call('youtube.roster'))
    studio.error = ''
  } catch (problem) {
    studio.accounts = []
    studio.error = String(problem?.message || problem)
  }
  studio.loaded = true
  return studio.accounts
}

/**
 * The numbers.
 *
 * `force` is the Refresh button; without it the main process serves the answer it
 * stored within the last day and says so (`cached`). A read in flight is not
 * restarted — pressing Refresh twice must not double the spend.
 */
export async function readDashboard({ force = false } = {}) {
  if (studio.reading) return
  studio.reading = true
  if (!studio.readAt) studio.loading = true
  /* Two reasons this read is followed by another, and they are different reads: a
     stale answer asks for a `force` one, and a chip that moved asks for whatever
     that chip's own door is. */
  let stale = false
  let moved = false
  try {
    const sent = { channel: String(studio.picked.channel || ''), days: studio.picked.days }
    const answer = await call('youtube.dashboard', {
      account: studio.picked.account,
      channel: sent.channel,
      days: sent.days,
      force,
    })
    if (sent.channel !== String(studio.picked.channel || '') || sent.days !== studio.picked.days) {
      /* A chip moved while this was in flight. Adopting it would name one channel and
         show another, so it is dropped and the read that chip asked for runs here —
         `readDashboard` was refused while this one was in flight, which is why the
         retry cannot be left to the caller. */
      moved = true
    } else {
      studio.payload = answer || null
      studio.readAt = String(answer?.readAt || '')
      studio.cached = answer?.cached === true
      studio.stale = answer?.stale === true
      studio.cacheTtlMs = Number(answer?.cacheTtlMs || 0)
      /* The main process resolved the channel this account leads with; adopting it
         keeps the chip row honest about which one the numbers came from. */
      if (answer?.channel?.id) studio.picked.channel = String(answer.channel.id)
      studio.error = ''
      /* One answer, one refresh: what the background read returns is a real read, and
         it is never stale, so this cannot loop. `force` is already the read, and a
         spent quota is a clock rather than a reason to ask twice — the answer that
         carries `quota` is the one stale case a read cannot improve. */
      stale = studio.stale && !force && !answer?.quota
    }
  } catch (problem) {
    studio.error = String(problem?.message || problem)
  } finally {
    studio.reading = false
    studio.loading = false
  }
  /* Both calls sit outside the `finally`, or their own `reading` flag would be cleared
     by this one a line later. */
  if (moved) return readDashboard()
  if (stale) revalidate()
}

/**
 * The read behind a stale paint.
 *
 * Deliberately not awaited by its caller and deliberately quiet: the page is
 * already showing numbers, so a failure here must not blank it — it lands in
 * `studio.error`, which the pane only prints when it has nothing to draw, and the
 * stamp keeps the `readAt` of the answer on screen.
 */
function revalidate() {
  readDashboard({ force: true }).catch(() => {})
}

/**
 * Whether the answer on screen is the answer to the chip row as it stands.
 *
 * The payload records the channel and the window it was read for, so this is the
 * payload's own fact rather than a second copy of the pick.
 */
function answersPick() {
  const answered = studio.payload
  if (!answered) return true
  const channel = String(studio.picked.channel || '')
  const answeredChannel = String(answered.channel?.id || '')
  const span = Number(studio.picked.days) || 0
  const answeredSpan = Number(answered.window?.days) || 0
  if (channel && answeredChannel && channel !== answeredChannel) return false
  if (span && answeredSpan && span !== answeredSpan) return false
  return true
}

/**
 * Forget an answer that belongs to another channel or another window.
 *
 * **The numbers on screen belong to the channel and window they were read for.**
 * Painting the previous channel's chart under this channel's name is the one way
 * this page can lie with no sentence saying so, and a switch is a read: dropping the
 * answer turns it into the same skeleton the first visit shows, which is what
 * "reading this channel" looks like.
 */
function dropOtherPick() {
  if (answersPick()) return
  studio.payload = null
  studio.readAt = ''
  studio.cached = false
  studio.stale = false
  studio.loading = true
}

/** One chip: another account, another channel, another window. Nothing is fetched
    here, so a chip is never a request — but the answer on screen stops being the
    answer to the question, and that is the moment to drop it. */
export function pick({ account, channel, days } = {}) {
  if (account !== undefined) studio.picked.account = String(account || '')
  if (channel !== undefined) studio.picked.channel = String(channel || '')
  if (days !== undefined) {
    const span = Math.round(Number(days))
    if (Number.isFinite(span) && span > 0) studio.picked.days = span
  }
  dropOtherPick()
}

/** Forget what this renderer knows — a sign-in happened elsewhere, so the numbers
    belong to whoever answers next. */
export function resetStudio() {
  studio.payload = null
  studio.readAt = ''
  studio.cached = false
  studio.stale = false
  studio.loaded = false
  studio.reading = false
  studio.loading = false
  studio.bindError = ''
  studio.bindNotice = ''
  studio.bindBad = false
}

/* ── the channels of one login ────────────────────────────────────────
   `@youtube-studio:<account>:<channel>:<what>` has always had a channel segment,
   and it only ever offered what `channels.list?mine=true` answered: one channel.
   A second channel of the same login had no way in — the second consent overwrote
   the first, and a brand account Google never enumerates could not be named at all.

   Both doors are here, in one place: `addChannel` names a channel by its link and
   checks it against the grant, `removeChannel` drops that binding again. A channel
   added by *consent* needs neither — the main process files the grant under the
   channel it signed in as (`oauth-accounts.cjs`), and the roster reads it with its
   own token.

   Both verbs re-read the roster rather than patching `studio.accounts` in the
   renderer: the resolved channel carries numbers (subscribers, videos) this side
   never asked Google for, and a locally assembled row would be the only row on the
   page whose figures nobody read. */

/** Add one channel to an account, by Studio link, `@handle`, bare handle or `UC…` id. */
export async function addChannel({ account, channel }) {
  if (studio.binding) return null
  studio.binding = true
  studio.bindError = ''
  studio.bindNotice = ''
  studio.bindBad = false
  try {
    const answer = await call('youtube.channelAdd', { account, channel })
    studio.bindNotice = String(answer?.detail || '')
    studio.bindBad = answer?.ok === false
    if (answer?.ok) {
      await readRoster()
      /* Open the channel that was just added: the person's next question is what is
         on it, not whether the chip appeared. */
      if (answer.channel?.id && !answer.already) {
        pick({ account: answer.account || account, channel: answer.channel.id })
        await readDashboard()
      }
    }
    return answer
  } catch (problem) {
    studio.bindError = String(problem?.message || problem)
    return null
  } finally {
    studio.binding = false
  }
}

/** Drop a hand-added channel. The account, its token and its other channels stay. */
export async function removeChannel({ account, channel }) {
  if (studio.binding) return null
  studio.binding = true
  studio.bindError = ''
  studio.bindNotice = ''
  studio.bindBad = false
  try {
    const answer = await call('youtube.channelRemove', { account, channel })
    studio.bindNotice = String(answer?.detail || '')
    studio.bindBad = answer?.ok === false
    await readRoster()
    return answer
  } catch (problem) {
    studio.bindError = String(problem?.message || problem)
    return null
  } finally {
    studio.binding = false
  }
}
