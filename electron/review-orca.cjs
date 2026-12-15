/**
 * The Orca app, for the review loop (ENTITY-112) — the local half of the orca
 * pipeline, done by Entity instead of a separate board process on this machine.
 *
 * A review worktree is an **Orca-managed** worktree of a repository the person
 * registered in Orca, exactly as the Orca scripts make one: Orca creates it (so it
 * shows in the app with its display name `#N key`), Entity checks out the pull
 * request's head in it, and Orca removes it again once the pull request is merged or
 * closed. Orca must be running for any of that; Entity never starts it, and a loop
 * whose Orca does not answer waits and says so.
 *
 * Every call is `orca <verb> … --json` through `execFile` — argv, never a shell —
 * and every selector is built from a path Orca itself reported or Entity made.
 * `{ ok: false }` and a non-zero exit are both a refusal with Orca's own sentence.
 */
const path = require('node:path')
const { execFile } = require('node:child_process')

const TIMEOUT_MS = 20_000
const CREATE_TIMEOUT_MS = 120_000

function coded(message) {
  const error = new Error(message)
  error.code = 'orca'
  return error
}

/** A path as Orca prints it: forward slashes, no trailing slash, case-folded on Windows. */
function samePath(a, b) {
  const norm = (value) => {
    const text = path.resolve(String(value || '')).replace(/\\/g, '/').replace(/\/+$/, '')
    return process.platform === 'win32' ? text.toLowerCase() : text
  }
  return Boolean(a) && Boolean(b) && norm(a) === norm(b)
}

/** The configured origin URL of a checkout, or ''. */
function gitConfigOrigin(dir) {
  return new Promise((resolve) => {
    execFile('git', ['-C', dir, 'config', '--get', 'remote.origin.url'], { timeout: 5_000, windowsHide: true }, (error, stdout) =>
      resolve(error ? '' : String(stdout || '').trim()),
    )
  })
}

/**
 * One `orca <args> --json` answer → its `result`, or a refusal carrying Orca's own
 * sentence. Shared by the local CLI and the ssh one so the two cannot read the
 * same payload differently.
 */
function answerOf(args, { error, stdout, stderr }, { missing = 'The Orca CLI is not on this machine. Install the Orca app.' } = {}) {
  let payload = null
  try {
    payload = JSON.parse(String(stdout || ''))
  } catch {
    payload = null
  }
  if (error?.code === 'ENOENT') throw coded(missing)
  if (error || !payload || payload.ok === false) {
    const said =
      (payload?.error && (payload.error.message || JSON.stringify(payload.error))) ||
      String(stderr || stdout || error?.message || '').trim().split(/\r?\n/).filter(Boolean).pop() ||
      'no answer'
    throw coded(`orca ${args.slice(0, 2).join(' ')}: ${String(said).slice(0, 300)}`)
  }
  return payload.result ?? payload
}

function createOrcaCli({ binary = () => require('./connectors/orca/path.cjs').orcaBinary(), exec = execFile } = {}) {
  /** `orca <args> --json` → its `result`, or a coded refusal. */
  function call(args, { timeout = TIMEOUT_MS } = {}) {
    return new Promise((resolve, reject) => {
      const bin = binary()
      if (!bin) {
        reject(coded('The Orca CLI is not on this machine. Install the Orca app.'))
        return
      }
      exec(bin, [...args, '--json'], { timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
        try {
          resolve(answerOf(args, { error, stdout, stderr }))
        } catch (refusal) {
          reject(refusal)
        }
      })
    })
  }

  /** Is the Orca app up and answering? `{ running, detail }` — never throws. */
  async function status() {
    try {
      const result = await call(['status'], { timeout: 8_000 })
      const running = result?.app?.running === true && result?.runtime?.reachable !== false
      return { running, detail: running ? 'Orca is running' : 'Orca is installed but the app is not running' }
    } catch (error) {
      return { running: false, detail: String(error?.message || error) }
    }
  }

  /** Git repositories registered in Orca: `[{ id, name, path, remote, label }]`.
   *  `remote` is the origin URL Orca already read for the repository and `label`
   *  the GitHub name its avatar carries, so another machine's list needs no `git`
   *  call of its own to say which GitHub repository a path is. */
  async function repos() {
    const result = await call(['repo', 'list'])
    return (result?.repos || [])
      .filter((row) => row?.path && (row.kind ?? 'git') === 'git')
      .map((row) => ({
        id: String(row.id || ''),
        name: String(row.displayName || path.basename(String(row.path))),
        path: String(row.path),
        remote: String(row.gitRemoteIdentity?.remoteUrl || ''),
        label: String(row.repoIcon?.label || ''),
      }))
  }

  /** The registered repository at `dir`, or null. */
  async function repoAt(dir) {
    return (await repos()).find((row) => samePath(row.path, dir)) || null
  }

  /** Orca's worktrees of one repository. */
  async function worktrees(repoPath) {
    const result = await call(['worktree', 'list', '--repo', `path:${repoPath}`])
    return result?.worktrees || []
  }

  /** A new Orca worktree, its path. No parent: Entity is not an Orca context. */
  async function create({ repoPath, name, base }) {
    const args = ['worktree', 'create', '--repo', `path:${repoPath}`, '--name', name, '--no-parent', '--setup', 'skip']
    if (base) args.push('--base-branch', base)
    const result = await call(args, { timeout: CREATE_TIMEOUT_MS })
    const wt = result?.worktree || {}
    const at = wt.path || String(wt.id || '').split('::')[1] || ''
    if (!at) throw coded('orca worktree create answered without a path.')
    return path.resolve(at)
  }

  /** The name the app shows for a worktree — `#214 cart-fix`. Best-effort. */
  const setDisplayName = (wtPath, name) => call(['worktree', 'set', '--worktree', `path:${wtPath}`, '--display-name', name]).catch(() => null)

  /** Close the worktree's terminals, then remove it from Orca and git. */
  async function remove(wtPath) {
    await call(['terminal', 'close', '--worktree', `path:${wtPath}`, '--all']).catch(() => null)
    await call(['worktree', 'rm', '--worktree', `path:${wtPath}`])
  }

  /**
   * What Properties → Dispatch offers as Local repository: Orca's repositories with
   * the GitHub `owner/name` each origin names. `{ running, detail, repos }`; a stopped
   * Orca is an answer with no rows, never a throw.
   */
  async function projects({ git = gitConfigOrigin } = {}) {
    const up = await status()
    if (!up.running) return { running: false, detail: up.detail, repos: [] }
    let rows = []
    try {
      rows = await repos()
    } catch (error) {
      return { running: true, detail: String(error?.message || error), repos: [] }
    }
    const { repoOfRemote } = require('./review-worktree.cjs')
    const out = []
    for (const row of rows) out.push({ ...row, slug: repoOfRemote(await git(row.path)) })
    return { running: true, detail: up.detail, repos: out }
  }

  return { call, status, repos, repoAt, worktrees, create, setDisplayName, remove, projects }
}

/* ── the same registry on another machine ───────────────────────────
   A server agent's GitHub repository is picked from `orca repo list` on the
   server that was picked, not typed: the person's board already knows which
   repositories exist there, and a typo in `owner/name` fails hours later. One
   `ssh` command per read, never a shell built from the page — the host and the
   verb are the only things that vary, and the host is checked against HOST_RE. */
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/
const SSH_OPTIONS = [
  '-T',
  '-o', 'BatchMode=yes',
  '-o', 'ConnectTimeout=10',
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'LogLevel=ERROR',
]
const REMOTE_TIMEOUT_MS = 25_000
const PROJECTS_TTL_MS = 30_000

/**
 * A GitHub `owner/name` out of an origin URL: `git@github.com:a/b.git`, an ssh
 * alias like `git@github-work:a/b.git`, or `https://github.com/a/b`. Orca's own
 * repository records carry one; a repository with none is not a GitHub one.
 */
function slugOfRemote(url) {
  const match = /github[^:/]*[:/]+([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(String(url || '').trim())
  return match ? `${match[1]}/${match[2]}` : ''
}

/**
 * A bare `owner/name`, which is the label Orca puts on a repository whose icon it
 * took from GitHub. Used only when the repository carries no origin URL at all: a
 * repository with a non-GitHub origin is not offered, whatever its label says.
 */
function slugOfLabel(label) {
  const match = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(String(label || '').trim())
  return match ? `${match[1]}/${match[2]}` : ''
}

/** `orca <args> --json` over ssh, with the same answer parsing as here. */
function createRemoteOrcaCli({ server, exec = execFile } = {}) {
  const host = String(server || '').trim()
  if (!HOST_RE.test(host)) {
    throw coded(`“${host || '(empty)'}” is not an ssh host name — use one from ~/.ssh/config, as on the Machines page.`)
  }
  function call(args, { timeout = REMOTE_TIMEOUT_MS } = {}) {
    return new Promise((resolve, reject) => {
      const command = ['orca', ...args, '--json'].join(' ')
      exec('ssh', [...SSH_OPTIONS, host, command], { timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
        try {
          resolve(answerOf(args, { error, stdout, stderr }, { missing: 'ssh is not installed on this machine.' }))
        } catch (refusal) {
          reject(refusal)
        }
      })
    })
  }

  /** Is Orca running **over there**? The same reading as a local `status`. */
  async function status() {
    try {
      const result = await call(['status'], { timeout: 12_000 })
      const running = result?.app?.running === true && result?.runtime?.reachable !== false
      return { running, detail: running ? `Orca on ${host} is running` : `Orca on ${host} is installed but the app is not running` }
    } catch (error) {
      return { running: false, detail: String(error?.message || error) }
    }
  }

  const repos = async () => {
    const result = await call(['repo', 'list'])
    return (result?.repos || [])
      .filter((row) => row?.path && (row.kind ?? 'git') === 'git')
      .map((row) => ({
        id: String(row.id || ''),
        name: String(row.displayName || String(row.path).split('/').filter(Boolean).pop() || ''),
        path: String(row.path),
        remote: String(row.gitRemoteIdentity?.remoteUrl || ''),
        label: String(row.repoIcon?.label || ''),
      }))
  }

  return { call, status, repos, host }
}

/* one read per host per half minute: the dialog opens, the person flips a server
   back and forth, and every flip must not be another ssh round trip */
const projectsCache = new Map()

/**
 * What Properties → Dispatch offers as **GitHub repository** for a server agent:
 * the GitHub repositories Orca has on the picked host, `{ running, detail, repos }`.
 * A stopped Orca or a host that does not answer is an answer with no rows, never a
 * throw; the cache is cleared by `ask: true` (the dialog's *Ask again*).
 */
async function remoteProjects({ server, exec = execFile, ask = false } = {}) {
  const host = String(server || '').trim()
  if (!HOST_RE.test(host)) throw coded(`“${host || '(empty)'}” is not an ssh host name — use one from ~/.ssh/config, as on the Machines page.`)
  const hit = projectsCache.get(host)
  if (!ask && hit && Date.now() - hit.at < PROJECTS_TTL_MS) return hit.value

  const cli = createRemoteOrcaCli({ server: host, exec })
  const up = await cli.status()
  let value
  if (!up.running) {
    value = { running: false, detail: up.detail, repos: [], skipped: 0 }
  } else {
    try {
      const rows = await cli.repos()
      const repos = []
      let skipped = 0
      for (const row of rows) {
        const slug = slugOfRemote(row.remote) || (row.remote ? '' : slugOfLabel(row.label))
        if (!slug) {
          skipped += 1
          continue
        }
        repos.push({ id: row.id, name: row.name, path: row.path, slug })
      }
      repos.sort((a, b) => a.slug.localeCompare(b.slug))
      value = { running: true, detail: `Orca on ${host} is running`, repos, skipped }
    } catch (error) {
      value = { running: true, detail: String(error?.message || error), repos: [], skipped: 0 }
    }
  }
  projectsCache.set(host, { at: Date.now(), value })
  return value
}

module.exports = { createOrcaCli, createRemoteOrcaCli, remoteProjects, slugOfRemote, samePath }
