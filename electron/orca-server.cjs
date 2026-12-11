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
 * Three calls, each a route the server board already serves:
 *
 *   spawn   POST /api/spawn {parent, repo} → the job id (a running job for the same
 *           parent answers 409 with its id, which is the same answer)
 *   job     GET  /api/spawn/:id → status and clusters (name, issues, status, pr)
 *   health  GET  /api/health → role, host, version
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

  /** `GET /api/health` → `{ role, host, version }`. */
  async function health({ server }) {
    return withBoard(server, async (base) => {
      const answer = await call(base, 'GET', '/health')
      if (!answer.ok || !answer.body) throw coded('orca-server', `the server board answered ${answer.status}`)
      return { role: String(answer.body.role || ''), host: String(answer.body.host || ''), version: String(answer.body.version || '') }
    })
  }

  return { spawn, job, health, withBoard }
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

module.exports = { BOARD_PORT, HOST_RE, hostOf, openTunnel, createServerClient, jobView }
