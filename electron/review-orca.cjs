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
        let payload = null
        try {
          payload = JSON.parse(String(stdout || ''))
        } catch {
          payload = null
        }
        if (error?.code === 'ENOENT') {
          reject(coded('The Orca CLI is not on this machine. Install the Orca app.'))
          return
        }
        if (error || !payload || payload.ok === false) {
          const said =
            (payload?.error && (payload.error.message || JSON.stringify(payload.error))) ||
            String(stderr || stdout || error?.message || '').trim().split(/\r?\n/).filter(Boolean).pop() ||
            'no answer'
          reject(coded(`orca ${args.slice(0, 2).join(' ')}: ${String(said).slice(0, 300)}`))
          return
        }
        resolve(payload.result ?? payload)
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

  /** Git repositories registered in Orca: `[{ id, name, path }]`. */
  async function repos() {
    const result = await call(['repo', 'list'])
    return (result?.repos || [])
      .filter((row) => row?.path && (row.kind ?? 'git') === 'git')
      .map((row) => ({ id: String(row.id || ''), name: String(row.displayName || path.basename(String(row.path))), path: String(row.path) }))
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

module.exports = { createOrcaCli, samePath }
