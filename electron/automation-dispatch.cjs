/**
 * Dispatch (ENTITY-105 / ENTITY-140): a report's work items become YouTrack issues,
 * reusing open issues that already track the same work, then — when the automation
 * says so — go to an executor.
 *
 * Three layers that never depend on each other:
 *
 *   items     what the run's report names (`automation-items.cjs`, deterministic);
 *             an item may carry an explicit `issueKey`/`issue`
 *   tracker   YouTrack: search the project read-only first; reuse a unique open
 *             match, ask on ambiguity, validate explicit keys; create a parent only
 *             when fresh issues exist; each new or reused issue may **relate to**
 *             the parent (`connectors/youtrack/write.cjs`)
 *   executor  nobody · one run per item on an entity · a spawn on the server's
 *             orca-board, through Entity's own ssh tunnel (`orca-server.cjs`)
 *
 * **`<ws>/dispatches.json` is the receipt and the idempotence.** One entry per run
 * (`<automation>:<runId>`), one line per item: the parent's key, each item's key,
 * match state/reason, executor's run or job. Every write is saved the moment it
 * lands, so a crash, a refusal or a 9router timeout halfway leaves a file that says
 * exactly which lines were written — and a retry writes only the lines that are not.
 * Re-dispatching the same run never files an issue twice; a mixed report creates a
 * parent only for fresh items, an all-existing report creates none, and an old parent
 * associated with reused work is reused after a live read.
 *
 * **Auto dispatch is the same dispatch minus the click.** After a run of an
 * automation that opted in settles (the runner's exit, heard here for every run), the
 * default pick is filed through the same path. Refusals are written down instead of
 * guessed past: an unreadable block never auto-dispatches; more fresh items than the
 * cap waits for a person (`over-cap`); ambiguous items become `needs-match` and are
 * neither filed nor retried forever; search failure records the tracker sentence and
 * writes nothing for the item; an item already filed/reused open is linked, not
 * duplicated, and does not consume the cap. A failure is recorded (`failed`) and
 * never retried on its own.
 *
 * The entity executor queues: the runner allows one turn per entity, so items wait
 * as `queued` in the file and start one at a time — the file is the queue, so a
 * restart loses nothing but the wait. The server's orca-board is POSTed once per
 * parent and is off unless the automation names it; Refresh reads the job back, so
 * the panel shows each item's cluster and pull request instead of stopping at
 * `spawned` (ENTITY-111).
 */
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const workspaces = require('./workspace-store.cjs')
const automations = require('./automations-store.cjs')
const artifactsStore = require('./artifact-store.cjs')
const { itemsOfRun } = require('./automation-items.cjs')
const { createDetector } = require('./automation-detect.cjs')
const { trackerOf, createClient } = require('./connectors/youtrack/write.cjs')
const { createServerClient } = require('./orca-server.cjs')

const FILE = 'dispatches.json'
/* how many runs one read of the Runs panel asks about */
const MAX_RUNS = 20

function refusal(message, code = 'dispatch') {
  const error = new Error(`${message} Nothing was written.`)
  error.code = code
  return error
}

const clean = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim()
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/
const LOCATION_HINT = /[\w./\\-]+\.[\w]+:\d+(?::\d+)?/
const RESOLVED_CLUSTER = /^(done|merged|closed|failed|cancelled|canceled|complete|completed)$/i

const normalizeTitle = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim()
const normalizeRepo = (value) =>
  String(value || '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/^git@github\.com:/i, '')
    .replace(/\.git$/i, '')
    .toLowerCase()
const normalizePath = (value) => {
  const raw = String(value || '').trim().replace(/\\/g, '/').replace(/:\d+(?::\d+)?$/, '')
  return raw.replace(/^\.\/+/, '').replace(/\/+/g, '/').replace(/^\/+/, '').toLowerCase()
}

function legacyFingerprintOf(item, kind) {
  const basis = kind === 'code' ? `${clean(item.title)}|${clean(item.location)}` : `${clean(item.title)}|${clean(item.kind)}`
  return crypto.createHash('sha1').update(basis).digest('hex').slice(0, 16)
}

/**
 * The same work, across runs: repository + path + title for code, title + kind
 * otherwise. The repository is part of the code identity so the same file in two
 * repositories never collides.
 */
function fingerprintOf(item, kind, repo = '') {
  const basis =
    kind === 'code'
      ? `${normalizeRepo(repo)}|${normalizePath(item.location)}|${normalizeTitle(item.title)}`
      : `${normalizeTitle(item.title)}|${clean(item.kind)}`
  return crypto.createHash('sha1').update(basis).digest('hex').slice(0, 16)
}

function markerOf(description, name) {
  const re = new RegExp(`^\\s*${name}\\s*:\\s*\`?([^\\n\`]+?)\`?\\s*$`, 'im')
  const match = re.exec(String(description || ''))
  return match ? match[1].trim() : ''
}

/** What an existing tracker issue says about itself, for deterministic matching. */
function issueFactsOf(issue) {
  const key = String(issue?.key || issue?.idReadable || '').toUpperCase()
  const summary = String(issue?.summary || '')
  const description = String(issue?.description || '')
  const text = `${summary}
${description}`
  const markedRepo = markerOf(description, 'Repository') || markerOf(description, 'Repo')
  let repo = normalizeRepo(markedRepo)
  if (!repo) {
    const gh = /github\.com[/:]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i.exec(text)
    if (gh) repo = normalizeRepo(gh[1])
  }
  const located = markerOf(description, 'Location') || (LOCATION_HINT.exec(text) || [])[0] || ''
  return {
    key,
    summary,
    description,
    resolved: Boolean(issue?.resolved),
    state: String(issue?.state || ''),
    project: String(issue?.project || key.split('-')[0] || '').toUpperCase(),
    links: [...new Set((Array.isArray(issue?.links) ? issue.links : []).map((item) => String(item).toUpperCase()).filter((item) => ISSUE_KEY.test(item)))],
    repo,
    location: normalizePath(located),
    kind: markerOf(description, 'Kind').toLowerCase(),
    text,
  }
}

function repoMatches(want, facts) {
  const repo = normalizeRepo(want)
  if (!repo) return false
  if (facts.repo) return facts.repo === repo
  const escaped = repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^a-z0-9_.-])${escaped}([^a-z0-9_.-]|$)`, 'i').test(facts.text)
}

function matchesItem(facts, item, kind, repo) {
  if (normalizeTitle(facts.summary) !== normalizeTitle(item.title)) return false
  if (kind === 'code') {
    if (!repoMatches(repo, facts)) return false
    const wantPath = normalizePath(item.location)
    if (wantPath && facts.location !== wantPath) return false
    return true
  }
  if (facts.kind && item.kind && facts.kind !== String(item.kind).toLowerCase()) return false
  return true
}

function matchWhyOf(item, kind, repo) {
  if (kind === 'code') {
    const parts = [`repo ${normalizeRepo(repo) || 'unknown'}`]
    const path = normalizePath(item.location)
    if (path) parts.push(path)
    parts.push(`title “${normalizeTitle(item.title)}”`)
    return parts.join(' · ')
  }
  return `title “${normalizeTitle(item.title)}”${item.kind ? ` · kind ${String(item.kind).toLowerCase()}` : ''}`
}

const quoteQuery = (value) => `"${String(value || '').replace(/"/g, ' ').replace(/\s+/g, ' ').trim()}"`

function searchQueryOf(item, kind, repo) {
  const title = quoteQuery(normalizeTitle(item.title))
  if (kind === 'code') return [normalizeRepo(repo), title].filter(Boolean).join(' ')
  return title
}

/* ── the file ──────────────────────────────────────────────────────── */

const fileOf = (workspace) => path.join(workspaces.open(workspace).path, FILE)

function readFile(workspace) {
  let body
  try {
    body = fs.readFileSync(fileOf(workspace), 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { schema: 1, dispatches: [] }
    throw refusal(`${FILE} could not be read (${error.message}).`, 'unreadable')
  }
  /* never an empty answer for a broken file: an empty receipt is how one click
     files every issue a second time */
  try {
    const raw = JSON.parse(body)
    if (!Array.isArray(raw?.dispatches)) throw new Error('no dispatch list')
    return { schema: 1, dispatches: raw.dispatches.filter((entry) => entry && typeof entry === 'object' && entry.id) }
  } catch (error) {
    throw refusal(`${FILE} is not readable JSON (${String(error.message).slice(0, 120)}) — fix or move it first.`, 'unreadable')
  }
}

function saveEntry(workspace, entry) {
  const data = readFile(workspace)
  const at = data.dispatches.findIndex((row) => row.id === entry.id)
  entry.updatedAt = new Date().toISOString()
  if (at < 0) data.dispatches.push(entry)
  else data.dispatches[at] = entry
  workspaces.writeJson(fileOf(workspace), data)
  return entry
}

/** One run's entry, as the renderer draws it: items in the report's order. */
function viewOf(entry) {
  if (!entry) return null
  return {
    ...entry,
    items: (entry.order || Object.keys(entry.items || {})).map((id) => entry.items[id]).filter(Boolean),
  }
}

/* A permission Entity answers on its own: a temp directory is not a secret, and a
   suite that makes one per spec would stop the agent at every mkdtemp. Anything
   else — a path outside /tmp — stays a prompt with buttons, because that is the
   one moment a person must look before a keystroke lands in a live terminal. */
const SAFE_PATHS = ['/tmp/']

/**
 * The option this prompt may be answered with without a person, or '' when it must
 * be asked: a permission is safe to auto-answer only when every path it names is
 * under `/tmp` (a temp file, not a secret), and only with an "always" option, so
 * the same prompt does not come back on the next mkdtemp.
 */
function safeOption(waiting) {
  if (!waiting || waiting.kind !== 'permission') return ''
  const patterns = Array.isArray(waiting.patterns) ? waiting.patterns.map((row) => String(row)) : []
  if (!patterns.length) return ''
  const safe = patterns.every((row) => {
    const bare = row.replace(/\*+$/, '')
    return SAFE_PATHS.some((prefix) => bare === prefix.slice(0, -1) || bare.startsWith(prefix))
  })
  if (!safe) return ''
  const options = Array.isArray(waiting.options) ? waiting.options : []
  /* OpenCode asks a second time to confirm "Allow always"; the same /tmp rule
     covers it, otherwise the agent still waits one click after the first one. */
  if (options.includes('Confirm') && /always allow/i.test(String(waiting.title || ''))) return 'Confirm'
  if (options.includes('Allow always')) return 'Allow always'
  return options.includes('Allow once') ? 'Allow once' : ''
}

function itemSpec(item, entry, record, { kind = '', repo = '' } = {}) {
  const lines = [
    String(item.description || ''),
    '',
    '**Acceptance**',
    String(item.acceptance || ''),
  ]
  if (kind) lines.push('', `Kind: \`${kind}\``)
  if (item.location) lines.push('', `Location: \`${item.location}\``)
  if (repo) lines.push('', `Repository: \`${repo}\``)
  lines.push('', `_Filed by Entity from the automation “${record.name}”, run ${entry.runId}, item ${item.id}._`)
  return lines.join('\n')
}

function createDispatcher({
  runner,
  fetch: send = globalThis.fetch,
  tracker = trackerOf,
  emit = () => {},
  log = () => {},
  detector = createDetector(),
  board = null,
} = {}) {
  /* the server's orca-board, one ssh tunnel per call */

  const server = board || createServerClient({ fetch: send })
  /* entry id → the promise of the dispatch in flight: one writer per run */
  const locks = new Map()
  /* runId of an executor run → where its line lives */
  const executing = new Map()
  /* workspaces with a `queued` line, so an exit anywhere can start the next */
  const queues = new Set()

  const changed = (workspace, data) => {
    try {
      emit({ kind: 'automations-changed', workspace, at: new Date().toISOString(), data })
    } catch {
      /* a window that is gone reads the file on its next load */
    }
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

  function withLock(id, work) {
    const previous = locks.get(id) || Promise.resolve()
    const next = previous.catch(() => {}).then(work)
    locks.set(id, next)
    next.finally(() => {
      if (locks.get(id) === next) locks.delete(id)
    }).catch(() => {})
    return next
  }

  /* ── the items, per run ──────────────────────────────────────────── */

  /**
   * `automations.items { workspace, automation, runIds }` — what each run's report
   * carries, for the run rows, plus the dispatch entry each run already has.
   */
  async function items({ workspace, automation, runIds = [] } = {}) {
    const record = recordOf(workspace, automation)
    const ids = [...new Set((Array.isArray(runIds) ? runIds : []).map(String))].slice(0, MAX_RUNS)
    const shelf = artifactsStore.list({ workspace }).items
    const entries = new Map(readFile(workspace).dispatches.filter((row) => row.automation === record.id).map((row) => [row.runId, row]))
    const runs = {}
    for (const id of ids) {
      let run = null
      try {
        run = runner.read({ workspace, runId: id })
      } catch {
        run = null
      }
      const found = run && run.automation === record.id ? await itemsOfRun({ workspace, run, shelf }) : { state: 'none' }
      runs[id] = { ...found, dispatch: viewOf(entries.get(id)) }
    }
    return { runs }
  }

  /** `automations.detect` — the signals behind Code or General, read now. */
  async function detect({ workspace, automation } = {}) {
    const record = recordOf(workspace, automation)
    const shelf = artifactsStore.list({ workspace }).items
    let found = null
    for (const run of runner.list({ workspace }).filter((row) => row.automation === record.id).slice(0, 5)) {
      const read = await itemsOfRun({ workspace, run, shelf })
      if (read.state === 'items' || read.state === 'empty') {
        found = read
        break
      }
    }
    return detector.detect({ workspace, record, items: found })
  }

  /**
   * `automations.dispatchReadiness { workspace, automation, server? }` — can the
   * code executor be reached from here? One row per fact, each with its own
   * sentence: the ssh host answers (the tunnel is opened for the check and closed
   * after), and what answers on the far end is a server board. `server` is the
   * dialog's unsaved field; without it the record's own is checked.
   */
  async function readiness({ workspace, automation, server: host } = {}) {
    const record = recordOf(workspace, automation)
    const alias = String(host ?? record.dispatch?.executor?.server ?? '').trim()
    const rows = []
    if (!alias) {
      rows.push({ id: 'ssh', ok: false, label: 'ssh host', detail: 'name the server first — an ssh host from ~/.ssh/config' })
      return { rows }
    }
    try {
      const health = await server.health({ server: alias })
      rows.push({ id: 'ssh', ok: true, label: `ssh ${alias}`, detail: 'answers · tunnel opened for this check, closed after' })
      const ok = health.role === 'server'
      rows.push({
        id: 'board',
        ok,
        label: 'Server board',
        detail: ok
          ? `orca-board ${health.version || ''} on ${health.host || alias}`.replace(/s+/g, ' ')
          : `answers as ${health.role || 'something else'}, not a server board`,
      })
    } catch (error) {
      const said = String(error?.message || error)
      if (/over ssh|ssh host name/.test(said)) rows.push({ id: 'ssh', ok: false, label: `ssh ${alias}`, detail: said })
      else {
        rows.push({ id: 'ssh', ok: true, label: `ssh ${alias}`, detail: 'answers' })
        rows.push({ id: 'board', ok: false, label: 'Server board', detail: said })
      }
    }
    return { rows }
  }

  /* ── executors ───────────────────────────────────────────────────── */

  /**
   * Start the next queued item of every idle entity in one workspace. Each start
   * is made under its entry's lock and re-reads the line first, so an exit heard
   * while a dispatch is writing the same entry cannot start one item twice.
   */
  async function drain(workspace) {
    let data
    try {
      data = readFile(workspace)
    } catch {
      return
    }
    const candidates = []
    for (const entry of data.dispatches) {
      for (const id of entry.order || Object.keys(entry.items || {})) {
        const line = entry.items?.[id]
        if (line?.executor?.state === 'queued') candidates.push({ entry: entry.id, item: id, entity: line.executor.entity })
      }
    }
    if (!candidates.length) {
      queues.delete(workspace)
      return
    }
    queues.add(workspace)
    const tried = new Set()
    for (const candidate of candidates) {
      if (tried.has(candidate.entity) || runner.activeFor({ workspace, entity: candidate.entity })) continue
      tried.add(candidate.entity)
      await withLock(candidate.entry, async () => {
        const entry = readFile(workspace).dispatches.find((row) => row.id === candidate.entry)
        const line = entry?.items?.[candidate.item]
        if (line?.executor?.state !== 'queued') return
        let record = null
        try {
          record = recordOf(workspace, entry.automation)
        } catch {
          record = { name: 'an automation' }
        }
        try {
          const answer = await runner.start({
            workspace,
            name: line.executor.entity,
            prompt: `${line.key}: ${line.title}

${itemSpec(line, entry, record)}`,
          })
          line.executor = { ...line.executor, state: 'running', runId: answer.runId, error: '' }
          executing.set(answer.runId, { workspace, entry: entry.id, item: candidate.item })
        } catch (error) {
          const said = String(error?.message || error)
          /* a turn that started meanwhile is a wait, not a failure */
          if (/is already running/i.test(said)) return
          line.executor = { ...line.executor, state: 'failed', error: said.slice(0, 300) }
        }
        saveEntry(workspace, entry)
        changed(workspace, { id: entry.automation, outcome: 'dispatched', runId: entry.runId })
      })
    }
  }

  /** The executor step of one entry, for the lines that are filed. */
  async function execute(workspace, entry, record, { explicitExisting = true } = {}) {
    const settings = record.dispatch.executor
    if (settings.type === 'entity') {
      for (const id of entry.order) {
        const line = entry.items[id]
        if (!line?.key || line.error) continue
        const state = line.executor?.state
        if (state === 'queued' || state === 'running' || state === 'ok') continue
        if (line.match === 'existing') {
          if (!explicitExisting) {
            if (!line.executor) {
              line.executor = { type: 'entity', entity: settings.entity, state: 'reused', runId: '', error: '', detail: 'existing issue — not started' }
            }
            continue
          }
          const active = await activeDownstream(workspace, line.key, { links: line.links || [], record })
          if (active) {
            line.executor = {
              type: 'entity',
              entity: settings.entity,
              state: 'reused',
              runId: '',
              error: '',
              detail: `already active — ${active}`,
            }
            continue
          }
        }
        line.executor = { type: 'entity', entity: settings.entity, state: 'queued', runId: '', error: '' }
      }
      saveEntry(workspace, entry)
      /* started after the dispatch lets go of this entry's lock (`dispatch`) */
      queues.add(workspace)
      return
    }
    if (settings.type === 'orca') {
      if (entry.executor?.job) return
      if (!entry.parent?.key) return
      const hasFresh = entry.order.some((id) => {
        const line = entry.items[id]
        return Boolean(line?.key && !line.error && line.match !== 'existing')
      })
      if (!hasFresh) return
      /* the revise half is a switch on the board, and this is the moment it has to be
         on: these pull requests come back as `orca:changes-requested`, and a paused
         loop sits on them for hours. Read first, resume only when it is off. */
      const loop = await server.ensureLoop({ server: settings.server })
      entry.executor = { type: 'orca', server: settings.server, repo: settings.repo, job: '', state: 'spawning', error: '', loop }
      try {
        const job = await server.spawn({ server: settings.server, parent: entry.parent.key, repo: settings.repo })
        entry.executor = { ...entry.executor, job: job || 'spawned', state: 'spawned' }
      } catch (error) {
        entry.executor = { ...entry.executor, state: 'failed', error: String(error?.message || error).slice(0, 300) }
      }
      saveEntry(workspace, entry)
    }
  }

  /* ── planning against existing tracker issues ───────────────────── */

  function clientFor(workspace) {
    return createClient({ ...tracker(workspace), fetch: send })
  }

  async function repoFor(workspace, record, found, settings) {
    if (found?.repo) return normalizeRepo(found.repo)
    if (settings?.kind !== 'code') return ''
    try {
      const detected = await detector.detect({ workspace, record, items: found })
      if (detected?.repo) return normalizeRepo(detected.repo)
    } catch {
      /* detection is a suggestion; the configured repository is the fallback */
    }
    return normalizeRepo(settings?.executor?.repo || '')
  }

  function candidateOf(facts, why = '') {
    return {
      key: facts.key,
      summary: facts.summary,
      state: facts.state || (facts.resolved ? 'Resolved' : 'Open'),
      resolved: Boolean(facts.resolved),
      matchWhy: why,
    }
  }

  function applyPlanToLine(line, plan, settings, repo) {
    line.repo = settings.kind === 'code' ? normalizeRepo(repo) : ''
    line.matchWhy = plan.matchWhy || ''
    line.links = Array.isArray(plan.links) ? [...plan.links] : []
    if (plan.action === 'existing') {
      line.key = plan.key
      line.existingKey = plan.key
      line.match = 'existing'
      if (plan.cached) line.already = plan.key
      line.error = ''
    } else if (plan.action === 'needs-choice') {
      line.key = ''
      line.existingKey = ''
      line.match = 'needs-match'
      line.error = plan.error || 'Needs a match choice — pick an existing issue or choose Create new.'
    } else if (plan.action === 'error') {
      line.key = ''
      line.existingKey = ''
      line.match = 'error'
      line.error = plan.error || 'YouTrack lookup failed.'
    } else {
      line.key = ''
      line.existingKey = ''
      line.match = 'new'
      line.error = ''
    }
  }

  async function priorParentFor(workspace, keys, project, excludeId, client) {
    const wanted = new Set((keys || []).filter(Boolean).map((key) => String(key).toUpperCase()))
    if (!wanted.size) return null
    const found = new Map()
    for (const entry of readFile(workspace).dispatches) {
      if (entry.id === excludeId) continue
      const parentKey = String(entry.parent?.key || '').toUpperCase()
      if (!ISSUE_KEY.test(parentKey) || parentKey.split('-')[0] !== project) continue
      for (const line of Object.values(entry.items || {})) {
        const lineKey = String(line?.key || line?.already || '').toUpperCase()
        if (wanted.has(lineKey)) found.set(parentKey, entry.parent?.title || '')
      }
    }
    if (found.size !== 1) return null
    const [[key, title]] = [...found.entries()]
    try {
      const parent = await client.readIssue(key)
      if (parent.project !== project || parent.resolved) return null
      return { key, title: title || parent.summary || `Parent ${key}` }
    } catch {
      return null
    }
  }

  function activeLocal(workspace, key) {
    let data
    try {
      data = readFile(workspace)
    } catch {
      return false
    }
    const wanted = String(key || '').toUpperCase()
    for (const entry of data.dispatches) {
      for (const line of Object.values(entry.items || {})) {
        if (String(line?.key || '').toUpperCase() === wanted && ['queued', 'running'].includes(line?.executor?.state)) {
          return 'local execution'
        }
      }
      if (entry.executor?.type === 'orca' && ['spawning', 'spawned'].includes(entry.executor?.state)) {
        if (String(entry.parent?.key || '').toUpperCase() === wanted) return 'local server job'
        const cluster = (entry.executor.clusters || []).find((row) =>
          (row.issues || []).map((item) => String(item).toUpperCase()).includes(wanted),
        )
        if (cluster && !RESOLVED_CLUSTER.test(String(cluster.status || ''))) return 'local server cluster'
      }
    }
    return ''
  }

  async function activeDownstream(workspace, key, { links = [], record } = {}) {
    const local = activeLocal(workspace, key)
    if (local) return local
    const executor = record?.dispatch?.executor
    if (executor?.type !== 'orca' || !executor.server) return ''
    try {
      const read = await server.state({ server: executor.server })
      const activeParents = new Set((read.running || []).map((row) => String(row.parent || '').toUpperCase()).filter(Boolean))
      const linked = new Set([String(key || '').toUpperCase(), ...(links || []).map((item) => String(item).toUpperCase())])
      if ([...linked].some((item) => activeParents.has(item))) return 'server board cluster'
    } catch {
      /* fail closed: an unreadable board state cannot prove the issue is idle */
      return 'server board state could not be read'
    }
    return ''
  }

  async function reuseKeyPlan({ client, project, key, why }) {
    const wanted = String(key || '').trim().toUpperCase()
    if (!ISSUE_KEY.test(wanted)) {
      return { action: 'error', state: 'error', key: '', matchWhy: '', error: `“${key || '(empty)'}” is not a YouTrack issue key.`, candidates: [] }
    }
    try {
      const issue = await client.readIssue(wanted)
      if (issue.project !== project) {
        return {
          action: 'error',
          state: 'error',
          key: '',
          matchWhy: '',
          error: `${wanted} belongs to ${issue.project || 'another project'}, not ${project}.`,
          candidates: [],
        }
      }
      const facts = issueFactsOf(issue)
      return {
        action: 'existing',
        state: 'existing',
        key: facts.key,
        matchWhy: why,
        links: facts.links,
        resolved: facts.resolved,
        error: '',
        candidates: [candidateOf(facts, why)],
      }
    } catch (error) {
      return { action: 'error', state: 'error', key: '', matchWhy: '', error: String(error?.message || error), candidates: [] }
    }
  }

  async function planItem({ client, project, settings, repo, item, cachedKey = '', choice = null, includeResolved = false } = {}) {
    const explicit = String(item.issueKey || '').trim().toUpperCase()
    if (explicit) return reuseKeyPlan({ client, project, key: explicit, why: 'issue key named in the report' })
    if (choice) {
      const chosen = typeof choice === 'string' ? (choice === 'create' ? { action: 'create' } : { action: 'reuse', key: choice }) : choice
      if (chosen.action === 'create') {
        return { action: 'create', state: 'new', key: '', matchWhy: 'chosen in the Dispatch dialog', error: '', candidates: [] }
      }
      if (chosen.action === 'reuse') {
        return reuseKeyPlan({ client, project, key: chosen.key, why: 'chosen in the Dispatch dialog' })
      }
    }
    const rule = settings.existing || 'reuse'
    if (rule === 'create') {
      return { action: 'create', state: 'new', key: '', matchWhy: 'existing issues rule: always create', error: '', candidates: [] }
    }
    if (cachedKey && ISSUE_KEY.test(cachedKey)) {
      try {
        const issue = await client.readIssue(cachedKey)
        if (issue.project === project && !issue.resolved) {
          const facts = issueFactsOf(issue)
          const why = 'earlier dispatch receipt'
          return {
            action: 'existing',
            state: 'existing',
            key: facts.key,
            matchWhy: why,
            links: facts.links,
            resolved: false,
            cached: true,
            error: '',
            candidates: [candidateOf(facts, why)],
          }
        }
      } catch (error) {
        if (error?.code !== 'youtrack-missing-issue') {
          return { action: 'error', state: 'error', key: '', matchWhy: '', error: String(error?.message || error), candidates: [] }
        }
      }
    }
    if (settings.kind === 'code' && !repo) {
      return { action: 'create', state: 'new', key: '', matchWhy: 'no repository identity to match — creating new', error: '', candidates: [] }
    }
    let rows
    try {
      rows = await client.searchIssues({ project, query: searchQueryOf(item, settings.kind, repo), includeResolved })
    } catch (error) {
      return { action: 'error', state: 'error', key: '', matchWhy: '', error: String(error?.message || error), candidates: [] }
    }
    const byKey = new Map()
    for (const row of Array.isArray(rows) ? rows : []) {
      const facts = issueFactsOf(row)
      if (!facts.key || byKey.has(facts.key)) continue
      if (matchesItem(facts, item, settings.kind, repo)) byKey.set(facts.key, facts)
    }
    const matches = [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key))
    const open = matches.filter((facts) => !facts.resolved)
    const resolved = matches.filter((facts) => facts.resolved)
    const why = matchWhyOf(item, settings.kind, repo)
    const candidates = matches.map((facts) => candidateOf(facts, why))
    if (rule === 'ask' && open.length) {
      return {
        action: 'needs-choice',
        state: 'needs-choice',
        key: '',
        matchWhy: '',
        error: 'An open issue matches — pick one or choose Create new.',
        candidates,
      }
    }
    if (open.length === 1) {
      const facts = open[0]
      return { action: 'existing', state: 'existing', key: facts.key, matchWhy: why, links: facts.links, resolved: false, error: '', candidates }
    }
    if (open.length > 1) {
      return {
        action: 'needs-choice',
        state: 'needs-choice',
        key: '',
        matchWhy: '',
        error: `Needs a match choice — ${open.map((facts) => facts.key).join(', ')} match.`,
        candidates,
      }
    }
    return {
      action: 'create',
      state: 'new',
      key: '',
      matchWhy: resolved.length ? `resolved match not reused: ${resolved.map((facts) => facts.key).join(', ')}` : '',
      error: '',
      candidates,
    }
  }

  async function planRun({ workspace, record, run, found, itemIds, choices = {}, includeResolved = false, client = null } = {}) {
    const settings = record.dispatch
    const repo = await repoFor(workspace, record, found, settings)
    const ids = new Set((Array.isArray(itemIds) ? itemIds : found.items.map((item) => item.id)).map(String))
    let api = client
    if (!api) {
      try {
        api = clientFor(workspace)
      } catch (error) {
        return { repo, plans: new Map(), client: null, error: String(error?.message || error) }
      }
    }
    const cache = filedBefore(workspace, record, run.runId, { kind: settings.kind, repo })
    const plans = new Map()
    for (const item of found.items) {
      if (!ids.has(item.id)) continue
      const cachedKey =
        cache.get(fingerprintOf(item, settings.kind, repo)) || cache.get(legacyFingerprintOf(item, settings.kind)) || ''
      const plan = await planItem({
        client: api,
        project: settings.tracker.project,
        settings,
        repo,
        item,
        cachedKey,
        choice: choices ? choices[item.id] : null,
        includeResolved,
      })
      plans.set(item.id, plan)
    }
    return { repo, plans, client: api, error: '' }
  }

  /* ── the write ───────────────────────────────────────────────────── */

  function settleAuto(entry) {
    if (!entry?.auto || !['failed', 'needs-match'].includes(entry.auto.state)) return
    const ids = entry.order?.length ? entry.order : Object.keys(entry.items || {})
    const lines = ids.map((id) => entry.items?.[id]).filter(Boolean)
    if (!lines.length) return
    const ok = (line) => {
      if (line.match === 'existing') return Boolean(line.key && !line.error)
      if (line.match === 'created') return Boolean(line.key && !line.error && (line.linked || !entry.parent?.key))
      return false
    }
    if (lines.every(ok)) {
      const existing = lines.filter((line) => line.match === 'existing').length
      entry.auto = {
        ...entry.auto,
        state: 'done',
        error: '',
        filed: lines.filter((line) => line.match === 'created').length,
        existing,
        already: existing,
        needsMatch: 0,
        failed: 0,
      }
    }
  }

  async function runDispatch({ workspace, automation, runId, itemIds, through, auto = null, choices = {} } = {}, internal = {}) {
    const record = recordOf(workspace, automation)
    const gaps = automations.dispatchGaps(record.dispatch)
    if (gaps.length) throw refusal(`Dispatch is not set up yet — ${gaps.join(', ')} in Properties.`, 'invalid')
    const run = runOf(workspace, record, runId)
    const found = await itemsOfRun({ workspace, run })
    if (found.state === 'unreadable') throw refusal(`The report's items block is unreadable (line ${found.line}: ${found.why}).`, 'invalid')
    if (found.state !== 'items') throw refusal('This run wrote no work items to dispatch.', 'invalid')
    const byId = new Map(found.items.map((item) => [item.id, item]))
    const wanted = [...new Set((Array.isArray(itemIds) ? itemIds : []).map(String))].filter((id) => byId.has(id))
    if (!wanted.length) throw refusal('Pick at least one item from this report.', 'invalid')
    const settings = record.dispatch

    const view = await withLock(`${record.id}:${run.runId}`, async () => {
      const id = `${record.id}:${run.runId}`
      let entry = readFile(workspace).dispatches.find((row) => row.id === id)
      if (!entry) {
        entry = {
          id,
          automation: record.id,
          runId: run.runId,
          artifact: found.artifact || '',
          createdAt: new Date().toISOString(),
          updatedAt: '',
          kind: settings.kind,
          project: settings.tracker.project,
          parent: { key: '', title: '', error: '', skipped: false, reused: false },
          order: [],
          items: {},
          executor: null,
          auto: null,
        }
      }
      if (auto) entry.auto = { ...auto }

      let client = internal.client || null
      if (!client) {
        try {
          client = clientFor(workspace)
        } catch (error) {
          entry.parent.error = String(error?.message || error)
          saveEntry(workspace, entry)
          return viewOf(entry)
        }
      }
      const repo = internal.repo !== undefined ? internal.repo : await repoFor(workspace, record, found, settings)
      const cache = internal.plans ? null : filedBefore(workspace, record, run.runId, { kind: settings.kind, repo })

      for (const itemId of wanted) {
        if (!entry.order.includes(itemId)) entry.order.push(itemId)
        const item = byId.get(itemId)
        const line = entry.items[itemId] || {}
        entry.items[itemId] = {
          id: item.id,
          title: item.title,
          priority: item.priority,
          kind: item.kind,
          location: item.location,
          description: item.description,
          acceptance: item.acceptance,
          issueKey: item.issueKey || line.issueKey || '',
          fingerprint: fingerprintOf(item, settings.kind, repo),
          repo: settings.kind === 'code' ? repo : '',
          key: line.key || '',
          existingKey: line.existingKey || '',
          match: line.match || '',
          matchWhy: line.matchWhy || '',
          links: Array.isArray(line.links) ? line.links : [],
          linked: line.linked === true,
          linkSkipped: line.linkSkipped || '',
          priorityNote: line.priorityNote || '',
          priorityTried: line.priorityTried === true,
          already: line.already || '',
          error: '',
          state: line.state || '',
          resolved: line.resolved === true,
          executor: line.executor || null,
        }
        const current = entry.items[itemId]
        if (current.already && !current.key) {
          current.key = current.already
          current.match = current.match || 'existing'
          current.existingKey = current.existingKey || current.already
        }
      }

      for (const itemId of wanted) {
        const line = entry.items[itemId]
        if (line.key || line.already) continue
        const item = byId.get(itemId)
        let plan = internal.plans?.get(itemId)
        if (!plan) {
          const cachedKey = cache
            ? cache.get(fingerprintOf(item, settings.kind, repo)) || cache.get(legacyFingerprintOf(item, settings.kind)) || ''
            : ''
          plan = await planItem({
            client,
            project: settings.tracker.project,
            settings,
            repo,
            item,
            cachedKey,
            choice: choices ? choices[itemId] : null,
            includeResolved: false,
          })
        }
        applyPlanToLine(line, plan, settings, repo)
      }

      const pendingCreate = wanted.filter((itemId) => {
        const line = entry.items[itemId]
        return line?.match === 'new' && !line.key && !line.error
      })
      const reused = wanted.filter((itemId) => {
        const line = entry.items[itemId]
        return line?.key && line.match === 'existing' && !line.error
      })
      const needsParent = pendingCreate.length > 0
      if (needsParent && !entry.parent.key) {
        const prior = await priorParentFor(
          workspace,
          reused.map((itemId) => entry.items[itemId].key),
          settings.tracker.project,
          entry.id,
          client,
        )
        if (prior) {
          entry.parent = { ...entry.parent, key: prior.key, title: prior.title || `Parent ${prior.key}`, error: '', skipped: false, reused: true, why: '' }
        } else {
          const date = String(run.startedAt || entry.createdAt).slice(0, 10)
          entry.parent.title = `${record.name} — ${date}`
          try {
            entry.parent.key = await client.createIssue({
              project: settings.tracker.project,
              summary: entry.parent.title,
              description: [
                `Work items from the automation “${record.name}”, run ${run.runId}${found.artifact ? ` (report \`${found.artifact}\`)` : ''}.`,
                '',
                'Each item is an issue that relates to this one. Filed by Entity.',
              ].join('\n'),
            })
            entry.parent.error = ''
            entry.parent.skipped = false
            entry.parent.reused = false
            entry.parent.why = ''
          } catch (error) {
            entry.parent.error = String(error?.message || error)
          }
        }
        saveEntry(workspace, entry)
      } else if (!needsParent && !entry.parent.key) {
        const everyExisting = wanted.every((itemId) => {
          const line = entry.items[itemId]
          return Boolean(line?.key && line.match === 'existing' && !line.error) || Boolean(line?.already)
        })
        entry.parent = {
          ...entry.parent,
          key: '',
          title: '',
          error: '',
          skipped: true,
          reused: false,
          why: everyExisting ? 'Every picked item already exists — no parent filed.' : 'No issue will be created.',
        }
        saveEntry(workspace, entry)
      }
      if (needsParent && !entry.parent.key) return viewOf(entry)

      for (const itemId of wanted) {
        const line = entry.items[itemId]
        if (!line) continue
        if (line.match === 'needs-match' || line.match === 'error') {
          saveEntry(workspace, entry)
          continue
        }
        if (!line.key) {
          if (line.match !== 'new') continue
          try {
            line.key = await client.createIssue({
              project: settings.tracker.project,
              summary: line.title,
              description: itemSpec(line, entry, record, { kind: settings.kind, repo }),
            })
            line.match = 'created'
            line.matchWhy = 'no open issue matched — created new'
            line.existingKey = ''
            line.error = ''
          } catch (error) {
            line.error = String(error?.message || error)
            saveEntry(workspace, entry)
            continue
          }
          saveEntry(workspace, entry)
        }
        if (entry.parent.key && !line.linked) {
          if (line.match === 'existing') {
            const active = await activeDownstream(workspace, line.key, { links: line.links || [], record })
            if (active) {
              line.linkSkipped = `active downstream execution (${active})`
              line.error = ''
              saveEntry(workspace, entry)
              continue
            }
            if ((line.links || []).map((key) => String(key).toUpperCase()).includes(entry.parent.key)) {
              line.linked = true
              line.linkSkipped = ''
              line.error = ''
              saveEntry(workspace, entry)
              continue
            }
          }
          try {
            await client.relate(line.key, entry.parent.key)
            line.linked = true
            line.linkSkipped = ''
            line.error = ''
          } catch (error) {
            line.error = `${line.match === 'existing' ? 'reused' : 'filed'} ${line.key}, but the link to ${entry.parent.key} failed — ${String(error?.message || error)}`
            saveEntry(workspace, entry)
            continue
          }
          saveEntry(workspace, entry)
        }
        if (line.match === 'created' && line.linked && !line.priorityTried) {
          const set = await client.prioritise(line.key, line.priority)
          line.priorityNote = set ? '' : 'priority not set'
          line.priorityTried = true
          saveEntry(workspace, entry)
        }
      }

      const go = through === undefined ? true : through === true
      if (go && settings.executor.type !== 'none') {
        await execute(workspace, entry, record, { explicitExisting: !auto })
        entry = readFile(workspace).dispatches.find((row) => row.id === id) || entry
      }
      settleAuto(entry)
      saveEntry(workspace, entry)
      return viewOf(entry)
    })
    if (!queues.has(workspace)) return view
    await drain(workspace)
    return viewOf(readFile(workspace).dispatches.find((row) => row.id === view.id)) || view
  }

  /**
   * `automations.dispatch { workspace, automation, runId, itemIds, through?, choices? }`
   * → the receipt: the run's entry, with one line per item. Idempotent: a line
   * already written is skipped, a failed line is retried, and nothing is written
   * twice. Open YouTrack issues are reused instead of duplicated; ambiguous
   * matches wait for a choice in `choices` (`'create'` or an issue key).
   */
  const dispatch = (args) => runDispatch(args)

  /**
   * `automations.dispatchPreview { workspace, automation, runId }` — the per-item
   * match state before the click: `existing` with a key, `new`, `needs-choice`, or
   * `error`. Read-only: it searches YouTrack but writes nothing.
   */
  async function preview({ workspace, automation, runId, itemIds } = {}) {
    const record = recordOf(workspace, automation)
    const gaps = automations.dispatchGaps(record.dispatch)
    if (gaps.length) throw refusal(`Dispatch is not set up yet — ${gaps.join(', ')} in Properties.`, 'invalid')
    const run = runOf(workspace, record, runId)
    const found = await itemsOfRun({ workspace, run })
    if (found.state === 'unreadable') throw refusal(`The report's items block is unreadable (line ${found.line}: ${found.why}).`, 'invalid')
    if (found.state !== 'items') throw refusal('This run wrote no work items to dispatch.', 'invalid')
    const settings = record.dispatch
    const byId = new Map(found.items.map((item) => [item.id, item]))
    const wanted = (Array.isArray(itemIds) ? [...new Set(itemIds.map(String))] : found.items.map((item) => item.id)).filter((id) => byId.has(id))
    if (!wanted.length) return { rule: settings.existing || 'reuse', repo: '', items: [], error: '' }
    let client
    try {
      client = clientFor(workspace)
    } catch (error) {
      const message = String(error?.message || error)
      return {
        rule: settings.existing || 'reuse',
        repo: '',
        error: message,
        items: wanted.map((id) => ({ id, state: 'error', action: 'error', key: '', matchWhy: '', error: message, candidates: [] })),
      }
    }
    const repo = await repoFor(workspace, record, found, settings)
    const cache = filedBefore(workspace, record, run.runId, { kind: settings.kind, repo })
    const entry = readFile(workspace).dispatches.find((row) => row.id === `${record.id}:${run.runId}`)
    const plans = new Map()
    for (const itemId of wanted) {
      const item = byId.get(itemId)
      const line = entry?.items?.[itemId]
      const recordedKey = line ? line.key || line.already : ''
      if (recordedKey && line.match !== 'needs-match' && line.match !== 'error') {
        const candidate = {
          key: recordedKey,
          summary: line.title || item.title,
          state: line.state || (line.resolved ? 'Resolved' : 'Open'),
          resolved: line.resolved === true,
          matchWhy: line.matchWhy || 'already recorded on this run',
        }
        plans.set(itemId, {
          action: 'existing',
          state: 'existing',
          key: recordedKey,
          matchWhy: line.matchWhy || (line.match === 'created' ? 'created on this run' : 'already recorded on this run'),
          error: '',
          candidates: [candidate],
        })
        continue
      }
      const cachedKey =
        cache.get(fingerprintOf(item, settings.kind, repo)) || cache.get(legacyFingerprintOf(item, settings.kind)) || ''
      const plan = await planItem({
        client,
        project: settings.tracker.project,
        settings,
        repo,
        item,
        cachedKey,
        choice: null,
        includeResolved: true,
      })
      plans.set(itemId, plan)
    }
    return {
      rule: settings.existing || 'reuse',
      repo,
      error: '',
      items: wanted.map((id) => {
        const plan = plans.get(id) || { action: 'error', state: 'error', error: 'No match could be read.', candidates: [] }
        return {
          id,
          state: plan.state || (plan.action === 'create' ? 'new' : plan.action),
          action: plan.action,
          key: plan.key || '',
          matchWhy: plan.matchWhy || '',
          error: plan.error || '',
          candidates: Array.isArray(plan.candidates) ? plan.candidates : [],
        }
      }),
    }
  }

  /* ── auto dispatch ───────────────────────────────────────────────── */

  /** Fingerprints this automation already filed and nobody resolved, → the key. */
  function filedBefore(workspace, record, runId, { kind = 'code', repo = '' } = {}) {
    const out = new Map()
    for (const entry of readFile(workspace).dispatches) {
      if (entry.automation !== record.id || entry.runId === runId) continue
      for (const line of Object.values(entry.items || {})) {
        const key = String(line?.key || line?.already || '').toUpperCase()
        if (!key || line?.resolved) continue
        const lineItem = { title: line.title || '', location: line.location || '', kind: line.kind || '' }
        const lineRepo = normalizeRepo(line.repo || '')
        const wantRepo = normalizeRepo(repo)
        if (kind === 'code' && lineRepo && wantRepo && lineRepo !== wantRepo) continue
        out.set(fingerprintOf(lineItem, kind, repo), key)
        if (kind !== 'code' || !lineRepo || !wantRepo || lineRepo === wantRepo) {
          out.set(legacyFingerprintOf(lineItem, kind), key)
        }
        if (line.fingerprint) out.set(line.fingerprint, key)
      }
    }
    return out
  }

  async function autoDispatch(workspace, runId) {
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
    const settings = record.dispatch
    if (record.output !== 'items' || !settings?.auto?.enabled || automations.dispatchGaps(settings).length) return null
    const id = `${record.id}:${run.runId}`
    if (readFile(workspace).dispatches.some((row) => row.id === id && row.auto)) return null

    /* an unreadable block never dispatches on its own; the row already says why */
    const found = await itemsOfRun({ workspace, run })
    if (found.state !== 'items') return null
    const picked = found.items.filter((item) => settings.pick.includes(item.priority))
    if (!picked.length) return null

    const stub = () => ({
      id,
      automation: record.id,
      runId: run.runId,
      artifact: found.artifact || '',
      createdAt: new Date().toISOString(),
      updatedAt: '',
      kind: settings.kind,
      project: settings.tracker.project,
      parent: { key: '', title: '', error: '', skipped: false, reused: false },
      order: [],
      items: {},
      executor: null,
      auto: null,
    })

    let planned
    try {
      planned = await planRun({
        workspace,
        record,
        run,
        found,
        itemIds: picked.map((item) => item.id),
        includeResolved: false,
      })
    } catch (error) {
      const entry = stub()
      entry.auto = { at: new Date().toISOString(), picked: picked.map((item) => item.id), through: settings.auto.through, state: 'failed', filed: 0, error: String(error?.message || error).slice(0, 300) }
      saveEntry(workspace, entry)
      changed(workspace, { id: record.id, outcome: 'dispatched', runId: run.runId })
      return entry
    }
    if (planned.error) {
      const entry = stub()
      entry.auto = { at: new Date().toISOString(), picked: picked.map((item) => item.id), through: settings.auto.through, state: 'failed', filed: 0, error: planned.error.slice(0, 300) }
      saveEntry(workspace, entry)
      changed(workspace, { id: record.id, outcome: 'dispatched', runId: run.runId })
      return entry
    }

    const planOf = (itemId) => planned.plans.get(itemId) || { action: 'error', state: 'error', error: 'No match could be read.' }
    const isExisting = (item) => planOf(item.id).action === 'existing'
    const isNeeds = (item) => planOf(item.id).action === 'needs-choice'
    const fresh = picked.filter((item) => planOf(item.id).action === 'create')
    const base = {
      at: new Date().toISOString(),
      picked: picked.filter((item) => !isExisting(item) && !isNeeds(item)).map((item) => item.id),
      already: picked.filter(isExisting).length,
      existing: picked.filter(isExisting).length,
      needsMatch: picked.filter(isNeeds).length,
      through: settings.auto.through,
    }

    /* a cap, then a person — reused existing issues do not consume the cap */
    if (fresh.length > settings.auto.cap) {
      const entry = stub()
      entry.auto = { ...base, state: 'over-cap', count: fresh.length, cap: settings.auto.cap, filed: 0 }
      saveEntry(workspace, entry)
      changed(workspace, { id: record.id, outcome: 'dispatched', runId: run.runId })
      return entry
    }

    try {
      await runDispatch(
        {
          workspace,
          automation: record.id,
          runId: run.runId,
          itemIds: picked.map((item) => item.id),
          through: settings.auto.through,
          auto: { ...base, state: 'running', filed: 0 },
        },
        { plans: planned.plans, repo: planned.repo, client: planned.client },
      )
    } catch (error) {
      const entry = readFile(workspace).dispatches.find((row) => row.id === id) || stub()
      entry.auto = { ...base, state: 'failed', filed: 0, error: String(error?.message || error).slice(0, 300) }
      saveEntry(workspace, entry)
      changed(workspace, { id: record.id, outcome: 'dispatched', runId: run.runId })
      return viewOf(entry)
    }

    const stored = readFile(workspace).dispatches.find((row) => row.id === id) || stub()
    const lines = picked.map((item) => stored.items?.[item.id]).filter(Boolean)
    const createdOk = lines.filter((line) => line.match === 'created' && line.key && !line.error && (line.linked || !stored.parent?.key)).length
    const existingOk = lines.filter((line) => line.match === 'existing' && line.key && !line.error).length
    const needsMatch = lines.filter((line) => line.match === 'needs-match').length
    const plannedCreate = picked.filter((item) => planOf(item.id).action === 'create')
    const freshFailed = plannedCreate.filter((item) => {
      const line = stored.items?.[item.id]
      return !(line && line.match === 'created' && line.key && !line.error && (line.linked || !stored.parent?.key))
    }).length
    const lookupErrors = lines.filter((line) => line.match === 'error').length
    const existingFailed = lines.filter((line) => line.match === 'existing' && line.error).length
    const failed = freshFailed + lookupErrors + existingFailed
    const firstError = stored.parent?.error || lines.find((line) => line.error)?.error || ''
    let state = 'done'
    if (failed) state = 'failed'
    else if (needsMatch) state = 'needs-match'
    stored.auto = {
      ...base,
      state,
      filed: createdOk,
      existing: existingOk,
      already: existingOk,
      needsMatch,
      failed,
      error: failed
        ? String(firstError || 'some lines were not written').slice(0, 300)
        : needsMatch
          ? String(lines.find((line) => line.match === 'needs-match')?.error || 'Needs a match choice.').slice(0, 300)
          : '',
    }
    saveEntry(workspace, stored)
    changed(workspace, { id: record.id, outcome: 'dispatched', runId: run.runId })
    log(
      `automation ${workspace}/${record.id}: auto-dispatched ${createdOk}${existingOk ? ` · ${existingOk} existing` : ''}${needsMatch ? ` · ${needsMatch} needs a match choice` : ''}${failed ? ` · ${failed} failed` : ''}`,
    )
    return viewOf(stored)
  }

  /* ── reading back ────────────────────────────────────────────────── */

  /** An executor run whose exit this process never heard (a restart) is read from its log. */
  function settleFromLogs(workspace, entry) {
    let moved = false
    for (const line of Object.values(entry.items || {})) {
      const exec = line?.executor
      if (exec?.state !== 'running' || !exec.runId || executing.has(exec.runId)) continue
      if (runner.snapshot({ workspace, runId: exec.runId })) continue
      try {
        const run = runner.read({ workspace, runId: exec.runId })
        if (run.status === 'running') continue
        line.executor = { ...exec, state: run.status === 'ok' ? 'ok' : 'failed' }
        moved = true
      } catch {
        line.executor = { ...exec, state: 'failed', error: 'its run log is gone' }
        moved = true
      }
    }
    return moved
  }

  /**
   * `automations.dispatches { workspace, automation, refresh? }` — the Dispatches
   * panel, read-only. `refresh` reads each issue's State back from YouTrack (one
   * GET); without it the panel draws the file, so opening a page costs nothing.
   */
  async function dispatches({ workspace, automation, refresh = false } = {}) {
    const record = recordOf(workspace, automation)
    const entries = readFile(workspace).dispatches.filter((row) => row.automation === record.id)
    for (const entry of entries) if (settleFromLogs(workspace, entry)) saveEntry(workspace, entry)
    let error = ''
    if (refresh) {
      const keys = entries.flatMap((entry) => [entry.parent?.key, ...Object.values(entry.items || {}).map((line) => line?.key)]).filter(Boolean)
      try {
        const client = createClient({ ...tracker(workspace), fetch: send })
        const states = await client.readStates(keys)
        for (const entry of entries) {
          for (const line of Object.values(entry.items || {})) {
            const read = line?.key ? states[line.key] : null
            if (!read) continue
            line.state = read.state
            line.resolved = read.resolved
          }
          saveEntry(workspace, entry)
        }
      } catch (problem) {
        error = String(problem?.message || problem)
      }
      await readBoard(workspace, entries)
    }
    /* the file is the queue: a restart left `queued` lines, and reading them starts the next */
    if (entries.some((entry) => Object.values(entry.items || {}).some((line) => line?.executor?.state === 'queued'))) {
      void drain(workspace)
    }
    entries.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    /* the tracker's origin rides along: a YouTrack key in the panel is a link the
       main process builds from the same definition the write used, never a host the
       window guessed */
    let base = ''
    try {
      base = String(tracker(workspace).base || '')
    } catch {
      base = ''
    }
    return {
      dispatches: entries.map(viewOf),
      error,
      readAt: refresh && !error ? new Date().toISOString() : '',
      tracker: { base },
    }
  }

  /**
   * The board's own view of each dispatch: the job (clusters, PRs) and the dialog
   * a cluster is stopped on. A job says "running" whether its agent is working or
   * waiting on a permission, and only `GET /api/state` tells the two apart.
   *
   * A permission confined to `/tmp` is answered here, automatically — "Allow always",
   * so a suite that makes a temp directory per spec does not stop the agent every
   * time. Every other prompt is left as a person's: the panel draws its options and
   * nothing is sent until someone clicks.
   */
  async function readBoard(workspace, entries, { answer = true } = {}) {
    /* the server's job: which cluster took each issue, and the PR it opened */
    for (const entry of entries) {
      const exec = entry.executor
      if (exec?.type !== 'orca' || !/^\d+$/.test(String(exec.job || ''))) continue
      try {
        const view = await server.job({ server: exec.server, id: exec.job })
        entry.executor = { ...exec, jobStatus: view.status, clusters: view.clusters, readError: '', readAt: new Date().toISOString() }
      } catch (problem) {
        entry.executor = { ...exec, readError: String(problem?.message || problem).slice(0, 300) }
      }
      saveEntry(workspace, entry)
    }
    const aliases = new Set(entries.map((entry) => (entry.executor?.type === 'orca' ? entry.executor.server : '')).filter(Boolean))
    for (const alias of aliases) {
      let read = null
      try {
        read = await server.state({ server: alias })
      } catch (problem) {
        for (const row of entries) {
          if (row.executor?.server !== alias) continue
          row.executor = { ...row.executor, waitingError: String(problem?.message || problem).slice(0, 300) }
          saveEntry(workspace, row)
        }
        continue
      }
      for (const entry of entries) {
        const exec = entry.executor
        if (exec?.type !== 'orca' || exec.server !== alias) continue
        const row = exec.job ? read.running.find((job) => job.job === String(exec.job)) : null
        /* A cluster that has already opened a PR is no longer in inProgress;
           its terminal's prompt arrives on state.prs, matched by repo + PR. */
        const prNumbers = new Set((exec.clusters || []).map((cluster) => Number(cluster?.pr)).filter((number) => number > 0))
        const repo = String(exec.repo || '').toLowerCase()
        const prRow = !row && prNumbers.size
          ? (Array.isArray(read.prs) ? read.prs : []).find((pr) =>
              Number(pr?.number) > 0 && prNumbers.has(Number(pr.number))
              && (!repo || !pr.repo || String(pr.repo).toLowerCase() === repo))
          : null
        const waiting = row?.waiting || prRow?.waiting || null
        /* a note from an earlier auto answer would read as if it were this prompt's */
        entry.executor = { ...exec, waiting, waitingError: '', autoAnswered: waiting ? undefined : exec.autoAnswered, readAt: new Date().toISOString() }
        saveEntry(workspace, entry)
        if (!answer || !waiting) continue
        const option = safeOption(waiting)
        if (!option) continue
        try {
          await server.answer({ server: alias, terminal: waiting.terminal, option, options: waiting.options })
          entry.executor = {
            ...entry.executor,
            waiting: null,
            autoAnswered: { at: new Date().toISOString(), option, detail: waiting.detail || waiting.title, paths: waiting.patterns },
          }
          saveEntry(workspace, entry)
          log(`dispatch ${entry.id}: answered "${option}" automatically for ${waiting.detail || waiting.title}`)
        } catch (problem) {
          entry.executor = { ...entry.executor, waitingError: String(problem?.message || problem).slice(0, 300) }
          saveEntry(workspace, entry)
        }
      }
    }
  }

  /**
   * The clock's pass over this workspace's dispatches: the board read, and the
   * `/tmp` permissions answered, without waiting for a person to press Refresh.
   * Never throws — a workspace with no server dispatch costs one file read.
   */
  async function sweepBoard({ workspace } = {}) {
    if (!workspace) return { read: 0, answered: 0 }
    const entries = readFile(workspace).dispatches.filter((row) => row.executor?.type === 'orca' && /^\d+$/.test(String(row.executor.job || '')))
    if (!entries.length) return { read: 0, answered: 0 }
    await readBoard(workspace, entries)
    const fresh = readFile(workspace).dispatches
    const answered = entries.filter((row) => fresh.find((other) => other.id === row.id)?.executor?.autoAnswered).length
    if (answered) changed(workspace, { outcome: 'board', answered })
    return { read: entries.length, answered }
  }


  /**
   * `automations.boardAnswer { workspace, automation, dispatch, terminal, option }` —
   * the one way to unstick an Orca agent that stopped on a permission prompt.
   *
   * The prompt is the one this dispatch's last read stored, so the terminal and the
   * options are the board's own strings: a page cannot send a keystroke of its own
   * choosing into a live terminal, and a prompt that is gone is refused rather than
   * answered late.
   */
  async function boardAnswer({ workspace, automation, dispatch: id, terminal, option } = {}) {
    const record = recordOf(workspace, automation)
    const entry = readFile(workspace).dispatches.find((row) => row.id === String(id || '') && row.automation === record.id)
    if (!entry) throw refusal('That dispatch is not in this automation.', 'invalid')
    const exec = entry.executor
    if (exec?.type !== 'orca' || !exec.server) throw refusal('That dispatch did not spawn a server agent.', 'invalid')
    const waiting = exec.waiting
    if (!waiting) throw refusal('That agent is not waiting for input — Refresh the panel.', 'invalid')
    if (String(terminal || '') !== waiting.terminal) throw refusal('That prompt is no longer the one on screen — Refresh the panel.', 'invalid')
    const choice = String(option || '')
    if (!waiting.options.includes(choice)) {
      throw refusal(`“${choice}” is not one of the options this prompt offers${waiting.options.length ? ` (${waiting.options.join(' · ')})` : ''}.`, 'invalid')
    }
    const answer = await server.answer({ server: exec.server, terminal: waiting.terminal, option: choice })
    entry.executor = { ...exec, waiting: null, answeredAt: new Date().toISOString(), answered: answer.option, readError: '' }
    saveEntry(workspace, entry)
    log(`dispatch ${entry.id}: answered "${answer.option}" for ${waiting.title}${waiting.detail ? ` (${waiting.detail})` : ''}`)
    return viewOf(entry)
  }

  /**
   * Fed every runner event by the call table: an executor run's exit settles its
   * line and starts the next queued item; any automation run's exit may
   * auto-dispatch. Both are async and never throw back into the runner.
   */
  function onRunEvent(event) {
    if (event?.kind !== 'exit' || !event.runId) return
    const workspace = String(event.workspace || '')
    const mine = executing.get(event.runId)
    if (mine) executing.delete(event.runId)
    const settle = () =>
      withLock(mine.entry, async () => {
        const entry = readFile(mine.workspace).dispatches.find((row) => row.id === mine.entry)
        const line = entry?.items?.[mine.item]
        if (!line?.executor) return
        const code = Number(event.data?.code)
        line.executor = { ...line.executor, state: code === 0 && event.data?.canceled !== true ? 'ok' : 'failed' }
        saveEntry(mine.workspace, entry)
        changed(mine.workspace, { id: entry.automation, outcome: 'dispatched', runId: entry.runId })
      }).catch((error) => log(`dispatch executor ${event.runId}: ${error?.message || error}`))
    const work = async () => {
      if (mine) await settle()
      if (workspace && !mine) {
        try {
          await autoDispatch(workspace, event.runId)
        } catch (error) {
          log(`auto-dispatch ${workspace}/${event.runId}: ${error?.message || error}`)
        }
      }
      for (const ws of new Set([...queues, ...(mine ? [mine.workspace] : [])])) await drain(ws)
    }
    const timer = setTimeout(() => void work(), 0)
    timer.unref?.()
  }

  /**
   * The projects this workspace's token can write to — Properties → Dispatch's
   * *Issues go to* picker. A read, through the same tracker and client the
   * dispatch itself uses, so a tracker that refuses is said here in its own
   * words instead of becoming a typed key that fails at dispatch time.
   */
  async function projects({ workspace } = {}) {
    return createClient({ ...tracker(workspace), fetch: send }).projects()
  }

  return { items, detect, preview, readiness, dispatch, dispatches, boardAnswer, sweepBoard, autoDispatch, onRunEvent, drain, projects }
}

module.exports = { createDispatcher, fingerprintOf, FILE }
