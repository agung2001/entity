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
 *
 * **Or an Orca worktree of the person's checkout** (ENTITY-112) — the way the Orca
 * scripts make a review worktree, so Entity replaces the board process that used to
 * run them on this machine. When the record names a local repository (one registered
 * in Orca, whose `origin` is this repository), the PR's review worktree is found by
 * its directory name (`<key>`, or `<key>-review` when `<key>` is the PR's own
 * implementation worktree here) or created with
 *
 *   orca worktree create --repo path:<checkout> --name <key> --no-parent --setup skip
 *
 * then forced onto the PR head like any review worktree, marked
 * `.entity-review/.role = review`, and named `#N key` in the app. Orca must be
 * running; Entity never starts it. The checkout's branch, working tree and
 * uncommitted work are never touched.
 *
 * `prepare` then makes the worktree runnable like that checkout: it copies the
 * untracked files the record names (`.env*` by default — never a tracked file) and
 * runs the record's setup command in it (`npm ci`), its output in
 * `.entity-review/setup.log`.
 *
 * Every `gh` and `git` spawn here carries the login named for Entity's work, when
 * one is (`connectors/github/account.cjs`, ENTITY-112): the clone and each fetch
 * authenticate as that login, not as the machine's active one.
 */
const fs = require('node:fs')
const path = require('node:path')
const { execFile, spawn } = require('node:child_process')
const workspaces = require('./workspace-store.cjs')
const { REPO_RE } = require('./review-github.cjs')

const SCRATCH = '.entity-review'
const GIT_TIMEOUT_MS = 120_000
const CLONE_TIMEOUT_MS = 600_000
const SETUP_TIMEOUT_MS = 20 * 60_000
const LOG_TAIL = 64 * 1024

function coded(message) {
  const error = new Error(message)
  error.code = 'review-worktree'
  return error
}

/** Entity's GitHub login for one spawn — `{}` when none is named. A named login whose key gh cannot hand over is a refusal, never the machine's login. */
function accountEnv() {
  try {
    return require('./connectors/github/account.cjs').env()
  } catch (error) {
    throw coded(String(error?.message || error))
  }
}

function run(cmd, args, { cwd, timeout = GIT_TIMEOUT_MS, env = accountEnv } = {}) {
  return new Promise((resolve, reject) => {
    let extra
    try {
      extra = env()
    } catch (error) {
      reject(error)
      return
    }
    const options = { cwd, timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }
    if (Object.keys(extra).length) options.env = { ...process.env, ...extra }
    execFile(cmd, args, options, (error, stdout, stderr) => {
      if (error) {
        const said = String(stderr || '').trim().split(/\r?\n/).filter(Boolean).pop()
        reject(coded(error.code === 'ENOENT' ? `${cmd} is not installed on this machine` : `${cmd} ${args[0]} failed — ${said || error.message}`.slice(0, 300)))
        return
      }
      resolve(String(stdout || '').trim())
    })
  })
}

/** `owner/name` from a GitHub remote URL (https or ssh), or ''. */
function repoOfRemote(url) {
  const m = /github\.com[:/]+([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(String(url || '').trim())
  return m ? m[1] + '/' + m[2] : ''
}

/**
 * The copy list as patterns: ".env*, app/.env" → [{ dir: '', re }, { dir: 'app', re }].
 * Only * in the last segment; nothing absolute and nothing that climbs out.
 */
function copyPatterns(list) {
  const out = []
  for (const raw of String(list || '').split(/[,\n]+/)) {
    const item = raw.trim().replace(/\\/g, '/').replace(/^\.\//, '')
    if (!item) continue
    if (path.isAbsolute(item) || /^[A-Za-z]:/.test(item) || item.split('/').some((part) => part === '..' || part === '')) {
      throw coded('“' + item + '” is not a path inside the repository.')
    }
    const parts = item.split('/')
    const name = parts.pop()
    if (parts.some((part) => part.includes('*'))) throw coded('“' + item + '”: only the file name may hold a *.')
    const re = new RegExp('^' + name.replace(/[.+?^$(){}|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$')
    out.push({ dir: parts.join('/'), re })
  }
  return out
}

/** The setup command, through the platform shell, its output kept to a tail. */
function runSetup(command, { cwd, env, timeout = SETUP_TIMEOUT_MS }) {
  return new Promise((resolve) => {
    let out = ''
    const keep = (chunk) => {
      out = (out + chunk.toString()).slice(-LOG_TAIL)
    }
    let child
    try {
      child = spawn(command, { cwd, env, shell: true, windowsHide: true })
    } catch (error) {
      resolve({ ok: false, code: -1, out: String(error?.message || error) })
      return
    }
    const timer = setTimeout(() => {
      keep('\n[entity] setup stopped after ' + Math.round(timeout / 60_000) + ' minutes\n')
      child.kill()
    }, timeout)
    timer.unref?.()
    child.stdout?.on('data', keep)
    child.stderr?.on('data', keep)
    child.on('error', (error) => keep('\n' + error.message + '\n'))
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ ok: code === 0, code: code ?? -1, out })
    })
  })
}

/** A worktree Entity (or the Orca scripts) marked as a throwaway review checkout. */
function isReviewWorktree(dir) {
  for (const marker of [path.join(dir, SCRATCH, '.role'), path.join(dir, '.orca-review', '.role')]) {
    try {
      if (fs.readFileSync(marker, 'utf8').trim() === 'review') return true
    } catch {
      /* not this marker */
    }
  }
  return false
}

function createWorktrees({
  root = path.join(workspaces.ROOT, 'review'),
  git = (args, options) => run('git', args, options),
  gh = (args, options) => run(require('./connectors/github/path.cjs').githubBinary() || 'gh', args, options),
  cloneUrl = process.env.ENTITY_REVIEW_GIT_URL || '',
  setup = runSetup,
  orca = null,
} = {}) {
  const orcaCli = () => orca || (orca = require('./review-orca.cjs').createOrcaCli())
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

  /**
   * The person's checkout, when it is a work tree of this repository — refused
   * otherwise, so a worktree is never made from the wrong project.
   */
  async function localClone(repo, checkout) {
    const dir = path.resolve(String(checkout))
    if (!fs.existsSync(dir)) throw coded(`The local repository ${dir} does not exist.`)
    let top = ''
    try {
      top = await git(['-C', dir, 'rev-parse', '--show-toplevel'])
    } catch {
      throw coded(`${dir} is not a git repository.`)
    }
    /* the configured URL, not the one an insteadOf rewrites it to: the repository it names is the question */
    const origin = await git(['-C', top, 'config', '--get', 'remote.origin.url']).catch(() => '')
    const named = repoOfRemote(origin)
    if (!named) throw coded(`${dir} has no GitHub origin, so it cannot be ${repo}.`)
    if (named.toLowerCase() !== String(repo).toLowerCase()) throw coded(`${dir} is ${named}, not ${repo}.`)
    return path.resolve(top)
  }

  /** Where a worktree's objects live — the repository it was added from. */
  async function ownerOf(wt) {
    const common = await git(['-C', wt, 'rev-parse', '--path-format=absolute', '--git-common-dir']).catch(() => '')
    return common ? path.resolve(path.dirname(common)) : ''
  }

  /** `.entity-review/` never shows as a change: excluded once, in the clone's common git dir. */
  function exclude(clone) {
    const file = path.join(clone, '.git', 'info', 'exclude')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
    if (!have.split(/\r?\n/).includes(`${SCRATCH}/`)) fs.appendFileSync(file, `${have && !have.endsWith('\n') ? '\n' : ''}${SCRATCH}/\n`)
  }

  /**
   * Move a previous round's output aside; keep the archive itself.
   *
   * **Never throws.** Housekeeping is not the round: on Windows a rename of a
   * directory another process holds open — a VS Code window on the worktree, an
   * indexer, a terminal in `baseline/` — is `EPERM`, and that used to end the round
   * *before* the reviewer started, which read as "Review now does nothing". A small
   * file is moved or copied; a directory that cannot be moved is emptied and left,
   * and the next round's files are written over it.
   */
  function archive(wt, before) {
    const scratch = path.join(wt, SCRATCH)
    if (!fs.existsSync(scratch)) return ''
    let entries = []
    try {
      entries = fs.readdirSync(scratch, { withFileTypes: true }).filter((entry) => entry.name !== 'archive')
    } catch {
      return ''
    }
    if (!entries.length) return ''
    let sha = before
    try {
      sha = JSON.parse(fs.readFileSync(path.join(scratch, 'result.json'), 'utf8')).sha || before
    } catch {
      /* no readable result: name the archive by the head the worktree was on */
    }
    const dest = path.join(scratch, 'archive', `${String(sha || 'unknown').slice(0, 7)}-${Date.now()}`)
    try {
      fs.mkdirSync(dest, { recursive: true })
    } catch {
      return ''
    }
    for (const entry of entries) {
      const from = path.join(scratch, entry.name)
      const to = path.join(dest, entry.name)
      try {
        fs.renameSync(from, to)
        continue
      } catch {
        /* held open: try smaller steps below */
      }
      if (entry.isFile()) {
        try {
          fs.copyFileSync(from, to)
        } catch {
          /* unreadable: nothing to keep */
        }
      }
      try {
        fs.rmSync(from, { recursive: true, force: true })
      } catch {
        /* still open — the round writes its own files over it */
      }
    }
    return dest
  }

  /** The git worktree of `clone` whose directory is named `name`, or ''. */
  async function worktreeByName(clone, name) {
    const listing = await git(['-C', clone, 'worktree', 'list', '--porcelain']).catch(() => '')
    for (const line of listing.split(/\r?\n/)) {
      if (line.startsWith('worktree ') && path.basename(line.slice(9).trim()) === name) return path.resolve(line.slice(9).trim())
    }
    return ''
  }

  /** On a branch (an implementation worktree), not detached (a review checkout)? */
  const onBranch = async (wt) => Boolean(await git(['-C', wt, 'symbolic-ref', '--quiet', 'HEAD']).catch(() => ''))

  /**
   * The PR's review worktree in Orca: `<key>` unless that is a worktree on a branch
   * that is not a review checkout — the PR's implementation, never hijacked — then
   * `<key>-review`, as the Orca scripts name it.
   */
  async function findOrcaReview(clone, k) {
    for (const name of [k, `${k}-review`]) {
      const wt = await worktreeByName(clone, name)
      if (wt && fs.existsSync(wt) && (isReviewWorktree(wt) || !(await onBranch(wt)))) return wt
    }
    return ''
  }

  /** Orca up, and the checkout one of its repositories — or a refusal that says which. */
  async function orcaReady(clone) {
    const cli = orcaCli()
    const up = await cli.status()
    if (!up.running) throw coded(`Orca is not running — start the Orca app; the review waits for it (${up.detail}).`)
    const registered = await cli.repoAt(clone)
    if (!registered) throw coded(`${clone} is not a repository in Orca — add it in Orca, then pick it again.`)
    return cli
  }

  /** The worktree for a round, in Orca: found or created, then forced onto the PR head. */
  async function syncOrca({ repo, number, key, expectSha, checkout, base }) {
    const clone = await localClone(repo, checkout)
    const cli = await orcaReady(clone)
    exclude(clone)
    const k = keyOf(key, number)
    let wt = await findOrcaReview(clone, k)
    let before = ''
    let created = false
    if (wt) before = await head(wt).catch(() => '')
    else {
      const name = (await worktreeByName(clone, k)) ? `${k}-review` : k
      wt = await cli.create({ repoPath: clone, name, base })
      created = true
    }
    /* a review worktree is a throwaway checkout: always forced onto the PR head,
       detached so the PR's branch checked out elsewhere never blocks it */
    await git(['-C', wt, 'fetch', '--quiet', 'origin', `pull/${Number(number)}/head`])
    await git(['-C', wt, 'checkout', '--quiet', '--force', '--detach', 'FETCH_HEAD'])
    const now = await head(wt)
    if (expectSha && now !== expectSha) {
      throw coded(`checked out ${now.slice(0, 7)} but the pull request head is ${expectSha.slice(0, 7)} — it moved during the sync`)
    }
    const archived = archive(wt, before)
    mark(wt)
    await cli.setDisplayName(wt, path.basename(wt) === `${k}-review` ? `#${Number(number)} ${k} review` : `#${Number(number)} ${k}`)
    return { path: wt, head: now, archived, source: clone, local: true, orca: true, created }
  }

  /** `.entity-review/.role` = review, and the scratch tree a round writes into. */
  function mark(wt) {
    fs.mkdirSync(path.join(wt, SCRATCH, 'evidence'), { recursive: true })
    fs.writeFileSync(path.join(wt, SCRATCH, '.role'), 'review\n')
  }

  /**
   * The worktree at the PR's current head, ready for a round: `{ path, head, archived }`.
   * Refuses when the checkout does not land on `expectSha` — the PR moved during the sync.
   * A named `checkout` makes it an Orca worktree of that checkout (`syncOrca`).
   */
  async function sync({ repo, number, key, expectSha = '', checkout = '', base = '' }) {
    if (checkout) return syncOrca({ repo, number, key, expectSha, checkout, base })
    const clone = await ensureClone(repo)
    exclude(clone)
    const wt = path.join(repoDir(repo), keyOf(key, number))
    await git(['-C', clone, 'fetch', '--quiet', 'origin', `pull/${Number(number)}/head`])
    let before = ''
    /* a worktree made from another clone is removed and made again from this one */
    if (fs.existsSync(path.join(wt, '.git'))) {
      const owner = await ownerOf(wt)
      if (owner && owner !== path.resolve(clone)) {
        await git(['-C', owner, 'worktree', 'remove', '--force', wt]).catch(() => {})
        fs.rmSync(wt, { recursive: true, force: true })
      }
    }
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
    mark(wt)
    return { path: wt, head: now, archived, source: path.resolve(clone), local: false, orca: false }
  }

  /**
   * Make the worktree runnable like the checkout: copy the named untracked files
   * from `source`, then run `command` in the worktree. Answers
   * `{ copied: [...], setup: { status: 'pass'|'fail'|'none', detail } }` — a failed
   * setup is a fact for the reviewer, not an exception.
   */
  async function prepare({ path: wt, source, copy = '', command = '' }) {
    const copied = []
    if (source && copy) {
      for (const { dir, re } of copyPatterns(copy)) {
        const from = path.join(source, dir)
        let names = []
        try {
          names = fs.readdirSync(from, { withFileTypes: true }).filter((entry) => entry.isFile() && re.test(entry.name)).map((entry) => entry.name)
        } catch {
          names = []
        }
        for (const name of names) {
          const rel = dir ? `${dir}/${name}` : name
          /* a tracked file is the pull request's own: never overwritten */
          const tracked = await git(['-C', wt, 'ls-files', '--', rel]).catch(() => '')
          if (tracked) continue
          fs.mkdirSync(path.join(wt, dir), { recursive: true })
          fs.copyFileSync(path.join(from, name), path.join(wt, rel))
          copied.push(rel)
        }
      }
    }
    if (!String(command || '').trim()) return { copied, setup: { status: 'none', detail: '' } }
    let extra = {}
    try {
      extra = accountEnv()
    } catch {
      extra = {}
    }
    const answer = await setup(String(command), { cwd: wt, env: { ...process.env, ...extra } })
    fs.mkdirSync(path.join(wt, SCRATCH), { recursive: true })
    fs.writeFileSync(path.join(wt, SCRATCH, 'setup.log'), `$ ${command}\n${answer.out}\n[exit ${answer.code}]\n`)
    const last = String(answer.out || '').trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' · ').slice(0, 300)
    return {
      copied,
      setup: answer.ok
        ? { status: 'pass', detail: `${command} — exit 0` }
        : { status: 'fail', detail: `${command} — exit ${answer.code}${last ? `: ${last}` : ''}` },
    }
  }

  const head = (wt) => git(['-C', wt, 'rev-parse', 'HEAD'])

  /** Tracked files the round changed — a reviewer must leave none. */
  const changed = async (wt) => (await git(['-C', wt, 'status', '--porcelain', '--untracked-files=no'])).split(/\r?\n/).filter(Boolean)

  /**
   * Remove one review worktree once its PR is merged or closed, as the Orca board
   * does: refused while it has uncommitted work, through Orca for an Orca worktree
   * (its terminals closed first) — never a bare `rm -rf` of something Orca tracks.
   */
  async function removeAt({ path: wt, orca: viaOrca = false }) {
    if (!wt || !fs.existsSync(wt)) return { status: 'gone' }
    if (!isReviewWorktree(wt)) return { status: 'blocked', detail: 'not a review worktree' }
    const dirty = await git(['-C', wt, 'status', '--porcelain']).catch((error) => `?? ${error.message}`)
    if (dirty) return { status: 'blocked', detail: `uncommitted work in ${wt}` }
    if (viaOrca) {
      const cli = orcaCli()
      const up = await cli.status()
      if (!up.running) return { status: 'waiting', detail: 'Orca is not running — the worktree is removed once it answers' }
      await cli.remove(wt)
      return { status: 'done' }
    }
    if (!owns(wt)) return { status: 'blocked', detail: 'not one of Entity’s worktrees' }
    const owner = (await ownerOf(wt)) || ''
    if (owner && fs.existsSync(path.join(owner, '.git'))) await git(['-C', owner, 'worktree', 'remove', '--force', wt]).catch(() => {})
    fs.rmSync(wt, { recursive: true, force: true })
    return { status: 'done' }
  }

  /** Remove a PR's worktree once it is merged or closed. */
  async function remove({ repo, number, key }) {
    const wt = path.join(repoDir(repo), keyOf(key, number))
    if (!fs.existsSync(wt)) return false
    /* the repository it was added from — Entity's clone or the person's checkout */
    const owner = (await ownerOf(wt)) || path.join(repoDir(repo), 'repo')
    if (fs.existsSync(path.join(owner, '.git'))) await git(['-C', owner, 'worktree', 'remove', '--force', wt]).catch(() => {})
    fs.rmSync(wt, { recursive: true, force: true })
    return true
  }

  /** Is this directory one of the worktrees this module made under Entity's root? */
  const owns = (dir) => {
    const rel = path.relative(root, path.resolve(String(dir || '')))
    return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel) && rel.split(path.sep).length === 2 && !rel.endsWith(`${path.sep}repo`)
  }
  /** Ours to open or run in: under Entity's root, or an Orca worktree marked as a review checkout. */
  const reviewable = (dir) => owns(dir) || (Boolean(dir) && fs.existsSync(path.join(String(dir), '.git')) && isReviewWorktree(String(dir)))

  return { root, sync, prepare, localClone, orcaReady, orcaStatus: () => orcaCli().status(), head, changed, remove, removeAt, owns, reviewable, keyOf, SCRATCH, pathOf: (repo, number, key) => path.join(repoDir(repo), keyOf(key, number)) }
}

module.exports = { createWorktrees, SCRATCH, repoOfRemote, copyPatterns, runSetup, isReviewWorktree }
