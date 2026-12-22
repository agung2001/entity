/**
 * The server's orca-board, reached through Entity's own ssh tunnel (ENTITY-111).
 *
 * A server board listens on `127.0.0.1:17768` with no login: the only way in is an
 * ssh tunnel. orca-board's laptop board used to hold those tunnels (`./orca.sh`)
 * and proxy every call through its hub on `127.0.0.1:17767`, which is why a
 * dispatch failed whenever that board was not running. Entity now opens the
 * tunnel itself, for one call, and closes it after:
 *
 *   ssh -N -L 127.0.0.1:<free port>:127.0.0.1:17768 <host>
 *
 * `<host>` is an ssh host from the person's `~/.ssh/config` — the same names the
 * Machines page lists — so keys stay in the ssh agent and nothing is stored here.
 * The name reaches argv only after `HOST_RE` (no leading `-`, so it can never be
 * read as an option).
 *
 * Five calls, each a route the server board already serves:
 *
 *   spawn   POST /api/spawn {parent, repo} → the job id (a running job for the same
 *           parent answers 409 with its id, which is the same answer)
 *   job     GET  /api/spawn/:id → status and clusters (name, issues, status, pr)
 *   state   GET /api/state → every running cluster, with the dialog one of them is
 *           stopped on (`waitingInput`: terminal, title, detail, options)
 *   answer  POST /api/terminals/:handle/answer {option} → the keys the board sends
 *           for that dialog. Without it a spawner that asks for a permission waits
 *           for ever: the agent is alive, the job says "running", and nothing moves.
 *   health  GET /api/health → role, host, version
 *
 * Every POST carries `Content-Type: application/json` and `X-Orca-Board: 1` (the
 * board's CSRF check), and the `Host` is loopback (its DNS-rebinding guard).
 *
 * `ENTITY_ORCA_BOARD_ORIGIN` points every call at one origin and skips ssh — for the
 * fake board in tests and the demo, the same way `ENTITY_THREADS_ORIGIN` does.
 */
const net = require('node:net')
const { spawn: spawnChild } = require('node:child_process')

const BOARD_PORT = 17768
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/
/* A terminal handle goes into a URL path, so it may not carry a slash or a dot-dot:
   the same shape the board hands out (`term_29286b7a-481d-…`). */
const HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/

const TUNNEL_TIMEOUT_MS = 15_000
const CALL_TIMEOUT_MS = 15_000

const SSH_OPTIONS = [
  '-N',
  '-o', 'BatchMode=yes',
  '-o', 'ConnectTimeout=10',
  '-o', 'ExitOnForwardFailure=yes',
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'LogLevel=ERROR',
]

function coded(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

/** The ssh host, or a refusal that names the rule. */
function hostOf(value) {
  const host = String(value || '').trim()
  if (!HOST_RE.test(host)) {
    throw coded('orca-server', `“${host || '(empty)'}” is not an ssh host name — use one from ~/.ssh/config, as on the Machines page.`)
  }
  return host
}

/** A free loopback port, asked of the OS and released for ssh to take. */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

/** Resolves once something accepts on the port. */
const answers = (port) =>
  new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })

/**
 * `ssh -N -L` for one call. Resolves `{ base, close }` when the local end accepts,
 * or rejects with ssh's own last line when it exits first.
 */
async function openTunnel(host, { spawn = spawnChild, remotePort = BOARD_PORT, timeoutMs = TUNNEL_TIMEOUT_MS } = {}) {
  const alias = hostOf(host)
  const port = await freePort()
  const child = spawn('ssh', [...SSH_OPTIONS, '-L', `127.0.0.1:${port}:127.0.0.1:${remotePort}`, alias], {
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  let said = ''
  let exited = false
  child.stderr?.on('data', (chunk) => {
    said = `${said}${chunk}`.slice(-600)
  })
  const close = () => {
    if (!exited) {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
    }
  }
  const gone = new Promise((resolve) => {
    child.once('exit', () => {
      exited = true
      resolve()
    })
    child.once('error', (error) => {
      exited = true
      said = error?.code === 'ENOENT' ? 'ssh is not installed on this machine' : String(error?.message || error)
      resolve()
    })
  })
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (exited) break
    if (await answers(port)) return { base: `http://127.0.0.1:${port}`, close }
    await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 150).unref?.())])
  }
  close()
  const last = said.trim().split(/\r?\n/).filter(Boolean).pop()
  throw coded('orca-server', `${alias} could not be reached over ssh — ${last || (exited ? 'ssh exited' : 'the tunnel did not open in time')}.`)
}

function createServerClient({ fetch: send = globalThis.fetch, tunnel = openTunnel, origin = process.env.ENTITY_ORCA_BOARD_ORIGIN || '' } = {}) {
  /** Run `work(base)` against the host's board: the fixed origin, or a tunnel opened and closed around it. */
  async function withBoard(host, work) {
    const alias = hostOf(host)
    if (origin) return work(origin.replace(/\/+$/, ''))
    const opened = await tunnel(alias)
    try {
      return await work(opened.base)
    } finally {
      opened.close()
    }
  }

  async function call(base, method, route, body) {
    let response
    try {
      response = await send(new URL(`${base}/api${route}`), {
        method,
        headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Orca-Board': '1' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      })
    } catch {
      throw coded('orca-server', `The server board did not answer within ${CALL_TIMEOUT_MS / 1000} seconds.`)
    }
    const raw = await response.text().catch(() => '')
    let parsed = null
    try {
      parsed = raw ? JSON.parse(raw) : {}
    } catch {
      parsed = null
    }
    return { status: response.status, ok: response.ok, body: parsed, raw }
  }

  const said = (answer) => String(answer.body?.error || answer.raw || '').replace(/\s+/g, ' ').trim().slice(0, 200)

  /** `POST /api/spawn {parent, repo}` → the job id. A job already running for the parent is the same answer. */
  async function spawn({ server, parent, repo }) {
    return withBoard(server, async (base) => {
      const answer = await call(base, 'POST', '/spawn', { parent, repo })
      const id = answer.body?.id ?? answer.body?.job?.id ?? answer.body?.jobId
      if (answer.ok || (answer.status === 409 && id !== undefined)) return String(id ?? '')
      throw coded('orca-server', `the server board answered ${answer.status}${said(answer) ? ` — ${said(answer)}` : ''}`)
    })
  }

  /** `GET /api/spawn/:id` → `{ status, clusters: [{ name, issues, status, pr, error }] }`. */
  async function job({ server, id }) {
    if (!/^\d+$/.test(String(id || ''))) throw coded('orca-server', 'That is not a spawn job id.')
    return withBoard(server, async (base) => {
      const answer = await call(base, 'GET', `/spawn/${id}`)
      if (!answer.ok || !answer.body) throw coded('orca-server', `the server board answered ${answer.status}${said(answer) ? ` — ${said(answer)}` : ''}`)
      return jobView(answer.body)
    })
  }

  /**
   * The board's **revise loop** — the one switch that makes `orca:changes-requested`
   * become work. A dispatch is the moment it must be on: the pull requests this
   * dispatch opens come back as changes-requested, and a paused loop sits on them.
   *
   * Read first, resume only when it is off: `/api/loop/resume` records an event on
   * every call, and one spawn per item would fill the board's log with "resumed".
   * Never throws: a dispatch that filed its issues must not fail because a board's
   * switch could not be read.
   */
  async function ensureLoop({ server }) {
    try {
      return await withBoard(server, async (base) => {
        const state = await call(base, 'GET', '/state')
        if (!state.ok || !state.body) return { enabled: null, resumed: false, detail: `the board answered ${state.status}` }
        if (state.body.loop?.enabled === true) return { enabled: true, resumed: false, detail: 'the revise loop is already on' }
        const answer = await call(base, 'POST', '/loop/resume', {})
        if (!answer.ok) return { enabled: false, resumed: false, detail: `the board answered ${answer.status}${said(answer) ? ` — ${said(answer)}` : ''}` }
        return { enabled: true, resumed: true, detail: 'the revise loop was paused — resumed for this dispatch' }
      })
    } catch (error) {
      return { enabled: null, resumed: false, detail: String(error?.message || error).slice(0, 300) }
    }
  }

  /**
   * `GET /api/state` → the running clusters and the dialog any of them is stopped
   * on. This is the only read that shows a permission prompt: `/api/spawn/:id`
   * reports a cluster as running whether its agent is working or waiting.
   */
  async function state({ server }) {
    return withBoard(server, async (base) => {
      const answer = await call(base, 'GET', '/state')
      if (!answer.ok || !answer.body) throw coded('orca-server', `the server board answered ${answer.status}${said(answer) ? ` — ${said(answer)}` : ''}`)
      return {
        loop: { enabled: answer.body.loop?.enabled === true },
        running: (Array.isArray(answer.body.inProgress) ? answer.body.inProgress : []).map((job) => ({
          job: String(job?.job ?? ''),
          parent: String(job?.parent || ''),
          name: String(job?.name || ''),
          status: String(job?.status || ''),
          idle: job?.idle === true,
          worktree: String(job?.worktree?.path || ''),
          waiting: waitingView(job?.waitingInput),
        })),
        /* A PR's revise/review terminal is not an inProgress job: once the
           cluster opened its PR, a permission prompt lives on the prs row. The
           dispatcher matches these by repo + cluster PR number. */
        prs: (Array.isArray(answer.body.prs) ? answer.body.prs : []).map((pr) => ({
          repo: String(pr?.repo || ''),
          number: Number(pr?.number) || 0,
          waiting: waitingView(pr?.waitingInput),
        })).filter((pr) => pr.number > 0 && pr.waiting),
      }
    })
  }

  /**
   * `POST /api/terminals/:handle/answer {option}` → the board sends that option's
   * keys into the agent's dialog. The option must be one the board listed: anything
   * else is refused here, before it can become a keystroke in a live terminal.
   */
  async function answer({ server, terminal, option, options = [] }) {
    const handle = String(terminal || '').trim()
    if (!HANDLE_RE.test(handle)) {
      throw coded('orca-server', `“${handle || '(empty)'}” is not a board terminal handle.`)
    }
    const choice = String(option || '').trim()
    const allowed = (Array.isArray(options) ? options : []).map((row) => String(row))
    if (!choice || (allowed.length && !allowed.includes(choice))) {
      throw coded('orca-server', `“${choice}” is not one of the options this prompt offers${allowed.length ? ` (${allowed.join(' · ')})` : ''}.`)
    }
    return withBoard(server, async (base) => {
      const reply = await call(base, 'POST', `/terminals/${handle}/answer`, { option: choice })
      if (reply.status === 404) throw coded('orca-server', 'that terminal is not waiting for input any more — Refresh the panel')
      if (reply.status === 409) throw coded('orca-server', 'an answer is already being sent to that terminal — wait a moment')
      if (!reply.ok) throw coded('orca-server', `the server board answered ${reply.status}${said(reply) ? ` — ${said(reply)}` : ''}`)
      return { ok: true, option: choice, terminal: handle }
    })
  }

  /** `GET /api/health` → `{ role, host, version }`. */
  async function health({ server }) {
    return withBoard(server, async (base) => {
      const answer = await call(base, 'GET', '/health')
      if (!answer.ok || !answer.body) throw coded('orca-server', `the server board answered ${answer.status}`)
      return { role: String(answer.body.role || ''), host: String(answer.body.host || ''), version: String(answer.body.version || '') }
    })
  }

  return { spawn, job, state, answer, health, ensureLoop, withBoard }
}

/** The parts of a job the Dispatches panel draws; a cluster's `issues` may arrive as JSON text. */
function jobView(body) {
  const issuesOf = (value) => {
    let list = value
    if (typeof list === 'string') {
      try {
        list = JSON.parse(list)
      } catch {
        list = list.split(',')
      }
    }
    return (Array.isArray(list) ? list : []).map((key) => String(key).trim()).filter((key) => /^[A-Z][A-Z0-9]+-\d+$/.test(key))
  }
  return {
    status: String(body?.status || ''),
    error: String(body?.error || '').slice(0, 300),
    clusters: (Array.isArray(body?.clusters) ? body.clusters : []).map((cluster) => ({
      name: String(cluster?.name || ''),
      issues: issuesOf(cluster?.issues),
      status: String(cluster?.status || ''),
      pr: Number.isInteger(Number(cluster?.pr)) && Number(cluster?.pr) > 0 ? Number(cluster.pr) : null,
      error: String(cluster?.error || '').slice(0, 300),
    })),
  }
}

/** The dialog a cluster is stopped on, as the panel draws it: four fields, no screen. */
function waitingView(body) {
  if (!body || typeof body !== 'object') return null
  const terminal = String(body.terminal || '')
  if (!HANDLE_RE.test(terminal)) return null
  const options = (Array.isArray(body.options) ? body.options : []).map((row) => String(row || '').trim()).filter(Boolean)
  return {
    terminal,
    kind: String(body.kind || 'input'),
    title: String(body.title || 'Waiting for input').slice(0, 120),
    detail: String(body.detail || '').slice(0, 300),
    /* what the permission is about: these paths decide whether Entity may answer it */
    patterns: (Array.isArray(body.patterns) ? body.patterns : []).map((row) => String(row || '').slice(0, 120)).slice(0, 8),
    options: options.slice(0, 8),
  }
}

module.exports = { BOARD_PORT, HOST_RE, HANDLE_RE, hostOf, openTunnel, createServerClient, jobView, waitingView }
