/**
 * The review loop with an Orca local repository (ENTITY-112): what the Orca board
 * did on this machine, done by Entity.
 *
 * The worktree module is faked here — `review-worktree-local.test.cjs` proves it
 * against real git — so these cases are about the loop's own decisions:
 *
 * - a round in Orca passes the checkout and the PR's base, records the worktree on
 *   the PR's line, prepares it (copy + setup) and tells the reviewer;
 * - a loop whose repository is reviewed in Orca waits while Orca is down, and says so;
 * - a merged or closed PR's worktree is removed an hour after it closed, through
 *   Orca, recorded on the line; an open PR or a fresh close is left alone.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-review-loop-orca-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const { createReviewLoop, FILE } = require('../../electron/review-loop.cjs')
const { createGithub } = require('../../electron/review-github.cjs')
const { createFakeGithub } = require('../support/fake-github.cjs')

const REPO = 'acme/storefront'
const HOUR = 60 * 60_000
const meta = `Fixes ACME-1.\n\n<!-- orca-meta key=checkout-coupons parent=DEMO-1 issues=ACME-1 server=build-1 -->`

let seq = 0
function setup(t, { running = true, now = Date.parse('2026-12-14T10:00:00Z') } = {}) {
  const workspace = workspaces.create({ label: `review-orca-${(seq += 1)}` }).id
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
            executor: { type: 'orca', server: 'build-1', repo: REPO, reviewer: 'blake', checkout: '/work/storefront', copy: '.env*', setup: 'npm ci' },
            pick: ['high'],
          },
        },
      ],
    }),
  )
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-review-loop-orca-wt-'))
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }))
  const calls = []
  const worktrees = {
    calls,
    running,
    orcaReady: async () => {},
    orcaStatus: async () => ({ running: worktrees.running, detail: '' }),
    sync: async (args) => {
      calls.push(['sync', args])
      const dir = path.join(scratch, 'checkout-coupons')
      fs.mkdirSync(path.join(dir, '.entity-review'), { recursive: true })
      return { path: dir, head: args.expectSha, source: '/work/storefront', local: true, orca: true, created: true }
    },
    prepare: async (args) => {
      calls.push(['prepare', args])
      return { copied: ['.env'], setup: { status: 'pass', detail: 'npm ci — exit 0' } }
    },
    removeAt: async (args) => {
      calls.push(['removeAt', args])
      return { status: 'done' }
    },
    pathOf: () => path.join(scratch, 'nowhere'),
    owns: () => false,
    reviewable: () => true,
    head: async () => '',
    changed: async () => [],
  }
  const hub = createFakeGithub()
  const started = []
  const runner = {
    activeFor: () => false,
    read: ({ runId }) => ({ id: runId, status: 'running' }),
    start: async (args) => {
      started.push(args)
      return { runId: `r_${started.length}` }
    },
  }
  const clock = { now }
  const loop = createReviewLoop({
    runner,
    github: createGithub({ origin: 'http://github.test', fetch: hub.fetch }),
    worktrees,
    fetch: async () => new Response('{}', { status: 200 }),
    localBoard: 'http://local-board.test',
    now: () => clock.now,
    wait: async () => {},
  })
  return { workspace, hub, worktrees, loop, started, clock }
}

const stateOf = (workspace) => JSON.parse(fs.readFileSync(path.join(workspaces.workspaceDir(workspace), FILE), 'utf8'))

test('a round in Orca: the checkout and base go to sync, the worktree is recorded, prepared, and the reviewer told', async (t) => {
  const { workspace, hub, worktrees, loop, started } = setup(t)
  const sha = 'c'.repeat(40)
  hub.addPull(REPO, { number: 214, title: 'Keep the coupon', body: meta, head: { ref: 'checkout-coupons', sha }, base: { ref: 'develop', sha: 'b'.repeat(40) }, labels: ['orca:needs-review'] })
  await loop.set({ workspace, enabled: true })
  await loop.tick(workspace)

  const sync = worktrees.calls.find(([verb]) => verb === 'sync')[1]
  assert.deepEqual([sync.checkout, sync.base, sync.expectSha], ['/work/storefront', 'develop', sha])
  const prepare = worktrees.calls.find(([verb]) => verb === 'prepare')[1]
  assert.deepEqual([prepare.source, prepare.copy, prepare.command], ['/work/storefront', '.env*', 'npm ci'])
  assert.equal(started.length, 1)
  assert.match(started[0].note, /Entity copied these untracked files from the local checkout: \.env/)
  assert.match(started[0].note, /Entity already ran the setup command \(npm ci — exit 0\)/)
  const line = stateOf(workspace).prs[`${REPO}#214`]
  assert.equal(line.orca, true)
  assert.equal(line.worktree, sync && started[0].cwd)
})

test('Orca down: a loop that reviews in Orca waits, and says so', async (t) => {
  const { workspace, hub, worktrees, loop, started } = setup(t, { running: false })
  hub.addPull(REPO, { number: 214, body: meta, head: { ref: 'checkout-coupons', sha: 'c'.repeat(40) }, labels: ['orca:needs-review'] })
  await loop.set({ workspace, enabled: true })
  await loop.tick(workspace)
  assert.equal(started.length, 0)
  assert.match(stateOf(workspace).blocked, /^Orca is not running — start the Orca app/)

  worktrees.running = true
  await loop.tick(workspace)
  assert.equal(stateOf(workspace).blocked, '')
  assert.equal(started.length, 1)
})

test('a merged PR’s Orca worktree goes an hour after it closed, recorded on its line', async (t) => {
  const { workspace, hub, worktrees, loop, clock } = setup(t)
  const write = (prs) => fs.writeFileSync(path.join(workspaces.workspaceDir(workspace), FILE), JSON.stringify({ schema: 1, enabled: true, maxParallel: 1, blocked: '', prs }))
  const merged = new Date(clock.now - 10 * 60_000).toISOString()
  hub.addPull(REPO, { number: 214, state: 'closed', merged_at: merged, closed_at: merged, body: meta, head: { ref: 'checkout-coupons', sha: 'c'.repeat(40) }, labels: ['orca:merge-ready'] })
  hub.addPull(REPO, { number: 215, state: 'open', body: meta, head: { ref: 'other', sha: 'd'.repeat(40) }, labels: ['orca:merge-ready'] })
  write({
    [`${REPO}#214`]: { repo: REPO, number: 214, key: 'checkout-coupons', stage: 'merge-ready', worktree: '/orca/checkout-coupons', orca: true },
    [`${REPO}#215`]: { repo: REPO, number: 215, key: 'other', stage: 'merge-ready', worktree: '/orca/other', orca: true },
  })

  await loop.cleanup(workspace)
  assert.equal(worktrees.calls.filter(([verb]) => verb === 'removeAt').length, 0, 'ten minutes after the merge, it stays')
  assert.equal(stateOf(workspace).prs[`${REPO}#214`].cleanup.status, 'pending')
  assert.equal(stateOf(workspace).prs[`${REPO}#215`].cleanup.status, '', 'an open PR is left alone')

  clock.now += HOUR
  await loop.cleanup(workspace)
  const removed = worktrees.calls.filter(([verb]) => verb === 'removeAt').map(([, args]) => args)
  assert.deepEqual(removed, [{ path: '/orca/checkout-coupons', orca: true }])
  const line = stateOf(workspace).prs[`${REPO}#214`]
  assert.deepEqual([line.cleanup.status, line.cleanup.detail], ['done', 'merged — worktree removed'])

  clock.now += HOUR
  await loop.cleanup(workspace)
  assert.equal(worktrees.calls.filter(([verb]) => verb === 'removeAt').length, 1, 'done is done')
})
