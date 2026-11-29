import { call } from '@/composables/localBridge'
import { hub } from '@/stores/hub'
import { clockify } from '@/connectors/clockify/useClockify'
import { github } from '@/connectors/github/useGithub'
import { googleCalendar } from '@/connectors/google-calendar/useCalendar'
import { habitify } from '@/connectors/habitify/useHabitify'
import { lynk } from '@/connectors/lynk/useLynk'
import { threads } from '@/connectors/threads/useThreads'
import { studio } from '@/connectors/youtube-studio/useStudio'
import { youtrack } from '@/connectors/youtrack/useYoutrack'

/**
 * What the Ask rail is allowed to say, and where each fact came from.
 *
 * The rail answers from the payload the open tab already holds. Which payload
 * that is differs by connector, and the rail must not know: a connector that
 * keeps its read in a shared state object is read from there, and Clockify's
 * dashboard payload — local to that tab, by its own design — is asked for through
 * the same call the tab makes, which main answers from its cache when the tab has
 * just read it. **No model is called and nothing is read per question.**
 *
 * Everything that projects a payload into plain facts lives here, so the composer
 * in `AskRail.vue` names no connector's field. A connector with no shared state
 * object still answers — from its row, and from the generic extractor, which
 * reports only what a payload plainly holds (`readAt`, the range, item counts) and
 * says in words what it cannot answer.
 */

/* One state object per connector, by the name its catalog row carries. A custom
   row with no `builtIn` has none, and the rail answers from the row alone. */
const STATES = {
  clockify,
  github,
  'google-calendar': googleCalendar,
  habitify,
  lynk,
  threads,
  'youtube-studio': studio,
  youtrack,
}

export const askKeyOf = (row) => String(row?.builtIn || row?.id || '')

export function connectorState(row) {
  return STATES[askKeyOf(row)] || null
}

/** `1 read` / `2 reads` / `no reads` — never `1 reads`. */
export function readsWord(n) {
  const count = Number(n)
  if (!Number.isFinite(count) || count <= 0) return 'no reads'
  return `${count} ${count === 1 ? 'read' : 'reads'}`
}

/** `1 card` / `2 cards`. */
export function cardsWord(n) {
  const count = Number(n) || 0
  return `${count} ${count === 1 ? 'card' : 'cards'}`
}

/** `1 endpoint` / `4 endpoints` — a count and its own noun, never a bare zero. */
export function countWord(n, one, many) {
  const count = Number(n) || 0
  return `${count} ${count === 1 ? one : many}`
}

/** `09:51` from an ISO stamp, in the machine's own clock. */
export function clockText(iso) {
  const date = iso ? new Date(iso) : new Date()
  if (!Number.isFinite(date.getTime())) return ''
  return date.toTimeString().slice(0, 5)
}

/** `4 min ago`, `2h ago`, `yesterday` — the app's own words for an age. */
export function agoText(iso) {
  if (!iso) return ''
  const then = new Date(iso).getTime()
  if (!Number.isFinite(then)) return ''
  const mins = Math.max(0, Math.floor((Date.now() - then) / 60_000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  return hours < 48 ? 'yesterday' : `${Math.floor(hours / 24)}d ago`
}

/** `2h 45m` — hours, with the minutes padded so a column of them lines up. */
export function hoursText(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  return `${Math.floor(total / 3600)}h ${String(Math.floor((total % 3600) / 60)).padStart(2, '0')}m`
}

/**
 * The accounts this connector reads with.
 *
 * A connector that keeps its own state object has them there; one that only rides
 * the roster (Gmail, Drive) has them on its row, derived by the store from the
 * same account file. One accessor, so the rail never asks two questions.
 */
export function accountsOf(row, state) {
  if (Array.isArray(state?.accounts)) return state.accounts
  return Array.isArray(row?.accounts) ? row.accounts : []
}

/**
 * What this connector is pointed at, read from its own state object —
 * duck-typed rather than by connector, because every connector names the same
 * fact slightly differently and none of them is the rail's business.
 */
export function pointedAt(row, state) {
  const accounts = accountsOf(row, state)
  const account = accounts.find((entry) => entry.status === 'connected') || accounts[0]
  const space = Array.isArray(state?.spaces)
    ? state.spaces.find((entry) => entry.id === state?.workspaceId)
    : null
  const login = Array.isArray(state?.logins) ? state.logins[0] : null
  return String(
    space?.name ||
      state?.workspaceId ||
      account?.email ||
      account?.localpart ||
      account?.name ||
      (typeof login === 'string' ? login : login?.login) ||
      state?.folderName ||
      state?.picked?.channel ||
      state?.host ||
      row?.binding ||
      row?.binary ||
      '',
  )
}

/** The read counter a connector keeps, when it keeps one (`reads`). */
export function readsOf(state) {
  return Number.isFinite(state?.reads) ? Number(state.reads) : null
}

/**
 * Whether the rail has to say "cannot read", and what to quote.
 *
 * Only a **credential** failure counts here — a key that stopped verifying, an
 * account that needs sign-in, a missed key. A host that is merely unreachable is
 * a warning, not a dead connector: the three questions about setup are exactly
 * the ones that explain it, so the field stays usable.
 */
export function troubleOf(row, state) {
  const status = String(row?.status || '')
  const probe = String(state?.probeState || state?.state || '')
  /* Clockify's own workspace read is a read that key makes, so its failure is the
     first place a stored-but-refused key shows up. It names the code; the store
     stamps the moment beside it. */
  const spacesError = String(state?.spacesError || '')
  const spacesAuth = /401|403|unauthor|api key/i.test(spacesError)
  const code =
    Number(state?.readStatus) ||
    Number((spacesError.match(/\b(4\d{2})\b/) || [])[1]) ||
    0
  const said = String(
    state?.message || state?.problem || state?.error || spacesError || row?.statusDetail || '',
  )
  /* A state object that answered "no key on this machine" is the same fact as a
     refused token: there is nothing left to read. */
  const unconfigured = state?.loaded === true && state?.configured === false
  /* An account-bearing connector is dead only when **no** account still works: the
     roster's own word is "needs sign-in" as soon as one account lapses, and one
     lapsed mailbox beside a working one is not a connector that cannot read. */
  const accounts = accountsOf(row, state)
  const usable = accounts.some((entry) => entry.status === 'connected')
  const dead =
    unconfigured ||
    (/needs sign-in|missing|refus/i.test(status) && !usable) ||
    /refused|missing|unauthor/i.test(probe) ||
    spacesAuth ||
    (code >= 400 && code < 500)
  const shaky =
    /offline|timeout|error|fail/i.test(probe) ||
    Boolean(state?.problem || state?.error || (spacesError && !spacesAuth))
  return {
    dead,
    shaky: shaky && !dead,
    code,
    detail: unconfigured ? 'No credential is on this machine for this connector.' : said,
    at: String(state?.spacesAt || state?.checkedAt || state?.readAt || ''),
  }
}

/** The connector's facts, projected once for the facts strip, the scope line and
    every Overview answer. */
export function connectorFacts(row, state) {
  return {
    at: pointedAt(row, state),
    reads: readsOf(state),
    readAt: String(state?.readAt || ''),
    trouble: troubleOf(row, state),
  }
}

/** `answering` / `not answering` / `cannot read`. */
export function healthWord(row, state) {
  const trouble = troubleOf(row, state)
  if (trouble.dead) return 'cannot read'
  const status = String(row?.status || '')
  if (/unmanaged|untracked|parked|not probed|not set up|not installed/i.test(status)) return 'not answering'
  if (trouble.shaky) return 'not answering'
  if (/found|connected|in the pool|ok|installed|answering/i.test(status)) return 'answering'
  return 'answering'
}

export function healthTone(row, state) {
  const word = healthWord(row, state)
  return word === 'cannot read' ? 'bad' : word === 'answering' ? 'ok' : 'warn'
}

/**
 * The payload a Dashboard-scoped question is answered from.
 *
 * A shared state object is the payload itself. Clockify is the exception the
 * issue names: its tab owns its read, so the rail asks the same call the tab
 * makes, without `force` — main serves it from the cache the tab just filled
 * (`cacheTtlMs`), which is a read of the same answer, not a second read.
 *
 * ponytail: the tab's stepper keeps its week in its own component, so a tab
 * stepped back a week is a known divergence — the rail states the week it read.
 * When the dashboard exposes its week key, pass it here and delete this note.
 */
export async function payloadOf(row, { force = false } = {}) {
  if (askKeyOf(row) === 'clockify') {
    return call('connector.dashboard', { workspace: hub.workspace, force })
  }
  return connectorState(row)
}

/* The plain fields a payload can be read for without knowing its shape. Labels
   are the member's words, and only arrays and counters that are actually there
   are printed. */
const COUNT_FIELDS = {
  people: ['people', 'people'],
  projects: ['projects', 'projects'],
  clients: ['clients', 'clients'],
  daily: ['daily', 'days'],
  posts: ['posts', 'posts'],
  events: ['events', 'events'],
  accounts: ['accounts', 'accounts'],
  resolved: ['resolved', 'resolved'],
  unresolved: ['unresolved', 'unresolved'],
  rows: ['rows', 'rows'],
  habits: ['habits', 'habits'],
  gaps: ['gaps', 'gaps'],
  folders: ['folders', 'folders'],
}

const NUMBER_FIELDS = {
  tools: ['tools', 'tools'],
  entries: ['entries', 'entries'],
  activeDays: ['activeDays', 'active days'],
}

function rangeOf(payload) {
  if (typeof payload?.label === 'string' && payload.label) return payload.label
  const window = payload?.window
  if (window && (window.since || window.until)) {
    return [window.since, window.until].filter(Boolean).join(' – ')
  }
  if (Number.isFinite(window?.days) && window.days) return `${window.days} days`
  return ''
}

/** The generic extractor: readAt, the range, item counts — nothing interpreted. */
function genericFacts(payload) {
  const counts = []
  for (const [field, [key, label]] of Object.entries(COUNT_FIELDS)) {
    if (Array.isArray(payload?.[field])) counts.push({ id: key, label, n: payload[field].length })
  }
  for (const [field, [key, label]] of Object.entries(NUMBER_FIELDS)) {
    if (Number.isFinite(payload?.[field])) counts.push({ id: key, label, n: Number(payload[field]) })
  }
  return {
    kind: '',
    readAt: String(payload?.readAt || ''),
    range: rangeOf(payload),
    counts,
    weights: [],
    cards: counts.length ? 1 : 0,
    weeks: 1,
    cannot:
      'The rail can read what this payload plainly holds — when it was read, the range it covers and how many things it returned. It cannot interpret a row or draw a trend; that is the tab’s job.',
    shapes: [
      { id: 'holds', label: 'What does this tab hold?' },
      { id: 'age', label: 'How old is this read?' },
      { id: 'limits', label: 'What can you not answer?' },
    ],
  }
}

/** The Clockify week, at the payload's own values. */
function clockifyFacts(payload) {
  const people = Array.isArray(payload?.people) ? payload.people : []
  const projects = Array.isArray(payload?.projects) ? payload.projects : []
  const daily = Array.isArray(payload?.daily) ? payload.daily : []
  return {
    kind: 'clockify',
    readAt: String(payload?.readAt || ''),
    range: String(payload?.label || ''),
    weekKey: String(payload?.weekKey || ''),
    seconds: Number(payload?.seconds) || 0,
    entries: Number(payload?.entries) || 0,
    weeks: payload?.delta ? 2 : 1,
    cards: 4,
    counts: [
      { id: 'people', label: 'people', n: people.length },
      { id: 'projects', label: 'projects', n: projects.length },
      { id: 'daily', label: 'days', n: daily.length },
    ],
    weights: [
      { id: 'people', label: 'people', n: people.length },
      { id: 'projects', label: 'projects', n: projects.length },
    ],
    cannot:
      'It cannot answer a trend: it holds this week and the week before it, and two points are not a line. Saying “up” from them would be a claim about a chart nobody drew.',
    shapes: [
      { id: 'short', label: 'Who is short this week?' },
      { id: 'where', label: 'Where did the hours go?' },
      { id: 'heaviest', label: 'Which day was the heaviest?' },
    ],
  }
}

/** Payload → the plain facts a composer can use. */
export function dashboardFacts(payload) {
  if (!payload) {
    return {
      kind: '',
      readAt: '',
      range: '',
      counts: [],
      weights: [],
      cards: 0,
      weeks: 1,
      cannot: 'No read is in reach from this page yet, so the rail can answer about setup and nothing else.',
      shapes: [],
    }
  }
  const clockifyShaped =
    Array.isArray(payload.people) && Array.isArray(payload.projects) && Array.isArray(payload.daily)
  return clockifyShaped ? clockifyFacts(payload) : genericFacts(payload)
}
