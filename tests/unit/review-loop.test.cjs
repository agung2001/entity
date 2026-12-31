/**
 * Entity's own review loop (ENTITY-111), end to end on one machine: a real git
 * repository standing in for GitHub's clone URL, the fake GitHub
 * (`tests/support/fake-github.cjs`) for labels and comments, and a fake runner
 * whose "reviewer" is the test itself writing `.entity-review/result.json`.
 *
 * The promises:
 *
 * - a round claims the PR exactly as orca-review does (label + claim comment),
 *   checks out the head in a detached worktree and writes the round's context;
 * - the verdict comment and the label are Entity's, by rule, byte for byte the
 *   contract's — the server's revise loop reads them unchanged;
 * - a round that cannot be trusted posts nothing and re-queues the PR: no result,
 *   a result for another commit, a head that moved, a failed or stopped run;
 * - a reviewer that changed tracked files gets needs-human; round 3 hands over;
 * - candidates are needs-review plus stale reviewing claims, oldest first, within
 *   the parallel limit; a paused PR and a fresh claim are left alone;
 * - another review loop on this machine keeps this one off, and says why.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { describe, test: plain } = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-review-loop-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const contract = require('../../electron/orca-contract.cjs')
const { createReviewLoop, FILE } = require('../../electron/review-loop.cjs')
const { createGithub } = require('../../electron/review-github.cjs')
const { createWorktrees } = require('../../electron/review-worktree.cjs')
const { createFakeGithub } = require('../support/fake-github.cjs')

const REPO = 'acme/storefront'
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** A bare "GitHub" with main and one pull request head; answers the head sha. */
function makeRemote(root) {
  const bare = path.join(root, 'remotes', 'acme', 'storefront.git')
  const work = path.join(root, 'work')
  fs.mkdirSync(bare, { recursive: true })
  fs.mkdirSync(work, { recursive: true })
  git(bare, 'init', '--quiet', '--bare')
  git(work, 'init', '--quiet', '-b', 'main')
  git(work, 'config', 'user.name', 'Ada')
  git(work, 'config', 'user.email', 'ada@example.test')
  fs.writeFileSync(path.join(work, 'cart.js'), 'module.exports = 1\n')
  git(work, 'add', '.')
  git(work, 'commit', '--quiet', '-m', 'init')
  git(work, 'remote', 'add', 'origin', bare)
  git(work, 'push', '--quiet', 'origin', 'main')
  const push = (number, text) => {
    fs.writeFileSync(path.join(work, 'cart.js'), text)
    git(work, 'commit', '--quiet', '-am', `pr ${number}`)
    git(work, 'push', '--quiet', '--force', 'origin', `HEAD:refs/pull/${number}/head`)
    return git(work, 'rev-parse', 'HEAD')
  }
  return { url: path.join(root, 'remotes', '{repo}.git'), push }
}

let seq = 0
function setup(t, { maxParallel = 1, otherLoop = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-review-remote-'))
  const remote = makeRemote(root)
  const workspace = workspaces.create({ label: `review-${(seq += 1)}` }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(workspace), { recursive: true, force: true }))
  fs.writeFileSync(
    path.join(workspaces.workspaceDir(workspace), automations.FILE),
    JSON.stringify({
      schema: 1,
      automations: [
        {
          id: 'aut_store1',
          name: 'Storefront audit',
          entity: 'ada',
          prompt: 'Audit the storefront.',
          output: 'items',
          status: 'active',
          trigger: { kind: 'schedule', time: { kind: 'at', time: '07:00' }, days: { kind: 'every' }, tz: 'UTC' },
          createdAt: '2026-03-01T00:00:00.000Z',
          dispatch: {
            kind: 'code',
            tracker: { project: 'ACME', parentProject: 'DEMO' },
            executor: { type: 'orca', server: 'build-1', repo: REPO, reviewer: 'blake' },
            pick: ['high'],
          },
        },
      ],
    }),
  )
  const hub = createFakeGithub()
  const started = []
  const runner = {
    started,
    activeFor: () => false,
    read: ({ runId }) => ({ id: runId, status: 'ok' }),
    start: async (args) => {
      const runId = `r_review_${started.length + 1}`
      started.push({ ...args, runId })
      return { runId }
    },
  }
  const loop = createReviewLoop({
    runner,
    github: createGithub({ origin: 'http://github.test', fetch: hub.fetch }),
    worktrees: createWorktrees({ root: path.join(root, 'review'), cloneUrl: remote.url }),
    fetch: async () => new Response(JSON.stringify({ loop: { enabled: otherLoop } }), { status: 200 }),
    localBoard: 'http://local-board.test',
    wait: async () => {},
  })
  return { workspace, hub, runner, loop, remote, root }
}

const meta = (parent = 'DEMO-1') => `Fixes ACME-1.\n\n## Test Plan\n| T1 | apply a coupon |\n\n<!-- orca-meta key=checkout-coupons parent=${parent} issues=ACME-1 server=build-1 -->`

/** Write the reviewer's result into the worktree the run was started in, then end the run. */
async function review(loop, run, result, { code = 0 } = {}) {
  if (result) fs.writeFileSync(path.join(run.cwd, '.entity-review', 'result.json'), JSON.stringify(result))
  loop.onRunEvent({ kind: 'exit', runId: run.runId, workspace: run.workspace, data: { code } })
  await loop.settled()
}

const failing = (sha) => ({ sha, profile: 'web', checks: [{ name: 'test', status: 'pass' }], tests: [{ id: 'T1', scenario: 'apply a coupon', status: 'fail', notes: 'total resets' }] })
const passing = (sha) => ({ sha, profile: 'web', checks: [{ name: 'test', status: 'pass' }], tests: [{ id: 'T1', scenario: 'apply a coupon', status: 'pass' }] })

/* every case has its own workspace, remote and clone: they run side by side */
describe('the review loop', { concurrency: true }, () => {
const test = plain
test('a round claims, checks out the head, and posts the contract’s verdict by rule', async (t) => {
  const { workspace, hub, runner, loop, remote } = setup(t)
  const sha = remote.push(214, 'module.exports = 2\n')
  hub.addPull(REPO, { number: 214, title: 'Keep the coupon on reload', body: meta(), head: { ref: 'checkout-coupons', sha }, labels: ['orca:needs-review'] })
  await loop.set({ workspace, enabled: true })
  await loop.tick(workspace)

  assert.equal(runner.started.length, 1)
  const run = runner.started[0]
  assert.equal(run.name, 'blake', 'the automation’s reviewer')
  assert.equal(run.automation, 'aut_store1', 'the round is one of the automation’s runs')
  assert.match(run.note, /You are the reviewer of pull request #214 in acme\/storefront, round 1 of 3/)
  assert.match(run.note, /Entity reads this file after the run, decides the verdict by rule/)
  assert.equal(git(run.cwd, 'rev-parse', 'HEAD'), sha, 'a detached checkout of the PR head')
  const context = JSON.parse(fs.readFileSync(path.join(run.cwd, '.entity-review', 'context.json'), 'utf8'))
  assert.equal(context.round, 1)
  assert.match(context.test_plan, /apply a coupon/)
  assert.deepEqual(hub.labelsOf(REPO, 214), ['orca:reviewing'])
  const claim = hub.commentsOf(REPO, 214)[0].body
  assert.match(claim, new RegExp(`^🔎 Orca review round 1 started on \`${sha.slice(0, 7)}\`\\.\\n<!-- orca-claim role=review round=1 sha=${sha} at=\\d+ -->$`))
  assert.equal(fs.readFileSync(path.join(path.dirname(run.cwd), 'repo', '.git', 'info', 'exclude'), 'utf8').includes('.entity-review/'), true)

  await review(loop, run, failing(sha))
  const verdict = hub.commentsOf(REPO, 214).at(-1).body
  const items = contract.numberItems(contract.buildItems(failing(sha), [], false), 1)
  const [word, reason] = contract.decide(failing(sha), items, 1)
  assert.equal(word, 'changes-requested')
  assert.equal(verdict, contract.renderComment({ round: 1, result: failing(sha), verdict: word, reason, items, mergeState: 'clean' }))
  const marker = contract.markers([{ body: verdict }], 'review')[0]
  assert.deepEqual(contract.decodeData(marker.data), { items: [{ id: 'R1-1', kind: 'test', text: 'Test T1 "apply a coupon" fails: total resets' }], failed_tests: ['T1'] })
  assert.deepEqual(hub.labelsOf(REPO, 214), ['orca:changes-requested'], 'the server’s revise loop takes it from here')
  const line = JSON.parse(fs.readFileSync(path.join(workspaces.workspaceDir(workspace), FILE), 'utf8')).prs[`${REPO}#214`]
  assert.equal(line.stage, 'posted')
  assert.equal(line.verdict, 'changes-requested')
  assert.equal(line.items, 1)
})

test('round 2 reviews the revised head; a clean round is merge-ready', async (t) => {
  const { workspace, hub, runner, loop, remote } = setup(t)
  const first = remote.push(214, 'module.exports = 2\n')
  hub.addPull(REPO, { number: 214, body: meta(), head: { ref: 'checkout-coupons', sha: first }, labels: ['orca:needs-review'] })
  await loop.set({ workspace, enabled: true })
  await loop.tick(workspace)
  await review(loop, runner.started[0], failing(first))

  /* the server revises: a new head, a revise marker, back to needs-review */
  const second = remote.push(214, 'module.exports = 3\n')
  const pr = hub.repos.get(REPO).pulls.get(214)
  pr.head.sha = second
  pr.labels = [{ name: 'orca:needs-review' }]
  hub.commentsOf(REPO, 214).push({ id: 900, body: `<!-- orca-revise round=1 sha=${second} data=${contract.encodeData({ items: [{ id: 'R1-1', status: 'fixed' }] })} -->` })
  await loop.tick(workspace)
  const run = runner.started[1]
  assert.match(run.note, /round 2 of 3/)
  assert.equal(git(run.cwd, 'rev-parse', 'HEAD'), second, 'the same worktree, on the new head')
  const archive = fs.readdirSync(path.join(run.cwd, '.entity-review', 'archive'))
  assert.equal(archive.length, 1, 'round 1’s output is archived, never read as round 2’s')
  const context = JSON.parse(fs.readFileSync(path.join(run.cwd, '.entity-review', 'context.json'), 'utf8'))
  assert.equal(context.previous_review.verdict, 'changes-requested')
  assert.equal(context.last_revision.data.items[0].status, 'fixed')

  await review(loop, run, passing(second))
  assert.match(hub.commentsOf(REPO, 214).at(-1).body, /^## 🤖 Orca Review — Round 2 · `[0-9a-f]{7}` · ✅ MERGE READY/)
  assert.deepEqual(hub.labelsOf(REPO, 214), ['orca:merge-ready'])
})

test('an untrusted round posts nothing and re-queues: no result, another sha, a moved head, a failed run', async (t) => {
  const { workspace, hub, runner, loop, remote } = setup(t)
  const sha = remote.push(214, 'module.exports = 2\n')
  hub.addPull(REPO, { number: 214, body: meta(), head: { ref: 'checkout-coupons', sha }, labels: ['orca:needs-review'] })
  await loop.set({ workspace, enabled: true })
  const verdicts = () => hub.commentsOf(REPO, 214).filter((row) => /orca-review /.test(row.body)).length
  const lineOf = () => JSON.parse(fs.readFileSync(path.join(workspaces.workspaceDir(workspace), FILE), 'utf8')).prs[`${REPO}#214`]

  await loop.tick(workspace)
  await review(loop, runner.started[0], null)
  assert.equal(verdicts(), 0)
  assert.deepEqual(hub.labelsOf(REPO, 214), ['orca:needs-review'])
  assert.match(lineOf().note, /the run ended without writing result\.json — re-queued, nothing posted/)

  await loop.tick(workspace)
  await review(loop, runner.started[1], { ...passing(sha), sha: 'a'.repeat(40) })
  assert.match(lineOf().note, /result\.json is for aaaaaaa but the worktree is at/)

  await loop.tick(workspace)
  hub.repos.get(REPO).pulls.get(214).head.sha = 'c'.repeat(40)
  await review(loop, runner.started[2], passing(sha))
  assert.match(lineOf().note, /the head moved during the review/)
  hub.repos.get(REPO).pulls.get(214).head.sha = sha

  await loop.tick(workspace)
  await review(loop, runner.started[3], passing(sha), { code: 1 })
  assert.match(lineOf().note, /the reviewer run exited 1/)
  assert.equal(verdicts(), 0, 'not one verdict comment from four untrusted rounds')
})

test('a reviewer that edits tracked files gets needs-human; round 3 hands over', async (t) => {
  const { workspace, hub, runner, loop, remote } = setup(t)
  const sha = remote.push(214, 'module.exports = 2\n')
  hub.addPull(REPO, { number: 214, body: meta(), head: { ref: 'checkout-coupons', sha }, labels: ['orca:needs-review'] })
  await loop.set({ workspace, enabled: true })
  await loop.tick(workspace)
  fs.writeFileSync(path.join(runner.started[0].cwd, 'cart.js'), 'module.exports = "edited"\n')
  await review(loop, runner.started[0], passing(sha))
  assert.match(hub.commentsOf(REPO, 214).at(-1).body, /🙋 NEEDS HUMAN[\s\S]*The reviewer changed 1 tracked file\(s\)/)
  assert.deepEqual(hub.labelsOf(REPO, 214), ['orca:needs-human'])

  /* round 3 with blocking items: needs-human, not another revision */
  const other = remote.push(215, 'module.exports = 5\n')
  const two = [1, 2].map((round) => ({ id: round, body: `<!-- orca-review round=${round} sha=${'d'.repeat(40)} verdict=changes-requested data=${contract.encodeData({ items: [], failed_tests: [] })} -->` }))
  hub.addPull(REPO, { number: 215, body: meta(), head: { ref: 'cart-badge', sha: other }, labels: ['orca:needs-review'], comments: two })
  await loop.tick(workspace)
  const run = runner.started.find((row) => /#215/.test(row.prompt))
  assert.match(run.note, /round 3 of 3/)
  await review(loop, run, failing(other))
  assert.match(hub.commentsOf(REPO, 215).at(-1).body, /Round 3 · `[0-9a-f]{7}` · 🙋 NEEDS HUMAN[\s\S]*\*\*Verdict:\*\* Still failing after 3 review rounds\./)
})

test('candidates: needs-review and stale claims, oldest first, within the limit; fresh claims and paused PRs wait', async (t) => {
  const { workspace, hub, runner, loop, remote } = setup(t, { maxParallel: 1 })
  const a = remote.push(301, 'a\n')
  const b = remote.push(302, 'b\n')
  const c = remote.push(303, 'c\n')
  const d = remote.push(304, 'd\n')
  const stale = Math.floor(Date.now() / 1000) - 3 * 3600
  const fresh = Math.floor(Date.now() / 1000) - 60
  hub.addPull(REPO, { number: 301, body: meta(), head: { ref: 'a', sha: a }, labels: ['orca:needs-review'], updated_at: '2026-12-14T09:00:00Z' })
  hub.addPull(REPO, { number: 302, body: meta(), head: { ref: 'b', sha: b }, labels: ['orca:reviewing'], updated_at: '2026-12-14T07:00:00Z', comments: [{ id: 1, body: contract.claimBody({ round: 1, sha: b, at: stale }) }] })
  hub.addPull(REPO, { number: 303, body: meta(), head: { ref: 'c', sha: c }, labels: ['orca:reviewing'], updated_at: '2026-12-14T06:00:00Z', comments: [{ id: 2, body: contract.claimBody({ round: 1, sha: c, at: fresh }) }] })
  hub.addPull(REPO, { number: 304, body: meta(), head: { ref: 'd', sha: d }, labels: ['orca:needs-review'], updated_at: '2026-12-14T05:00:00Z' })
  await loop.set({ workspace, enabled: true, maxParallel: 1 })
  await loop.act({ workspace, repo: REPO, number: 304, action: 'pause' })
  await loop.tick(workspace)
  assert.deepEqual(runner.started.map((row) => /#(\d+)/.exec(row.prompt)[1]), ['302'], 'the stale claim, oldest first; one at a time')
  await loop.tick(workspace)
  assert.equal(runner.started.length, 1, 'the limit holds while a round runs')
  await review(loop, runner.started[0], passing(b))
  await loop.tick(workspace)
  assert.deepEqual(runner.started.map((row) => /#(\d+)/.exec(row.prompt)[1]), ['302', '301'], '#303 has a fresh claim, #304 is paused')
})

test('a review loop already on this machine keeps this one off, and says why', async (t) => {
  const { workspace, hub, runner, loop, remote } = setup(t, { otherLoop: true })
  hub.addPull(REPO, { number: 214, body: meta(), head: { ref: 'x', sha: remote.push(214, 'x\n') }, labels: ['orca:needs-review'] })
  await loop.set({ workspace, enabled: true })
  await loop.tick(workspace)
  assert.equal(runner.started.length, 0)
  const panel = await loop.status({ workspace, automation: 'aut_store1' })
  assert.match(panel.blocked, /orca-board at local-board\.test has its review loop on/)
  const ready = await loop.readiness({ workspace, automation: 'aut_store1' })
  /* no Local repository picked: said first, since reviews then run without Orca or the .env (ENTITY-112) */
  assert.deepEqual(ready.rows.map((row) => [row.id, row.ok]), [['checkout', false], ['github', true], ['loop', false]])
  assert.match(ready.rows[0].detail, /pick the Orca repository of this project/)
  assert.match(ready.rows[1].detail, /^as avery-bot · can label and comment on acme\/storefront$/)
})

test('the panel lists this automation’s PRs with their stage and round; actions act on one PR', async (t) => {
  const { workspace, hub, runner, loop, remote } = setup(t)
  fs.writeFileSync(path.join(workspaces.workspaceDir(workspace), 'dispatches.json'), JSON.stringify({ schema: 1, dispatches: [{ id: 'aut_store1:r1', automation: 'aut_store1', parent: { key: 'DEMO-1' }, items: {} }] }))
  const sha = remote.push(214, 'x\n')
  hub.addPull(REPO, { number: 214, title: 'Coupons', body: meta('DEMO-1'), head: { ref: 'x', sha }, labels: ['orca:needs-review'] })
  hub.addPull(REPO, { number: 215, body: meta('DEMO-9'), head: { ref: 'y', sha }, labels: ['orca:needs-review'] })
  hub.addPull(REPO, { number: 216, body: 'not orca', head: { ref: 'z', sha }, labels: [] })
  const panel = await loop.status({ workspace, automation: 'aut_store1' })
  assert.equal(panel.enabled, false, 'off until a person turns it on')
  assert.deepEqual(panel.rows.map((row) => [row.number, row.stage, row.round, row.key]), [[214, 'needs-review', 1, 'checkout-coupons']], 'only the PRs of parents this automation filed')

  await loop.act({ workspace, repo: REPO, number: 214, action: 'review' })
  assert.equal(runner.started.length, 1, 'Review now starts a round with the loop off')
  await loop.act({ workspace, repo: REPO, number: 214, action: 'unlock' })
  assert.deepEqual(hub.labelsOf(REPO, 214), ['orca:needs-review'])
  await assert.rejects(loop.act({ workspace, repo: 'acme/other', number: 1, action: 'review' }), /not reviewed by any automation/)
  await assert.rejects(loop.set({ workspace, maxParallel: 9 }), /At most 5 reviews at once/)
})

plain('the panel keeps sibling automations on the same repository apart', async (t) => {
  const { workspace, hub, loop, remote } = setup(t)
  const file = path.join(workspaces.workspaceDir(workspace), automations.FILE)
  const store = JSON.parse(fs.readFileSync(file, 'utf8'))
  store.automations.push({ ...store.automations[0], id: 'aut_store2', name: 'Output design review' })
  fs.writeFileSync(file, JSON.stringify(store))
  fs.writeFileSync(
    path.join(workspaces.workspaceDir(workspace), 'dispatches.json'),
    JSON.stringify({
      schema: 1,
      dispatches: [
        { id: 'aut_store1:r1', automation: 'aut_store1', parent: { key: 'DEMO-1' }, items: {} },
        { id: 'aut_store2:r2', automation: 'aut_store2', parent: { key: 'DEMO-2' }, items: {} },
      ],
    }),
  )
  const sha = remote.push(301, 'a' + String.fromCharCode(10))
  hub.addPull(REPO, { number: 301, title: 'Docs', body: meta('DEMO-1'), head: { ref: 'a', sha }, labels: ['orca:needs-human'] })
  hub.addPull(REPO, { number: 302, title: 'Design', body: meta('DEMO-2'), head: { ref: 'b', sha }, labels: ['orca:needs-human'] })
  await loop.set({ workspace, enabled: false })
  const stateFile = path.join(workspaces.workspaceDir(workspace), FILE)
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  state.prs = {
    [`${REPO}#301`]: { repo: REPO, number: 301, automation: 'aut_store1', stage: 'needs-human' },
    [`${REPO}#302`]: { repo: REPO, number: 302, automation: 'aut_store2', stage: 'needs-human' },
  }
  fs.writeFileSync(stateFile, JSON.stringify(state))
  const one = await loop.status({ workspace, automation: 'aut_store1' })
  const two = await loop.status({ workspace, automation: 'aut_store2' })
  assert.deepEqual(one.rows.map((row) => row.number), [301], 'only the parent it filed')
  assert.deepEqual(two.rows.map((row) => row.number), [302], 'sibling automation sees only its own PR')

  store.automations.push({ ...store.automations[0], id: 'aut_store3', name: 'Fresh sibling' })
  fs.writeFileSync(file, JSON.stringify(store))
  const three = await loop.status({ workspace, automation: 'aut_store3' })
  assert.deepEqual(three.rows, [], 'a fresh sibling with no dispatches does not inherit the repo PRs')
})

test('a run starts only in its entity’s directory or one of Entity’s review worktrees', async (t) => {
  const { createRunner } = require('../../electron/runner-local.cjs')
  const workspace = workspaces.create({ label: 'review-cwd' }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(workspace), { recursive: true, force: true }))
  fs.mkdirSync(path.join(workspaces.workspaceDir(workspace), 'entities'), { recursive: true })
  fs.writeFileSync(path.join(workspaces.workspaceDir(workspace), 'entities', 'blake.md'), '---\nname: blake\nharness: claude\n---\nReviews.\n')
  const runner = createRunner()
  for (const cwd of [os.tmpdir(), path.join(workspaces.ROOT, 'review'), path.join(workspaces.ROOT, 'review', 'acme__storefront', 'repo')]) {
    await assert.rejects(runner.start({ workspace, name: 'blake', prompt: 'x', cwd }), /only in its entity’s directory or in one of Entity’s review worktrees/, cwd)
  }
})
})

plain('Open worktree opens a window of its own, never over the person’s checkout', () => {
  const root = path.join(__dirname, '..', '..')
  const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8')
  /* a review worktree is a second checkout of the same repository: `--reuse-window`
     would replace the window the person is working in */
  assert.ok(
    read('electron', 'rpc.cjs').includes('openInEditor(dir, { newWindow: true })'),
    'the review worktree asks for a window of its own',
  )
  for (const file of ['electron/main.cjs', 'vite.config.js']) {
    const text = read(...file.split('/'))
    assert.ok(text.includes("'--new-window'"), `${file} knows the new-window flag`)
    assert.ok(text.includes('newWindow = false'), `${file} opens a new window when asked`)
  }
})

plain('a review nobody answered is handed to a person, a fresh one waits', async (t) => {
  const run = async (createdAt) => {
    const { workspace, hub, runner, loop, remote } = setup(t)
    const sha = remote.push(601, 'i' + String.fromCharCode(10))
    hub.addPull(REPO, {
      number: 601,
      body: meta(),
      head: { ref: 'i', sha },
      labels: ['orca:needs-review'],
      updated_at: '2026-12-14T09:00:00Z',
      comments: [{ id: 1, created_at: createdAt, body: `<!-- orca-review round=2 sha=${sha} verdict=changes-requested data=e30= -->` }],
    })
    await loop.set({ workspace, enabled: true, maxParallel: 1 })
    await loop.tick(workspace)
    const status = await loop.status({ workspace, automation: 'aut_store1' })
    return { started: runner.started.length, label: status.rows[0]?.label || hub.labelsOf(REPO, 601).join(',') }
  }

  /* reviewed twenty minutes ago, and the server never revised it */
  const stalled = await run(new Date(Date.now() - 20 * 60_000).toISOString())
  assert.equal(stalled.started, 0)
  assert.equal(stalled.label, 'orca:needs-human', 'a stall becomes a person’s job, not a loop’s')

  /* just reviewed: the server has a minute to claim it, so the loop waits */
  const fresh = await run(new Date().toISOString())
  assert.equal(fresh.started, 0)
  assert.equal(fresh.label, 'orca:needs-review', 'a fresh verdict is not a stall')
})

plain('a round that could not start three times is handed to a person', async (t) => {
  const { workspace, hub, runner, loop, remote } = setup(t)
  const sha = remote.push(602, 'j' + String.fromCharCode(10))
  hub.addPull(REPO, { number: 602, body: meta(), head: { ref: 'j', sha }, labels: ['orca:needs-review'], updated_at: '2026-12-14T09:00:00Z' })
  await loop.set({ workspace, enabled: true, maxParallel: 1 })
  const file = path.join(workspaces.workspaceDir(workspace), FILE)
  const state = JSON.parse(fs.readFileSync(file, 'utf8'))
  state.prs = {
    [`${REPO}#602`]: { repo: REPO, number: 602, stage: 'requeued', sha, attempts: 3, note: 'the worktree could not be prepared — EPERM' },
  }
  fs.writeFileSync(file, JSON.stringify(state))
  await loop.tick(workspace)
  assert.equal(runner.started.length, 0, 'the fourth attempt is not made')
  const status = await loop.status({ workspace, automation: 'aut_store1' })
  assert.equal(status.rows[0]?.label, 'orca:needs-human')
})

plain('a verdict whose label did not move is finished on the next tick', async (t) => {
  const { workspace, hub, loop, remote } = setup(t)
  const sha = remote.push(603, 'k' + String.fromCharCode(10))
  hub.addPull(REPO, { number: 603, body: meta(), head: { ref: 'k', sha }, labels: ['orca:reviewing'], updated_at: '2026-12-14T09:00:00Z' })
  await loop.set({ workspace, enabled: true, maxParallel: 1 })
  const file = path.join(workspaces.workspaceDir(workspace), FILE)
  const state = JSON.parse(fs.readFileSync(file, 'utf8'))
  state.prs = {
    [`${REPO}#603`]: { repo: REPO, number: 603, stage: 'posting', round: 2, verdict: 'changes-requested', note: 'Round 2 — the label could not be moved: 502' },
  }
  fs.writeFileSync(file, JSON.stringify(state))
  await loop.tick(workspace)
  const status = await loop.status({ workspace, automation: 'aut_store1' })
  assert.equal(status.rows[0]?.label, 'orca:changes-requested', 'the label lands on the next pass')
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).prs[`${REPO}#603`].stage, 'posted')
})

plain('a revision that answered on the same head opens the next round, a silent one does not', async (t) => {
  const run = async (withRevision) => {
    const { workspace, hub, runner, loop, remote } = setup(t)
    const sha = remote.push(501, 'h' + String.fromCharCode(10))
    const older = 'a'.repeat(40)
    const comments = [
      { id: 1, body: `<!-- orca-review round=1 sha=${older} verdict=merge-ready data=e30= -->` },
      { id: 2, body: `<!-- orca-review round=2 sha=${sha} verdict=changes-requested data=e30= -->` },
    ]
    if (withRevision) comments.push({ id: 3, body: `## 🔧 Orca Revision

<!-- orca-revise round=2 sha=${sha} data=e30= -->` })
    hub.addPull(REPO, {
      number: 501,
      body: meta(),
      head: { ref: 'h', sha },
      labels: ['orca:needs-review'],
      updated_at: '2026-12-14T09:00:00Z',
      comments,
    })
    await loop.set({ workspace, enabled: true, maxParallel: 1 })
    await loop.tick(workspace)
    return { started: runner.started.length, prompt: runner.started[0]?.prompt || '' }
  }

  /* the review covers this head, and the revision disputed it without pushing a commit */
  const answered = await run(true)
  assert.equal(answered.started, 1, 'the dispute is evaluated in round 3')
  assert.match(answered.prompt, /round 3/)

  /* the same review, and nobody answered yet: nothing to do on this head */
  const silent = await run(false)
  assert.equal(silent.started, 0, 'an unchanged head with no answer is left alone')
})

plain('the panel draws a pull request this loop has a line for, even with no orca-meta', async (t) => {
  const { workspace, hub, loop, remote } = setup(t)
  const sha = remote.push(401, 'g' + String.fromCharCode(10))
  /* a PR the server's spawner opened from an issue: the review template, no orca-meta */
  hub.addPull(REPO, {
    number: 401,
    body: '## Summary' + String.fromCharCode(10) + 'No meta in this body.' + String.fromCharCode(10),
    head: { ref: 'g', sha },
    labels: ['orca:reviewing'],
    updated_at: '2026-12-14T09:00:00Z',
  })
  await loop.set({ workspace, enabled: true, maxParallel: 1 })
  const file = path.join(workspaces.workspaceDir(workspace), FILE)
  const state = JSON.parse(fs.readFileSync(file, 'utf8'))
  state.prs = {
    [`${REPO}#401`]: { repo: REPO, number: 401, stage: 'reviewing', round: 2, runId: 'r_round2' },
  }
  fs.writeFileSync(file, JSON.stringify(state))
  const status = await loop.status({ workspace, automation: 'aut_store1' })
  /* its own line is enough: filtering on the body's parent made a running round invisible */
  assert.deepEqual(status.rows.map((row) => row.number), [401])
  assert.equal(status.rows[0].stage, 'reviewing')
})
plain('a claim whose run is gone is free now, not after the two-hour window', async (t) => {
  const { workspace, hub, runner, loop, remote } = setup(t)
  const sha = remote.push(305, 'e' + String.fromCharCode(10))
  const fresh = Math.floor(Date.now() / 1000) - 60
  hub.addPull(REPO, {
    number: 305,
    body: meta(),
    head: { ref: 'e', sha },
    labels: ['orca:reviewing'],
    updated_at: '2026-12-14T09:00:00Z',
    comments: [{ id: 1, body: contract.claimBody({ round: 1, sha, at: fresh }) }],
  })
  /* this loop wrote that claim a minute ago; the run it names died with the hub */
  await loop.set({ workspace, enabled: true, maxParallel: 1 })
  const file = path.join(workspaces.workspaceDir(workspace), FILE)
  const state = JSON.parse(fs.readFileSync(file, 'utf8'))
  state.prs = {
    [`${REPO}#305`]: { repo: REPO, number: 305, stage: 'reviewing', runId: 'r_gone', round: 1 },
  }
  fs.writeFileSync(file, JSON.stringify(state))
  runner.read = ({ runId }) => ({ id: runId, status: runId === 'r_gone' ? 'canceled' : 'ok' })

  await loop.tick(workspace)
  assert.equal(runner.started.length, 1, 'an orphaned claim does not hold the pull request')
  /* the retry re-sets the label but does not post a second claim for the same
     round and commit: seven "round 1 started" comments on one pull request was the
     bug this checks */
  const claims = hub.commentsOf(REPO, 305).filter((row) => String(row.body).includes('orca-claim'))
  assert.equal(claims.length, 1, 'one claim per round and commit')

  /* a claim with no local run behind it is somebody else's, and keeps its window */
  const other = setup(t)
  const sha2 = other.remote.push(306, 'f' + String.fromCharCode(10))
  other.hub.addPull(REPO, {
    number: 306,
    body: meta(),
    head: { ref: 'f', sha: sha2 },
    labels: ['orca:reviewing'],
    updated_at: '2026-12-14T09:00:00Z',
    comments: [{ id: 2, body: contract.claimBody({ round: 1, sha: sha2, at: fresh }) }],
  })
  await other.loop.set({ workspace: other.workspace, enabled: true, maxParallel: 1 })
  await other.loop.tick(other.workspace)
  assert.equal(other.runner.started.length, 0, 'another loop’s fresh claim still waits')
})

plain('a tick that never returns does not stop the clock, and the guard expires', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'electron', 'review-loop.cjs'), 'utf8')
  /* the reschedule is booked before the work: a hung tick used to stop the loop for
     ever, which read as a live loop that never looked at a pull request again */
  const schedule = source.slice(source.indexOf('const schedule = () =>'), source.indexOf('const stop = () =>'))
  assert.ok(schedule.indexOf('schedule()') < schedule.indexOf('await tick('), 'the next tick is booked first')
  assert.ok(source.includes('TICK_STUCK_MS'), 'the in-flight guard expires')
  assert.ok(source.includes('ticking.set(workspace, now())'), 'the guard records when the tick started')
})
