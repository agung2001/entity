/**
 * Review worktrees in Orca, made from the person's own checkout (ENTITY-112) — the
 * local half of the orca pipeline that the Orca board used to run on this machine.
 *
 * Real git, no network and no Orca app: a bare repository stands in for GitHub (the
 * checkout's `origin` is the GitHub URL, `url.<bare>.insteadOf` keeps every fetch on
 * this disk), and a fake Orca CLI answers `status`, `repo list`, `worktree create`
 * (a real `git worktree add` in an "Orca workspace" directory), `worktree set` and
 * `worktree rm` — recording each call so a test can assert what Orca was asked.
 *
 * The promises:
 *
 * - Orca not running, a checkout Orca does not know, or one whose origin is another
 *   repository: refused with the reason, nothing created;
 * - the worktree is Orca's (named `<key>`, displayed `#N key`), forced onto the PR
 *   head, marked as a review checkout; the checkout's branch and uncommitted work are
 *   untouched; a second round reuses it;
 * - `<key>` already being the PR's implementation worktree on a branch makes the
 *   review `<key>-review`, never hijacking it;
 * - `prepare` copies untracked files, never a tracked one, and runs the setup;
 * - cleanup goes through Orca, never with uncommitted work, and waits for Orca.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync, execFile } = require('node:child_process')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-review-local-'))

const { createWorktrees, copyPatterns, repoOfRemote, isReviewWorktree } = require('../../electron/review-worktree.cjs')
const { reviewRule } = require('../../electron/review-loop.cjs')

const REPO = 'acme/storefront'
const GITHUB_URL = 'https://github.com/acme/storefront.git'
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
/* the module's git, without the account env: the login file in the scratch profile is empty anyway */
const plainGit = (args) =>
  new Promise((resolve, reject) => {
    execFile('git', args, { windowsHide: true }, (error, stdout, stderr) =>
      error ? reject(Object.assign(new Error(String(stderr || error.message).trim()), { code: 'review-worktree' })) : resolve(String(stdout).trim()),
    )
  })

/** A bare "GitHub", a pushed pull request head, and the person's checkout on a branch with work. */
function makeWorld() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-review-local-world-'))
  const bare = path.join(root, 'storefront.git')
  const seed = path.join(root, 'seed')
  const checkout = path.join(root, 'checkout')
  fs.mkdirSync(bare)
  fs.mkdirSync(seed)
  git(bare, 'init', '--quiet', '--bare')
  git(seed, 'init', '--quiet', '-b', 'main')
  git(seed, 'config', 'user.name', 'Ada')
  git(seed, 'config', 'user.email', 'ada@example.test')
  fs.writeFileSync(path.join(seed, 'cart.js'), 'module.exports = 1\n')
  fs.writeFileSync(path.join(seed, '.env.example'), 'API_URL=\n')
  git(seed, 'add', '.')
  git(seed, 'commit', '--quiet', '-m', 'init')
  git(seed, 'remote', 'add', 'origin', bare)
  git(seed, 'push', '--quiet', 'origin', 'main')
  fs.writeFileSync(path.join(seed, 'cart.js'), 'module.exports = 2\n')
  git(seed, 'commit', '--quiet', '-am', 'pr 7')
  git(seed, 'push', '--quiet', 'origin', 'HEAD:refs/pull/7/head')
  const head = git(seed, 'rev-parse', 'HEAD')

  git(root, 'clone', '--quiet', '--branch', 'main', bare, checkout)
  git(checkout, 'remote', 'set-url', 'origin', GITHUB_URL)
  git(checkout, 'config', `url.${bare.replace(/\\/g, '/')}.insteadOf`, GITHUB_URL)
  git(checkout, 'config', 'user.name', 'Ada')
  git(checkout, 'config', 'user.email', 'ada@example.test')
  git(checkout, 'checkout', '--quiet', '-b', 'my-work')
  fs.writeFileSync(path.join(checkout, 'cart.js'), 'module.exports = "mine, uncommitted"\n')
  fs.writeFileSync(path.join(checkout, '.env'), 'API_URL=http://localhost:4000\n')
  fs.writeFileSync(path.join(checkout, '.env.example'), 'API_URL=changed-locally\n')
  fs.mkdirSync(path.join(checkout, 'app'))
  fs.writeFileSync(path.join(checkout, 'app', '.env'), 'APP=1\n')
  return { root, bare, checkout, head, workspaces: path.join(root, 'orca-workspaces') }
}

/** The Orca CLI, faked over real git: what the review module asks of Orca, recorded. */
function fakeOrca(world, { running = true, registered = true } = {}) {
  const calls = []
  const orca = {
    calls,
    running,
    status: async () => {
      calls.push(['status'])
      return { running: orca.running, detail: orca.running ? 'Orca is running' : 'the app is not running' }
    },
    repoAt: async (dir) => {
      calls.push(['repoAt'])
      return registered && path.resolve(dir) === path.resolve(world.checkout) ? { id: 'r1', name: 'storefront', path: world.checkout } : null
    },
    create: async ({ repoPath, name, base }) => {
      calls.push(['create', name, base])
      const dir = path.join(world.workspaces, name)
      fs.mkdirSync(world.workspaces, { recursive: true })
      git(repoPath, 'fetch', '--quiet', 'origin', base || 'main')
      git(repoPath, 'worktree', 'add', '--quiet', '-b', name, dir, 'FETCH_HEAD')
      return dir
    },
    setDisplayName: async (wt, name) => calls.push(['display', path.basename(wt), name]),
    remove: async (wt) => {
      calls.push(['remove', path.basename(wt)])
      git(world.checkout, 'worktree', 'remove', '--force', wt)
    },
  }
  return orca
}

const treesFor = (world, orca, extra = {}) => createWorktrees({ root: path.join(world.root, 'review'), git: plainGit, orca, ...extra })

test('repoOfRemote and copyPatterns read what a person types', () => {
  assert.equal(repoOfRemote('https://github.com/acme/storefront.git'), REPO)
  assert.equal(repoOfRemote('git@github.com:acme/storefront.git'), REPO)
  assert.equal(repoOfRemote('https://gitlab.example.test/acme/storefront.git'), '')
  assert.deepEqual(copyPatterns('.env*, app/.env').map((row) => row.dir), ['', 'app'])
  assert.ok(copyPatterns('.env*')[0].re.test('.env.local'))
  assert.throws(() => copyPatterns('../secrets'), /not a path inside the repository/)
  assert.throws(() => copyPatterns('C:/Windows/x'), /not a path inside the repository/)
  assert.throws(() => copyPatterns('*/x'), /only the file name/)
})

test('Orca not running, a checkout Orca does not know, or another repository: refused, nothing made', async (t) => {
  const world = makeWorld()
  t.after(() => fs.rmSync(world.root, { recursive: true, force: true }))

  const down = fakeOrca(world, { running: false })
  await assert.rejects(treesFor(world, down).sync({ repo: REPO, number: 7, key: 'acme-7', checkout: world.checkout }), /Orca is not running — start the Orca app/)

  const unknown = fakeOrca(world, { registered: false })
  await assert.rejects(treesFor(world, unknown).sync({ repo: REPO, number: 7, key: 'acme-7', checkout: world.checkout }), /is not a repository in Orca/)

  const up = fakeOrca(world)
  await assert.rejects(treesFor(world, up).sync({ repo: 'acme/other', number: 7, key: 'acme-7', checkout: world.checkout }), /is acme\/storefront, not acme\/other/)
  const plain = path.join(world.root, 'plain')
  fs.mkdirSync(plain)
  await assert.rejects(treesFor(world, up).localClone(REPO, plain), /not a git repository/)

  for (const orca of [down, unknown, up]) assert.equal(orca.calls.some(([verb]) => verb === 'create'), false)
})

test('the worktree is Orca’s, at the PR head, marked, named #N key — and the checkout is untouched', async (t) => {
  const world = makeWorld()
  t.after(() => fs.rmSync(world.root, { recursive: true, force: true }))
  const orca = fakeOrca(world)
  const trees = treesFor(world, orca)

  const tree = await trees.sync({ repo: REPO, number: 7, key: 'acme-7', expectSha: world.head, checkout: world.checkout, base: 'main' })
  assert.deepEqual([tree.orca, tree.created, path.basename(tree.path)], [true, true, 'acme-7'])
  assert.ok(path.resolve(tree.path).startsWith(path.resolve(world.workspaces)), 'Orca decides where its worktrees live')
  assert.deepEqual(orca.calls.find(([verb]) => verb === 'create'), ['create', 'acme-7', 'main'])
  assert.deepEqual(orca.calls.find(([verb]) => verb === 'display'), ['display', 'acme-7', '#7 acme-7'])
  assert.equal(git(tree.path, 'rev-parse', 'HEAD'), world.head)
  assert.ok(isReviewWorktree(tree.path), 'marked .entity-review/.role = review')
  assert.ok(trees.reviewable(tree.path), 'a run may start in it')
  assert.equal(git(tree.path, 'status', '--porcelain'), '', '.entity-review/ is excluded')

  assert.equal(git(world.checkout, 'rev-parse', '--abbrev-ref', 'HEAD'), 'my-work')
  assert.equal(fs.readFileSync(path.join(world.checkout, 'cart.js'), 'utf8'), 'module.exports = "mine, uncommitted"\n')

  const again = await trees.sync({ repo: REPO, number: 7, key: 'acme-7', expectSha: world.head, checkout: world.checkout })
  assert.deepEqual([again.path, again.created], [tree.path, false], 'the next round reuses it')
  assert.equal(orca.calls.filter(([verb]) => verb === 'create').length, 1)
})

test('<key> on a branch is the PR’s implementation worktree: the review goes to <key>-review', async (t) => {
  const world = makeWorld()
  t.after(() => fs.rmSync(world.root, { recursive: true, force: true }))
  const impl = path.join(world.workspaces, 'acme-7')
  fs.mkdirSync(world.workspaces, { recursive: true })
  git(world.checkout, 'worktree', 'add', '--quiet', '-b', 'acme-7', impl, 'HEAD')
  const orca = fakeOrca(world)
  const tree = await treesFor(world, orca).sync({ repo: REPO, number: 7, key: 'acme-7', checkout: world.checkout })
  assert.equal(path.basename(tree.path), 'acme-7-review')
  assert.deepEqual(orca.calls.find(([verb]) => verb === 'display'), ['display', 'acme-7-review', '#7 acme-7 review'])
  assert.equal(git(impl, 'rev-parse', '--abbrev-ref', 'HEAD'), 'acme-7', 'the implementation worktree is left alone')
})

test('prepare copies untracked files, never a tracked one, and runs the setup', async (t) => {
  const world = makeWorld()
  t.after(() => fs.rmSync(world.root, { recursive: true, force: true }))
  const ran = []
  const trees = treesFor(world, fakeOrca(world), {
    setup: async (command, { cwd }) => {
      ran.push({ command, cwd })
      return command === 'npm ci' ? { ok: true, code: 0, out: 'added 3 packages' } : { ok: false, code: 1, out: 'npm ERR! missing script\nline two' }
    },
  })
  const tree = await trees.sync({ repo: REPO, number: 7, key: 'acme-7', checkout: world.checkout })

  const good = await trees.prepare({ path: tree.path, source: tree.source, copy: '.env*, app/.env', command: 'npm ci' })
  assert.deepEqual(good.copied.sort(), ['.env', 'app/.env'])
  assert.equal(fs.readFileSync(path.join(tree.path, '.env'), 'utf8'), 'API_URL=http://localhost:4000\n')
  assert.equal(fs.readFileSync(path.join(tree.path, '.env.example'), 'utf8'), 'API_URL=\n', 'the tracked file is the pull request own')
  assert.deepEqual(good.setup, { status: 'pass', detail: 'npm ci — exit 0' })
  assert.equal(ran[0].cwd, tree.path)
  assert.match(fs.readFileSync(path.join(tree.path, '.entity-review', 'setup.log'), 'utf8'), /\$ npm ci\nadded 3 packages/)
  assert.equal(git(tree.path, 'status', '--porcelain', '--untracked-files=no'), '', 'copying changed no tracked file')

  const bad = await trees.prepare({ path: tree.path, source: tree.source, copy: '', command: 'npm run nope' })
  assert.equal(bad.setup.status, 'fail')
  assert.match(bad.setup.detail, /npm run nope — exit 1: npm ERR! missing script · line two/)
  assert.deepEqual(await trees.prepare({ path: tree.path, source: tree.source }), { copied: [], setup: { status: 'none', detail: '' } })
})

test('the real setup runner reports exit codes through the shell', async () => {
  const { runSetup } = require('../../electron/review-worktree.cjs')
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-review-setup-'))
  const ok = await runSetup('node -e "console.log(42)"', { cwd, env: process.env })
  assert.equal(ok.ok, true)
  assert.match(ok.out, /42/)
  const bad = await runSetup('node -e "process.exit(3)"', { cwd, env: process.env })
  assert.deepEqual([bad.ok, bad.code], [false, 3])
  fs.rmSync(cwd, { recursive: true, force: true })
})

test('cleanup goes through Orca, never with uncommitted work, and waits for Orca', async (t) => {
  const world = makeWorld()
  t.after(() => fs.rmSync(world.root, { recursive: true, force: true }))
  const orca = fakeOrca(world)
  const trees = treesFor(world, orca)
  const tree = await trees.sync({ repo: REPO, number: 7, key: 'acme-7', checkout: world.checkout })

  fs.writeFileSync(path.join(tree.path, 'cart.js'), 'edited by hand\n')
  assert.deepEqual(await trees.removeAt({ path: tree.path, orca: true }), { status: 'blocked', detail: `uncommitted work in ${tree.path}` })
  git(tree.path, 'checkout', '--', 'cart.js')

  orca.running = false
  assert.equal((await trees.removeAt({ path: tree.path, orca: true })).status, 'waiting')
  assert.ok(fs.existsSync(tree.path), 'never removed behind Orca’s back')

  orca.running = true
  assert.deepEqual(await trees.removeAt({ path: tree.path, orca: true }), { status: 'done' })
  assert.deepEqual(orca.calls.at(-1), ['remove', 'acme-7'])
  assert.equal(fs.existsSync(tree.path), false)
  assert.deepEqual(await trees.removeAt({ path: tree.path, orca: true }), { status: 'gone' })

  const notReview = path.join(world.workspaces, 'someone-else')
  git(world.checkout, 'worktree', 'add', '--quiet', '-b', 'someone-else', notReview, 'HEAD')
  assert.deepEqual(await trees.removeAt({ path: notReview, orca: true }), { status: 'blocked', detail: 'not a review worktree' })
})

test('the reviewer is told what Entity prepared', () => {
  const rule = reviewRule({
    repo: REPO,
    number: 7,
    round: 1,
    sha: 'a'.repeat(40),
    base: 'main',
    prepared: { copied: ['.env'], setup: { status: 'fail', detail: 'npm ci — exit 1: boom' } },
  })
  assert.match(rule, /copied these untracked files from the local checkout: \.env\. Use them; never print their values/)
  assert.match(rule, /setup command and it failed \(npm ci — exit 1: boom\)/)
  assert.doesNotMatch(reviewRule({ repo: REPO, number: 7, round: 1, sha: 'a'.repeat(40), base: 'main' }), /Entity copied|setup command/)
})
