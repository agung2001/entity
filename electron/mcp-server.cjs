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
 *
 * Two listeners wear this one handler. `config.port` is the external endpoint a
 * person pastes into a client, so it must not move under them. A team turn gets
 * its own listener on an OS-assigned port instead — see `start()`.
 */
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const crypto = require('node:crypto')
const workspaces = require('./workspace-store.cjs')
const harnesses = require('./harness-store.cjs')
const entities = require('./entity-store.cjs')
const core = require('./platform-core.cjs')
const chats = require('./chat-store.cjs')
const artifacts = require('./artifact-store.cjs')
const teamStore = require('./team-store.cjs')
const threadsProposals = require('./threads-proposals.cjs')
const messageProposals = require('./message-proposals.cjs')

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
    name: 'update_entity',
    title: 'Update entity',
    description:
      'Change an existing entity in place. `startsFrom` sets its starter skills — the "Starts from" list at the top of that entity\'s `/` menu, which is the `starts-from:` line in its file. That list is a bookmark, not a grant: every workspace skill stays reachable either way. harness, model and dir set its config. Fields you omit are left alone, the instructions body is never touched (naming a skill in the body does not make it a starter), and frontmatter this tool does not know (shape, color, mood, description) survives. Requires writes to be enabled in Account → MCP.',
    inputSchema: {
      type: 'object',
      properties: {
        workspace: workspaceArg,
        name: { type: 'string', description: 'Entity file name, e.g. designer.' },
        startsFrom: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Starter skills — the "Starts from" list — as workspace skill names in menu order. Replaces the whole line; [] clears it. A name this workspace does not have is refused, not stored.',
        },
        prefer: {
          type: 'array',
          items: { type: 'string' },
          description: 'Deprecated alias of `startsFrom` (the file key used to be `prefer:`). Use `startsFrom`.',
        },
        harness: {
          type: 'string',
          description: 'Any harness this app can spawn — see Account → Harnesses.',
          enum: harnesses.META.map((meta) => meta.id),
        },
        model: { type: 'string', description: 'Harness model; blank uses its default.' },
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
      'Call this FIRST in the planning turn, before any other action: the rounds, who does which task, and the check. Dispatches nobody. Only the leader may call it.',
    inputSchema: {
      type: 'object',
      properties: {
        intent: { type: 'string', description: 'One sentence: what this turn must land.' },
        done: {
          type: 'string',
          description:
            'The sentence a person would use to call this finished — "both poems exist and name their member". The verdict is judged against it when there is no command.',
        },
        issue: { type: 'string', description: 'Issue key this turn is for, e.g. ENTITY-83.' },
        check: {
          type: 'string',
          description:
            'A command that decides this turn, only if one really does (a test, a build, a file that must exist). Suggested to the person; only the command they approve is ever run.',
        },
        rounds: { type: 'number', description: 'Rounds this plan uses.' },
        steps: {
          type: 'array',
          description: 'One task per step, in order; the same round may run in parallel.',
          items: {
            type: 'object',
            properties: {
              round: { type: 'number' },
              parallel: { type: 'boolean' },
              who: { description: 'A member name, or an array of names doing it together.' },
              role: { type: 'string' },
              job: { type: 'string', description: 'The task, written to be read by the doer.' },
              after: {
                type: 'array',
                items: { type: 'number' },
                description: '1-based step numbers this one waits for. Defaults to the previous round.',
              },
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
    name: 'send_message',
    title: 'Send a message',
    description:
      'Write to a teammate or to the lead. Returns immediately: the recipient works in its own session and the answer arrives in your inbox. This is the only way work is dispatched.',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string', description: "A member name, 'lead', or 'team' for everyone." },
        text: { type: 'string', description: 'The whole message: the recipient cannot ask you a question inside it.' },
        task: { type: 'string', description: 'Optional task id this message is about, e.g. t2.' },
      },
      required: ['to', 'text'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'read_inbox',
    title: 'Read your inbox',
    description:
      'Messages addressed to you that you have not read: reports, questions, challenges. Reading marks them read.',
    inputSchema: {
      type: 'object',
      properties: {
        wait: {
          type: 'number',
          description: 'Seconds to wait for something to arrive (at most 120). Omit to read now.',
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'threads_propose',
    title: 'Propose a Threads post',
    description:
      'Offer a draft Thread to the person as a card they can send. This publishes nothing: the post goes out only when they press Post on the card. Use it when asked to write a Threads post — never claim it is posted.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'The post, exactly as it should appear. 500 characters is the limit.' },
        source: { type: 'string', description: 'Where these words came from, e.g. "drafted from the README".' },
        replyTo: { type: 'string', description: 'A Threads post id, when this is a reply rather than a new post.' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    /* Not a write: nothing leaves this machine until a person presses Post. The
       honest annotation is what keeps a client from painting it as a mutation. */
    annotations: { readOnlyHint: true },
  },
  {
    name: 'threads_proposals',
    title: 'Read your pending Threads drafts',
    description:
      'The drafts you proposed on this thread that the person has not sent or dismissed yet, with their ids.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'message_destinations',
    title: 'List message destinations',
    description:
      'Discord channels and Telegram chats a message can be sent to from this workspace, with the connector and destination id to use in message_propose.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'message_propose',
    title: 'Propose a Discord or Telegram message',
    description:
      'Offer a message draft to the person as a card they can send to a Discord channel or Telegram chat. This sends nothing: the message goes out only when they press Send on the card. Use it when asked to send a message — never claim it is sent.',
    inputSchema: {
      type: 'object',
      properties: {
        connector: { type: 'string', enum: ['discord', 'telegram'], description: 'Discord or Telegram.' },
        destination: { type: 'string', description: 'Destination id from message_destinations.' },
        text: { type: 'string', description: 'The message exactly as it should appear.' },
        source: { type: 'string', description: 'Where these words came from, e.g. "drafted from the report".' },
      },
      required: ['connector', 'destination', 'text'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'message_proposals',
    title: 'Read your pending message drafts',
    description: 'The Discord and Telegram messages you proposed on this thread that the person has not sent or dismissed yet.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'wait_for_messages',
    title: 'Wait for messages',
    description:
      'Block until a teammate writes to you, or two minutes pass. This is how a leader waits for its team without guessing.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'task_list',
    title: 'Read the task board',
    description: 'The board as it is now: every task, its owner, its state, what it waits for, and its report.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'task_update',
    title: 'Update a task',
    description:
      'Move one task: start it (`doing`), finish it with a report (`done`), or mark it `failed` with what went wrong.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The task id, e.g. t2.' },
        state: { type: 'string', enum: ['pending', 'doing', 'done', 'failed'] },
        report: { type: 'string', description: 'What you did and verified. Required to finish.' },
        who: { description: 'Reassign the task to a member, or an array of members.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'team_verdict',
    title: 'Record the verdict',
    description:
      'Finish the run. If the plan has a command, Entity runs it and `pass` is its exit code. If it has none, `pass` is your judgement against the plan\'s "Done when" — quote the evidence, and never call it verified.',
    inputSchema: {
      type: 'object',
      properties: {
        pass: {
          type: 'boolean',
          description:
            'Your judgement, when there is no command: did the work meet "Done when"? With a command this is ignored — the exit code decides.',
        },
        fails: {
          type: 'array',
          description: 'What failed and how to fix it. Required when the turn did not meet "Done when".',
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
        evidence: {
          type: 'string',
          description:
            'What you looked at: the check output when a command runs, or the passages/files/results you judged. Required when there is no command.',
        },
        next: { type: 'string', description: 'What the next turn should pick up.' },
      },
      required: ['pass'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'shutdown',
    title: 'Shut a teammate down',
    description: 'Close a member\'s session for this run. The transcript stays; the teammate stops taking work.',
    inputSchema: {
      type: 'object',
      properties: { who: { type: 'string', description: 'The member name.' } },
      required: ['who'],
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

/* Two listeners, because they answer two different questions.
 *
 *   account — the endpoint in an MCP client's config. It must stay on
 *             `config.port`, so a busy port is a real error to report.
 *   team    — exists only for harness children this process spawned. It asks the
 *             OS for a free port, which is what lets two Entity windows run a
 *             team at once: `npm run dev` and the packaged app share
 *             `~/.entity`, so they share `config.port` too.
 *
 * Paid for once: the app ran a team in the dev server, the packaged app was
 * launched and ran another, and that second turn died with "Port 4781 is
 * already in use" — a turn losing its tools because a *sibling window* owned a
 * fixed number. A team turn must never wait on a number someone else picked.
 */
let listeners = { account: null, team: null }

/* Every bind and unbind is one task in this chain. `start()` used to check a
 * `server` variable that was only set from the `listening` callback, so two
 * members dispatched in the same tick both opened a socket; the loser's failed
 * bind then cleared the handle on the listener that *did* open, leaving the port
 * held by something no code could close. Serialise, and every caller re-checks.
 */
let chain = Promise.resolve()

let state = { running: false, error: '', startedAt: '', teamPort: 0 }

function urlFor(port = config.port) {
  return `http://127.0.0.1:${port}/mcp`
}

/** One task after the last one, whether that one settled or threw. */
function enqueue(task) {
  const next = chain.then(task, task)
  chain = next.then(
    () => {},
    () => {},
  )
  return next
}

function status() {
  return {
    name: NAME,
    enabled: config.enabled,
    running: state.running,
    bound: state.running,
    port: config.port,
    url: urlFor(),
    /* Ephemeral, per process, and only up while a team turn needs it. Reported
       so a stuck turn traces to a socket instead of to a guess. */
    teamPort: state.teamPort,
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
    /* the starter skills ("Starts from") in `/` menu order — part of the summary
       so an agent never has to dig them out of raw frontmatter */
    startsFrom: entity.startsFrom || [],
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
  /* The caller's own name. `?member=` is only ever set by the app when it
     starts a teammate's session, and it must name somebody on the roster: this
     is what stops a member from writing as the lead. */
  const member = String(ctx?.member || '').trim()
  if (member && !team.members.some((entry) => entry.name === member)) {
    throw new Error(TEAM_ONLY)
  }
  return { record, team, threadId, member, lead: member ? member : team.leader }
}

/** The supervisor, lazily: it owns chat turns and would cycle at load time. */
const teamRuntime = () => require('./team-runtime.cjs')

/** A leader-only tool: the plan and the verdict are not a member's to write. */
function requireLead(ctx) {
  if (ctx.member) {
    throw new Error(`Only ${ctx.team.leader}, the leader, may do that.`)
  }
}

/** The directory the team's work happens in: the thread's own, scratch or not. */
function teamDir(record, threadId) {
  const thread = chats.read({ workspace: record.id, id: threadId })
  return thread?.dir || path.join(record.path, '.work', String(threadId))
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

    case 'update_entity': {
      requireWrite()
      const workspace = resolveWorkspace(args.workspace)
      const patch = {}
      for (const key of ['harness', 'model', 'dir']) {
        if (args[key] !== undefined) patch[key] = String(args[key])
      }
      if (args.startsFrom !== undefined || args.prefer !== undefined) {
        const value = args.startsFrom !== undefined ? args.startsFrom : args.prefer
        if (!Array.isArray(value)) {
          throw new Error('startsFrom must be an array of skill names, e.g. ["design-maka"].')
        }
        patch.startsFrom = value.map((name) => String(name ?? '').trim()).filter(Boolean)
      }
      if (!Object.keys(patch).length) {
        throw new Error('Nothing to update. Pass startsFrom, harness, model or dir.')
      }
      /* the command layer, not the store: validation, containment and the audit
         row for an entity write live in one place (`platform-core` docs say so) */
      const result = core.call('entity.setFields', { workspace, name: args.name, patch })
      if (!result.ok) throw new Error(result.error)
      const saved = entities.read(workspace, String(args.name))
      return {
        ...summaryOf(saved),
        changed: result.data.changed,
        stamp: result.data.stamp,
      }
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
      const ctxTeam = teamContext(ctx)
      const { record, team, threadId } = ctxTeam
      requireLead(ctxTeam)
      /* The plan on disk is what the person approved; a leader that rewrites it
         would be editing the answer it was given. */
      const current = teamStore.readPlan(record, threadId)
      if (current?.approvedAt && !teamStore.readVerdict(record, threadId)) {
        return { error: 'the plan is approved; execute it as written' }
      }
      const plan = teamStore.validatePlan(
        { ...args, check: team.check, checkIdea: args.check },
        team,
      )
      teamStore.writePlan(record, threadId, plan)
      return { ok: true, plan, tasks: teamStore.planToTasks(plan).map((task) => task.id) }
    }

    case 'send_message': {
      const { record, team, threadId, lead } = teamContext(ctx)
      const to = String(args.to || '').trim()
      const text = String(args.text || '').trim()
      if (!text) throw new Error('A message needs a body.')
      /* A task id is a convenience, not the delivery: the recipient already has
         the board, and naming a task that does not exist would be a lie. */
      const task = String(args.task || '').trim()
      if (task) {
        const board = teamStore.readTasks(record, threadId)
        if (!board.tasks.some((entry) => entry.id === task)) {
          throw new Error(`There is no task ${task} on this board.`)
        }
      }
      const sent = teamRuntime().post({ record, threadId, from: lead, to, text, kind: 'text' })
      return Array.isArray(sent.to)
        ? { ok: true, to: sent.to, queued: true }
        : { ok: true, to: sent.to, at: sent.at, queued: true }
    }

    case 'read_inbox': {
      const { record, threadId, lead } = teamContext(ctx)
      const wait = Number(args.wait)
      if (Number.isFinite(wait) && wait > 0) {
        const result = await teamRuntime().waitForMessages({
          record,
          threadId,
          name: lead,
          seconds: wait,
        })
        return { messages: result.messages, ...(result.waiting ? { waiting: true } : {}) }
      }
      return { messages: teamStore.takeInbox(record, threadId, lead) }
    }

    case 'threads_propose': {
      const threadId = String(ctx?.team || '')
      if (!threadId) {
        throw new Error(
          'A Threads draft is proposed inside a conversation, and this request names none.',
        )
      }
      const proposal = threadsProposals.propose({
        threadId,
        workspace: String(ctx?.ws || ''),
        text: args.text,
        source: args.source,
        replyTo: args.replyTo,
      })
      /* The card is painted by the window from the turn's proposals, so the harness
         only needs to know it landed — and that saying "posted" would be a lie. */
      return {
        ok: true,
        proposal: { id: proposal.id, characters: [...proposal.text].length },
        note: 'Proposed. It appears as a card the person can post; nothing has been sent to Threads.',
      }
    }

    case 'threads_proposals': {
      const threadId = String(ctx?.team || '')
      if (!threadId) return { proposals: [] }
      return {
        proposals: threadsProposals.listFor(threadId).map((held) => ({
          id: held.id,
          characters: [...held.text].length,
          text: held.text,
          source: held.source,
        })),
      }
    }

    case 'message_destinations': {
      const workspace = String(ctx?.ws || '')
      if (!workspace) return { destinations: [] }
      const calls = require('./connectors/registry.cjs').calls()
      const destinations = []
      try {
        const read = calls['discord.read']
        const answer = typeof read === 'function' ? read({ workspace }) : { destinations: [] }
        for (const row of answer?.destinations || []) {
          if (!row.secret?.configured || row.last?.state === 'gone') continue
          destinations.push({ connector: 'discord', destination: row.id, label: row.label, kind: 'channel' })
        }
      } catch {
        /* a missing connector contributes no destinations */
      }
      try {
        const read = calls['telegram.read']
        const answer = typeof read === 'function' ? read({ workspace }) : { configured: false, chats: [] }
        for (const row of answer?.configured ? answer?.chats || [] : []) {
          if (['unreachable', 'cannot-post'].includes(row.last?.state)) continue
          destinations.push({
            connector: 'telegram',
            destination: row.id,
            label: row.label,
            kind: row.kind || 'chat',
            username: row.username || '',
          })
        }
      } catch {
        /* a missing connector contributes no destinations */
      }
      return { destinations }
    }

    case 'message_propose': {
      const threadId = String(ctx?.team || '')
      if (!threadId) {
        throw new Error('A message draft is proposed inside a conversation, and this request names none.')
      }
      const proposal = messageProposals.propose({
        threadId,
        workspace: String(ctx?.ws || ''),
        connector: args.connector,
        destination: args.destination,
        text: args.text,
        source: args.source,
      })
      return {
        ok: true,
        proposal: {
          id: proposal.id,
          connector: proposal.connector,
          destination: proposal.destination,
          characters: [...proposal.text].length,
        },
        note: 'Proposed. It appears as a card the person can send; nothing has been sent yet.',
      }
    }

    case 'message_proposals': {
      const threadId = String(ctx?.team || '')
      if (!threadId) return { proposals: [] }
      return {
        proposals: messageProposals.listFor(threadId).map((held) => ({
          id: held.id,
          connector: held.connector,
          destination: held.destination,
          characters: [...held.text].length,
          text: held.text,
          source: held.source,
        })),
      }
    }

    case 'wait_for_messages': {
      const { record, threadId, lead } = teamContext(ctx)
      const result = await teamRuntime().waitForMessages({ record, threadId, name: lead })
      return {
        messages: result.messages,
        ...(result.waiting ? { waiting: true, hint: 'Nobody wrote. Send a message or write the verdict.' } : {}),
        ...(result.closed ? { closed: true } : {}),
      }
    }

    case 'task_list': {
      const { record, threadId } = teamContext(ctx)
      const board = teamStore.readTasks(record, threadId)
      return {
        check: board.check,
        tasks: board.tasks.map((task) => ({
          id: task.id,
          title: task.title,
          who: task.who,
          state: task.state,
          after: task.after,
          startedAt: task.startedAt,
          endedAt: task.endedAt,
          report: task.report ? task.report.slice(0, 2_000) : '',
        })),
      }
    }

    case 'task_update': {
      const { record, team, threadId, lead } = teamContext(ctx)
      const board = teamStore.readTasks(record, threadId)
      const id = String(args.id || '').trim()
      if (!board.tasks.some((entry) => entry.id === id)) {
        throw new Error(`There is no task ${id} on this board.`)
      }
      /* A member may move its own tasks and nobody else's: the board is the
         team's shared state, and one teammate rewriting another's row is how a
         board stops being believable. */
      if (ctx.member) {
        const task = board.tasks.find((entry) => entry.id === id)
        if (!task.who.includes(ctx.member)) {
          throw new Error(`${id} is not yours. Its owners: ${task.who.join(', ')}.`)
        }
        if (args.who !== undefined) throw new Error(`${id} is not yours to reassign.`)
      }
      if (args.who !== undefined) {
        const names = (Array.isArray(args.who) ? args.who : [args.who]).map(String)
        const known = new Set([team.leader, ...team.members.map((entry) => entry.name)])
        const unknown = names.filter((name) => !known.has(name))
        if (unknown.length) throw new Error(`Not on this team: ${unknown.join(', ')}.`)
      }
      const next = teamStore.applyTask(board, id, { ...args, by: lead })
      teamStore.writeTasks(record, threadId, next)
      const task = next.tasks.find((entry) => entry.id === id)
      /* Dispatching is the lead's, and the board starting is what starts the
         sessions: a task moved to `doing` for somebody idle wakes them. */
      if (!ctx.member && task.state === 'doing') {
        for (const name of task.who) {
          if (name !== team.leader) {
            teamRuntime().post({
              record,
              threadId,
              from: lead,
              to: name,
              kind: 'task',
              text: `Task ${task.id} is yours now: ${task.title}`,
            })
          }
        }
      }
      return { ok: true, task }
    }

    case 'team_verdict': {
      const ctxTeam = teamContext(ctx)
      const { record, threadId } = ctxTeam
      requireLead(ctxTeam)
      const plan = teamStore.readPlan(record, threadId)
      if (!plan) throw new Error('Write the plan with team_plan before the verdict.')
      const board = teamStore.readTasks(record, threadId)
      const cmd = String(plan.check || ctxTeam.team.check || '').trim()
      /* Two kinds of proof, and the verdict never claims the stronger one.
       *
       *   a command → Entity runs it, the exit code is the verdict
       *   no command → the leader's judgement against the plan's own "Done when"
       *
       * The command is not an exit code typed by a model, and a judgement is not
       * dressed as verification: `proof` says which one this is. */
      const base = { tasks: board.tasks.map((task) => ({ id: task.id, state: task.state, who: task.who })) }
      let verdict
      if (cmd) {
        const check = await teamRuntime().runCheck({ cwd: teamDir(record, threadId), cmd })
        verdict = {
          ...teamStore.verdictOf({
            ...args,
            check: { cmd: check.cmd, exit: check.exit, ran: true },
            evidence: String(args.evidence || '').trim() || check.output.slice(-1_500),
            pass: check.exit === 0,
          }),
          proof: 'command',
          check: {
            cmd: check.cmd,
            exit: check.exit,
            ran: true,
            output: check.output,
            ms: check.ms,
            cwd: check.cwd,
            runBy: 'entity',
            at: new Date().toISOString(),
          },
          ...base,
        }
      } else {
        verdict = { ...teamStore.judgementOf(args, plan), by: ctxTeam.team.leader, ...base }
      }
      teamStore.writeVerdict(record, threadId, verdict)
      /* A run with a verdict is over: nothing else starts, and the next request
         in this thread plans again. */
      teamRuntime().close({ record, threadId })
      return { ok: true, verdict }
    }

    case 'shutdown': {
      const ctxTeam = teamContext(ctx)
      const { record, team, threadId } = ctxTeam
      requireLead(ctxTeam)
      const who = String(args.who || '').trim()
      const member = team.members.find((entry) => entry.name === who)
      if (!member) throw new Error(`"${who}" is not on this team.`)
      const state = teamStore.readState(record, threadId)
      const entry = teamStore.memberOf(state, who)
      if (entry.session) {
        try {
          chats.cancel({ workspace: record.id, id: entry.session })
        } catch {
          /* a session that already ended is not a failure to shut one down */
        }
      }
      teamStore.setMember(record, threadId, who, { closed: true, state: 'idle' })
      return { ok: true, who }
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
    member: url.searchParams.get('member') || '',
    ws: url.searchParams.get('ws') || '',
    teamToken: String(req.headers['x-entity-team-token'] || '') || url.searchParams.get('t') || '',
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

/** The sentence a person reads when their port is taken. In a two-window setup
    the holder is almost always the other window, so name that instead of asking
    a stranger to go shopping for a port number. */
function busyPort(port) {
  return `Port ${port} is already in use — usually another Entity window running its own MCP server. Set a different port here, or close that window.`
}

function errorText(error, port) {
  return error?.code === 'EADDRINUSE' ? busyPort(port) : String(error?.message || error)
}

/** The team listener asks for port 0, so it has no number to name in a sentence:
    its failure is about this machine, not about a port a person could change. */
function teamErrorText(error) {
  return `The team tools could not start on this machine (${String(error?.message || error)}).`
}

/** One loopback listener. `0` means the OS picks a free port. */
function bind(port) {
  return new Promise((resolve) => {
    const next = http.createServer((req, res) => {
      handler(req, res).catch((error) => {
        if (!res.headersSent) sendJson(res, 500, { error: String(error?.message || error) })
        else res.end()
      })
    })
    const failed = (error) => {
      next.removeListener('listening', listening)
      try {
        next.close()
      } catch {
        /* never listened */
      }
      resolve({ server: null, error, port })
    }
    const listening = () => {
      next.removeListener('error', failed)
      /* A listener that dies after it is up must not take the app with it: an
         unhandled 'error' event is a crash, and a crash loses every turn. */
      next.on('error', (error) => {
        state.error = String(error?.message || error)
      })
      /* **A tool endpoint must not outlive its reason to exist.** Every local turn
         now gets the proposal listener (not only a team turn), and a listening
         socket holds the event loop open — so `node --test` never exited once a
         turn had run, and four chat suites hung for minutes instead of seconds.
         `unref` keeps the port answering while anything else is alive and lets the
         process end when nothing is. */
      try {
        next.unref?.()
      } catch {
        /* not a Node server (a test double) */
      }
      resolve({ server: next, error: null, port: next.address().port })
    }
    next.once('error', failed)
    next.once('listening', listening)
    try {
      next.listen(port, '127.0.0.1')
    } catch (error) {
      failed(error)
    }
  })
}

async function boot({ team = false } = {}) {
  /* A team turn needs its tools, so it brings its own listener up even when the
     account's own MCP switch is off; `teamEntry` is the only caller that says
     so. */
  if (config.enabled && !listeners.account) {
    const bound = await bind(config.port)
    if (bound.server) {
      listeners.account = bound.server
      state.running = true
      state.error = ''
      state.startedAt = new Date().toISOString()
    } else {
      state.running = false
      state.startedAt = ''
      state.error = errorText(bound.error, config.port)
    }
  }
  if (team && !listeners.team) {
    /* 0, never `config.port`: this one is answered by this process alone, so it
       has no reason to want a number that another process may already hold. */
    const bound = await bind(0)
    if (bound.server) {
      listeners.team = bound.server
      state.teamPort = bound.port
    } else {
      state.teamPort = 0
      /* The team listener is the one a turn cannot do without, so its failure is
         the sentence the turn reports. */
      state.error = teamErrorText(bound.error)
    }
  }
  return status()
}

function start(options = {}) {
  return enqueue(() => boot(options))
}

function close(server) {
  if (!server) return Promise.resolve()
  return new Promise((resolve) => {
    try {
      server.close(() => resolve())
    } catch {
      resolve()
    }
  })
}

function stop() {
  return enqueue(async () => {
    const current = [listeners.account, listeners.team].filter(Boolean)
    listeners = { account: null, team: null }
    state.running = false
    state.startedAt = ''
    state.teamPort = 0
    await Promise.all(current.map(close))
  })
}

/* The MCP switch is about the external endpoint only: turning it on or off is
   not a reason to cut a harness off mid-task, so a live team keeps its port. */
function stopAccount() {
  return enqueue(async () => {
    const current = listeners.account
    listeners.account = null
    state.running = false
    state.startedAt = ''
    await close(current)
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
  await stopAccount()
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
 * A team turn needs its three tools, so it brings a listener up even when the
 * account's own MCP switch is off — `start({ team: true })` is that exception,
 * and this is its only caller. It binds port 0, so the URL here carries the port
 * this process actually got, not `config.port`: a sibling Entity window is
 * entitled to own that one.
 *
 * ponytail: one endpoint, one bearer. A leader therefore also reaches the
 * ordinary workspace tools (`list_chats`, `create_entity`) on the same bearer,
 * which is acceptable while the leader is a harness this person chose. The
 * upgrade is a per-team endpoint and token that serves only the team tools.
 */
async function teamEntry({ record, threadId, member = '' }) {
  await start({ team: true })
  if (!listeners.team) throw new Error(state.error || 'The team tools could not start.')
  const token = teamStore.ensureToken(record, threadId)
  return {
    /* `type` is not decoration: a remote entry without it is a stdio server
       with no command, and the client drops it before the model ever sees the
       tools. */
    type: 'http',
    /* The token rides in the query as well as the header. A harness that only
       carries a bearer (codex) and one that carries headers (claude) then reach
       the same door, instead of one of them silently losing its team. */
    url: `${urlFor(state.teamPort)}?team=${encodeURIComponent(threadId)}&ws=${encodeURIComponent(record.id)}&t=${token}${
      member ? `&member=${encodeURIComponent(member)}` : ''
    }`,
    headers: {
      Authorization: `Bearer ${config.token}`,
      'x-entity-team-token': token,
    },
  }
}

/**
 * The proposal endpoint for an **ordinary** thread turn.
 *
 * `teamEntry` carries a per-thread team token because a teammate must not write as
 * the lead. A plain turn needs none of that: it gets the shared bearer and a `?t=`
 * that names only the thread, which is enough to scope `threads_propose` to the
 * conversation it was made in and to refuse a call that names another.
 *
 * The listener is the team one — an OS-assigned port this process owns — because a
 * turn's tools must not depend on whether the external MCP switch is on. A person who
 * never enabled that endpoint still gets a card they can post.
 */
async function threadEntry({ record, threadId }) {
  await start({ team: true })
  if (!listeners.team) throw new Error(state.error || 'The proposal tools could not start.')
  return {
    type: 'http',
    url: `${urlFor(state.teamPort)}?team=${encodeURIComponent(String(threadId || ''))}&ws=${encodeURIComponent(String(record?.id || ''))}`,
    headers: { Authorization: `Bearer ${config.token}` },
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
  threadEntry,
}
