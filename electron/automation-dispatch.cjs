/**
 * Dispatch (ENTITY-105): a report's work items become a YouTrack parent and its
 * issues, then — when the automation says so — go to an executor.
 *
 * Three layers that never depend on each other:
 *
 *   items     what the run's report names (`automation-items.cjs`, deterministic)
 *   tracker   YouTrack: one new parent per report, one issue per item, each issue
 *             **relates to** the parent (`connectors/youtrack/write.cjs`)
 *   executor  nobody · one run per item on an entity · a spawn on the server's
 *             orca-board, through Entity's own ssh tunnel (`orca-server.cjs`)
 *
 * **`<ws>/dispatches.json` is the receipt and the idempotence.** One entry per run
 * (`<automation>:<runId>`), one line per item: the parent's key, each item's key, the
 * executor's run or job. Every write is saved the moment it lands, so a crash, a
 * refusal or a 9router timeout halfway leaves a file that says exactly which lines
 * were written — and a retry writes only the lines that are not. Re-dispatching the
 * same run never files an issue twice; a new run makes a new parent, because
 * orca-board re-fetches every unresolved child of a parent it spawns again.
 *
 * **Auto dispatch is the same dispatch minus the click.** After a run of an
 * automation that opted in settles (the runner's exit, heard here for every run), the
 * default pick is filed through the same path. Three refusals are written down
 * instead of guessed past: an unreadable block never auto-dispatches; more fresh items
 * than the cap waits for a person (`over-cap`); an item whose fingerprint already has
 * an unresolved issue from an earlier run is linked to it (`already ACME-160`) and not
 * filed again. A failure is recorded (`failed`) and never retried on its own.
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

/**
 * The same work, across runs: title + location for code, title + kind otherwise.
 * A weekly audit that finds the same three issues every Monday files them once.
 */
function fingerprintOf(item, kind) {
  const basis = kind === 'code' ? `${clean(item.title)}|${clean(item.location)}` : `${clean(item.title)}|${clean(item.kind)}`
  return crypto.createHash('sha1').update(basis).digest('hex').slice(0, 16)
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
  if (options.includes('Allow always')) return 'Allow always'
  return options.includes('Allow once') ? 'Allow once' : ''
}

function itemSpec(item, entry, record) {
  const lines = [
    String(item.description || ''),
    '',
    '**Acceptance**',
    String(item.acceptance || ''),
  ]
  if (item.location) lines.push('', `Location: \`${item.location}\``)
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
  async function execute(workspace, entry, record) {
    const settings = record.dispatch.executor
    if (settings.type === 'entity') {
      for (const id of entry.order) {
        const line = entry.items[id]
        if (!line?.key || line.error) continue
        const state = line.executor?.state
        if (state === 'queued' || state === 'running' || state === 'ok') continue
        line.executor = { type: 'entity', entity: settings.entity, state: 'queued', runId: '', error: '' }
      }
      saveEntry(workspace, entry)
      /* started after the dispatch lets go of this entry's lock (`dispatch`) */
      queues.add(workspace)
      return
    }
    if (settings.type === 'orca') {
      if (entry.executor?.job) return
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

  /* ── the write ───────────────────────────────────────────────────── */

  /**
   * `automations.dispatch { workspace, automation, runId, itemIds, through? }` → the
   * receipt: the run's entry, with one line per write. Idempotent: a line already
   * written is skipped, a failed line is retried, and nothing is written twice.
   */
  async function dispatch({ workspace, automation, runId, itemIds, through, auto = null } = {}) {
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
          parent: { key: '', title: '', error: '' },
          order: [],
          items: {},
          executor: null,
          auto: null,
        }
      }
      if (auto) entry.auto = { ...auto }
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
          fingerprint: fingerprintOf(item, settings.kind),
          key: line.key || '',
          linked: line.linked === true,
          priorityNote: line.priorityNote || '',
          already: line.already || '',
          error: '',
          state: line.state || '',
          resolved: line.resolved === true,
          executor: line.executor || null,
        }
      }

      let client
      try {
        client = createClient({ ...tracker(workspace), fetch: send })
      } catch (error) {
        entry.parent.error = String(error?.message || error)
        saveEntry(workspace, entry)
        return viewOf(entry)
      }

      /* the parent: one per report, created once */
      if (!entry.parent.key) {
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
        } catch (error) {
          entry.parent.error = String(error?.message || error)
        }
        saveEntry(workspace, entry)
      }
      if (!entry.parent.key) return viewOf(entry)

      /* one issue per picked item, each saved before the next is asked */
      for (const itemId of wanted) {
        const line = entry.items[itemId]
        if (line.already) continue
        if (!line.key) {
          try {
            line.key = await client.createIssue({
              project: settings.tracker.project,
              summary: line.title,
              description: itemSpec(line, entry, record),
            })
            line.error = ''
          } catch (error) {
            line.error = String(error?.message || error)
            saveEntry(workspace, entry)
            continue
          }
          saveEntry(workspace, entry)
        }
        if (!line.linked) {
          try {
            await client.relate(line.key, entry.parent.key)
            line.linked = true
            line.error = ''
          } catch (error) {
            line.error = `filed ${line.key}, but the link to ${entry.parent.key} failed — ${String(error?.message || error)}`
            saveEntry(workspace, entry)
            continue
          }
          const set = await client.prioritise(line.key, line.priority)
          line.priorityNote = set ? '' : 'priority not set'
          saveEntry(workspace, entry)
        }
      }

      /* the executor, for what is filed — a click goes through, auto only when opted in */
      const go = through === undefined ? true : through === true
      if (go && settings.executor.type !== 'none') {
        await execute(workspace, entry, record)
        entry = readFile(workspace).dispatches.find((row) => row.id === id) || entry
      }

      /* an auto dispatch a person retried by hand is settled by the retry */
      if (entry.auto?.state === 'failed') {
        const picked = entry.auto.picked || []
        if (picked.every((itemId) => entry.items[itemId]?.key && entry.items[itemId]?.linked)) {
          entry.auto = { ...entry.auto, state: 'done', error: '', filed: picked.length }
          saveEntry(workspace, entry)
        }
      }
      return viewOf(entry)
    })
    if (!queues.has(workspace)) return view
    await drain(workspace)
    return viewOf(readFile(workspace).dispatches.find((row) => row.id === view.id)) || view
  }

  /* ── auto dispatch ───────────────────────────────────────────────── */

  /** Fingerprints this automation already filed and nobody resolved, → the key. */
  function filedBefore(workspace, record, runId) {
    const out = new Map()
    for (const entry of readFile(workspace).dispatches) {
      if (entry.automation !== record.id || entry.runId === runId) continue
      for (const line of Object.values(entry.items || {})) {
        if (line?.key && line.linked && !line.resolved && line.fingerprint) out.set(line.fingerprint, line.key)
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
    const before = filedBefore(workspace, record, run.runId)
    const already = picked.filter((item) => before.has(fingerprintOf(item, settings.kind)))
    const fresh = picked.filter((item) => !before.has(fingerprintOf(item, settings.kind)))
    const base = { at: new Date().toISOString(), picked: fresh.map((item) => item.id), already: already.length, through: settings.auto.through }

    const stub = () => ({
      id,
      automation: record.id,
      runId: run.runId,
      artifact: found.artifact || '',
      createdAt: new Date().toISOString(),
      updatedAt: '',
      kind: settings.kind,
      project: settings.tracker.project,
      parent: { key: '', title: '', error: '' },
      order: [],
      items: {},
      executor: null,
      auto: null,
    })

    /* a cap, then a person */
    if (fresh.length > settings.auto.cap) {
      const entry = stub()
      entry.auto = { ...base, state: 'over-cap', count: fresh.length, cap: settings.auto.cap, filed: 0 }
      saveEntry(workspace, entry)
      changed(workspace, { id: record.id, outcome: 'dispatched', runId: run.runId })
      return entry
    }

    let entry
    try {
      if (fresh.length) {
        entry = await dispatch({
          workspace,
          automation: record.id,
          runId: run.runId,
          itemIds: fresh.map((item) => item.id),
          through: settings.auto.through,
          auto: { ...base, state: 'running', filed: 0 },
        })
      } else {
        entry = stub()
      }
    } catch (error) {
      entry = readFile(workspace).dispatches.find((row) => row.id === id) || stub()
      entry.auto = { ...base, state: 'failed', filed: 0, error: String(error?.message || error).slice(0, 300) }
      saveEntry(workspace, entry)
      changed(workspace, { id: record.id, outcome: 'dispatched', runId: run.runId })
      return entry
    }

    /* the stored entry, not the view: record the already-filed links on it */
    const stored = readFile(workspace).dispatches.find((row) => row.id === id) || stub()
    for (const item of already) {
      if (!stored.order.includes(item.id)) stored.order.push(item.id)
      stored.items[item.id] = {
        id: item.id,
        title: item.title,
        priority: item.priority,
        kind: item.kind,
        location: item.location,
        description: item.description,
        acceptance: item.acceptance,
        fingerprint: fingerprintOf(item, settings.kind),
        key: '',
        linked: false,
        priorityNote: '',
        already: before.get(fingerprintOf(item, settings.kind)),
        error: '',
        state: '',
        resolved: false,
        executor: null,
      }
    }
    const filed = fresh.filter((item) => stored.items[item.id]?.key && stored.items[item.id]?.linked).length
    const failed = fresh.length - filed
    stored.auto = {
      ...base,
      state: failed ? 'failed' : 'done',
      filed,
      error: failed ? stored.parent.error || 'some lines were not written' : '',
    }
    saveEntry(workspace, stored)
    changed(workspace, { id: record.id, outcome: 'dispatched', runId: run.runId })
    log(`automation ${workspace}/${record.id}: auto-dispatched ${filed} · ${already.length} already filed${failed ? ` · ${failed} failed` : ''}`)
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
        const waiting = row?.waiting || null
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

  return { items, detect, readiness, dispatch, dispatches, boardAnswer, sweepBoard, autoDispatch, onRunEvent, drain, projects }
}

module.exports = { createDispatcher, fingerprintOf, FILE }
