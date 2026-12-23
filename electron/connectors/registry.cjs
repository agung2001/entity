/**
 * The connector registry: one folder per connector, and this is the list of them.
 *
 * Each `electron/connectors/<id>/` folder carries its own descriptor
 * (`connector.cjs`), its mention (`mention.cjs`) and its dashboard read
 * (`dashboard.cjs`). This file names the folders, in the order a person would try
 * them, and derives the three maps everything else asks for:
 *
 * | map            | who reads it                                   |
 * | -------------- | ---------------------------------------------- |
 * | mention kinds  | `index.cjs` (the resolver facade)               |
 * | account heads  | `mention-ref.cjs` (which `@…:` reads an account) |
 * | call table     | `rpc.cjs` (one spread, no connector knowledge)  |
 * | process hooks  | `rpc.cjs` and `main.cjs` (`attachAll`/`fanoutAll`/`shutdownAll`) |
 *
 * **The descriptor is the source of truth for the three names**, which is why they
 * are not repeated anywhere:
 *
 * | field     | what it is                                                | example          |
 * | --------- | --------------------------------------------------------- | ---------------- |
 * | `id`      | the row id — the roster, `connectors.json`, the address    | `google-calendar` |
 * | `resolver`| the resolver kind — `connectorOfKind`, the module basename | `calendar`        |
 * | `mention` | the head a person actually types                          | `gcal`            |
 *
 * The catalog also assembles itself from here (`catalogEntries()`), so a connector's
 * `work` prose is written where its code is instead of in a second table.
 *
 * **Nothing here loads a module that reads anything.** Every descriptor is data plus
 * lazily-required functions, so listing a connector costs one small file, and the
 * seven dashboard modules (about five thousand lines) are parsed only when the tab
 * that needs one is opened.
 */

/**
 * The folders, in mention order. A connector with no mention (`github`, `youtrack`,
 * `lynk`) is still listed here — it answers calls, and its calls live in its folder.
 *
 * `require` is inside each arrow so the list itself costs nothing: this file is read
 * at startup by the catalog and by `rpc.cjs`.
 */
const FOLDERS = [
  /* First: this machine's own projects, which is what a person tries first. */
  'orca',
  'gmail',
  'google-drive',
  'google-calendar',
  'youtube',
  'youtube-studio',
  'x',
  'threads',
  /* Two send-only messaging connectors: a destination list plus one write, no
     mention and no router vocabulary. */
  'discord',
  'telegram',
  'clockify',
  'habitify',
  'fitbit',
  'open-design',
  /* Two credentialless MCP servers a design turn reads from: a mark and a
     reference. No account, no key, one `npx` line each. */
  'thesvg',
  'inspo',
  'pexels',
  /* One pasted key for the long tail of agent tools: catalog search is free,
     a metered call needs an explicit tool id and a visible cap. */
  'treg',
  /* The fourth kind: it reads a local daemon instead of a remote service, so it
     authenticates nothing, offers no mention and answers no dashboard tab — but it
     is a connector like the rest, with its calls and its catalog entry in its own
     folder. Listed here with the credentialless ones, because it needs no account. */
  'tailscale',
  /* And the browser this machine already has open, driven through Google's own
     DevTools MCP server. It authenticates nothing — the credential is Chrome's
     own — and offers no mention, so it sits with the credentialless ones too. */
  'chrome-devtools',
  'github',
  'youtrack',
  'lynk',
  /* The three credentialless feeds. They are **not connectors any more**: a URL has
     no credential, so a source is set in Settings → News and its row lives in
     `news-sources.json`. The descriptors stay listed for the one thing that is still
     theirs — Google Trends' `routing` vocabulary, so "what's trending" is answered
     from the workspace's own read — and for the preset addresses the add sheet
     offers. None resolves a mention or answers a call. */
  'google-trends',
  'reddit',
  'entity-releases',
  /* The one row that is a **paper index**: `rest`, no credential, and a mention that
     spends a real search. Listed with the credentialless ones because that is what it
     is — a `rest` row with no oauth and no pasted key, whose binding is the words
     "an address, no key" rather than a binary. It is not a feed (nothing reads it in
     News) and it is not an account (there is no id to sign in with). */
  'arxiv',
]

const loaded = new Map()

/** The descriptor for one folder, required once and kept. */
function descriptor(folder) {
  if (!loaded.has(folder)) loaded.set(folder, require(`./${folder}/connector.cjs`))
  return loaded.get(folder)
}

/** Every descriptor, in `FOLDERS` order. */
const ENTRIES = FOLDERS.map(descriptor)

const byKind = new Map()
const byId = new Map()
for (const entry of ENTRIES) {
  byId.set(entry.id, entry)
  if (entry.resolver) byKind.set(entry.resolver, entry)
}

/** Every resolver kind, in the order a person would try them. */
const KINDS = ENTRIES.filter((entry) => entry.resolver).map((entry) => entry.resolver)

/** The mention module for a resolver kind, or null. */
function mentionModule(kind) {
  const entry = byKind.get(String(kind || ''))
  return entry?.mentionModule ? entry.mentionModule() : null
}

/** The resolver for a kind, or null.
 *
 * A module exports `resolve<Name>` (`resolveGmail`, `resolveX`…) so its file reads as
 * the thing it is; a module that prefers the generic `resolve` is accepted too. */
function resolverFor(kind) {
  const entry = byKind.get(String(kind || ''))
  const mod = mentionModule(kind)
  if (!mod || !entry) return null
  return mod.resolve || (entry.suffix ? mod[`resolve${entry.suffix}`] : null) || null
}

/** The save-time check a `credential: 'token'` connector ships, or null. */
function verifyFor(kind) {
  const entry = byKind.get(String(kind || ''))
  return typeof entry?.verify === 'function' ? entry.verify : null
}

/** `{ gcal: 'calendar', gmail: 'gmail', … }` — the heads that read an account, and
 *  the kind each one resolves through. Derived, so `mention-ref.cjs` cannot offer a
 *  head this registry does not know. */
function accountHeads() {
  const heads = {}
  for (const entry of ENTRIES) {
    if (entry.account && entry.mention && entry.resolver) heads[entry.mention] = entry.resolver
  }
  return heads
}

/** The catalog's connector half: `{ <row id>: <catalog entry> }`. */
function catalogEntries() {
  const entries = {}
  for (const entry of ENTRIES) entries[entry.id] = entry.entry
  return entries
}

/**
 * A read built from the connector's own dashboard call.
 *
 * Twelve connectors already know how to read themselves for the page, and that read is
 * named in `dashboard.call`. Deriving the routing read from it means a connector with a
 * dashboard needs **one line of vocabulary and no new code** to be reachable by a
 * sentence — and it also means a model can never be looking at a different number than
 * the page shows, because there is one read.
 *
 * The payload is bounded on its way out (`connector-digest.cjs`), never summarised here:
 * a total computed in two places is a total that disagrees with itself.
 */
function dashboardRead(entry) {
  const name = entry.dashboard?.call
  if (!name) return null
  let handler = null
  return async ({ workspace, force = false } = {}) => {
    if (!handler) handler = calls()[name]
    if (typeof handler !== 'function') return { rows: [], note: `this connector has no read at ${name}` }
    const payload = await handler({ workspace, force: force === true })
    return require('../connector-digest.cjs').rowsOf(payload)
  }
}

/**
 * The connectors that answer to a person's words, in `FOLDERS` order.
 *
 * This is the vocabulary side of the same descriptor that already owns the head, the
 * catalog entry and the calls: a connector that declares `routing` can be reached by a
 * sentence, and one that does not is reachable only by its mention. Nothing is invented
 * here — `words` is the connector's own list, `defers` names the connector it yields to
 * when both match, and the read is either declared or derived from its dashboard.
 */
function routing() {
  const cards = []
  for (const entry of ENTRIES) {
    const block = entry.routing
    if (!block) continue
    const words = Array.isArray(block.words) ? block.words : []
    if (!words.length) continue
    const read = typeof block.read === 'function' ? block.read : dashboardRead(entry)
    if (!read) continue
    cards.push({
      id: entry.id,
      label: entry.entry?.label || entry.id,
      words,
      defers: Array.isArray(block.defers) ? block.defers : [],
      /* The sentences a person would type, for the connector's own page. Kept beside
         the words so the documentation cannot describe a vocabulary the matcher no
         longer has. */
      samples: Array.isArray(block.samples) ? block.samples.filter(Boolean) : [],
      why: block.why || '',
      read,
    })
  }
  return cards
}

/** One routing card by row id, or null — the read a matched word gets. */
function routingById(id) {
  return routing().find((card) => card.id === String(id || '')) || null
}

/** The call table's connector half: every call name, as the handler `rpc.cjs` spreads
 *  in. Declared once per connector, in that connector's own folder. */
function calls() {
  const table = {}
  for (const entry of ENTRIES) {
    for (const [name, handler] of Object.entries(entry.calls || {})) table[name] = handler
  }
  return table
}

/** The row id for a resolver kind, for a caller that has to name the row. */
function idOfKind(kind) {
  return byKind.get(String(kind || ''))?.id || ''
}

/**
 * The descriptor for one row id.
 *
 * The account store works in row ids (`youtube-studio`) while the resolver side
 * speaks kinds (`youtube-studio` again, but `calendar` for `google-calendar`), so it
 * needs the descriptor rather than a kind. Asked here rather than by `require`-ing a
 * connector's module from `oauth-accounts.cjs`: the same rule `rpc.cjs` keeps.
 */
function entryById(id) {
  return byId.get(String(id || '')) || null
}

/** Which tab a connector draws, and what its lock is made of — or null. */
function dashboardFor(kind) {
  return byKind.get(String(kind || ''))?.dashboard || null
}

/* ── the process hooks ───────────────────────────────────────────────────────
   A connector's calls are the normal way to reach it. Three optional hooks are for
   the one connector that needs the *process* instead: it serves this app over HTTP,
   so it needs the call table behind that page (`attach`), the event stream it
   already emits (`fanout`), and a stop when the app quits (`shutdown`).

   They live here rather than as a `require('./connectors/tailscale/…')` in `rpc.cjs`
   because that is exactly the mistake `rpc.cjs` is not allowed to make (see
   `tests/unit/connector-registry.test.cjs`): a connector's module path belongs in
   its own folder, and every caller asks the registry. */

/** Hand the call table to whoever needs it. Called once, by a process that owns one. */
function attachAll(call) {
  for (const entry of ENTRIES) {
    if (typeof entry.attach === 'function') entry.attach(call)
  }
}

/** Mirror one emitted event to whatever a connector is currently serving. */
function fanoutAll(event) {
  for (const entry of ENTRIES) {
    if (typeof entry.fanout !== 'function') continue
    try {
      entry.fanout(event)
    } catch {
      /* a listener that already closed is not an event failure */
    }
  }
}

/** Stop anything a connector started. Runs on quit, where promises never resolve. */
function shutdownAll() {
  for (const entry of ENTRIES) {
    if (typeof entry.shutdown !== 'function') continue
    try {
      entry.shutdown()
    } catch {
      /* a server that already stopped is not a failed shutdown */
    }
  }
}

module.exports = {
  ENTRIES,
  FOLDERS,
  KINDS,
  accountHeads,
  attachAll,
  calls,
  catalogEntries,
  dashboardFor,
  entryById,
  fanoutAll,
  idOfKind,
  mentionModule,
  resolverFor,
  routing,
  routingById,
  shutdownAll,
  verifyFor,
}
