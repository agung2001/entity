/**
 * The Outbox (ENTITY-107): where a scheduled post waits, and the only door from an
 * automation to `connectors/threads/publish.cjs`.
 *
 * A run of an automation whose Output is *Post to Threads* writes a page with an
 * `entity-post` block (`automation-post.cjs` reads it, every part through
 * `check()`). A valid draft becomes an entry here, and from then on it moves only
 * through these states:
 *
 *   waiting ──Publish──▶ publishing ──▶ published (permalink)
 *      │                      └───────▶ failed (Meta's reason, the container id)
 *      └──Discard──▶ discarded               └──Retry──▶ publishing (resumes)
 *
 * **Two ways in to `publish.cjs`, and both are on the record.** `publishDraft` is a
 * person's button (`automations.publishDraft`). `autoPublish` is the record's own
 * `post.mode === 'auto'` — heard on the run's exit, never from a read, a prompt or
 * a mention. The threads doc's rule ("reached by a button, never by a mention")
 * holds with exactly one documented addition, and
 * `tests/unit/automation-outbox.test.cjs` pins that nothing else here calls it.
 *
 * **`<ws>/outbox.json` is the receipt and the idempotence**, the way
 * `dispatches.json` is for Dispatch: one entry per run (`<automation>:<runId>`),
 * one line per part — its post id, its permalink, and the **container id** of a
 * publish that failed after Meta created the container. A retry resumes that
 * container with `publishContainer` instead of creating a second one, so a retry
 * never posts twice; a part that already has an id is never sent again. Every
 * part is saved the moment Meta answers.
 *
 * **The guards on the automatic path are rules, not judgement**, each one landing
 * the draft back in the Outbox with its reason instead of posting:
 *
 *   duplicate  a part's text matches a post this automation published in 7 days
 *   cap        the account already made `AUTO_POST_CAP` automatic posts in 24 h
 *   account    the account cannot publish (no token, needs sign-in, read tier)
 *   run        the run did not finish ok
 *
 * A draft still waiting when the automation has run again is **stale** — derived
 * on every read, never stored — and Publish asks once before posting it, as it
 * does for a duplicate.
 */
const fs = require('node:fs')
const path = require('node:path')
const workspaces = require('./workspace-store.cjs')
const automations = require('./automations-store.cjs')
const artifactsStore = require('./artifact-store.cjs')
const { postOfRun, checkParts } = require('./automation-post.cjs')

const FILE = 'outbox.json'
/* automatic posts per account in 24 hours; past it, the draft waits for a person */
const AUTO_POST_CAP = 3
const DUPLICATE_DAYS = 7
const DAY_MS = 24 * 60 * 60_000
/* how many runs one read of the Runs panel asks about */
const MAX_RUNS = 20

function refusal(message, code = 'outbox') {
  const error = new Error(`${message} Nothing was posted.`)
  error.code = code
  return error
}

const clean = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * Which connected Threads accounts can publish, and why the others cannot — the
 * dialog's account picker and the publish's own gate read this one answer.
 *
 * A pasted Threads token carries no scope echo, so "can publish" is what the
 * workspace asked for on the connector card (the `full` tier is the one with
 * `threads_content_publish`) plus a row that is connected and holds a token here.
 */
function postAccounts(workspace, oauth = require('./oauth-accounts.cjs')) {
  let tier = 'full'
  try {
    tier = (oauth.tierChoices('threads', workspace).find((choice) => choice.current) || {}).id || 'full'
  } catch {
    /* no index for this workspace reads as the default, like the card */
  }
  let rows = []
  try {
    rows = oauth.connectedAccounts('threads')
  } catch {
    rows = []
  }
  return rows.map((row) => {
    let why = ''
    if (!row.hasToken) why = 'no token on this machine — paste one on the Threads connector page'
    else if (row.status !== 'connected') why = 'needs sign-in — re-paste its token on the Threads connector page'
    else if (tier !== 'full') why = 'this workspace reads Threads only — choose Read and post on the connector page'
    else if (row.scopes?.length && !row.scopes.includes('threads_content_publish')) {
      why = 'its token was granted without threads_content_publish'
    }
    return { account: row.localpart, canPost: !why, why }
  })
}

/**
 * Every room a message automation can send to — Threads accounts first, then the
 * Discord channels and Telegram chats on this workspace. The dialog draws one
 * list across the connectors; a destination that cannot receive is shown with why.
 */
function postDestinations(workspace) {
  const rows = postAccounts(workspace).map((row) => ({
    connector: 'threads',
    destination: row.account,
    account: row.account,
    label: `@${row.account}`,
    kind: 'Threads account',
    canPost: row.canPost,
    why: row.why,
  }))
  let calls = null
  try {
    calls = require('./connectors/registry.cjs').calls()
  } catch {
    calls = null
  }
  if (!calls) return rows
  try {
    const read = calls['discord.read']
    const answer = typeof read === 'function' ? read({ workspace }) : { destinations: [] }
    for (const row of answer?.destinations || []) {
      let why = ''
      if (!row.secret?.configured) why = 'no webhook saved — paste one on the Discord connector page'
      else if (row.last?.state === 'gone') why = 'webhook deleted in Discord (404) — Replace it on the connector page'
      rows.push({
        connector: 'discord',
        destination: row.id,
        label: row.label,
        kind: 'Discord channel',
        canPost: !why,
        why,
      })
    }
  } catch {
    /* a connector that cannot be read contributes no rows */
  }
  try {
    const read = calls['telegram.read']
    const answer = typeof read === 'function' ? read({ workspace }) : { configured: false, chats: [] }
    for (const row of answer?.configured ? answer?.chats || [] : []) {
      let why = ''
      if (row.last?.state === 'unreachable') why = `cannot reach · ${row.last.code || 403} · ${row.last.reason || 'blocked'}`
      else if (row.last?.state === 'cannot-post') why = `cannot post · ${row.last.code || 403} · ${row.last.reason || 'not admin'}`
      rows.push({
        connector: 'telegram',
        destination: row.id,
        label: row.label,
        kind: row.kind || 'Telegram chat',
        canPost: !why,
        why,
      })
    }
  } catch {
    /* a connector that cannot be read contributes no rows */
  }
  return rows
}

/* ── the file ──────────────────────────────────────────────────────── */

const fileOf = (workspace) => path.join(workspaces.open(workspace).path, FILE)

function readFile(workspace) {
  let body
  try {
    body = fs.readFileSync(fileOf(workspace), 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { schema: 1, drafts: [] }
    throw refusal(`${FILE} could not be read (${error.message}).`, 'unreadable')
  }
  /* never an empty answer for a broken file: an empty Outbox forgets which parts
     already went out, and the next Retry would post them again */
  try {
    const raw = JSON.parse(body)
    if (!Array.isArray(raw?.drafts)) throw new Error('no draft list')
    return { schema: 1, drafts: raw.drafts.filter((entry) => entry && typeof entry === 'object' && entry.id) }
  } catch (error) {
    throw refusal(`${FILE} is not readable JSON (${String(error.message).slice(0, 120)}) — fix or move it first.`, 'unreadable')
  }
}

function createOutbox({
  runner,
  /* the one write for Threads, injected so the unit pack never reaches a network */
  publisher = require('./connectors/threads/publish.cjs'),
  /* Discord and Telegram send one part through the connector's own call */
  messageSender = null,
  accounts = postAccounts,
  destinations = postDestinations,
  emit = () => {},
  log = () => {},
  now = () => Date.now(),
  /* an explicit cap (tests, callers); otherwise the workspace's own setting */
  cap = null,
} = {}) {
  /* entry id → the promise of the work in flight: one writer per draft */
  const locks = new Map()
  /* entries this process is publishing right now */
  const inFlight = new Set()
  const iso = () => new Date(now()).toISOString()
  const capFor = (workspace) => {
    if (cap !== null && cap !== undefined) return cap
    try {
      const record = workspaces.open(workspace)
      return Number.isInteger(record.autoPostCap) && record.autoPostCap >= 1 ? record.autoPostCap : AUTO_POST_CAP
    } catch {
      return AUTO_POST_CAP
    }
  }

  const connectorOf = (record) => (record?.post?.connector === 'discord' || record?.post?.connector === 'telegram' ? record.post.connector : 'threads')
  const destinationOf = (record) => (connectorOf(record) === 'threads' ? record?.post?.account || '' : record?.post?.destination || '')

  async function sendMessagePart(workspace, entry, part) {
    const args = { workspace, connector: entry.connector || 'threads', destination: entry.destination, text: part.text }
    if (typeof publisher?.sendMessage === 'function') return publisher.sendMessage(args)
    if (typeof messageSender === 'function') return messageSender(args)
    const calls = require('./connectors/registry.cjs').calls()
    const send = calls[`${entry.connector}.send`]
    if (typeof send !== 'function') throw new Error(`No sender for ${entry.connector}.`)
    return send({ workspace, destination: entry.destination, text: part.text })
  }

  function saveEntry(workspace, entry) {
    const data = readFile(workspace)
    const at = data.drafts.findIndex((row) => row.id === entry.id)
    entry.updatedAt = iso()
    if (at < 0) data.drafts.push(entry)
    else data.drafts[at] = entry
    workspaces.writeJson(fileOf(workspace), data)
    return entry
  }

  const changed = (workspace, data) => {
    try {
      emit({ kind: 'automations-changed', workspace, at: iso(), data: { outcome: 'outbox', ...data } })
    } catch {
      /* a window that is gone reads the file on its next load */
    }
  }

  function withLock(id, work) {
    const previous = locks.get(id) || Promise.resolve()
    const next = previous.catch(() => {}).then(work)
    locks.set(id, next)
    next
      .finally(() => {
        if (locks.get(id) === next) locks.delete(id)
      })
      .catch(() => {})
    return next
  }

  function recordOf(workspace, id) {
    const record = automations.read({ workspace }).automations.find((row) => row.id === String(id || ''))
    if (!record) throw refusal('That automation is not in this workspace.', 'not_found')
    return record
  }

  function runOf(workspace, record, runId) {
    let run
    try {
      run = runner.read({ workspace, runId: String(runId || '') })
    } catch {
      throw refusal('That run is not in this workspace.', 'not_found')
    }
    if (run.automation !== record.id) throw refusal(`That run was not started by “${record.name}”.`, 'invalid')
    return run
  }

  const entryOf = (workspace, id) => readFile(workspace).drafts.find((row) => row.id === id) || null

  /** The newest start of this automation's runs — what makes an older waiting draft stale. */
  function newestStart(workspace, automation) {
    let newest = ''
    try {
      for (const run of runner.list({ workspace })) {
        if (run.automation === automation && String(run.startedAt || '') > newest) newest = String(run.startedAt)
      }
    } catch {
      /* no readable history: nothing is called stale */
    }
    return newest
  }

  const staleOf = (entry, newest) =>
    entry.state === 'waiting' && Boolean(newest) && newest > String(entry.runStartedAt || '')

  /** One entry as the page draws it: `stale` derived, the permalink lifted. */
  function viewOf(entry, newest = '') {
    if (!entry) return null
    return { ...entry, stale: staleOf(entry, newest), url: entry.parts?.[0]?.url || '' }
  }

  /** A run's draft, written once — the same entry whichever reader finds it first. */
  function ensureDraft(workspace, record, run, found) {
    const id = `${record.id}:${run.runId || run.id}`
    const existing = entryOf(workspace, id)
    if (existing) return existing
    return saveEntry(workspace, {
      id,
      automation: record.id,
      runId: run.runId || run.id,
      runStartedAt: String(run.startedAt || ''),
      connector: connectorOf(record),
      destination: destinationOf(record),
      account: connectorOf(record) === 'threads' ? record.post?.account || '' : '',
      artifact: found.artifact || '',
      createdAt: iso(),
      updatedAt: '',
      state: 'waiting',
      parts: found.posts.map((post) => ({ text: post.text, id: '', url: '', containerId: '', postedAt: '', error: '' })),
      edited: false,
      refused: null,
      auto: null,
      error: '',
      by: '',
      publishedAt: '',
      discardedAt: '',
    })
  }

  /** A `publishing` entry no process is publishing died with a process: say so. */
  function settleInterrupted(workspace, entry) {
    if (entry.state !== 'publishing' || inFlight.has(entry.id)) return false
    entry.state = 'failed'
    entry.error = 'the publish was interrupted — Retry resumes from the part that did not post'
    saveEntry(workspace, entry)
    return true
  }

  /* ── the guards ──────────────────────────────────────────────────── */

  /** The parts of this draft that repeat a post this automation published in 7 days. */
  function duplicateOf(workspace, entry) {
    const since = now() - DUPLICATE_DAYS * DAY_MS
    const published = new Map()
    for (const row of readFile(workspace).drafts) {
      if (row.automation !== entry.automation || row.id === entry.id) continue
      for (const part of row.parts || []) {
        const at = Date.parse(part.postedAt || '')
        if (part.id && Number.isFinite(at) && at >= since) published.set(clean(part.text), part.postedAt)
      }
    }
    for (const [index, part] of (entry.parts || []).entries()) {
      if (part.id) continue
      const at = published.get(clean(part.text))
      if (at) return { part: index + 1, at }
    }
    return null
  }

  /** Automatic posts this destination made in the last 24 hours, in this workspace. */
  function autoPostsToday(workspace, entry) {
    const since = now() - DAY_MS
    const connector = entry.connector || 'threads'
    return readFile(workspace).drafts.filter((row) => {
      if (!row.auto || (row.connector || 'threads') !== connector) return false
      if (connector === 'threads' ? row.account !== entry.account : row.destination !== entry.destination) return false
      const at = Date.parse(row.parts?.[0]?.postedAt || '')
      return Number.isFinite(at) && at >= since
    }).length
  }

  function accountProblem(workspace, entry) {
    const connector = entry.connector || 'threads'
    if (connector === 'threads') {
      const row = (accounts(workspace) || []).find((item) => item.account === entry.account)
      if (!row) return `@${entry.account} is not a Threads account on this machine`
      return row.canPost ? '' : `@${entry.account} cannot publish — ${row.why}`
    }
    const list = destinations(workspace) || []
    const row = list.find((item) => (item.connector || 'threads') === connector && item.destination === entry.destination)
    if (!row) return `gone — the destination “${entry.destination}” was removed, so nothing was sent`
    return row.canPost ? '' : `${row.label} cannot receive — ${row.why}`
  }

  /* ── the one write ───────────────────────────────────────────────── */

  /**
   * Publish an entry's parts in order, each a reply to the one before. A part with
   * an id is never sent again; a part with a container id is finished with
   * `publishContainer`, never re-created. **The only call to the publisher in this
   * file** — reached from `publishDraft` (a person's button) and `autoPublish` (the
   * record's own auto setting), nowhere else.
   */
  async function publishEntry(workspace, entry, by) {
    inFlight.add(entry.id)
    try {
      entry.state = 'publishing'
      entry.error = ''
      saveEntry(workspace, entry)
      for (const [index, part] of entry.parts.entries()) {
        if (part.id) continue
        const replyTo = index ? entry.parts[index - 1].id : ''
        try {
          let posted
          if ((entry.connector || 'threads') === 'threads') {
            posted = part.containerId
              ? await publisher.publishContainer({ account: entry.account, creationId: part.containerId })
              : await publisher.publish({ account: entry.account, text: part.text, replyTo })
          } else {
            posted = await sendMessagePart(workspace, entry, part)
          }
          part.id = String(posted?.id || '')
          part.url = String(posted?.url || '')
          part.postedAt = iso()
          part.error = ''
          saveEntry(workspace, entry)
        } catch (problem) {
          const said = String(problem?.message || problem).slice(0, 300)
          part.error = said
          /* the container exists on Meta's side: the retry publishes *it* */
          if (problem?.creationId) part.containerId = String(problem.creationId)
          entry.state = 'failed'
          entry.error = entry.parts.length > 1 ? `part ${index + 1}: ${said}` : said
          entry.by = by
          saveEntry(workspace, entry)
          return entry
        }
      }
      entry.state = 'published'
      entry.publishedAt = iso()
      entry.by = by
      entry.error = ''
      saveEntry(workspace, entry)
      return entry
    } finally {
      inFlight.delete(entry.id)
    }
  }

  /* ── the verbs ───────────────────────────────────────────────────── */

  /**
   * `automations.outbox { workspace, automation, runIds }` → `{ drafts, runs }`:
   * the Outbox panel (every entry of this automation, newest first, `stale`
   * derived) and what each run's page carries for the run rows. A read never
   * publishes; it only writes the draft of a run whose exit this process did not
   * hear (a restart), which then waits for a person whatever the mode says.
   */
  async function outbox({ workspace, automation, runIds = [] } = {}) {
    const record = recordOf(workspace, automation)
    const ids = [...new Set((Array.isArray(runIds) ? runIds : []).map(String))].slice(0, MAX_RUNS)
    const posting = record.output === 'post' && Boolean(record.post)
    const shelf = ids.length ? artifactsStore.list({ workspace }).items : []
    const runs = {}
    for (const id of ids) {
      let run = null
      try {
        run = runner.read({ workspace, runId: id })
      } catch {
        run = null
      }
      if (!run || run.automation !== record.id) {
        runs[id] = { state: 'none', draft: null }
        continue
      }
      const key = `${record.id}:${run.runId}`
      const found = await postOfRun({ workspace, run, shelf, connector: connectorOf(record) })
      let entry = entryOf(workspace, key)
      if (!entry && posting && found.state === 'draft') {
        entry = await withLock(key, async () => ensureDraft(workspace, record, run, found))
      }
      runs[id] = { ...found, draft: entry ? entry.id : null }
    }
    const newest = newestStart(workspace, record.id)
    const drafts = readFile(workspace).drafts.filter((row) => row.automation === record.id)
    for (const entry of drafts) settleInterrupted(workspace, entry)
    drafts.sort((a, b) => String(b.runStartedAt || b.createdAt).localeCompare(String(a.runStartedAt || a.createdAt)))
    const views = drafts.map((entry) => viewOf(entry, newest))
    const byId = new Map(views.map((entry) => [entry.id, entry]))
    for (const read of Object.values(runs)) read.draft = read.draft ? byId.get(read.draft) || null : null
    return { drafts: views, runs, cap: capFor(workspace) }
  }

  /** The waiting (or failed) entry a person acts on, refused when it cannot be. */
  function actionable(workspace, record, runId) {
    const run = runOf(workspace, record, runId)
    const entry = entryOf(workspace, `${record.id}:${run.runId}`)
    if (!entry) throw refusal('This run has no draft in the Outbox.', 'not_found')
    settleInterrupted(workspace, entry)
    return { run, entry }
  }

  /**
   * `automations.editDraft { workspace, automation, runId, texts }` → the entry.
   * Every part goes through `check()` again. A draft any part of which reached
   * Meta (a post id or a container) cannot be edited: its chain is half live.
   */
  async function editDraft({ workspace, automation, runId, texts } = {}) {
    const record = recordOf(workspace, automation)
    const { entry: found } = actionable(workspace, record, runId)
    return withLock(found.id, async () => {
      const entry = entryOf(workspace, found.id)
      if (!['waiting', 'failed'].includes(entry.state)) throw refusal(`That draft is ${entry.state}.`, 'invalid')
      if (entry.parts.some((part) => part.id || part.containerId)) {
        const label = (record.post?.connector || 'threads') === 'threads' ? 'Threads' : 'the destination'
        throw refusal(`Part of this draft already reached ${label} — edit it there, or Retry what is left.`, 'invalid')
      }
      const parts = checkParts(texts, { connector: record.post?.connector || 'threads' })
      entry.parts = parts.map((text) => ({ text, id: '', url: '', containerId: '', postedAt: '', error: '' }))
      entry.edited = true
      entry.refused = null
      entry.state = 'waiting'
      entry.error = ''
      saveEntry(workspace, entry)
      changed(workspace, { id: record.id, runId: entry.runId })
      return viewOf(entry, newestStart(workspace, record.id))
    })
  }

  /**
   * `automations.publishDraft { workspace, automation, runId, texts?, confirm? }` →
   * the entry. **A person's Publish (or Retry).** `texts` is an edit made in the
   * same click, checked like `editDraft`. A stale draft or one that repeats a
   * recent post is refused with code `confirm` until the click says `confirm`.
   */
  async function publishDraft({ workspace, automation, runId, texts, confirm = false } = {}) {
    const record = recordOf(workspace, automation)
    if (texts !== undefined) await editDraft({ workspace, automation, runId, texts })
    const { entry: found } = actionable(workspace, record, runId)
    const answer = await withLock(found.id, async () => {
      const entry = entryOf(workspace, found.id)
      if (entry.state === 'published') throw refusal('That draft is already posted.', 'invalid')
      if (entry.state === 'discarded') throw refusal('That draft was discarded.', 'invalid')
      if (entry.state === 'publishing') throw refusal('That draft is being posted right now.', 'invalid')
      const problem = accountProblem(workspace, entry)
      if (problem) throw refusal(`${problem}.`, 'account')
      const warnings = []
      if (staleOf(entry, newestStart(workspace, record.id))) warnings.push('this draft is stale — the automation has run again since')
      const duplicate = duplicateOf(workspace, entry)
      if (duplicate) {
        warnings.push(`part ${duplicate.part} repeats a post this automation published ${String(duplicate.at).slice(0, 10)}`)
      }
      if (warnings.length && confirm !== true) {
        const error = new Error(`${warnings.join('; ')}. Publish again to post it anyway.`)
        error.code = 'confirm'
        throw error
      }
      await publishEntry(workspace, entry, 'person')
      return viewOf(entry)
    })
    changed(workspace, { id: record.id, runId: answer.runId })
    return answer
  }

  /** `automations.discardDraft { workspace, automation, runId }` → the entry. */
  async function discardDraft({ workspace, automation, runId } = {}) {
    const record = recordOf(workspace, automation)
    const { entry: found } = actionable(workspace, record, runId)
    const answer = await withLock(found.id, async () => {
      const entry = entryOf(workspace, found.id)
      if (entry.state === 'published') throw refusal('That draft is already posted — delete it on Threads.', 'invalid')
      if (entry.state === 'publishing') throw refusal('That draft is being posted right now.', 'invalid')
      entry.state = 'discarded'
      entry.discardedAt = iso()
      saveEntry(workspace, entry)
      return viewOf(entry)
    })
    changed(workspace, { id: record.id, runId: answer.runId })
    return answer
  }

  /* ── the automatic path ─────────────────────────────────────────── */

  /**
   * After a run of a *Post to Threads* automation settles: its draft goes to the
   * Outbox, and — **only when the record says `mode: 'auto'`** — it is published
   * through the same `publishEntry`, unless a guard sends it back to wait with its
   * reason. Attempted once per draft (`auto` is written before the post), so an
   * exit heard twice cannot post twice.
   */
  async function autoPublish(workspace, runId) {
    let run
    try {
      run = runner.read({ workspace, runId })
    } catch {
      return null
    }
    if (!run?.automation || run.status === 'running') return null
    let record
    try {
      record = recordOf(workspace, run.automation)
    } catch {
      return null
    }
    if (record.output !== 'post' || !record.post) return null
    /* an unreadable or over-long block never reaches the Outbox; the row says why */
    const found = await postOfRun({ workspace, run, connector: connectorOf(record) })
    if (found.state !== 'draft') return null
    const id = `${record.id}:${run.runId}`
    const entry = await withLock(id, async () => {
      const draft = ensureDraft(workspace, record, run, found)
      if (record.post.mode !== 'auto' || draft.state !== 'waiting' || draft.auto) return draft
      const refuse = (reason, why) => {
        draft.auto = { at: iso(), state: 'refused', reason, why }
        draft.refused = { reason, why }
        return saveEntry(workspace, draft)
      }
      if (run.status !== 'ok') return refuse('run', 'the run did not finish ok, so its post waits for a person')
      const problem = accountProblem(workspace, draft)
      if (problem) return refuse('account', problem)
      const duplicate = duplicateOf(workspace, draft)
      if (duplicate) {
        return refuse('duplicate', `part ${duplicate.part} repeats a post this automation published ${String(duplicate.at).slice(0, 10)}`)
      }
      const limit = capFor(workspace)
      if (autoPostsToday(workspace, draft) >= limit) {
        return refuse('cap', `this destination already made ${limit} automatic posts in 24 hours`)
      }
      draft.auto = { at: iso(), state: 'publishing', reason: '', why: '' }
      saveEntry(workspace, draft)
      await publishEntry(workspace, draft, 'auto')
      draft.auto = { ...draft.auto, state: draft.state === 'published' ? 'posted' : 'failed' }
      return saveEntry(workspace, draft)
    })
    changed(workspace, { id: record.id, runId: run.runId })
    log(`automation ${workspace}/${record.id}: post ${entry.auto?.state || entry.state}${entry.refused ? ` · ${entry.refused.reason}` : ''}`)
    return entry
  }

  /**
   * `automations.postingPlan { workspace }` → `{ drafts }`: what every post
   * automation posted or is waiting to post, for the month view (ENTITY-107).
   * Reads only: a valid run's draft is written to the Outbox if its exit was
   * missed, but nothing here publishes.
   */
  async function postingPlan({ workspace } = {}) {
    const rows = automations.read({ workspace }).automations.filter((row) => row.output === 'post' && row.post)
    const posting = new Set(rows.map((row) => row.id))
    if (!posting.size) return { drafts: [] }
    let runs = []
    try {
      runs = runner.list({ workspace }).filter((run) => posting.has(run.automation) && run.status !== 'running').slice(0, 200)
    } catch {
      runs = []
    }
    const shelf = artifactsStore.list({ workspace }).items
    for (const run of runs) {
      const record = rows.find((row) => row.id === run.automation)
      const found = await postOfRun({ workspace, run, shelf, connector: connectorOf(record) })
      if (found.state !== 'draft') continue
      const key = `${record.id}:${run.runId}`
      if (entryOf(workspace, key)) continue
      await withLock(key, async () => ensureDraft(workspace, record, run, found))
    }
    const drafts = readFile(workspace).drafts.filter((row) => posting.has(row.automation))
    for (const entry of drafts) settleInterrupted(workspace, entry)
    const newest = new Map(rows.map((row) => [row.id, newestStart(workspace, row.id)]))
    drafts.sort((a, b) => String(b.runStartedAt || b.createdAt).localeCompare(String(a.runStartedAt || a.createdAt)))
    return { drafts: drafts.map((entry) => viewOf(entry, newest.get(entry.automation) || '')) }
  }

  /**
   * Fed every runner event by the call table, beside the dispatcher: a run's exit
   * may write a draft and, on the record's own say-so, publish it. Async, unref'd,
   * and never throws back into the runner.
   */
  function onRunEvent(event) {
    if (event?.kind !== 'exit' || !event.runId || !event.workspace) return
    const workspace = String(event.workspace)
    const timer = setTimeout(() => {
      autoPublish(workspace, event.runId).catch((error) => log(`outbox ${workspace}/${event.runId}: ${error?.message || error}`))
    }, 0)
    timer.unref?.()
  }

  return {
    outbox,
    editDraft,
    publishDraft,
    discardDraft,
    postingPlan,
    autoPublish,
    onRunEvent,
    accounts: (args = {}) => ({ accounts: accounts(args.workspace) }),
    destinations: (args = {}) => ({ destinations: destinations(args.workspace) }),
  }
}

module.exports = { createOutbox, postAccounts, postDestinations, FILE, AUTO_POST_CAP, DUPLICATE_DAYS }
