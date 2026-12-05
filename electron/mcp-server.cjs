/**
 * Entity's own MCP server.
 *
 * A loopback-only Streamable HTTP endpoint that exposes this workspace repo to
 * an MCP client (Claude Code, pi, Codex, an IDE). It is not the workspace MCP
 * pool: that pool is what Entity consumes. This is the opposite direction.
 *
 *   POST http://127.0.0.1:4781/mcp
 *   Authorization: Bearer <token>
 *
 * The token and port live in ~/.entity/mcp-server.json, mode 0600. Writes are
 * opt-in; with them off, every tool is a read.
 */
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const crypto = require('node:crypto')
const workspaces = require('./workspace-store.cjs')
const harnesses = require('./harness-store.cjs')
const entities = require('./entity-store.cjs')
const chats = require('./chat-store.cjs')
const artifacts = require('./artifact-store.cjs')
const teamStore = require('./team-store.cjs')

const CONFIG_FILE = path.join(workspaces.ROOT, 'mcp-server.json')
const DEFAULT_PORT = 4781
const MAX_BODY = 2 * 1024 * 1024
const PROTOCOL = '2024-11-05'
const NAME = 'entity'

const workspaceArg = {
  type: 'string',
  description: 'Workspace id. Optional when this machine has only one workspace.',
}

const TOOL_DEFS = [
  {
    name: 'list_workspaces',
    title: 'List workspaces',
    description: 'List every Entity workspace on this machine, with its id, label, path and counts.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_workspace',
    title: 'Get workspace',
    description: 'Read one workspace record, including its shared context and MCP strictness.',
    inputSchema: {
      type: 'object',
      properties: { workspace: workspaceArg },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list_entities',
    title: 'List entities',
    description: 'List the entity files in a workspace with harness, model, summary and problems.',
    inputSchema: {
      type: 'object',
      properties: { workspace: workspaceArg },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_entity',
    title: 'Get entity',
    description: 'Read one entity file: instructions, rules, harness, model and working directory.',
    inputSchema: {
      type: 'object',
      properties: { workspace: workspaceArg, name: { type: 'string', description: 'Entity file name.' } },
      required: ['name'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'create_entity',
    title: 'Create entity',
    description:
      'Create a new entity Markdown file. Requires writes to be enabled in Account → MCP.',
    inputSchema: {
      type: 'object',
      properties: {
        workspace: workspaceArg,
        name: { type: 'string', description: 'Lowercase file name, e.g. review-scout.' },
        harness: {
          type: 'string',
          description: 'Any harness this app can spawn — see Account → Harnesses.',
          enum: harnesses.META.map((meta) => meta.id),
        },
        model: { type: 'string', description: 'Harness model; blank uses its default.' },
        description: { type: 'string', description: 'Short brief for the new entity.' },
        instructions: { type: 'string', description: 'Full Markdown body; blank writes the brief and a Rules heading.' },
        dir: { type: 'string', description: 'Working directory, e.g. ~/code/project.' },
      },
      required: ['name'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'list_chats',
    title: 'List chats',
    description: 'List every conversation in a workspace, newest first, with title, entity and turn counts.',
    inputSchema: {
      type: 'object',
      properties: { workspace: workspaceArg },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'read_chat',
    title: 'Read chat',
    description: 'Read one conversation file, including its messages and recorded execution steps.',
    inputSchema: {
      type: 'object',
      properties: {
        workspace: workspaceArg,
        id: { type: 'string', description: 'Thread id from list_chats.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list_artifacts',
    title: 'List artifacts',
    description: 'List files on the workspace artifact shelf with kind, size and modified time.',
    inputSchema: {
      type: 'object',
      properties: { workspace: workspaceArg },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'team_plan',
    title: 'Write the team plan',
    description:
      'Call this FIRST in a team turn, before any other action: the rounds, who does which job, and the check. The leader does none of the work itself.',
    inputSchema: {
      type: 'object',
      properties: {
        intent: { type: 'string', description: 'One sentence: what this turn must land.' },
        issue: { type: 'string', description: 'Issue key this turn is for, e.g. ENTITY-83.' },
        check: { type: 'string', description: "The deciding command; defaults to the team's." },
        rounds: { type: 'number', description: 'Rounds this plan uses.' },
        steps: {
          type: 'array',
          description: 'Dispatches in order; the same round may run in parallel.',
          items: {
            type: 'object',
            properties: {
              round: { type: 'number' },
              parallel: { type: 'boolean' },
              who: { description: 'A member name, or an array of names dispatched together.' },
              role: { type: 'string' },
              job: { type: 'string' },
            },
            required: ['round', 'who', 'job'],
          },
        },
        escalate: { type: 'string', description: 'What the next turn should pick up, if the cap is hit.' },
      },
      required: ['intent', 'steps'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'ask_teammate',
    title: 'Ask a teammate',
    description:
      'Give one team member the job and wait for its answer. This is the only way work gets done in a team turn; calls in one message run in parallel.',
    inputSchema: {
      type: 'object',
      properties: {
        who: { type: 'string', description: 'A member name from this team.' },
        job: { type: 'string', description: 'The whole job: a teammate cannot ask a question back.' },
      },
      required: ['who', 'job'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'team_verdict',
    title: 'Record the verdict',
    description:
      'Finish every team turn with this: what the check actually did, what failed, and what is next.',
    inputSchema: {
      type: 'object',
      properties: {
        pass: { type: 'boolean' },
        check: {
          type: 'object',
          properties: {
            cmd: { type: 'string', description: 'The command that ran.' },
            exit: { type: 'number', description: 'Its exit code.' },
            ran: { type: 'boolean', description: 'True only if it really ran.' },
          },
          required: ['cmd', 'exit', 'ran'],
        },
        fails: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              where: { type: 'string' },
              why: { type: 'string' },
              fix: { type: 'string' },
            },
            required: ['where', 'why', 'fix'],
          },
        },
        evidence: { type: 'string', description: 'The output the check printed.' },
        next: { type: 'string' },
      },
      required: ['pass', 'check', 'evidence'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
]

function newToken() {
  return crypto.randomBytes(32).toString('hex')
}

function validPort(value) {
  const port = Number(value)
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : null
}

function loadConfig() {
  let raw = null
  try {
    raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
  } catch {
    raw = null
  }
  const token = /^[a-f0-9]{64}$/i.test(String(raw?.token || '')) ? String(raw.token) : newToken()
  const cfg = {
    schema: 1,
    enabled: raw?.enabled === true,
    port: validPort(raw?.port) || DEFAULT_PORT,
    allowWrite: raw?.allowWrite === true,
    token,
  }
  if (!raw || raw.token !== token) writeConfig(cfg)
  return cfg
}

function writeConfig(cfg) {
  fs.mkdirSync(workspaces.ROOT, { recursive: true })
  const file = `${CONFIG_FILE}.${process.pid}.tmp`
  fs.writeFileSync(file, `${JSON.stringify(cfg, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(file, CONFIG_FILE)
  try {
    fs.chmodSync(CONFIG_FILE, 0o600)
  } catch {
    /* platforms without POSIX modes */
  }
}

let config = loadConfig()
let server = null
let state = { running: false, error: '', startedAt: '' }

function urlFor(port = config.port) {
  return `http://127.0.0.1:${port}/mcp`
}

function status() {
  return {
    name: NAME,
    enabled: config.enabled,
    running: state.running,
    bound: state.running,
    port: config.port,
    url: urlFor(),
    token: config.token,
    allowWrite: config.allowWrite,
    error: state.error,
    startedAt: state.startedAt,
    protocol: PROTOCOL,
    tools: TOOL_DEFS,
    workspaceCount: workspaces.list().length,
  }
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ''))
  const b = Buffer.from(String(right || ''))
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

function authorized(req) {
  const header = String(req.headers.authorization || '')
  const match = header.match(/^Bearer\s+(.+)$/i)
  return Boolean(match && safeEqual(match[1].trim(), config.token))
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    connection: 'close',
    'access-control-allow-origin': '*',
  })
  res.end(body)
}

function respond(req, res, payload) {
  const accept = String(req.headers.accept || '')
  if (accept.includes('text/event-stream') && !accept.includes('application/json')) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'close',
      'access-control-allow-origin': '*',
    })
    res.end(`event: message\ndata: ${JSON.stringify(payload)}\n\n`)
    return
  }
  sendJson(res, 200, payload)
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } }
}

function resolveWorkspace(value) {
  const id = String(value || '').trim()
  if (id) return workspaces.open(id).id
  const list = workspaces.list()
  if (list.length === 1) return list[0].id
  if (!list.length) throw new Error('There is no workspace yet.')
  throw new Error(
    `workspace is required. Available: ${list.map((workspace) => workspace.id).join(', ')}.`,
  )
}

function requireWrite() {
  if (!config.allowWrite) {
    throw new Error('Writes are disabled. Enable "Allow writes" in Account → MCP first.')
  }
}

function summaryOf(entity) {
  return {
    name: entity.name,
    harness: entity.harness,
    model: entity.model,
    summary: entity.summary,
    ok: entity.ok,
    problems: entity.problems,
  }
}

/* ── a leader's team turn ───────────────────────────────────────────
 *
 * The three team tools answer only a request that carries the thread it belongs
 * to (`?team=`) and that thread's own token (`x-entity-team-token`). The bearer
 * still authenticates the connection; the team token is what makes the turn the
 * leader's, so a tool call cannot be replayed for another thread.
 */
const TEAM_ONLY = "This tool only answers a leader's team turn."

function teamContext(ctx) {
  const threadId = String(ctx?.team || '')
  const workspace = String(ctx?.ws || '')
  if (!threadId || !workspace) throw new Error(TEAM_ONLY)
  let record
  try {
    record = workspaces.open(workspace)
  } catch {
    throw new Error(TEAM_ONLY)
  }
  const team = teamStore.readTeam(record, threadId)
  if (!team || !teamStore.checkToken(record, threadId, ctx.teamToken)) throw new Error(TEAM_ONLY)
  return { record, team, threadId }
}

/** The job one teammate gets: its planned steps, the ask, the check, and the rules. */
function teammateJob(plan, team, who, job) {
  const steps = (plan?.steps || []).filter((step) =>
    (Array.isArray(step.who) ? step.who : [step.who]).includes(who),
  )
  const check = plan?.check || team.check || ''
  return [
    ...steps.map(
      (step) => `Round ${step.round}${step.parallel ? ' (parallel)' : ''}: ${step.job}`,
    ),
    String(job || '').trim(),
    ...(check ? [`The check that decides whether this worked is: \`${check}\``] : []),
    'You are running headless: nobody can answer a question back, so do not ask one.',
    'Report what you changed as `path:line` and what you verified.',
  ]
    .filter(Boolean)
    .join('\n\n')
}

async function callTool(name, args = {}, ctx = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new Error('Tool arguments must be an object.')
  }
  switch (name) {
    case 'list_workspaces':
      return workspaces.list().map((workspace) => ({
        id: workspace.id,
        label: workspace.label,
        kind: workspace.kind,
        path: workspace.displayPath,
        createdAt: workspace.createdAt,
        counts: workspace.counts,
      }))

    case 'get_workspace': {
      const record = workspaces.open(resolveWorkspace(args.workspace))
      return {
        id: record.id,
        label: record.label,
        kind: record.kind,
        path: record.displayPath,
        createdAt: record.createdAt,
        context: record.context || '',
        mcpStrict: Boolean(record.mcpStrict),
        counts: record.counts,
      }
    }

    case 'list_entities':
      return entities.list(resolveWorkspace(args.workspace)).map(summaryOf)

    case 'get_entity': {
      const workspace = resolveWorkspace(args.workspace)
      const entity = entities.read(workspace, args.name)
      if (!entity) throw new Error(`No entity called "${args.name}".`)
      return {
        ...summaryOf(entity),
        dir: entity.dir,
        instructions: entity.instructions,
        rules: entity.rules,
        path: entity.displayPath,
      }
    }

    case 'create_entity': {
      requireWrite()
      const workspace = resolveWorkspace(args.workspace)
      const harness = String(args.harness || 'claude')
      if (!entities.HARNESSES.includes(harness)) {
        throw new Error(`harness must be one of ${entities.HARNESSES.join(', ')}.`)
      }
      let created = entities.scaffold({
        workspace,
        name: args.name,
        harness,
        model: args.model || '',
        description: args.description || '',
      })
      if (args.dir || args.instructions) {
        created = entities.write({
          ...created,
          ...(args.dir ? { dir: String(args.dir) } : {}),
          ...(args.instructions ? { instructions: String(args.instructions) } : {}),
        })
      }
      return summaryOf(created)
    }

    case 'list_chats':
      return chats.list({ workspace: resolveWorkspace(args.workspace) })

    case 'read_chat': {
      const thread = chats.read({
        workspace: resolveWorkspace(args.workspace),
        id: args.id,
      })
      if (!thread) throw new Error(`No chat called "${args.id}".`)
      return thread
    }

    case 'list_artifacts':
      return artifacts.list({ workspace: resolveWorkspace(args.workspace) })

    case 'team_plan': {
      const { record, team, threadId } = teamContext(ctx)
      /* The plan on disk is what the person approved; a leader that rewrites it
         would be editing the answer it was given. */
      const current = teamStore.readPlan(record, threadId)
      if (current?.approvedAt && !teamStore.readVerdict(record, threadId)) {
        return { error: 'the plan is approved; execute it as written' }
      }
      const plan = teamStore.validatePlan(args, team)
      teamStore.writePlan(record, threadId, plan)
      return { ok: true, plan }
    }

    case 'ask_teammate': {
      const { record, team, threadId } = teamContext(ctx)
      const plan = teamStore.readPlan(record, threadId)
      if (!plan) return { error: 'no plan' }
      const who = String(args.who || '').trim()
      const names = team.members.map((member) => member.name)
      if (!names.includes(who)) {
        throw new Error(`"${who}" is not on this team. Members: ${names.join(', ')}.`)
      }
      const member = entities.read(record.id, who)
      if (!member) throw new Error(`No entity called "${who}".`)
      /* lazy: `mention-ref` owns a runner and would meet chat-store at load time */
      const mentionRef = require('./mention-ref.cjs')
      const result = await mentionRef.runEntity(
        record,
        member,
        teammateJob(plan, team, who, args.job),
      )
      return result.ok
        ? { who, ok: true, answer: result.answer }
        : { who, ok: false, error: result.error }
    }

    case 'team_verdict': {
      const { record, threadId } = teamContext(ctx)
      if (!teamStore.readPlan(record, threadId)) {
        throw new Error('Write the plan with team_plan before the verdict.')
      }
      const verdict = teamStore.verdictOf(args)
      teamStore.writeVerdict(record, threadId, verdict)
      return { ok: true }
    }

    default:
      throw new Error(`Unknown tool "${name}".`)
  }
}

async function toolResult(name, args, ctx) {
  try {
    const data = await callTool(name, args, ctx)
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      structuredContent: data,
      isError: false,
    }
  } catch (error) {
    return {
      content: [{ type: 'text', text: String(error?.message || error) }],
      isError: true,
    }
  }
}

async function handleRpc(message, ctx = {}) {
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
    return rpcError(message?.id, -32600, 'Invalid Request')
  }
  const id = message.id
  if (id === undefined) return null

  switch (message.method) {
    case 'initialize':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: PROTOCOL,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: NAME, version: '0.1.0' },
          instructions:
            'Entity exposes this workspace repo: workspaces, entities, chats and artifacts. Writes require Allow writes in Account → MCP.',
        },
      }
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} }
    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: TOOL_DEFS } }
    case 'tools/call': {
      const name = String(message.params?.name || '')
      return {
        jsonrpc: '2.0',
        id,
        result: await toolResult(name, message.params?.arguments || {}, ctx),
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${message.method}`)
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new Error('Request body too large.'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'POST, GET, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type, accept, mcp-protocol-version',
      'access-control-max-age': '600',
    })
    res.end()
    return
  }

  const url = new URL(req.url || '/', 'http://127.0.0.1')

  if (req.method === 'GET' && url.pathname === '/') {
    sendJson(res, 200, { name: NAME, endpoint: '/mcp', auth: 'Bearer token required' })
    return
  }

  if (url.pathname !== '/mcp') {
    sendJson(res, 404, { error: 'Not found.' })
    return
  }
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST, OPTIONS')
    sendJson(res, 405, { error: 'Use POST for MCP JSON-RPC.' })
    return
  }
  if (!authorized(req)) {
    res.setHeader('www-authenticate', 'Bearer')
    sendJson(res, 401, { error: 'Unauthorized. Use the bearer token from Account → MCP.' })
    return
  }

  let raw
  try {
    raw = await readBody(req)
  } catch (error) {
    sendJson(res, 413, rpcError(null, -32600, String(error?.message || error)))
    return
  }

  let parsed
  try {
    parsed = JSON.parse(raw || '{}')
  } catch {
    sendJson(res, 400, rpcError(null, -32700, 'Parse error'))
    return
  }

  /* The query names the thread a leader's turn belongs to, and the header is
     that thread's own token. Every other caller leaves both out and gets the
     ordinary workspace tools. */
  const ctx = {
    team: url.searchParams.get('team') || '',
    ws: url.searchParams.get('ws') || '',
    teamToken: String(req.headers['x-entity-team-token'] || ''),
  }

  if (Array.isArray(parsed)) {
    const responses = (await Promise.all(parsed.map((message) => handleRpc(message, ctx)))).filter(
      Boolean,
    )
    if (!responses.length) {
      res.writeHead(202, { 'access-control-allow-origin': '*' })
      res.end()
      return
    }
    respond(req, res, responses)
    return
  }

  const response = await handleRpc(parsed, ctx)
  if (!response) {
    res.writeHead(202, { 'access-control-allow-origin': '*' })
    res.end()
    return
  }
  respond(req, res, response)
}

function start({ team = false } = {}) {
  if (server) return Promise.resolve(status())
  /* A team turn needs its tools, so it brings the listener up even when the
     account's own MCP switch is off; `teamEntry` is the only caller that says
     so. */
  if (!config.enabled && !team) return Promise.resolve(status())
  state.error = ''
  return new Promise((resolve) => {
    const next = http.createServer((req, res) => {
      handler(req, res).catch((error) => {
        if (!res.headersSent) sendJson(res, 500, { error: String(error?.message || error) })
        else res.end()
      })
    })
    next.once('error', (error) => {
      state.running = false
      state.startedAt = ''
      state.error =
        error?.code === 'EADDRINUSE'
          ? `Port ${config.port} is already in use. Pick another port.`
          : String(error?.message || error)
      server = null
      try {
        next.close()
      } catch {
        /* never listened */
      }
      resolve(status())
    })
    next.once('listening', () => {
      server = next
      state.running = true
      state.error = ''
      state.startedAt = new Date().toISOString()
      resolve(status())
    })
    try {
      next.listen(config.port, '127.0.0.1')
    } catch (error) {
      state.running = false
      state.error = String(error?.message || error)
      server = null
      resolve(status())
    }
  })
}

function stop() {
  const current = server
  server = null
  state.running = false
  state.startedAt = ''
  if (!current) return Promise.resolve()
  return new Promise((resolve) => {
    try {
      current.close(() => resolve())
    } catch {
      resolve()
    }
  })
}

async function save({ enabled, port, allowWrite } = {}) {
  const nextPort = validPort(port)
  if (port !== undefined && nextPort === null) {
    throw new Error('The port must be a number between 1024 and 65535.')
  }
  if (enabled !== undefined) config.enabled = Boolean(enabled)
  if (nextPort !== null) config.port = nextPort
  if (allowWrite !== undefined) config.allowWrite = Boolean(allowWrite)
  if (!/^[a-f0-9]{64}$/i.test(config.token)) config.token = newToken()
  writeConfig(config)
  await stop()
  if (config.enabled) await start()
  return status()
}

async function rotate() {
  config.token = newToken()
  writeConfig(config)
  return status()
}

async function test() {
  if (!state.running) {
    return { ok: false, error: 'The MCP server is not running.' }
  }
  const started = Date.now()
  try {
    const response = await fetch(urlFor(), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: `Bearer ${config.token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      }),
    })
    const payload = await response.json()
    if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`)
    const tools = Array.isArray(payload?.result?.tools) ? payload.result.tools.length : 0
    return { ok: true, tools, latencyMs: Date.now() - started }
  } catch (error) {
    return { ok: false, error: String(error?.message || error) }
  }
}

/**
 * The MCP entry a team leader's turn is handed.
 *
 * A team turn needs its three tools, so it brings the listener up even when the
 * account's own MCP switch is off — `start({ team: true })` is that exception,
 * and this is its only caller.
 *
 * ponytail: one endpoint, one bearer. A leader therefore also reaches the
 * ordinary workspace tools (`list_chats`, `create_entity`) on the same bearer,
 * which is acceptable while the leader is a harness this person chose. The
 * upgrade is a per-team endpoint and token that serves only the team tools.
 */
async function teamEntry({ record, threadId }) {
  await start({ team: true })
  if (!state.running) throw new Error(state.error || 'The MCP server could not start.')
  const token = teamStore.ensureToken(record, threadId)
  return {
    url: `${urlFor()}?team=${encodeURIComponent(threadId)}&ws=${encodeURIComponent(record.id)}`,
    headers: {
      Authorization: `Bearer ${config.token}`,
      'x-entity-team-token': token,
    },
  }
}

if (config.enabled) start().catch(() => {})

module.exports = {
  CONFIG_FILE,
  DEFAULT_PORT,
  TOOL_DEFS,
  status,
  start,
  stop,
  save,
  rotate,
  test,
  callTool,
  teamEntry,
}
