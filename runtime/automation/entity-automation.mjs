#!/usr/bin/env node
/**
 * Headless target runtime for Machine-bound Entity automations.
 *
 * Installed under `~/.entity/runtime/<version>/` on the ssh target and invoked
 * once a minute by one marked crontab block per workspace. The record stays the
 * single definition: `owedFiring` decides what is due, the same module the
 * desktop uses, and each run writes the same JSONL journal shape.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { owedFiring, noteFor } from '../../electron/automation-firing.mjs'

const require = createRequire(import.meta.url)
const { createParser } = require('../../electron/chat-transcript.cjs')
const { streamInvocation } = require('../../electron/automation-stream.cjs')

const ROOT = process.env.ENTITY_HOME ? path.resolve(process.env.ENTITY_HOME) : path.join(os.homedir(), '.entity')
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/
const RUN_TIMEOUT_MS = Number(process.env.ENTITY_RUNTIME_RUN_TIMEOUT_MS || 15 * 60_000)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function parseArgs(argv) {
  const out = { command: argv[0] || 'tick', workspace: '', automation: '', runId: '' }
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--workspace') out.workspace = argv[++index] || ''
    else if (arg === '--automation') out.automation = argv[++index] || ''
    else if (arg === '--run-id') out.runId = argv[++index] || ''
  }
  return out
}

function assertWorkspace(workspace) {
  const id = String(workspace || '')
  if (!SLUG.test(id)) throw new Error('A valid --workspace is required.')
  return id
}

const wsDir = (workspace) => path.join(ROOT, 'workspaces', assertWorkspace(workspace))
const runsDir = (workspace) => path.join(wsDir(workspace), 'runs')
const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const staged = `${file}.${process.pid}.tmp`
  fs.writeFileSync(staged, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(staged, file)
}

function readAutomations(workspace) {
  const raw = readJson(path.join(wsDir(workspace), 'automations.json'), null)
  return Array.isArray(raw?.automations) ? raw : { schema: 1, automations: [] }
}

function patchAutomation(workspace, id, patch) {
  const store = readAutomations(workspace)
  const at = store.automations.findIndex((row) => row?.id === id)
  if (at < 0) return
  store.automations[at] = { ...store.automations[at], ...patch }
  writeJson(path.join(wsDir(workspace), 'automations.json'), store)
}

function parseFrontmatter(text) {
  const raw = String(text || '').replace(/\r\n/g, '\n')
  if (!raw.startsWith('---\n')) return { meta: {}, body: raw }
  const end = raw.indexOf('\n---\n', 4)
  if (end < 0) return { meta: {}, body: raw }
  const meta = {}
  for (const line of raw.slice(4, end).split('\n')) {
    const at = line.indexOf(':')
    if (at > 0) meta[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  }
  return { meta, body: raw.slice(end + 5).trim() }
}

function targetSecrets(workspace) {
  const context = path.join(wsDir(workspace), 'context')
  const out = {}
  const envKey = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9_]/g, '_')
  const raw = readJson(path.join(context, 'runtime-secrets.json'), null)
  const secrets = raw?.secrets && typeof raw.secrets === 'object' ? raw.secrets : {}
  for (const [name, entry] of Object.entries(secrets)) {
    if (entry && typeof entry.value === 'string' && entry.value) {
      out[`ENTITY_RUNTIME_SECRET_${envKey(name)}`] = entry.value
    }
  }
  const tokens = readJson(path.join(context, 'connector-tokens.json'), null)?.tokens || {}
  for (const [name, entry] of Object.entries(tokens)) {
    if (entry && typeof entry.token === 'string' && entry.token) {
      out[`ENTITY_CONNECTOR_TOKEN_${envKey(name)}`] = entry.token
    }
  }
  const oauth = readJson(path.join(context, 'oauth-secrets.json'), null) || {}
  for (const [key, entry] of Object.entries(oauth.tokens || {})) {
    if (entry && typeof entry.refreshToken === 'string' && entry.refreshToken) {
      out[`ENTITY_OAUTH_REFRESH_${envKey(key)}`] = entry.refreshToken
    }
  }
  for (const [provider, client] of Object.entries(oauth.clients || {})) {
    if (client?.clientId) out[`ENTITY_OAUTH_CLIENT_ID_${envKey(provider)}`] = String(client.clientId)
    if (client?.clientSecret) out[`ENTITY_OAUTH_CLIENT_SECRET_${envKey(provider)}`] = String(client.clientSecret)
  }
  return out
}

function acquireLock(workspace) {
  const dir = path.join(ROOT, 'locks', `${assertWorkspace(workspace)}.lock`)
  const owner = path.join(dir, 'owner.json')
  const tryMake = () => {
    fs.mkdirSync(path.dirname(dir), { recursive: true })
    fs.mkdirSync(dir)
    fs.writeFileSync(owner, JSON.stringify({ pid: process.pid, at: Date.now() }))
    return true
  }
  try {
    if (tryMake()) return () => fs.rmSync(dir, { recursive: true, force: true })
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error
  }
  let held = null
  try {
    held = JSON.parse(fs.readFileSync(owner, 'utf8'))
  } catch {
    held = null
  }
  const age = held?.at ? Date.now() - Number(held.at) : Infinity
  let alive = false
  if (held?.pid) {
    try {
      process.kill(Number(held.pid), 0)
      alive = true
    } catch {
      alive = false
    }
  }
  if (!alive && age > RUN_TIMEOUT_MS) {
    fs.rmSync(dir, { recursive: true, force: true })
    if (tryMake()) return () => fs.rmSync(dir, { recursive: true, force: true })
  }
  return null
}

async function runAutomation({ workspace, record, runId, manual = false, occurrence = '', late = false, context = '' }) {
  const dir = wsDir(workspace)
  const entityRaw = fs.readFileSync(path.join(dir, 'entities', `${record.entity}.md`), 'utf8')
  const { meta, body } = parseFrontmatter(entityRaw)
  const harness = String(meta.harness || 'pi')
  const model = String(record.model || meta.model || '')
  const alias = readJson(path.join(ROOT, 'runtime-targets', `${workspace}.json`), null)?.alias || ''
  const rawHome = String(meta.dir || '~')
  const targetDir = rawHome === '~' ? os.homedir() : rawHome.startsWith('~/') ? path.join(os.homedir(), rawHome.slice(2)) : rawHome
  const cwd = fs.existsSync(targetDir) ? targetDir : os.homedir()
  const startedAt = new Date().toISOString()
  const runFile = path.join(runsDir(workspace), `${runId}.jsonl`)
  fs.mkdirSync(path.dirname(runFile), { recursive: true })
  let seq = 0
  const append = (kind, data) => {
    seq += 1
    fs.appendFileSync(runFile, `${JSON.stringify({ runId, workspace, seq, at: new Date().toISOString(), kind, data })}\n`, 'utf8')
  }
  const parsedSteps = new Map()
  const dirtySteps = new Set()
  let stepTimer = null
  const flushSteps = () => {
    if (!dirtySteps.size) return
    for (const key of [...dirtySteps]) {
      const step = parsedSteps.get(key)
      if (step) append('step', { ...step })
    }
    dirtySteps.clear()
  }
  const scheduleSteps = () => {
    if (stepTimer) return
    stepTimer = setTimeout(() => {
      stepTimer = null
      flushSteps()
    }, 200)
  }

  const brief = [
    body,
    `## Runtime target\nYou are running directly on ${alias || 'the target machine'} (${os.hostname()}). Workspace root: ${dir}. Workspace artifacts folder: ${path.join(dir, 'artifacts')}. Granted context files, if any, are under ${path.join(dir, 'context')} (mode 0600). Granted secrets are in the environment as ENTITY_RUNTIME_SECRET_<NAME> (custom secrets) and ENTITY_CONNECTOR_TOKEN_<KEY> / ENTITY_OAUTH_* (connector grants). Never print secret values.`,
    noteFor(record),
  ]
    .filter(Boolean)
    .join('\n\n')

  append('state', {
    status: 'running',
    entity: record.entity,
    harness,
    dir: cwd,
    prompt: record.prompt,
    automation: record.id,
    trigger: manual ? 'manual' : 'schedule',
    occurrence: manual ? '' : occurrence,
    caughtUpFrom: !manual && late ? occurrence : '',
    startedAt,
    remote: { alias, machine: alias },
  })
  if (!manual) {
    patchAutomation(workspace, record.id, {
      lastFiring: { occurrence, at: startedAt, outcome: 'started', reason: '', runId },
      lastRun: { runId, at: startedAt, ok: true, ms: 0, caughtUpFrom: late ? occurrence : '' },
    })
  } else {
    patchAutomation(workspace, record.id, {
      lastRun: { runId, at: startedAt, ok: true, ms: 0, caughtUpFrom: '' },
    })
  }

  const promptText = context ? `${context}\n\n${String(record.prompt || '')}` : String(record.prompt || '')
  const spec = streamInvocation(harness, brief, promptText, model)
  const parser = createParser(harness, {
    onStep: ({ step }) => {
      if (!step) return
      parsedSteps.set(step.seq, { ...step })
      dirtySteps.add(step.seq)
      scheduleSteps()
    },
  })
  const env = { ...process.env, ...targetSecrets(workspace), ENTITY_WORKSPACE: workspace, ENTITY_ENTITY: record.entity, ENTITY_RUNTIME: alias }
  let settled = false
  let timedOut = false
  let child
  let timer = null
  const finish = (code, error = '') => {
    if (settled) return
    settled = true
    if (timer) clearTimeout(timer)
    if (stepTimer) clearTimeout(stepTimer)
    stepTimer = null
    let parsed = null
    try {
      parsed = parser.finish()
    } catch {
      parsed = null
    }
    if (stepTimer) clearTimeout(stepTimer)
    stepTimer = null
    const endedAt = new Date().toISOString()
    const ms = Math.max(0, Date.parse(endedAt) - Date.parse(startedAt))
    const failure = error || (parsed?.error && code !== 0 ? String(parsed.error) : '')
    const success = code === 0 && !failure && !timedOut
    const answer = parsed?.answer ? String(parsed.answer) : ''
    if (answer) append('stdout', answer)
    flushSteps()
    if (failure) append('state', { status: 'error', error: failure, endedAt })
    append('exit', {
      code,
      ms,
      endedAt,
      canceled: timedOut,
      stoppedBy: timedOut ? 'timeout' : '',
      error: failure,
      ...(parsed?.usage ? { usage: parsed.usage } : {}),
      ...(parsed?.model ? { model: parsed.model } : {}),
      ...(Number.isFinite(parsed?.costUsd) ? { costUsd: parsed.costUsd } : {}),
      ...(parsed?.compactions ? { compactions: parsed.compactions } : {}),
      ...(parsed?.stepsDropped ? { stepsDropped: parsed.stepsDropped } : {}),
    })
    patchAutomation(workspace, record.id, {
      lastRun: {
        runId,
        at: startedAt,
        ok: success,
        ms,
        exit: code,
        canceled: timedOut,
        stoppedBy: timedOut ? 'timeout' : '',
        caughtUpFrom: !manual && late ? occurrence : '',
      },
    })
    if (!manual) {
      patchAutomation(workspace, record.id, {
        lastFiring: { occurrence: occurrence || startedAt, at: startedAt, outcome: success ? 'started' : 'failed', reason: success ? '' : failure || 'exit ' + code, runId },
      })
    }
  }

  try {
    child = spawn(spec.cmd, spec.argv, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
  } catch (error) {
    finish(1, String(error?.message || error))
    return
  }
  timer = setTimeout(() => {
    timedOut = true
    try {
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 5000).unref?.()
    } catch {
      /* already gone */
    }
  }, RUN_TIMEOUT_MS)
  timer.unref?.()
  child.on('error', (error) => finish(1, String(error?.message || error)))
  child.stdout.on('data', (chunk) => {
    const text = String(chunk)
    if (!text) return
    parser.push(text)
    scheduleSteps()
  })
  child.stderr.on('data', (chunk) => append('stderr', String(chunk)))
  child.on('close', (code, signal) => {
    const reason = signal ? `stopped (${signal})` : ''
    finish(Number.isFinite(Number(code)) && code !== null ? Number(code) : signal ? 1 : 0, reason)
  })
  if (spec.stdin) child.stdin.end(spec.stdin)
  else child.stdin.end()
}

async function tick(workspace) {
  const id = assertWorkspace(workspace)
  const release = acquireLock(id)
  if (!release) return { skipped: 'locked', workspace: id, results: [] }
  try {
    const config = readJson(path.join(ROOT, 'runtime-targets', `${id}.json`), null)
    const alias = String(config?.alias || '')
    const store = readAutomations(id)
    const byId = new Map(store.automations.filter((row) => row?.id).map((row) => [row.id, row]))
    const at = new Date()
    const jobs = []
    const handled = new Set()

    const inboundDir = path.join(wsDir(id), 'inbound')
    let inboundFiles = []
    try {
      inboundFiles = fs.readdirSync(inboundDir).filter((name) => name.endsWith('.json')).sort()
    } catch {
      inboundFiles = []
    }
    for (const name of inboundFiles) {
      const file = path.join(inboundDir, name)
      const request = readJson(file, null)
      try {
        fs.unlinkSync(file)
      } catch {
        /* a concurrent tick is excluded by the lock */
      }
      if (!request?.runId || !request?.automation) continue
      const record = byId.get(request.automation)
      if (!record) continue
      jobs.push({ record, runId: String(request.runId), manual: true, occurrence: '', late: false, context: String(request.context || '') })
      handled.add(record.id)
    }

    if (!config) throw new Error(`No runtime target config for workspace ${id}.`)
    for (const record of store.automations) {
      if (!record || record.status !== 'active' || record.scope === 'shared' || record.sourceMissing) continue
      if (String(record.machine || '') !== alias || handled.has(record.id)) continue
      const owed = owedFiring({ ...record, blocked: false }, at)
      if (!owed || owed.cause) continue
      jobs.push({
        record,
        runId: `r_${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        manual: false,
        occurrence: owed.at.toISOString(),
        late: Boolean(owed.late),
      })
      handled.add(record.id)
    }

    const results = []
    for (const job of jobs) {
      try {
        await runAutomation({ workspace: id, ...job })
        results.push({ workspace: id, id: job.record.id, runId: job.runId, occurrence: job.occurrence, outcome: 'started' })
      } catch (error) {
        const reason = String(error?.message || error).slice(0, 300)
        if (!job.manual) {
          patchAutomation(id, job.record.id, {
            lastFiring: { occurrence: job.occurrence, at: new Date().toISOString(), outcome: 'failed', reason, runId: job.runId },
          })
        }
        results.push({ workspace: id, id: job.record.id, runId: job.runId, outcome: 'failed', reason })
      }
    }
    return { workspace: id, results }
  } finally {
    release()
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.command === 'tick') {
    const answer = await tick(args.workspace)
    console.log(JSON.stringify(answer))
    return
  }
  if (args.command === 'run') {
    const id = assertWorkspace(args.workspace)
    const release = acquireLock(id)
    if (!release) throw new Error('The workspace runtime is busy.')
    try {
      const store = readAutomations(id)
      const record = store.automations.find((row) => row.id === args.automation)
      if (!record) throw new Error('That automation is not in the target workspace.')
      const runId = args.runId || `r_${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
      await runAutomation({ workspace: id, record, runId, manual: true, occurrence: '', late: false })
      console.log(JSON.stringify({ workspace: id, runId, outcome: 'started' }))
    } finally {
      release()
    }
    return
  }
  if (args.command === 'status') {
    const id = assertWorkspace(args.workspace)
    const config = readJson(path.join(ROOT, 'runtime-targets', `${id}.json`), null)
    const runs = fs.existsSync(runsDir(id)) ? fs.readdirSync(runsDir(id)).filter((name) => name.endsWith('.jsonl')) : []
    const artifacts = []
    const walk = (dir, rel = '') => {
      if (!fs.existsSync(dir)) return
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const next = rel ? `${rel}/${entry.name}` : entry.name
        if (entry.isDirectory()) walk(path.join(dir, entry.name), next)
        else artifacts.push({ rel: next, bytes: fs.statSync(path.join(dir, entry.name)).size })
      }
    }
    walk(path.join(wsDir(id), 'artifacts'))
    console.log(
      JSON.stringify({
        workspace: id,
        alias: config?.alias || '',
        version: config?.version || '',
        automations: readAutomations(id).automations.length,
        runs: runs.map((name) => ({ runId: name.replace(/\.jsonl$/, ''), bytes: fs.statSync(path.join(runsDir(id), name)).size })),
        artifacts,
      }),
    )
    return
  }
  throw new Error(`Unknown command "${args.command}".`)
}

main().catch((error) => {
  console.error(String(error?.message || error))
  process.exitCode = 1
})
