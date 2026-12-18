/**
 * The Outbox (ENTITY-107): a Post to Threads run's draft waits for a person, or —
 * only when the record says *Publish automatically* — is posted on the run's exit.
 * Every publish goes to a fake: an injected publisher for the state machine, and
 * the real `publish.cjs` against the fake Graph API (`tests/support/fake-threads.cjs`)
 * for the retry that must resume a container instead of posting twice.
 *
 * The cases are the promises the issue makes:
 *
 * - review first: a valid draft waits; Publish posts it; the run row has the permalink;
 * - publish automatically: one post, no click — and an invalid draft, a duplicate,
 *   an over-cap post or an account that cannot publish is never posted and says why;
 * - a publish that failed after the container exists is retried without a second post;
 * - an edit goes through `check()` again; a stale draft asks once; discard is final;
 * - **no path** reaches `publish.cjs` without a button or the record's auto setting.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-outbox-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const secrets = require('../../electron/oauth-secrets.cjs')
const { createRunner } = require('../../electron/runner-local.cjs')
const { createOutbox, postAccounts, FILE, AUTO_POST_CAP } = require('../../electron/automation-outbox.cjs')
const { createFakeThreads } = require('../support/fake-threads.cjs')

const ROOT = path.join(__dirname, '..', '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n')

let seq = 0
function fresh(t) {
  const id = workspaces.create({ label: `outbox-${(seq += 1)}` }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(id), { recursive: true, force: true }))
  return id
}

function seedRecord(workspace, { mode = 'review', output = 'post', account = 'avery' } = {}) {
  fs.writeFileSync(
    path.join(workspaces.workspaceDir(workspace), automations.FILE),
    JSON.stringify({
      schema: 1,
      automations: [
        {
          id: 'aut_tip1',
          name: 'Weekly tip',
          entity: 'ada',
          prompt: 'Write this week’s tip.',
          output,
          post: { account, mode },
          status: 'active',
          trigger: { kind: 'schedule', time: { kind: 'at', time: '09:00' }, days: { kind: 'every' }, tz: 'UTC' },
          createdAt: '2026-03-01T00:00:00.000Z',
        },
      ],
    }),
  )
}

/** One settled run of the automation, and the page it wrote inside its window. */
function writeRun(workspace, runId, posts, { minutesAgo = 10, code = 0, json = null } = {}) {
  const dir = path.join(workspaces.workspaceDir(workspace), 'runs')
  fs.mkdirSync(dir, { recursive: true })
  const start = Date.now() - minutesAgo * 60_000
  const startedAt = new Date(start).toISOString()
  const endedAt = new Date(start + 60_000).toISOString()
  const lines = [
    { runId, workspace, seq: 1, at: startedAt, kind: 'state', data: { status: 'running', entity: 'ada', harness: 'claude', prompt: 'Write this week’s tip.', automation: 'aut_tip1', startedAt } },
    { runId, workspace, seq: 2, at: endedAt, kind: 'exit', data: { code, ms: 60_000, endedAt } },
  ]
  fs.writeFileSync(path.join(dir, `${runId}.jsonl`), lines.map((line) => JSON.stringify(line)).join('\n') + '\n')
  if (posts === undefined && json === null) return
  const shelf = path.join(workspaces.workspaceDir(workspace), 'artifacts', 'posts')
  fs.mkdirSync(shelf, { recursive: true })
  const file = path.join(shelf, `${runId}.html`)
  const block = json ?? JSON.stringify({ schema: 1, posts: posts.map((text) => ({ text })) })
  fs.writeFileSync(file, `<html><body><h1>Why this post</h1>\n<script type="application/json" id="entity-post">${block}</script></body></html>`)
  const at = new Date(start + 30_000)
  fs.utimesSync(file, at, at)
}

/** A publisher that records every call and answers like `publish.cjs`. */
function fakePublisher({ failFirst = false } = {}) {
  const calls = []
  let n = 0
  let fail = failFirst
  const answer = (account) => {
    n += 1
    return { id: `1800000000000${n}`, url: `https://threads.example.test/@${account}/post/P${n}`, account }
  }
  return {
    calls,
    publish: async ({ account, text, replyTo }) => {
      calls.push({ verb: 'publish', account, text, replyTo })
      if (fail) {
        fail = false
        throw Object.assign(new Error('An unexpected error has occurred.'), { code: 'threads-upstream', creationId: '17999999999999' })
      }
      return answer(account)
    },
    publishContainer: async ({ account, creationId }) => {
      calls.push({ verb: 'container', account, creationId })
      return answer(account)
    },
  }
}

const CAN = () => [{ account: 'avery', canPost: true, why: '' }]

function setup(t, { mode = 'review', output = 'post', publisher = fakePublisher(), accounts = CAN, now } = {}) {
  const workspace = fresh(t)
  seedRecord(workspace, { mode, output })
  const runner = createRunner()
  const events = []
  const outbox = createOutbox({ runner, publisher, accounts, emit: (event) => events.push(event), ...(now ? { now } : {}) })
  return { workspace, outbox, publisher, events }
}

const stored = (workspace) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(workspaces.workspaceDir(workspace), FILE), 'utf8')).drafts
  } catch {
    return []
  }
}
const ask = { automation: 'aut_tip1' }

test('review first: a valid draft waits, Publish posts the chain in order, and the row has the permalink', async (t) => {
  const { workspace, outbox, publisher } = setup(t)
  writeRun(workspace, 'r_one', ['Tip: name the file after the run.', 'And keep one per run.'])
  const draft = await outbox.autoPublish(workspace, 'r_one')
  assert.equal(draft.state, 'waiting')
  assert.equal(publisher.calls.length, 0, 'review first never posts on the exit')

  const view = await outbox.outbox({ workspace, ...ask, runIds: ['r_one'] })
  assert.equal(view.runs.r_one.state, 'draft')
  assert.equal(view.runs.r_one.draft.state, 'waiting')
  assert.equal(view.drafts.length, 1)

  const posted = await outbox.publishDraft({ workspace, ...ask, runId: 'r_one' })
  assert.equal(posted.state, 'published')
  assert.match(posted.url, /^https:\/\/threads\.example\.test\/@avery\/post\//)
  assert.deepEqual(
    publisher.calls.map((call) => [call.text, call.replyTo]),
    [
      ['Tip: name the file after the run.', ''],
      ['And keep one per run.', posted.parts[0].id],
    ],
    'part 2 is a reply to part 1',
  )
  await assert.rejects(outbox.publishDraft({ workspace, ...ask, runId: 'r_one' }), /already posted/)
  assert.equal(publisher.calls.length, 2, 'a second press posts nothing')
})

test('publish automatically: a valid run posts once, without a click, on the run exit', async (t) => {
  const { workspace, outbox, publisher, events } = setup(t, { mode: 'auto' })
  writeRun(workspace, 'r_auto', ['Launch day — the notes are up.'])
  outbox.onRunEvent({ kind: 'exit', runId: 'r_auto', workspace })
  for (let i = 0; i < 50 && !stored(workspace).some((row) => row.state === 'published'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  const [entry] = stored(workspace)
  assert.equal(entry.state, 'published')
  assert.equal(entry.by, 'auto')
  assert.equal(entry.auto.state, 'posted')
  assert.ok(events.some((event) => event.kind === 'automations-changed' && event.data.outcome === 'outbox'))
  await outbox.autoPublish(workspace, 'r_auto')
  assert.equal(publisher.calls.length, 1, 'an exit heard twice posts once')
})

test('an invalid draft never reaches the Outbox, and the row says why', async (t) => {
  const { workspace, outbox, publisher } = setup(t, { mode: 'auto' })
  writeRun(workspace, 'r_long', ['x'.repeat(640)])
  writeRun(workspace, 'r_bad', undefined, { json: '{"schema":1,"posts":[{"text":"a",}]}', minutesAgo: 5 })
  assert.equal(await outbox.autoPublish(workspace, 'r_long'), null)
  assert.equal(await outbox.autoPublish(workspace, 'r_bad'), null)
  assert.equal(publisher.calls.length, 0)
  const view = await outbox.outbox({ workspace, ...ask, runIds: ['r_long', 'r_bad'] })
  assert.deepEqual([view.runs.r_long.state, view.runs.r_long.part, view.runs.r_long.count], ['over', 1, 640])
  assert.equal(view.runs.r_bad.state, 'unreadable')
  assert.equal(view.drafts.length, 0)
})

test('auto: a duplicate of a post from the last 7 days is refused to the Outbox with the reason', async (t) => {
  const { workspace, outbox, publisher } = setup(t, { mode: 'auto' })
  writeRun(workspace, 'r_a', ['Same words.'], { minutesAgo: 30 })
  await outbox.autoPublish(workspace, 'r_a')
  writeRun(workspace, 'r_b', ['  same   WORDS. '], { minutesAgo: 5 })
  const entry = await outbox.autoPublish(workspace, 'r_b')
  assert.equal(entry.state, 'waiting')
  assert.equal(entry.refused.reason, 'duplicate')
  assert.match(entry.refused.why, /part 1 repeats a post/)
  assert.equal(publisher.calls.length, 1, 'only the first was posted')
  /* a person can still post it, after one explicit ask */
  await assert.rejects(outbox.publishDraft({ workspace, ...ask, runId: 'r_b' }), (error) => error.code === 'confirm')
  const posted = await outbox.publishDraft({ workspace, ...ask, runId: 'r_b', confirm: true })
  assert.equal(posted.state, 'published')
})

test('auto: past the daily cap the draft falls back to review, with the reason', async (t) => {
  const { workspace, outbox, publisher } = setup(t, { mode: 'auto' })
  for (let i = 1; i <= AUTO_POST_CAP; i += 1) {
    writeRun(workspace, `r_${i}`, [`Post number ${i}.`], { minutesAgo: 60 - i })
    assert.equal((await outbox.autoPublish(workspace, `r_${i}`)).state, 'published')
  }
  writeRun(workspace, 'r_over', ['One more.'], { minutesAgo: 1 })
  const entry = await outbox.autoPublish(workspace, 'r_over')
  assert.equal(entry.state, 'waiting')
  assert.equal(entry.refused.reason, 'cap')
  assert.equal(publisher.calls.length, AUTO_POST_CAP)
})

test('auto: an account that cannot publish, and a run that failed, wait for a person', async (t) => {
  const cannot = () => [{ account: 'avery', canPost: false, why: 'this workspace reads Threads only' }]
  const { workspace, outbox, publisher } = setup(t, { mode: 'auto', accounts: cannot })
  writeRun(workspace, 'r_ro', ['Read-only account.'])
  const entry = await outbox.autoPublish(workspace, 'r_ro')
  assert.equal(entry.refused.reason, 'account')
  await assert.rejects(outbox.publishDraft({ workspace, ...ask, runId: 'r_ro' }), (error) => error.code === 'account')

  const other = setup(t, { mode: 'auto' })
  writeRun(other.workspace, 'r_fail', ['Half a thought.'], { code: 1 })
  assert.equal((await other.outbox.autoPublish(other.workspace, 'r_fail')).refused.reason, 'run')
  assert.equal(publisher.calls.length + other.publisher.calls.length, 0)
})

test('a failed publish keeps the container, and Retry resumes it — one post, not two', async (t) => {
  const { workspace, outbox, publisher } = setup(t, { publisher: fakePublisher({ failFirst: true }) })
  writeRun(workspace, 'r_retry', ['Resume me.'])
  await outbox.autoPublish(workspace, 'r_retry')
  const failed = await outbox.publishDraft({ workspace, ...ask, runId: 'r_retry' })
  assert.equal(failed.state, 'failed')
  assert.equal(failed.parts[0].containerId, '17999999999999')
  assert.match(failed.error, /unexpected error/)
  await assert.rejects(outbox.editDraft({ workspace, ...ask, runId: 'r_retry', texts: ['Other words.'] }), /already reached Threads/)
  const retried = await outbox.publishDraft({ workspace, ...ask, runId: 'r_retry' })
  assert.equal(retried.state, 'published')
  assert.deepEqual(publisher.calls.map((call) => call.verb), ['publish', 'container'])
  assert.equal(publisher.calls[1].creationId, '17999999999999')
})

test('against the fake Graph API: the real publish.cjs resumes the container, and the chain replies', async (t) => {
  const graph = createFakeThreads({ fail: { publish: 1 } })
  const original = globalThis.fetch
  globalThis.fetch = graph.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  secrets.putToken({
    connector: 'threads',
    localpart: 'avery',
    provider: 'threads',
    accessToken: 'THAAFakeTokenForTheOutboxTest',
    refreshToken: 'THAAFakeTokenForTheOutboxTest',
    expiresAt: Date.now() + 30 * 24 * 60 * 60_000,
    scopes: [],
  })
  const workspace = fresh(t)
  seedRecord(workspace)
  const outbox = createOutbox({ runner: createRunner(), accounts: CAN })
  writeRun(workspace, 'r_real', ['First part.', 'Second part.'])
  await outbox.autoPublish(workspace, 'r_real')
  const failed = await outbox.publishDraft({ workspace, ...ask, runId: 'r_real' })
  assert.equal(failed.state, 'failed')
  assert.ok(failed.parts[0].containerId, 'the container id rode back on the error')
  const done = await outbox.publishDraft({ workspace, ...ask, runId: 'r_real' })
  assert.equal(done.state, 'published')
  assert.equal(graph.containers.size, 2, 'one container per part — the retry made no second one')
  assert.equal(graph.posts.size, 2, 'two posts, not three')
  const [first, second] = [...graph.posts.values()]
  assert.equal(second.replyTo, first.id)
  assert.equal(done.parts[0].url, first.permalink)
})

test('an edit goes through check() again; a stale draft asks once; discard is final', async (t) => {
  const { workspace, outbox, publisher } = setup(t)
  writeRun(workspace, 'r_old', ['Old words.'], { minutesAgo: 60 })
  await outbox.autoPublish(workspace, 'r_old')
  await assert.rejects(outbox.editDraft({ workspace, ...ask, runId: 'r_old', texts: ['z'.repeat(501)] }), /Part 1: That post is 501/)
  const edited = await outbox.editDraft({ workspace, ...ask, runId: 'r_old', texts: ['New words.', 'And a reply.'] })
  assert.deepEqual(edited.parts.map((part) => part.text), ['New words.', 'And a reply.'])
  assert.equal(edited.edited, true)

  /* the automation runs again: the older draft is stale, derived on read */
  writeRun(workspace, 'r_new', ['Newer words.'], { minutesAgo: 1 })
  await outbox.autoPublish(workspace, 'r_new')
  const view = await outbox.outbox({ workspace, ...ask, runIds: ['r_old', 'r_new'] })
  assert.equal(view.runs.r_old.draft.stale, true)
  assert.equal(view.runs.r_new.draft.stale, false)
  await assert.rejects(outbox.publishDraft({ workspace, ...ask, runId: 'r_old' }), (error) => error.code === 'confirm' && /stale/.test(error.message))
  assert.equal(publisher.calls.length, 0)

  const gone = await outbox.discardDraft({ workspace, ...ask, runId: 'r_old' })
  assert.equal(gone.state, 'discarded')
  await assert.rejects(outbox.publishDraft({ workspace, ...ask, runId: 'r_old', confirm: true }), /discarded/)
  assert.equal(publisher.calls.length, 0)
})

test('a publish that died with its process reads as failed, never as still going', async (t) => {
  const { workspace, outbox } = setup(t)
  writeRun(workspace, 'r_dead', ['Interrupted.'])
  await outbox.autoPublish(workspace, 'r_dead')
  const file = path.join(workspaces.workspaceDir(workspace), FILE)
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  data.drafts[0].state = 'publishing'
  fs.writeFileSync(file, JSON.stringify(data))
  const view = await outbox.outbox({ workspace, ...ask, runIds: ['r_dead'] })
  assert.equal(view.drafts[0].state, 'failed')
  assert.match(view.drafts[0].error, /interrupted/)
})

test('a page with a post block from an automation that does not post is not a draft', async (t) => {
  const { workspace, outbox, publisher } = setup(t, { output: 'artifact', mode: 'auto' })
  writeRun(workspace, 'r_art', ['A block the prompt asked for.'])
  assert.equal(await outbox.autoPublish(workspace, 'r_art'), null)
  const view = await outbox.outbox({ workspace, ...ask, runIds: ['r_art'] })
  assert.equal(view.drafts.length, 0)
  assert.equal(publisher.calls.length, 0)
})

test('which accounts can post, and why the others cannot', () => {
  const oauth = (tier, rows) => ({
    tierChoices: () => [{ id: tier, current: true }],
    connectedAccounts: () => rows,
  })
  const rows = [
    { localpart: 'avery', status: 'connected', hasToken: true, scopes: [] },
    { localpart: 'blake', status: 'needs sign-in', hasToken: true, scopes: [] },
    { localpart: 'casey', status: 'connected', hasToken: false, scopes: [] },
  ]
  const full = postAccounts('ws', oauth('full', rows))
  assert.deepEqual(full.map((row) => [row.account, row.canPost]), [['avery', true], ['blake', false], ['casey', false]])
  assert.match(full[1].why, /needs sign-in/)
  assert.match(full[2].why, /no token/)
  const readOnly = postAccounts('ws', oauth('read', rows))
  assert.equal(readOnly[0].canPost, false)
  assert.match(readOnly[0].why, /Read and post/)
})

test('the store keeps post settings, defaults to review, and refuses a post with no account', (t) => {
  assert.deepEqual(automations.postOf({ account: '@avery' }), { account: 'avery', mode: 'review' })
  assert.deepEqual(automations.postOf({ account: 'avery', mode: 'auto' }), { account: 'avery', mode: 'auto' })
  assert.equal(automations.postOf({ mode: 'auto' }), null)
  const workspace = fresh(t)
  const base = {
    name: 'Tip',
    entity: 'ada',
    prompt: 'Write a tip.',
    output: 'post',
    trigger: { kind: 'schedule', time: { kind: 'at', time: '09:00' }, days: { kind: 'every' }, tz: 'UTC' },
  }
  assert.throws(() => automations.create({ workspace, automation: base }), /needs an account/)
  const made = automations.create({ workspace, automation: { ...base, post: { account: 'avery' } } }).automations[0]
  assert.deepEqual(made.post, { account: 'avery', mode: 'review' })
  const auto = automations.update({ workspace, id: made.id, patch: { post: { account: 'avery', mode: 'auto' } } }).automations[0]
  assert.equal(auto.post.mode, 'auto')
  assert.throws(() => automations.update({ workspace, id: made.id, patch: { post: null } }), /needs an account/)
})

/* ── the rule the threads doc keeps ─────────────────────────────────────
   "The one write lives in publish.cjs and is reached by a button, never by a
   mention." The automations add one door, and these pin that it is the only one. */

test('no path reaches publish.cjs but the connector, the Outbox button and the record’s auto setting', () => {
  const walk = (dir) =>
    fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(path.join(dir, entry.name)) : /\.(c|m)?js$/.test(entry.name) ? [path.join(dir, entry.name)] : [],
    )
  const requirers = walk('electron')
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => {
      const text = read(file)
      /* inside the connector's own folder the write is `./publish.cjs` */
      const local = file.startsWith('electron/connectors/threads/') && /require\(['"]\.\/publish\.cjs['"]\)/.test(text)
      return local || /require\([^)]*threads\/publish\.cjs['"]\)/.test(text)
    })
    .sort()
  assert.deepEqual(requirers, [
    'electron/automation-outbox.cjs',
    'electron/automation-post.cjs',
    'electron/connectors/threads/connector.cjs',
  ])
  /* the reader takes `check` and nothing that writes */
  assert.match(read('electron/automation-post.cjs'), /const \{ bodyOf, check, TEXT_MAX \} = require\('\.\/connectors\/threads\/publish\.cjs'\)/)
  assert.doesNotMatch(read('electron/connectors/threads/mention.cjs'), /require\([^)]*publish/)

  const outbox = read('electron/automation-outbox.cjs')
  const body = (name) => {
    const start = outbox.indexOf(`async function ${name}(`)
    assert.ok(start >= 0, name)
    const end = outbox.indexOf('\n  }\n', start)
    return outbox.slice(start, end)
  }
  /* the publisher is called in one function */
  assert.equal([...outbox.matchAll(/publisher\.publish(Container)?\(/g)].length, 2)
  assert.match(body('publishEntry'), /publisher\.publishContainer\([\s\S]*publisher\.publish\(/)
  /* that function is reached from the button verb and the auto path, nothing else */
  const callers = [...outbox.matchAll(/await publishEntry\(/g)].length
  assert.equal(callers, 2)
  assert.match(body('publishDraft'), /await publishEntry\(workspace, entry, 'person'\)/)
  assert.match(body('autoPublish'), /record\.post\.mode !== 'auto'[\s\S]*await publishEntry\(workspace, draft, 'auto'\)/)
  /* a read never publishes */
  assert.doesNotMatch(body('outbox'), /publishEntry|autoPublish/)

  /* the call table reaches the Outbox's publish through one verb, and the auto path not at all */
  const rpc = read('electron/rpc.cjs')
  assert.equal([...rpc.matchAll(/outbox\.publishDraft\(/g)].length, 1)
  assert.doesNotMatch(rpc, /outbox\.autoPublish/)
  assert.doesNotMatch(rpc, /require\([^)]*publish\.cjs/)

  /* the renderer asks for a publish from the Outbox panel's own buttons only */
  const store = read('src/stores/automations.js')
  assert.equal([...store.matchAll(/'automations\.publishDraft'/g)].length, 1)
  const files = fs
    .readdirSync(path.join(ROOT, 'src'), { recursive: true })
    .map(String)
    .filter((name) => /\.(vue|js)$/.test(name))
    .map((name) => path.join('src', name).split(path.sep).join('/'))
  const panels = files.filter((file) => /\bpublishDraft\(/.test(read(file)))
  assert.deepEqual(panels, ['src/components/automation/AutomationOutbox.vue'])
  /* …and only inside its click handler */
  const panel = read('src/components/automation/AutomationOutbox.vue')
  assert.equal([...panel.matchAll(/\bpublishDraft\(/g)].length, 1)
  assert.match(panel, /async function publish\(entry\) \{[\s\S]{0,200}?await publishDraft\(/)
  assert.match(panel, /@click="publish\(entry\)"/)
})

test('the daily cap is a workspace setting: N automatic posts, then review with the reason', async (t) => {
  const { workspace, outbox, publisher } = setup(t, { mode: 'auto' })
  assert.equal(workspaces.open(workspace).autoPostCap, 3, 'default cap is three')
  const saved = workspaces.setAutoPostCap({ id: workspace, autoPostCap: 1 })
  assert.equal(saved.autoPostCap, 1)
  assert.throws(() => workspaces.setAutoPostCap({ id: workspace, autoPostCap: 0 }), /whole number/)
  writeRun(workspace, 'r_one', ['First automatic post.'], { minutesAgo: 30 })
  assert.equal((await outbox.autoPublish(workspace, 'r_one')).state, 'published')
  writeRun(workspace, 'r_two', ['Second automatic post.'], { minutesAgo: 5 })
  const over = await outbox.autoPublish(workspace, 'r_two')
  assert.equal(over.state, 'waiting')
  assert.equal(over.refused.reason, 'cap')
  assert.match(over.refused.why, /1 automatic posts in 24 hours/)
  assert.equal(publisher.calls.length, 1)
  const view = await outbox.outbox({ workspace, ...ask, runIds: ['r_one', 'r_two'] })
  assert.equal(view.cap, 1)
})

test('the posting plan lists what each post automation posted or is waiting to post', async (t) => {
  const { workspace, outbox } = setup(t)
  writeRun(workspace, 'r_plan', ['Planning the month.'])
  await outbox.autoPublish(workspace, 'r_plan')
  const plan = await outbox.postingPlan({ workspace })
  assert.equal(plan.drafts.length, 1)
  assert.equal(plan.drafts[0].automation, 'aut_tip1')
  assert.equal(plan.drafts[0].state, 'waiting')
  await outbox.publishDraft({ workspace, ...ask, runId: 'r_plan' })
  const after = await outbox.postingPlan({ workspace })
  assert.equal(after.drafts[0].state, 'published')
  assert.match(after.drafts[0].url, /^https:\/\/threads\.example\.test\//)
})
