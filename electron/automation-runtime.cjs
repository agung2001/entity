/**
 * Desktop orchestrator for a remote automation runtime.
 *
 * A record with `machine: <ssh alias>` executes on that host from its own
 * crontab-installed runtime. This module owns deploy, definition/context sync,
 * result pullback and manual trigger over SSH; secrets only travel through
 * `runtime-grants.materialise()` into target `0600` files.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const workspaces = require('./workspace-store.cjs')
const entities = require('./entity-store.cjs')
const localData = require('./local-data.cjs')
const automationsStore = require('./automations-store.cjs')
const artifactsStore = require('./artifact-store.cjs')
const grants = require('./runtime-grants.cjs')
const defaultSsh = require('./ssh-transport.cjs')
const { artifactRefsIn } = require('./artifact-refs.mjs')
const sentenceSources = require('./sentence-sources.cjs')

const VERSION = '1.1.2'
const STATE_FILE = 'runtime-targets.json'
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/
const RUN_ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$/
const HARNESS_BIN = { pi: 'pi', opencode: 'opencode', gemini: 'gemini', claude: 'claude', codex: 'codex', ollama: 'ollama' }

const clean = (value, max = 300) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max)
const quote = defaultSsh.quote

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJsonAtomic(file, value, mode = 0o644) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode })
  try {
    fs.chmodSync(tmp, mode)
  } catch {
    /* filesystem without modes */
  }
  fs.renameSync(tmp, file)
}

function assertWorkspace(workspace) {
  const id = String(workspace || '')
  if (!SLUG.test(id)) throw new Error(`"${id}" is not a workspace id.`)
  return id
}

function mergeCrontab(text, workspace, line = '') {
  const id = assertWorkspace(workspace)
  const begin = `# entity-automation:${id} begin`
  const end = `# entity-automation:${id} end`
  const out = []
  let skip = false
  for (const source of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    const row = source.replace(/\r$/, '')
    if (row === begin) {
      skip = true
      continue
    }
    if (row === end) {
      skip = false
      continue
    }
    if (!skip) out.push(row)
  }
  while (out.length && out[out.length - 1] === '') out.pop()
  if (line) out.push(begin, line, end)
  return out.length ? `${out.join('\n')}\n` : ''
}

function crontabLine(script, workspace, logFile) {
  const id = assertWorkspace(workspace)
  return `* * * * * /usr/bin/env node ${quote(script)} tick --workspace ${id} >> ${quote(logFile)} 2>&1`
}

function createAutomationRuntime({
  ssh = defaultSsh,
  hosts = () => localData.readSshHosts().hosts || [],
  emit = () => {},
  grantsStore = grants,
  runtimeSource = path.join(__dirname, '..', 'runtime', 'automation', 'entity-automation.mjs'),
  firingSource = path.join(__dirname, 'automation-firing.mjs'),
  transcriptSource = path.join(__dirname, 'chat-transcript.cjs'),
  refsSource = path.join(__dirname, 'artifact-refs.mjs'),
  streamSource = path.join(__dirname, 'automation-stream.cjs'),
} = {}) {
  const pending = new Set()

  /* A bundle change is not allowed to sit behind a version string somebody has
     to remember to bump: the fingerprint covers the runtime script and every
     module it executes (including the shared firing arithmetic). */
  function bundleFingerprint() {
    const hash = crypto.createHash('sha256')
    for (const file of [runtimeSource, firingSource, transcriptSource, refsSource, streamSource]) {
      hash.update(`${path.basename(file)}\0`)
      try {
        hash.update(fs.readFileSync(file))
      } catch {
        hash.update('missing')
      }
    }
    return hash.digest('hex').slice(0, 24)
  }

  /** A local row without its runtime receipts and linked-runner metadata. */
  function definitionOfRow(row) {
    const {
      lastRun,
      lastFiring,
      answeredUntil,
      deliveries,
      summaries,
      blocked,
      localRunner,
      source,
      sourceMissing,
      synced,
      ...definition
    } = row || {}
    return definition
  }

  function definitionsFingerprint(rows) {
    const list = (rows || [])
      .map(definitionOfRow)
      .map((row) => ({ ...row, scope: 'personal' }))
      .sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')))
    return crypto.createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0, 24)
  }

  function localMachineRecords(workspace, alias) {
    return automationsStore
      .read({ workspace })
      .automations.filter(
        (row) =>
          row &&
          String(row.machine || '') === String(alias || '') &&
          row.scope !== 'shared' &&
          !row.sourceMissing,
      )
  }

  const workspaceDir = (workspace) => workspaces.workspaceDir(assertWorkspace(workspace))
  const stateFile = (workspace) => path.join(workspaceDir(workspace), STATE_FILE)

  function readState(workspace) {
    const raw = readJson(stateFile(workspace), null)
    return raw?.schema === 1 && raw.targets && typeof raw.targets === 'object' ? raw : { schema: 1, targets: {} }
  }

  function writeState(workspace, state) {
    writeJsonAtomic(stateFile(workspace), { schema: 1, targets: state.targets || {} })
    return state
  }

  function assertHost(alias) {
    const key = defaultSsh.assertAlias(alias)
    const list = Array.isArray(hosts()) ? hosts() : []
    const match = list.find(
      (entry) => entry.alias === key || entry.id === key || (Array.isArray(entry.aliases) && entry.aliases.includes(key)),
    )
    if (!match) throw new Error(`${key} is not an ssh host in this machine's fleet.`)
    return key
  }

  function scriptPath(home) {
    return ssh.remotePath(home, '.entity', 'runtime', VERSION, 'runtime', 'automation', 'entity-automation.mjs')
  }

  function targetConfigPath(home, workspace) {
    return ssh.remotePath(home, '.entity', 'runtime-targets', `${assertWorkspace(workspace)}.json`)
  }

  function remoteWorkspace(home, workspace) {
    return ssh.remotePath(home, '.entity', 'workspaces', assertWorkspace(workspace))
  }

  async function preflight(alias, harness = '') {
    const command = String(harness || '').trim()
    const checks = ['command -v node >/dev/null 2>&1', 'command -v crontab >/dev/null 2>&1', 'test -w "$HOME"']
    if (command && HARNESS_BIN[command]) checks.push(`command -v ${quote(HARNESS_BIN[command])} >/dev/null 2>&1`)
    const script = checks.map((check, index) => `if ! ${check}; then echo missing-${index}; exit 1; fi`).join('; ')
    try {
      await ssh.sshText(alias, `${script}; printf ok`, { timeout: 30_000 })
    } catch (error) {
      const detail = String(error?.message || error)
      if (detail.includes('missing-0')) throw new Error(`Node is not installed on ${alias} (or not on PATH).`)
      if (detail.includes('missing-1')) throw new Error(`crontab is not available on ${alias}.`)
      if (detail.includes('missing-2')) throw new Error(`The ssh user cannot write its home directory on ${alias}.`)
      if (detail.includes('missing-3')) throw new Error(`The ${command} harness is not installed on ${alias}.`)
      throw new Error(`${alias} could not be prepared: ${detail}`)
    }
  }

  async function installCrontab(alias, home, workspace) {
    const script = scriptPath(home)
    const log = ssh.remotePath(home, '.entity', 'logs', `automation-${assertWorkspace(workspace)}.log`)
    await ssh.makeDirs(alias, [ssh.remotePath(home, '.entity', 'logs')])
    let current = ''
    try {
      current = await ssh.sshText(alias, 'crontab -l 2>/dev/null || true', { timeout: 30_000 })
    } catch {
      current = ''
    }
    const next = mergeCrontab(current, workspace, crontabLine(script, workspace, log))
    await ssh.sshInput(alias, 'crontab -', next, { timeout: 30_000 })
  }

  async function removeCrontab(alias, workspace) {
    let current = ''
    try {
      current = await ssh.sshText(alias, 'crontab -l 2>/dev/null || true', { timeout: 30_000 })
    } catch {
      current = ''
    }
    const next = mergeCrontab(current, workspace, '')
    await ssh.sshInput(alias, 'crontab -', next, { timeout: 30_000 })
  }

  async function deploy({ workspace, alias, record = null } = {}) {
    const id = assertWorkspace(workspace)
    const key = assertHost(alias)
    const entity = record?.entity ? entities.read(id, record.entity) : null
    await preflight(key, entity?.harness || '')
    const home = await ssh.remoteHome(key)
    const remoteRoot = ssh.remotePath(home, '.entity', 'runtime', VERSION)
    const staging = ssh.remotePath(home, '.entity', 'runtime', `.staging-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`)
    const local = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-runtime-'))
    try {
      const scriptDir = path.join(local, 'runtime', 'automation')
      const firingDir = path.join(local, 'electron')
      fs.mkdirSync(scriptDir, { recursive: true })
      fs.mkdirSync(firingDir, { recursive: true })
      fs.copyFileSync(runtimeSource, path.join(scriptDir, 'entity-automation.mjs'))
      fs.copyFileSync(firingSource, path.join(firingDir, 'automation-firing.mjs'))
      fs.copyFileSync(transcriptSource, path.join(firingDir, 'chat-transcript.cjs'))
      fs.copyFileSync(refsSource, path.join(firingDir, 'artifact-refs.mjs'))
      fs.copyFileSync(streamSource, path.join(firingDir, 'automation-stream.cjs'))
      await ssh.uploadTree(key, local, staging)
      await ssh.sshText(key, `rm -rf ${quote(remoteRoot)} && mv ${quote(staging)} ${quote(remoteRoot)}`)
    } catch (error) {
      try {
        await ssh.sshText(key, `rm -rf ${quote(staging)}`)
      } catch {
        /* cleanup is best effort */
      }
      throw error
    } finally {
      fs.rmSync(local, { recursive: true, force: true })
    }

    const config = {
      schema: 1,
      workspace: id,
      alias: key,
      version: VERSION,
      deployedAt: new Date().toISOString(),
    }
    await ssh.writeFile(key, targetConfigPath(home, id), `${JSON.stringify(config, null, 2)}\n`, 0o600)
    await syncDefinitions({ workspace: id, alias: key })
    await installCrontab(key, home, id)
    const state = readState(id)
    const prior = state.targets[key] || {}
    state.targets[key] = {
      ...prior,
      alias: key,
      version: VERSION,
      installed: true,
      workspace: id,
      deployedAt: config.deployedAt,
      crontab: 'installed',
      lastError: '',
    }
    writeState(id, state)
    return state.targets[key]
  }

  async function syncDefinitions({ workspace, alias } = {}) {
    const id = assertWorkspace(workspace)
    const key = assertHost(alias)
    const home = await ssh.remoteHome(key)
    const localWs = workspaceDir(id)
    const remoteWs = remoteWorkspace(home, id)
    await ssh.makeDirs(key, [
      remoteWs,
      `${remoteWs}/entities`,
      `${remoteWs}/runs`,
      `${remoteWs}/artifacts`,
      `${remoteWs}/inbound`,
      `${remoteWs}/context`,
    ])
    try {
      await ssh.sshText(key, `chmod 700 ${quote(`${remoteWs}/context`)}`, { timeout: 30_000 })
    } catch {
      /* mode cleanup is best effort on transports that do not expose chmod */
    }

    /* Read through the store, not the raw file: a linked local runner keeps its
       live prompt/settings on the workspace definition (`sourceId`), and the
       raw row is only a snapshot. Sending the snapshot would leave the target
       firing yesterday's trigger. */
    const localRecords = localMachineRecords(id, key)
    const definitions = definitionsFingerprint(localRecords)
    const remoteRaw = JSON.parse((await ssh.readFile(key, `${remoteWs}/automations.json`)) || 'null')
    const remoteById = new Map(
      (Array.isArray(remoteRaw?.automations) ? remoteRaw.automations : [])
        .filter((row) => row?.id)
        .map((row) => [row.id, row]),
    )
    const merged = localRecords.map((row) => {
      const remote = remoteById.get(row.id)
      return {
        ...definitionOfRow(row),
        scope: 'personal',
        lastRun: remote ? remote.lastRun ?? null : row.lastRun ?? null,
        lastFiring: remote ? remote.lastFiring ?? null : row.lastFiring ?? null,
        answeredUntil: remote ? remote.answeredUntil || '' : row.answeredUntil || '',
        deliveries: Array.isArray(row.deliveries) ? row.deliveries : [],
      }
    })
    await ssh.writeFile(key, `${remoteWs}/automations.json`, `${JSON.stringify({ schema: 1, automations: merged }, null, 2)}\n`, 0o644)
    /* No machine-bound record left for this workspace: the minute tick has
       nothing to own, so its crontab block goes with the last record instead
       of staying behind as a job that can never fire. */
    let crontabRemoved = true
    if (!merged.length) {
      try {
        await removeCrontab(key, id)
      } catch {
        crontabRemoved = false
      }
    }

    const localWorkspace = readJson(path.join(localWs, 'workspace.json'), null)
    const meta = {
      schema: 1,
      id,
      label: String(localWorkspace?.label || id),
      kind: String(localWorkspace?.kind || 'local'),
      createdAt: String(localWorkspace?.createdAt || ''),
      context: String(localWorkspace?.context || ''),
    }
    await ssh.writeFile(key, `${remoteWs}/workspace.json`, `${JSON.stringify(meta, null, 2)}\n`, 0o644)

    const entityDir = path.join(localWs, 'entities')
    let files = []
    try {
      files = fs.readdirSync(entityDir).filter((name) => name.endsWith('.md') && /^[A-Za-z0-9._-]+\.md$/.test(name))
    } catch {
      files = []
    }
    for (const name of files) {
      const text = fs.readFileSync(path.join(entityDir, name), 'utf8')
      await ssh.writeFile(key, `${remoteWs}/entities/${name}`, text, 0o644)
    }

    const packed = grantsStore.materialise({ workspace: id, alias: key })
    for (const [name, payload] of Object.entries(packed.files)) {
      await ssh.writeFile(key, `${remoteWs}/context/${name}`, `${JSON.stringify(payload, null, 2)}\n`, 0o600)
    }

    const state = readState(id)
    const prior = state.targets[key] || { alias: key, workspace: id }
    const installed = merged.length ? true : crontabRemoved ? false : prior.installed === true
    state.targets[key] = {
      ...prior,
      alias: key,
      workspace: id,
      installed,
      ...(merged.length ? {} : { crontab: crontabRemoved ? 'removed' : prior.crontab || '' }),
      version: VERSION,
      bundle: bundleFingerprint(),
      definitions,
      lastSyncAt: new Date().toISOString(),
      lastError: '',
    }
    writeState(id, state)
    return { workspace: id, alias: key, records: merged.length, entities: files.length, grants: packed.manifest.grants }
  }

  function walkFiles(root, rel = '', out = []) {
    let entries = []
    try {
      entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true })
    } catch {
      return out
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name.endsWith('.tmp')) continue
      const next = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) walkFiles(root, next, out)
      else if (entry.isFile()) out.push(next)
    }
    return out.sort()
  }

  async function pullResults({ workspace, alias } = {}) {
    const id = assertWorkspace(workspace)
    const key = assertHost(alias)
    const home = await ssh.remoteHome(key)
    const localWs = workspaceDir(id)
    const remoteWs = remoteWorkspace(home, id)
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-runtime-pull-'))
    const result = { workspace: id, alias: key, runs: 0, artifacts: 0, conflicts: 0, outbox: 0, files: 0 }
    try {
      try {
        fs.mkdirSync(path.join(temp, 'runs'), { recursive: true })
        await ssh.scpDownload(key, `${remoteWs}/runs/.`, `${path.join(temp, 'runs')}${path.sep}`, { timeout: 120_000 })
      } catch {
        /* no runs directory yet */
      }
      try {
        fs.mkdirSync(path.join(temp, 'artifacts'), { recursive: true })
        await ssh.scpDownload(key, `${remoteWs}/artifacts/.`, `${path.join(temp, 'artifacts')}${path.sep}`, { timeout: 180_000 })
      } catch {
        /* no artifacts directory yet */
      }

      const keepTime = (target, source) => {
        try {
          const stat = fs.statSync(source)
          fs.utimesSync(target, stat.atime, stat.mtime)
        } catch {
          /* mtime is metadata; a failed touch must not fail the pull */
        }
      }
      const runs = walkFiles(path.join(temp, 'runs'))
      const localRuns = path.join(localWs, 'runs')
      const downloadedRuns = []
      fs.mkdirSync(localRuns, { recursive: true })
      for (const rel of runs) {
        const base = path.basename(rel)
        if (!base.endsWith('.jsonl') || !RUN_ID.test(base.slice(0, -6))) continue
        const runId = base.slice(0, -6)
        downloadedRuns.push(runId)
        const to = path.join(localRuns, base)
        const from = path.join(temp, 'runs', rel)
        const incoming = fs.readFileSync(from)
        try {
          const existing = fs.readFileSync(to)
          if (existing.equals(incoming)) {
            keepTime(to, from)
            continue
          }
          fs.writeFileSync(to, incoming)
          keepTime(to, from)
          result.runs += 1
        } catch {
          fs.writeFileSync(to, incoming)
          keepTime(to, from)
          result.runs += 1
        }
      }

      const arts = walkFiles(path.join(temp, 'artifacts'))
      const localArts = path.join(localWs, 'artifacts')
      fs.mkdirSync(localArts, { recursive: true })
      const personalArts = artifactsStore.personalDir(workspaces.open(id))
      for (const rel of arts) {
        if (rel.split('/').some((part) => part === '..' || part === '')) continue
        const from = path.join(temp, 'artifacts', rel)
        const sharedTo = path.join(localArts, rel)
        const personalTo = path.join(personalArts, rel)
        const incoming = fs.readFileSync(from)
        const same = (file) => {
          try {
            return fs.readFileSync(file).equals(incoming)
          } catch {
            return false
          }
        }
        /* Re-running sync must not make a second shelf copy when the same
           report is already on either shelf. */
        if (same(sharedTo)) {
          keepTime(sharedTo, from)
          continue
        }
        if (same(personalTo)) {
          keepTime(personalTo, from)
          continue
        }
        if (fs.existsSync(sharedTo) || fs.existsSync(personalTo)) {
          const hash = crypto.createHash('sha256').update(incoming).digest('hex').slice(0, 8)
          const ext = path.extname(rel)
          const base = path.basename(rel, ext)
          const conflict = path.join(localArts, 'conflicts', `${base}.${hash}.server${ext}`)
          fs.mkdirSync(path.dirname(conflict), { recursive: true })
          if (!fs.existsSync(conflict)) {
            fs.writeFileSync(conflict, incoming)
            keepTime(conflict, from)
            result.conflicts += 1
          }
          continue
        }
        fs.mkdirSync(path.dirname(sharedTo), { recursive: true })
        fs.writeFileSync(sharedTo, incoming)
        keepTime(sharedTo, from)
        result.artifacts += 1
      }

      /* Pulled files land in the shared tree as unclaimed; move them to the
         personal shelf like a local turn would, then stamp the run's own
         artifact:// references so the automation row links what it wrote. */
      if (downloadedRuns.length) {
        try {
          artifactsStore.adoptUnclaimed(workspaces.open(id))
        } catch {
          /* adoption is best effort; the files still exist */
        }
        const items = artifactsStore.list({ workspace: id }).items || []
        for (const runId of downloadedRuns) {
          let refs = new Set()
          let succeeded = false
          try {
            const lines = fs.readFileSync(path.join(localRuns, `${runId}.jsonl`), 'utf8').split(/\r?\n/).filter(Boolean)
            for (const line of lines) {
              let event
              try {
                event = JSON.parse(line)
              } catch {
                continue
              }
              if (event?.kind === 'exit' && event.data) succeeded = Number(event.data.code) === 0 && event.data.canceled !== true
              if (event?.kind === 'stdout' && event.data) {
                for (const ref of artifactRefsIn(String(event.data))) refs.add(ref)
              }
            }
          } catch {
            refs = new Set()
          }
          if (!refs.size || !succeeded) continue
          const ids = new Set()
          for (const ref of refs) {
            const exact = items.filter((item) => item.id === ref)
            if (exact.length === 1) {
              ids.add(exact[0].id)
              continue
            }
            const byName = items.filter((item) => item.name === ref)
            if (byName.length === 1) ids.add(byName[0].id)
          }
          if (ids.size) {
            try {
              artifactsStore.stampOrigins({ workspace: id, threadId: runId, ids: [...ids] })
            } catch {
              /* authorship is best effort */
            }
          }
        }
      }

      const remoteAutoRaw = JSON.parse((await ssh.readFile(key, `${remoteWs}/automations.json`)) || 'null')
      if (Array.isArray(remoteAutoRaw?.automations)) {
        const localFile = path.join(localWs, 'automations.json')
        const localRaw = readJson(localFile, null)
        if (localRaw && Array.isArray(localRaw.automations)) {
          const remoteById = new Map(remoteAutoRaw.automations.filter((row) => row?.id).map((row) => [row.id, row]))
          let changed = false
          localRaw.automations = localRaw.automations.map((row) => {
            if (!row || row.scope === 'shared' || String(row.machine || '') !== key) return row
            const remote = remoteById.get(row.id)
            if (!remote) return row
            const next = {
              ...row,
              lastRun: remote.lastRun ?? row.lastRun ?? null,
              lastFiring: remote.lastFiring ?? row.lastFiring ?? null,
              answeredUntil: remote.answeredUntil || row.answeredUntil || '',
            }
            if (
              JSON.stringify(next.lastRun) !== JSON.stringify(row.lastRun) ||
              JSON.stringify(next.lastFiring) !== JSON.stringify(row.lastFiring) ||
              String(next.answeredUntil || '') !== String(row.answeredUntil || '')
            ) {
              changed = true
            }
            return next
          })
          if (changed) writeJsonAtomic(localFile, { ...localRaw, schema: localRaw.schema || 1, automations: localRaw.automations })
        }
      }

      const remoteOutboxText = await ssh.readFile(key, `${remoteWs}/outbox.json`)
      if (remoteOutboxText) {
        const remoteOutbox = JSON.parse(remoteOutboxText)
        if (Array.isArray(remoteOutbox?.drafts)) {
          const localFile = path.join(localWs, 'outbox.json')
          const localOutbox = readJson(localFile, { schema: 1, drafts: [] })
          const drafts = Array.isArray(localOutbox?.drafts) ? [...localOutbox.drafts] : []
          for (const draft of remoteOutbox.drafts) {
            if (!draft?.id) continue
            const at = drafts.findIndex((row) => row?.id === draft.id)
            if (at < 0) {
              drafts.push(draft)
              result.outbox += 1
            } else if (JSON.stringify(drafts[at]) !== JSON.stringify(draft)) {
              drafts[at] = draft
              result.outbox += 1
            }
          }
          if (result.outbox) writeJsonAtomic(localFile, { schema: 1, drafts })
        }
      }

      result.files = runs.length + arts.length
      const state = readState(id)
      const prior = state.targets[key] || { alias: key, workspace: id }
      state.targets[key] = {
        ...prior,
        alias: key,
        workspace: id,
        lastSyncAt: new Date().toISOString(),
        lastPullAt: new Date().toISOString(),
        lastError: '',
      }
      writeState(id, state)
      return result
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  }

  async function sync({ workspace, alias } = {}) {
    const pushed = await syncDefinitions({ workspace, alias })
    const pulled = await pullResults({ workspace, alias })
    return { ...pulled, records: pushed.records, entities: pushed.entities }
  }

  const pullLocks = new Map()

  /**
   * Reconcile every target with local truth, then pull its results.
   *
   * A target that went offline during an edit, a delete or an app update was
   * never told; this pass is where it catches up when it answers again. It
   * deploys a new bundle when the fingerprint moved, syncs definitions when
   * their fingerprint moved, and removes a stale remote copy when the last
   * record is gone. Without that catch-up an offline host can keep firing a
   * deleted or moved automation forever.
   */
  async function syncTargets({ workspace, force = false, minIntervalMs = 60_000 } = {}) {
    const id = assertWorkspace(workspace)
    const initial = readState(id)
    const aliases = new Set(Object.keys(initial.targets || {}))
    try {
      for (const row of automationsStore.read({ workspace: id }).automations) {
        if (row && row.machine && row.scope !== 'shared' && !row.sourceMissing) aliases.add(String(row.machine))
      }
    } catch {
      /* an unreadable workspace is the page's to report */
    }
    const results = []
    let changedState = false
    let reconciled = false
    for (const alias of aliases) {
      const target = readState(id).targets?.[alias] || null
      const localRows = localMachineRecords(id, alias)
      if (!target?.installed && !localRows.length) continue
      const last = Date.parse(target?.lastPullAt || target?.lastAttemptAt || '')
      if (!force && Number.isFinite(last) && Date.now() - last < minIntervalMs) continue
      const lockKey = `${id}:${alias}`
      if (pullLocks.has(lockKey)) continue
      const job = (async () => {
        try {
          assertHost(alias)
          const freshLocal = localMachineRecords(id, alias)
          const current = readState(id).targets?.[alias] || null
          const desiredDefinitions = definitionsFingerprint(freshLocal)
          const desiredBundle = bundleFingerprint()
          if (!current?.installed) {
            if (!freshLocal.length) return null
            await deploy({ workspace: id, alias, record: freshLocal[0] })
            reconciled = true
          } else if (current.version !== VERSION || current.bundle !== desiredBundle) {
            await deploy({ workspace: id, alias, record: freshLocal[0] || null })
            reconciled = true
          } else if (current.definitions !== desiredDefinitions) {
            await syncDefinitions({ workspace: id, alias })
            reconciled = true
          }
          const after = readState(id).targets?.[alias]
          if (!after?.installed) return null
          const pulled = await pullResults({ workspace: id, alias })
          results.push(pulled)
          return pulled
        } catch (error) {
          const reason = String(error?.message || error).slice(0, 300)
          const latest = readState(id)
          const prior = latest.targets?.[alias] || { alias, workspace: id, installed: false }
          latest.targets[alias] = { ...prior, alias, workspace: id, lastAttemptAt: new Date().toISOString(), lastError: reason }
          writeState(id, latest)
          changedState = true
          return null
        } finally {
          pullLocks.delete(lockKey)
        }
      })()
      pullLocks.set(lockKey, job)
      await job
    }
    if (results.some((row) => row && (row.runs || row.artifacts || row.outbox || row.conflicts)) || changedState || reconciled) {
      emit({ kind: 'automations-changed', workspace: id, at: new Date().toISOString(), data: { outcome: 'settled' } })
    }
    return results.filter(Boolean)
  }

  async function trigger({ workspace, automationId, runId: wanted = '' } = {}) {
    const id = assertWorkspace(workspace)
    const rows = automationsStore.read({ workspace: id }).automations || []
    const record = rows.find((row) => row.id === automationId)
    if (!record) throw new Error('That automation is not in this workspace.')
    if (record.scope === 'shared') throw new Error('A workspace automation does not run directly.')
    const key = clean(record.machine, 120)
    if (!key) throw new Error('That automation is not bound to a remote machine.')
    assertHost(key)
    const home = await ssh.remoteHome(key)
    const state = readState(id)
    if (
      !state.targets[key]?.installed ||
      state.targets[key]?.version !== VERSION ||
      state.targets[key]?.bundle !== bundleFingerprint()
    ) {
      await deploy({ workspace: id, alias: key, record })
    } else {
      await syncDefinitions({ workspace: id, alias: key })
    }
    const runId = RUN_ID.test(String(wanted || '')) ? String(wanted) : `r_${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    /* A remote Run now still has the desktop online: take the fresh connector reads
       here and carry them in the inbound request. A headless scheduled run on the
       target has no desktop connectors; it keeps the record's own prompt. */
    let connectorContext = ''
    if (sentenceSources.intents(record.prompt || '').length) {
      try {
        const reads = await sentenceSources.read({
          workspace: id,
          sentence: record.prompt,
          fresh: true,
          timeoutMs: 120_000,
        })
        connectorContext = String(reads.text || '')
      } catch {
        connectorContext = ''
      }
    }
    const remoteWs = remoteWorkspace(home, id)
    await ssh.writeFile(
      key,
      `${remoteWs}/inbound/${runId}.json`,
      `${JSON.stringify({ schema: 1, runId, automation: record.id, at: new Date().toISOString(), ...(connectorContext ? { context: connectorContext } : {}) })}\n`,
      0o600,
    )
    const script = scriptPath(home)
    const command = `cd ${quote(home)} && /usr/bin/env node ${quote(script)} tick --workspace ${id}`
    const work = (async () => {
      try {
        await ssh.sshText(key, command, { timeout: 30 * 60_000, maxBuffer: 16 * 1024 * 1024 })
        await pullResults({ workspace: id, alias: key })
        emit({ kind: 'automations-changed', workspace: id, at: new Date().toISOString(), data: { id: record.id, outcome: 'settled', runId } })
      } catch (error) {
        const reason = String(error?.message || error).slice(0, 300)
        const localRun = path.join(workspaceDir(id), 'runs', `${runId}.jsonl`)
        if (!fs.existsSync(localRun)) {
          fs.mkdirSync(path.dirname(localRun), { recursive: true })
          const entity = entities.read(id, record.entity)
          const at = new Date().toISOString()
          fs.writeFileSync(
            localRun,
            [
              { runId, workspace: id, seq: 1, at, kind: 'state', data: { status: 'running', entity: record.entity, harness: entity?.harness || '', dir: '', prompt: record.prompt, automation: record.id, startedAt: at } },
              { runId, workspace: id, seq: 2, at, kind: 'state', data: { status: 'error', error: reason, endedAt: at } },
              { runId, workspace: id, seq: 3, at, kind: 'exit', data: { code: 1, ms: 0, endedAt: at, canceled: false, stoppedBy: '', error: reason } },
            ].map((event) => JSON.stringify(event)).join('\n') + '\n',
            'utf8',
          )
        }
        emit({
          kind: 'automations-changed',
          workspace: id,
          at: new Date().toISOString(),
          data: { id: record.id, name: record.name, outcome: 'failed', reason, runId },
        })
      }
    })()
    pending.add(work)
    void work.finally(() => pending.delete(work))
    const entity = entities.read(id, record.entity)
    return {
      runId,
      entity: record.entity,
      harness: entity?.harness || 'pi',
      dir: '',
      automation: record.id,
      remote: { alias: key, machine: key },
    }
  }

  /**
   * Delete runs (and optionally what they wrote) on the target itself, and
   * write the local record's new receipts over the remote copy. Without this a
   * deleted run is pulled back on the next sync and the deletion undoes itself.
   */
  async function syncDeletedRuns({ workspace, alias, automation, runIds = [], artifacts = [], record = null } = {}) {
    const id = assertWorkspace(workspace)
    const key = assertHost(alias)
    const home = await ssh.remoteHome(key)
    const remoteWs = remoteWorkspace(home, id)
    const ids = (Array.isArray(runIds) ? runIds : []).map(String).filter((entry) => RUN_ID.test(entry))
    const files = []
    for (const runId of ids) {
      files.push(ssh.remotePath(home, '.entity', 'workspaces', id, 'runs', `${runId}.jsonl`))
    }
    for (const artifact of Array.isArray(artifacts) ? artifacts : []) {
      const rel = String(artifact || '').replace(/\\/g, '/')
      if (!rel || rel.startsWith('/') || rel.split('/').some((part) => !part || part === '..' || part === '.')) continue
      files.push(ssh.remotePath(home, '.entity', 'workspaces', id, 'artifacts', ...rel.split('/')))
    }
    if (files.length) {
      await ssh.sshText(key, `rm -f -- ${files.map(quote).join(' ')}`, { timeout: 30_000 })
    }
    if (record) {
      const remoteRaw = JSON.parse((await ssh.readFile(key, `${remoteWs}/automations.json`)) || 'null')
      if (Array.isArray(remoteRaw?.automations)) {
        let changed = false
        remoteRaw.automations = remoteRaw.automations.map((row) => {
          if (!row || row.id !== String(automation || '')) return row
          changed = true
          return { ...row, lastRun: record.lastRun ?? null, answeredUntil: record.answeredUntil || '' }
        })
        if (changed) {
          await ssh.writeFile(key, `${remoteWs}/automations.json`, `${JSON.stringify(remoteRaw, null, 2)}\n`, 0o644)
        }
      }
    }
    return { workspace: id, alias: key, runIds: ids, artifacts: Array.isArray(artifacts) ? artifacts : [] }
  }

  async function remove({ workspace, alias } = {}) {
    const id = assertWorkspace(workspace)
    const key = assertHost(alias)
    await removeCrontab(key, id)
    const state = readState(id)
    if (state.targets[key]) {
      state.targets[key] = { ...state.targets[key], installed: false, crontab: 'removed', lastError: '' }
      writeState(id, state)
    }
    return { workspace: id, alias: key, installed: false }
  }

  function status({ workspace } = {}) {
    const id = assertWorkspace(workspace)
    const state = readState(id)
    return { targets: state.targets || {} }
  }

  async function whenIdle() {
    await Promise.allSettled([...pending, ...pullLocks.values()])
  }

  return { deploy, syncDefinitions, pullResults, sync, syncTargets, trigger, syncDeletedRuns, remove, status, whenIdle }
}

module.exports = {
  VERSION,
  STATE_FILE,
  mergeCrontab,
  crontabLine,
  createAutomationRuntime,
}
