/**
 * GitHub for the review loop (ENTITY-111) — the REST calls a review round needs,
 * asked of the `gh` already signed in on this machine.
 *
 * **No token is ever read, printed or stored here.** `gh api` owns the
 * credential, exactly as the GitHub connector's dashboard does: this module hands
 * it a method, a path and (on stdin) a JSON body, and reads JSON back. When a login
 * is named for Entity's work (Connectors → GitHub CLI, ENTITY-112) the spawn carries
 * that login's `GH_TOKEN` (`connectors/github/account.cjs`), so the machine's
 * active login is never switched. Every path
 * is built from an `owner/name` that matched `REPO_RE` and a number that is an
 * integer, so nothing a pull request says reaches argv.
 *
 * `ENTITY_GITHUB_API_ORIGIN` sends the same calls over `fetch` to one origin
 * instead — the fake GitHub in tests and the demo, the way
 * `ENTITY_ORCA_BOARD_ORIGIN` stands in for the server board.
 */
const { execFile } = require('node:child_process')
const { LABELS } = require('./orca-contract.cjs')

const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/
const TIMEOUT_MS = 30_000

function coded(message, status = 0) {
  const error = new Error(message)
  error.code = 'github'
  error.status = status
  return error
}

const repoOf = (value) => {
  const repo = String(value || '')
  if (!REPO_RE.test(repo)) throw coded(`“${repo}” is not an owner/name repository.`)
  return repo
}
const numberOf = (value) => {
  const n = Number(value)
  if (!Number.isInteger(n) || n <= 0) throw coded('That is not a pull request number.')
  return n
}

/** `gh api` — resolves the parsed JSON, or rejects with gh's own last sentence. */
function ghTransport({
  binary = () => require('./connectors/github/path.cjs').githubBinary(),
  exec = execFile,
  accountEnv = () => require('./connectors/github/account.cjs').env(),
} = {}) {
  return (method, route, body) =>
    new Promise((resolve, reject) => {
      const bin = binary() || 'gh'
      let extra
      try {
        extra = accountEnv()
      } catch (error) {
        reject(coded(`GitHub: ${error.message}`.slice(0, 400)))
        return
      }
      const args = ['api', '--method', method, '-H', 'Accept: application/vnd.github+json', route]
      if (body !== undefined) args.push('--input', '-')
      const options = { timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true }
      if (Object.keys(extra).length) options.env = { ...process.env, ...extra }
      const child = exec(bin, args, options, (error, stdout, stderr) => {
        const out = String(stdout || '')
        if (error) {
          const spoken = String(stderr || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
          let message = spoken[spoken.length - 1] || ''
          try {
            message = JSON.parse(out)?.message || message
          } catch {
            /* stdout was not JSON; stderr is the sentence */
          }
          if (error.code === 'ENOENT') message = 'gh is not installed on this machine — install the GitHub CLI and sign in with `gh auth login`.'
          const status = Number(/HTTP (\d{3})/.exec(String(stderr || ''))?.[1]) || 0
          reject(coded(`GitHub: ${message || 'gh failed'}`.slice(0, 300), status))
          return
        }
        try {
          resolve(out.trim() ? JSON.parse(out) : null)
        } catch {
          reject(coded('GitHub returned something that is not JSON.'))
        }
      })
      if (body !== undefined) child.stdin?.end(JSON.stringify(body))
    })
}

/** The same calls over `fetch`, to one origin — the fake GitHub. */
function fetchTransport({ origin, fetch: send = globalThis.fetch }) {
  const base = String(origin).replace(/\/+$/, '')
  return async (method, route, body) => {
    const response = await send(`${base}${route}`, {
      method,
      headers: { Accept: 'application/vnd.github+json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const raw = await response.text()
    let parsed = null
    try {
      parsed = raw ? JSON.parse(raw) : null
    } catch {
      parsed = null
    }
    if (!response.ok) throw coded(`GitHub: ${parsed?.message || `HTTP ${response.status}`}`, response.status)
    return parsed
  }
}

function createGithub({ transport = null, origin = process.env.ENTITY_GITHUB_API_ORIGIN || '', fetch: send } = {}) {
  const api = transport || (origin ? fetchTransport({ origin, fetch: send }) : ghTransport())

  /** Every page of a list, 100 at a time (a review never needs more than a few pages). */
  async function paged(route) {
    const out = []
    for (let page = 1; page <= 10; page += 1) {
      const sep = route.includes('?') ? '&' : '?'
      const rows = await api('GET', `${route}${sep}per_page=100&page=${page}`)
      if (!Array.isArray(rows)) break
      out.push(...rows)
      if (rows.length < 100) break
    }
    return out
  }

  const R = (repo) => `/repos/${repoOf(repo)}`

  return {
    /** The signed-in login. */
    user: async () => api('GET', '/user'),
    /** The repository, with this login's `permissions`. */
    repo: async (repo) => api('GET', R(repo)),
    /** Open pull requests (the panel reads their labels). */
    openPulls: async (repo) => paged(`${R(repo)}/pulls?state=open`),
    /** Open issues and PRs carrying one label; the loop keeps the PRs. */
    withLabel: async (repo, label) => paged(`${R(repo)}/issues?state=open&labels=${encodeURIComponent(label)}`),
    pull: async (repo, number) => api('GET', `${R(repo)}/pulls/${numberOf(number)}`),
    comments: async (repo, number) => paged(`${R(repo)}/issues/${numberOf(number)}/comments`),
    files: async (repo, number) => paged(`${R(repo)}/pulls/${numberOf(number)}/files`),
    comment: async (repo, number, body) => api('POST', `${R(repo)}/issues/${numberOf(number)}/comments`, { body: String(body) }),
    checkRuns: async (repo, sha) => api('GET', `${R(repo)}/commits/${encodeURIComponent(String(sha))}/check-runs?per_page=100`),
    statuses: async (repo, sha) => api('GET', `${R(repo)}/commits/${encodeURIComponent(String(sha))}/status`),

    /**
     * `orca_common.set_state`: create any missing `orca:*` label, remove every
     * other `orca:*` label from the PR, then add this one — one state at a time.
     */
    async setState(repo, number, label) {
      if (!Object.hasOwn(LABELS, label)) throw coded(`${label} is not an orca label.`)
      const have = new Set((await paged(`${R(repo)}/labels`)).map((row) => row.name))
      for (const [name, spec] of Object.entries(LABELS)) {
        if (!have.has(name)) await api('POST', `${R(repo)}/labels`, { name, color: spec.color, description: spec.description })
      }
      const on = (await api('GET', `${R(repo)}/issues/${numberOf(number)}/labels`)) || []
      for (const row of on) {
        if (Object.hasOwn(LABELS, row.name) && row.name !== label) {
          await api('DELETE', `${R(repo)}/issues/${numberOf(number)}/labels/${encodeURIComponent(row.name)}`)
        }
      }
      await api('POST', `${R(repo)}/issues/${numberOf(number)}/labels`, { labels: [label] })
    },
  }
}

module.exports = { createGithub, ghTransport, fetchTransport, REPO_RE }
