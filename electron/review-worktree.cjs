/**
 * The checkout a review round tests (ENTITY-111): a detached git worktree at the
 * pull request's head, under `~/.entity/review/<owner__name>/`.
 *
 * Entity keeps **its own clone** of each repository it reviews (`…/repo`, made once
 * with `gh repo clone`), so a review never touches the person's working copy and
 * needs nothing else on this machine — not Orca, not a checkout in a known place.
 * Each pull request gets one worktree, named by its Orca key, reused across rounds:
 *
 *   git -C <clone> fetch origin pull/<N>/head
 *   git -C <clone> worktree add --detach --force <wt> FETCH_HEAD      (first round)
 *   git -C <wt> checkout --force --detach FETCH_HEAD                  (later rounds)
 *
 * Detached, so a branch checked out anywhere else never blocks it; forced, because a
 * review worktree is a throwaway checkout and the round must test what is pushed
 * now. The previous round's scratch output (`.entity-review/`) is moved into
 * `.entity-review/archive/<sha7>-<time>/` first, so it can never be read as this
 * round's result, and `.entity-review/` is excluded from git.
 *
 * `ENTITY_REVIEW_GIT_URL` (a template with `{repo}`) clones from somewhere else —
 * a local bare repository in tests and the demo.
 */
const fs = require('node:fs')
const path = require('node:path')
const { execFile } = require('node:child_process')
const workspaces = require('./workspace-store.cjs')
const { REPO_RE } = require('./review-github.cjs')

const SCRATCH = '.entity-review'
const GIT_TIMEOUT_MS = 120_000
const CLONE_TIMEOUT_MS = 600_000

function coded(message) {
  const error = new Error(message)
  error.code = 'review-worktree'
  return error
}

function run(cmd, args, { cwd, timeout = GIT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const said = String(stderr || '').trim().split(/\r?\n/).filter(Boolean).pop()
        reject(coded(error.code === 'ENOENT' ? `${cmd} is not installed on this machine` : `${cmd} ${args[0]} failed — ${said || error.message}`.slice(0, 300)))
        return
      }
      resolve(String(stdout || '').trim())
    })
  })
}

function createWorktrees({
  root = path.join(workspaces.ROOT, 'review'),
  git = (args, options) => run('git', args, options),
  gh = (args, options) => run(require('./connectors/github/path.cjs').githubBinary() || 'gh', args, options),
  cloneUrl = process.env.ENTITY_REVIEW_GIT_URL || '',
} = {}) {
  const repoDir = (repo) => {
    if (!REPO_RE.test(String(repo || ''))) throw coded(`“${repo}” is not an owner/name repository.`)
    return path.join(root, repo.replace('/', '__'))
  }
  const keyOf = (key, number) => (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(String(key || '')) && key.length <= 48 ? key : `pr-${number}`)

  /** Entity's own clone of the repository, made once. */
  async function ensureClone(repo) {
    const dir = path.join(repoDir(repo), 'repo')
    if (fs.existsSync(path.join(dir, '.git'))) return dir
    fs.mkdirSync(path.dirname(dir), { recursive: true })
    fs.rmSync(dir, { recursive: true, force: true })
    if (cloneUrl) await git(['clone', '--quiet', cloneUrl.replace('{repo}', repo), dir], { timeout: CLONE_TIMEOUT_MS })
    else await gh(['repo', 'clone', repo, dir, '--', '--quiet'], { timeout: CLONE_TIMEOUT_MS })
    return dir
  }

  /** `.entity-review/` never shows as a change: excluded once, in the clone's common git dir. */
  function exclude(clone) {
    const file = path.join(clone, '.git', 'info', 'exclude')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
    if (!have.split(/\r?\n/).includes(`${SCRATCH}/`)) fs.appendFileSync(file, `${have && !have.endsWith('\n') ? '\n' : ''}${SCRATCH}/\n`)
  }

  /** Move a previous round's output aside; keep the archive itself. */
  function archive(wt, before) {
    const scratch = path.join(wt, SCRATCH)
    if (!fs.existsSync(scratch)) return ''
    const entries = fs.readdirSync(scratch).filter((name) => name !== 'archive')
    if (!entries.length) return ''
    let sha = before
    try {
      sha = JSON.parse(fs.readFileSync(path.join(scratch, 'result.json'), 'utf8')).sha || before
    } catch {
      /* no readable result: name the archive by the head the worktree was on */
    }
    const dest = path.join(scratch, 'archive', `${String(sha || 'unknown').slice(0, 7)}-${Date.now()}`)
    fs.mkdirSync(dest, { recursive: true })
    for (const name of entries) fs.renameSync(path.join(scratch, name), path.join(dest, name))
    return dest
  }

  /**
   * The worktree at the PR's current head, ready for a round: `{ path, head, archived }`.
   * Refuses when the checkout does not land on `expectSha` — the PR moved during the sync.
   */
  async function sync({ repo, number, key, expectSha = '' }) {
    const clone = await ensureClone(repo)
    exclude(clone)
    const wt = path.join(repoDir(repo), keyOf(key, number))
    await git(['-C', clone, 'fetch', '--quiet', 'origin', `pull/${Number(number)}/head`])
    let before = ''
    if (fs.existsSync(path.join(wt, '.git'))) {
      before = await head(wt).catch(() => '')
      await git(['-C', wt, 'fetch', '--quiet', 'origin', `pull/${Number(number)}/head`])
      await git(['-C', wt, 'checkout', '--quiet', '--force', '--detach', 'FETCH_HEAD'])
    } else {
      fs.rmSync(wt, { recursive: true, force: true })
      await git(['-C', clone, 'worktree', 'prune'])
      await git(['-C', clone, 'worktree', 'add', '--quiet', '--detach', '--force', wt, 'FETCH_HEAD'])
    }
    const now = await head(wt)
    if (expectSha && now !== expectSha) {
      throw coded(`checked out ${now.slice(0, 7)} but the pull request head is ${expectSha.slice(0, 7)} — it moved during the sync`)
    }
    const archived = archive(wt, before)
    fs.mkdirSync(path.join(wt, SCRATCH, 'evidence'), { recursive: true })
    return { path: wt, head: now, archived }
  }

  const head = (wt) => git(['-C', wt, 'rev-parse', 'HEAD'])

  /** Tracked files the round changed — a reviewer must leave none. */
  const changed = async (wt) => (await git(['-C', wt, 'status', '--porcelain', '--untracked-files=no'])).split(/\r?\n/).filter(Boolean)

  /** Remove a PR's worktree once it is merged or closed. */
  async function remove({ repo, number, key }) {
    const clone = path.join(repoDir(repo), 'repo')
    const wt = path.join(repoDir(repo), keyOf(key, number))
    if (!fs.existsSync(wt)) return false
    if (fs.existsSync(path.join(clone, '.git'))) await git(['-C', clone, 'worktree', 'remove', '--force', wt]).catch(() => {})
    fs.rmSync(wt, { recursive: true, force: true })
    return true
  }

  /** Is this directory one of the worktrees this module made? The runner's `cwd` is checked against it. */
  const owns = (dir) => {
    const rel = path.relative(root, path.resolve(String(dir || '')))
    return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel) && rel.split(path.sep).length === 2 && !rel.endsWith(`${path.sep}repo`)
  }

  return { root, sync, head, changed, remove, owns, keyOf, SCRATCH, pathOf: (repo, number, key) => path.join(repoDir(repo), keyOf(key, number)) }
}

module.exports = { createWorktrees, SCRATCH }
