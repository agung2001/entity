/**
 * Dispatch (ENTITY-105): a run's work items → a YouTrack parent and its issues →
 * an executor. Every write goes to a fake tracker (`tests/support/fake-youtrack.cjs`)
 * through an injected `fetch`; nothing here opens a socket.
 *
 * The cases are the promises the receipt makes:
 *
 * - one parent per report, one issue per picked item, each **relates to** the parent;
 * - a retry never files an issue twice, and a failed line retries alone;
 * - settings refuse before anything is written, and say what is missing;
 * - auto dispatch is the same write minus the click — capped, deduplicated by
 *   fingerprint across runs, never on an unreadable block, never retried on its own;
 * - the entity executor queues one run per entity; the server executor is one POST
 *   per parent to the server's board, with a sentence when the server does not
 *   answer, and Refresh reads the job back (ENTITY-111);
 * - code or general is read from facts, and the token never reaches a reply.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-dispatch-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const { createRunner } = require('../../electron/runner-local.cjs')
const { createDispatcher, fingerprintOf, FILE } = require('../../electron/automation-dispatch.cjs')
const { createDetector, githubRepoOf, pathsIn } = require('../../electron/automation-detect.cjs')
const { trackerOf, createClient } = require('../../electron/connectors/youtrack/write.cjs')
const { createFakeYouTrack, fakeTracker } = require('../support/fake-youtrack.cjs')
const { createServerClient } = require('../../electron/orca-server.cjs')

let seq = 0
function fresh(t) {
  const id = workspaces.create({ label: `dispatch-${(seq += 1)}` }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(id), { recursive: true, force: true }))
  return id
}

/* an ssh remote, built so the repository's address scan does not read it as a mailbox */
const SSH_ORIGIN = ['git', 'github.com:acme/storefront.git'].join('@')

const SETTINGS = {
  kind: 'code',
  tracker: { project: 'ACME', parentProject: 'DEMO' },
  executor: { type: 'none' },
  pick: ['critical', 'high', 'medium'],
  auto: { enabled: false },
}

function seedRecord(workspace, dispatch = SETTINGS, extra = {}) {
  fs.writeFileSync(
    path.join(workspaces.workspaceDir(workspace), automations.FILE),
    JSON.stringify({
      schema: 1,
      automations: [
        {
          id: 'aut_audit1',
          name: 'Code audit',
          entity: 'ada',
          prompt: 'Audit the storefront.',
          output: 'items',
          status: 'active',
          trigger: { kind: 'schedule', time: { kind: 'at', time: '07:00' }, days: { kind: 'every' }, tz: 'UTC' },
          createdAt: '2026-03-01T00:00:00.000Z',
          dispatch,
          ...extra,
        },
      ],
    }),
  )
}

const item = (id, priority = 'high', extra = {}) => ({
  id,
  title: `Fix ${id}`,
  priority,
  kind: 'bug',
  description: `The ${id} path ignores the discount.`,
  acceptance: 'The total matches the receipt.',
  location: `src/${id.toLowerCase()}.js:12`,
  ...extra,
})

/** One settled run of the automation, and the report it wrote inside its window. */
function writeRun(workspace, runId, items, { minutesAgo = 10, automation = 'aut_audit1', block = null } = {}) {
  const dir = path.join(workspaces.workspaceDir(workspace), 'runs')
  fs.mkdirSync(dir, { recursive: true })
  const start = Date.now() - minutesAgo * 60_000
  const startedAt = new Date(start).toISOString()
  const endedAt = new Date(start + 60_000).toISOString()
  const lines = [
    { runId, workspace, seq: 1, at: startedAt, kind: 'state', data: { status: 'running', entity: 'ada', harness: 'claude', prompt: 'Audit the storefront.', automation, startedAt } },
    { runId, workspace, seq: 2, at: endedAt, kind: 'exit', data: { code: 0, ms: 60_000, endedAt } },
  ]
  fs.writeFileSync(path.join(dir, `${runId}.jsonl`), lines.map((line) => JSON.stringify(line)).join('\n') + '\n')
  if (items !== undefined) {
    const shelf = path.join(workspaces.workspaceDir(workspace), 'artifacts', 'reports')
    fs.mkdirSync(shelf, { recursive: true })
    const file = path.join(shelf, `${runId}.html`)
    const json = block ?? JSON.stringify({ schema: 1, repo: 'acme/storefront', items })
    fs.writeFileSync(file, `<html><body><h1>Audit</h1>\n<script type="application/json" id="entity-items">${json}</script></body></html>`)
    const at = new Date(start + 30_000)
    fs.utimesSync(file, at, at)
  }
}

/** The real runner reads the logs; `start` is a fake that records the turns it was asked for. */
function makeRunner() {
  const real = createRunner()
  const started = []
  const busy = new Set()
  return {
    started,
    busy,
    read: real.read,
    list: real.list,
    snapshot: () => null,
    activeFor: ({ entity }) => (busy.has(entity) ? 'r_busy' : ''),
    start: async ({ name, prompt }) => {
      const runId = `r_exec_${started.length + 1}`
      started.push({ name, prompt, runId })
      busy.add(name)
      return { runId }
    },
  }
}

function setup(t, { dispatch = SETTINGS, fail = {}, boardFetch = null, extra = {} } = {}) {
  const workspace = fresh(t)
  seedRecord(workspace, dispatch, extra)
  const youtrack = createFakeYouTrack({ fail })
  const runner = makeRunner()
  const events = []
  const send = async (url, init) => youtrack.fetch(url, init)
  /* the server's board through a fixed origin: no ssh in a unit test */
  const board = createServerClient({ fetch: boardFetch || (async () => new Response('{}', { status: 404 })), origin: 'http://board.test' })
  const dispatcher = createDispatcher({ runner, fetch: send, tracker: fakeTracker, emit: (event) => events.push(event), board })
  return { workspace, youtrack, runner, dispatcher, events }
}

const stored = (workspace) => JSON.parse(fs.readFileSync(path.join(workspaces.workspaceDir(workspace), FILE), 'utf8'))

test('one parent per report, one issue per picked item, each relates to the parent', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t)
  writeRun(workspace, 'r_1', [item('F-1', 'critical'), item('F-2'), item('F-3', 'low')])

  const read = await dispatcher.items({ workspace, automation: 'aut_audit1', runIds: ['r_1'] })
  assert.equal(read.runs.r_1.state, 'items')
  assert.equal(read.runs.r_1.items.length, 3)
  assert.equal(read.runs.r_1.dispatch, null)

  const receipt = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2'] })
  assert.equal(receipt.parent.key, 'ACME-1', 'the parent is filed in the chosen project, parentProject or not')
  assert.match(receipt.parent.title, /^Code audit — \d{4}-\d{2}-\d{2}$/)
  assert.deepEqual(receipt.items.map((line) => line.key), ['ACME-2', 'ACME-3'], 'items land in the same project')
  assert.ok(receipt.items.every((line) => line.linked && !line.error))
  assert.deepEqual(youtrack.issues.get('ACME-2').links, ['ACME-1'], 'each sub-issue relates to the parent')
  assert.equal(youtrack.issues.get('ACME-2').priority, 'Critical', 'critical → Critical')
  assert.equal(youtrack.issues.get('ACME-3').priority, 'Major', 'high → Major')
  assert.match(youtrack.issues.get('ACME-2').description, /\*\*Acceptance\*\*\nThe total matches the receipt\./)
  assert.ok(!youtrack.issues.has('ACME-4'), 'an unpicked item is not filed')
  assert.ok(!JSON.stringify(youtrack.requests.map((r) => r.body)).includes('tutorial-video'))
  assert.equal(stored(workspace).dispatches.length, 1)
})

test('a retry never duplicates, and a failed line retries alone', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, { fail: { create: 0 } })
  writeRun(workspace, 'r_1', [item('F-1'), item('F-2'), item('F-3')])

  /* the second item's create fails once: the other two are written */
  youtrack.failing.create = 0
  const first = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'] })
  assert.equal(first.items[0].key, 'ACME-2')
  youtrack.failing.create = 1
  const second = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2', 'F-3'] })
  const byId = Object.fromEntries(second.items.map((line) => [line.id, line]))
  assert.equal(byId['F-1'].key, 'ACME-2', 'the line already written is not written again')
  assert.equal(byId['F-2'].key, '')
  assert.match(byId['F-2'].error, /YouTrack answered 500 — the tracker is down/)
  assert.equal(byId['F-3'].key, 'ACME-3')
  assert.equal(second.parent.key, 'ACME-1', 'the parent is reused, not created again')

  const creates = () => youtrack.requests.filter((r) => r.method === 'POST' && r.path === '/api/issues').length
  const before = creates()
  const third = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2', 'F-3'] })
  assert.equal(creates() - before, 1, 'the retry writes only the failed line')
  assert.equal(third.items.find((line) => line.id === 'F-2').key, 'ACME-4')
  assert.ok(third.items.every((line) => line.key && !line.error))
  assert.equal([...youtrack.issues.values()].filter((issue) => /^Code audit — /.test(issue.summary)).length, 1, 'one parent, ever')
})

test('a link that fails keeps the issue and retries only the link', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, { fail: { relate: 1 } })
  writeRun(workspace, 'r_1', [item('F-1')])
  const first = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'] })
  assert.equal(first.items[0].key, 'ACME-2')
  assert.equal(first.items[0].linked, false)
  assert.match(first.items[0].error, /filed ACME-2, but the link to ACME-1 failed/)
  const preview = await dispatcher.preview({ workspace, automation: 'aut_audit1', runId: 'r_1' })
  assert.equal(preview.items[0].state, 'existing')
  assert.equal(preview.items[0].key, 'ACME-2', 'a line already holding a key is shown as recorded, not searched again')
  const second = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'] })
  assert.equal(second.items[0].key, 'ACME-2', 'no second issue for a failed link')
  assert.equal(second.items[0].linked, true)
  assert.deepEqual(youtrack.issues.get('ACME-2').links, ['ACME-1'])
})

test('a parent that fails writes no item, and the retry starts from the parent', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, { fail: { create: 1 } })
  writeRun(workspace, 'r_1', [item('F-1')])
  const first = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'] })
  assert.equal(first.parent.key, '')
  assert.match(first.parent.error, /500/)
  assert.equal(youtrack.issues.size, 0)
  const second = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'] })
  assert.equal(second.parent.key, 'ACME-1')
  assert.equal(second.items[0].key, 'ACME-2')
})

test('settings refuse before anything is written, naming what is missing', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, { dispatch: { kind: '', tracker: { project: 'ACME' } } })
  writeRun(workspace, 'r_1', [item('F-1')])
  await assert.rejects(
    dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'] }),
    (error) => error.code === 'invalid' && /confirm Code or General/.test(error.message) && /choose the default pick/.test(error.message) && /Nothing was written/.test(error.message),
  )
  assert.equal(youtrack.requests.length, 0)
})

test('a run that is not this record’s, an unreadable block and an unknown item are refused', async (t) => {
  const { workspace, dispatcher } = setup(t)
  writeRun(workspace, 'r_other', [item('F-1')], { automation: 'aut_other9' })
  writeRun(workspace, 'r_bad', undefined, { minutesAgo: 30 })
  writeRun(workspace, 'r_broken', [], { minutesAgo: 50, block: '{"schema":1,"items":[,]}' })
  writeRun(workspace, 'r_ok', [item('F-1')], { minutesAgo: 70 })
  await assert.rejects(dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_other', itemIds: ['F-1'] }), { code: 'invalid' })
  await assert.rejects(dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_bad', itemIds: ['F-1'] }), /no work items/)
  await assert.rejects(dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_broken', itemIds: ['F-1'] }), /unreadable \(line 2/)
  await assert.rejects(dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_ok', itemIds: ['F-9'] }), /Pick at least one/)
  const read = await dispatcher.items({ workspace, automation: 'aut_audit1', runIds: ['r_bad', 'r_broken', 'r_other'] })
  assert.equal(read.runs.r_bad.state, 'none')
  assert.equal(read.runs.r_broken.state, 'unreadable')
  assert.equal(read.runs.r_other.state, 'none', "another record's run reads nothing here")
})

test('a broken dispatches.json is refused, never read as empty', async (t) => {
  const { workspace, dispatcher, youtrack } = setup(t)
  writeRun(workspace, 'r_1', [item('F-1')])
  fs.writeFileSync(path.join(workspaces.workspaceDir(workspace), FILE), '{"schema":1,"dispatches":[')
  await assert.rejects(dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'] }), { code: 'unreadable' })
  assert.equal(youtrack.writes().length, 0)
})

test('auto dispatch files the default pick after a run settles, and is idempotent', async (t) => {
  const { workspace, youtrack, dispatcher, events } = setup(t, { dispatch: { ...SETTINGS, auto: { enabled: true } } })
  writeRun(workspace, 'r_1', [item('F-1', 'critical'), item('F-2', 'medium'), item('F-3', 'low'), item('F-4', 'info')])
  const entry = await dispatcher.autoDispatch(workspace, 'r_1')
  assert.equal(entry.auto.state, 'done')
  assert.equal(entry.auto.filed, 2, 'Critical–Medium for code; Low and Info wait for a click')
  assert.equal(youtrack.issues.size, 3)
  assert.ok(events.some((event) => event.kind === 'automations-changed' && event.data.outcome === 'dispatched'))
  /* a second exit event for the same run writes nothing */
  const writes = youtrack.writes().length
  assert.equal(await dispatcher.autoDispatch(workspace, 'r_1'), null)
  assert.equal(youtrack.writes().length, writes)
})

test('auto dispatch never files the same work twice across runs', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, { dispatch: { ...SETTINGS, auto: { enabled: true } } })
  writeRun(workspace, 'r_mon', [item('F-1'), item('F-2')], { minutesAgo: 20 })
  await dispatcher.autoDispatch(workspace, 'r_mon')
  /* next Monday: the same two findings (new ids, same title + location) and one new */
  writeRun(workspace, 'r_next', [item('G-1', 'high', { title: 'Fix F-1', location: 'src/f-1.js:12' }), item('F-2'), item('F-9')])
  const entry = await dispatcher.autoDispatch(workspace, 'r_next')
  assert.equal(entry.auto.state, 'done')
  assert.equal(entry.auto.filed, 1)
  assert.equal(entry.auto.already, 2)
  assert.equal(entry.items.find((line) => line.id === 'G-1').already, 'ACME-2')
  assert.equal(entry.items.find((line) => line.id === 'F-2').already, 'ACME-3')
  /* one parent reused, three issues: the same work was filed once, the new one once */
  assert.equal(entry.parent.key, 'ACME-1', 'the existing parent associated with the reused work is reused')
  assert.equal(entry.parent.reused, true)
  assert.equal([...youtrack.issues.keys()].filter((key) => key.startsWith('ACME')).length, 4)
  assert.equal([...youtrack.issues.values()].filter((issue) => /^Code audit — /.test(issue.summary)).length, 1)
  assert.equal(fingerprintOf(item('A', 'high', { title: ' fix  THIS ', location: 'a.js:1' }), 'code'), fingerprintOf(item('B', 'low', { title: 'fix this', location: 'a.js:1' }), 'code'))
  assert.notEqual(
    fingerprintOf(item('A', 'high', { title: 'fix this', location: 'a.js:1' }), 'code', 'acme/storefront'),
    fingerprintOf(item('A', 'high', { title: 'fix this', location: 'a.js:1' }), 'code', 'acme/other'),
    'the repository is part of the code identity',
  )
})

test('a resolved issue does not hold back the next run’s finding', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, { dispatch: { ...SETTINGS, auto: { enabled: true } } })
  writeRun(workspace, 'r_mon', [item('F-1')], { minutesAgo: 20 })
  await dispatcher.autoDispatch(workspace, 'r_mon')
  youtrack.issues.get('ACME-2').resolved = 1765000000000
  youtrack.issues.get('ACME-2').state = 'Fixed'
  const panel = await dispatcher.dispatches({ workspace, automation: 'aut_audit1', refresh: true })
  assert.equal(panel.dispatches[0].items[0].state, 'Fixed')
  assert.equal(panel.dispatches[0].items[0].resolved, true)
  writeRun(workspace, 'r_next', [item('F-1')])
  const entry = await dispatcher.autoDispatch(workspace, 'r_next')
  assert.equal(entry.auto.filed, 1, 'it came back after it was fixed, so it is filed again')
})

test('a resolved remote issue is not reused from the local cache even before Refresh', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, { dispatch: { ...SETTINGS, auto: { enabled: true } } })
  writeRun(workspace, 'r_1', [item('F-1')], { minutesAgo: 20 })
  const first = await dispatcher.autoDispatch(workspace, 'r_1')
  assert.equal(first.auto.filed, 1)
  const oldKey = first.items[0].key
  youtrack.issues.get(oldKey).resolved = 1765000000000
  youtrack.issues.get(oldKey).state = 'Fixed'
  /* no panel Refresh: the cached key itself is read back and found resolved */
  writeRun(workspace, 'r_2', [item('F-1')], { minutesAgo: 5 })
  const second = await dispatcher.autoDispatch(workspace, 'r_2')
  assert.equal(second.auto.state, 'done')
  assert.equal(second.auto.filed, 1, 'the resolved cached issue does not suppress the new finding')
  assert.equal(second.auto.existing, 0)
  assert.notEqual(second.items[0].key, oldKey)
  assert.equal([...youtrack.issues.values()].filter((issue) => issue.summary === 'Fix F-1').length, 2)
  assert.equal(youtrack.issues.get(oldKey).resolved, 1765000000000, 'the resolved issue is left untouched')
})

test('over the cap waits for a person; an unreadable block never auto-dispatches', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, { dispatch: { ...SETTINGS, auto: { enabled: true, cap: 2 } } })
  writeRun(workspace, 'r_many', [item('F-1'), item('F-2'), item('F-3')], { minutesAgo: 20 })
  const entry = await dispatcher.autoDispatch(workspace, 'r_many')
  assert.equal(entry.auto.state, 'over-cap')
  assert.equal(entry.auto.count, 3)
  assert.equal(youtrack.writes().length, 0)
  /* the click still works, with the person's own pick */
  const receipt = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_many', itemIds: ['F-1', 'F-2', 'F-3'] })
  assert.equal(receipt.items.filter((line) => line.key).length, 3)

  writeRun(workspace, 'r_broken', [], { block: '{"schema":1,"items":[,]}' })
  assert.equal(await dispatcher.autoDispatch(workspace, 'r_broken'), null)
  assert.ok(!stored(workspace).dispatches.some((row) => row.runId === 'r_broken'))
})

test('a failed auto dispatch is recorded, not retried; the click settles it', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, { dispatch: { ...SETTINGS, auto: { enabled: true } }, fail: { create: 2 } })
  writeRun(workspace, 'r_1', [item('F-1')])
  const entry = await dispatcher.autoDispatch(workspace, 'r_1')
  assert.equal(entry.auto.state, 'failed')
  assert.equal(await dispatcher.autoDispatch(workspace, 'r_1'), null, 'never on its own')
  youtrack.failing.create = 0
  const retried = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: entry.auto.picked })
  assert.equal(retried.auto.state, 'done')
  assert.equal(retried.items[0].key, 'ACME-2')
})

test('auto dispatch waits until every fact a click would ask is answered', () => {
  const gaps = automations.dispatchGaps(automations.dispatchOf({ kind: 'code', tracker: {}, auto: { enabled: true } }))
  assert.deepEqual(gaps, ['pick the project the issues go to'])
  /* one project: the parent is filed there by the backend, so it is not a second answer */
  assert.deepEqual(automations.dispatchGaps(automations.dispatchOf({ kind: 'code', tracker: { project: 'ACME' }, auto: { enabled: true } })), [])
  assert.deepEqual(automations.dispatchGaps(automations.dispatchOf({ kind: 'general', tracker: { project: 'ACME', parentProject: 'DEMO' }, executor: { type: 'entity' } })), ['pick the entity that runs the items'])
})

test('the settings live on the record: an old file loads unchanged, a new one round-trips, auto refuses with gaps', async (t) => {
  const workspace = fresh(t)
  seedRecord(workspace, null)
  assert.equal(automations.read({ workspace }).automations[0].dispatch, null, 'a record without dispatch loads unchanged')
  await assert.rejects(
    async () => automations.update({ workspace, id: 'aut_audit1', patch: { dispatch: { kind: 'code', auto: { enabled: true } } } }),
    (error) => error.code === 'invalid' && /pick the project the issues go to/.test(error.message),
  )
  await assert.rejects(
    async () => automations.update({ workspace, id: 'aut_audit1', patch: { dispatch: { kind: 'general', executor: { type: 'orca' } } } }),
    /code work only/,
  )
  const saved = automations.update({
    workspace,
    id: 'aut_audit1',
    patch: { dispatch: { kind: 'general', confirmedBy: 'Avery', tracker: { project: 'acme', parentProject: 'DEMO' }, executor: { type: 'entity', entity: 'blake' } } },
  }).automations[0].dispatch
  assert.equal(saved.kind, 'general')
  assert.equal(saved.tracker.project, 'ACME', 'a key is upper-cased')
  assert.deepEqual(saved.pick, ['high', 'medium'], 'High–Medium is the general default')
  assert.equal(saved.executor.server, '', 'no server until a person names one')
  assert.deepEqual(saved.auto, { enabled: false, cap: 10, through: false }, 'off, capped at 10, YouTrack only')
  assert.equal(automations.read({ workspace }).automations[0].output, 'items')
})

test('the entity executor queues one run per item, one at a time per entity', async (t) => {
  const { workspace, runner, dispatcher } = setup(t, { dispatch: { ...SETTINGS, kind: 'general', pick: ['high'], executor: { type: 'entity', entity: 'blake' } } })
  writeRun(workspace, 'r_1', [item('F-1'), item('F-2')])
  const receipt = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2'] })
  assert.equal(runner.started.length, 1, 'the second item waits for the first')
  assert.equal(runner.started[0].name, 'blake')
  assert.match(runner.started[0].prompt, /^ACME-2: Fix F-1\n/)
  assert.deepEqual(receipt.items.map((line) => line.executor.state), ['running', 'queued'])

  /* the first run exits: its line settles and the next starts */
  runner.busy.delete('blake')
  dispatcher.onRunEvent({ kind: 'exit', runId: 'r_exec_1', workspace, data: { code: 0 } })
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(runner.started.length, 2)
  const panel = await dispatcher.dispatches({ workspace, automation: 'aut_audit1' })
  assert.deepEqual(panel.dispatches[0].items.map((line) => line.executor.state), ['ok', 'running'])

  /* a retry re-files nothing and re-starts nothing that ran */
  await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2'] })
  assert.equal(runner.started.length, 2)
})

test('a manual dispatch files the issues, and starting the executor turns the revise loop on', async (t) => {
  const calls = []
  /* the board's revise loop starts paused: without resuming it, a changes-requested PR
     waits for hours, which is the bug this covers */
  const boardFetch = async (url, init) => {
    const path = new URL(String(url)).pathname
    calls.push({ method: init.method, path })
    if (path === '/api/state') return new Response(JSON.stringify({ loop: { enabled: false } }), { status: 200 })
    if (path === '/api/loop/resume') return new Response(JSON.stringify({ enabled: true }), { status: 200 })
    if (init.method === 'POST') return new Response(JSON.stringify({ id: 7, status: 'fetching' }), { status: 201 })
    return new Response(JSON.stringify({ id: 7, status: 'running', clusters: [] }), { status: 200 })
  }
  const spawns = () => calls.filter((call) => call.method === 'POST' && call.path === '/api/spawn')
  const settings = { ...SETTINGS, executor: { type: 'orca', server: 'build-1', repo: 'acme/storefront', reviewer: 'blake' } }
  const { workspace, youtrack, dispatcher } = setup(t, { dispatch: settings, boardFetch })
  writeRun(workspace, 'r_1', [item('F-1'), item('F-2')])

  /* step one: the issues, and nothing else — not even the board */
  const filed = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2'], through: false })
  assert.ok(filed.items.every((line) => line.key && line.linked), 'the issues and their links are written')
  assert.equal(filed.executor, null, 'nothing was spawned')
  assert.equal(calls.length, 0, 'filing issues does not touch the server')
  const writes = youtrack.requests.filter((request) => request.method === 'POST').length

  /* step two: the same items, the same write, and now the executor */
  const started = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2'], through: true })
  assert.equal(started.executor.state, 'spawned')
  assert.equal(spawns().length, 1, 'one spawn for the parent')
  assert.equal(calls.filter((call) => call.path === '/api/loop/resume').length, 1, 'the paused loop is resumed once')
  assert.deepEqual(started.executor.loop, {
    enabled: true,
    resumed: true,
    detail: 'the revise loop was paused — resumed for this dispatch',
  })
  assert.equal(youtrack.requests.filter((request) => request.method === 'POST').length, writes, 'the second click files nothing again')
  assert.deepEqual(started.items.map((line) => line.key), filed.items.map((line) => line.key))
})

test('a board whose revise loop is already on is not told to resume again', async (t) => {
  const calls = []
  const boardFetch = async (url, init) => {
    const path = new URL(String(url)).pathname
    calls.push({ method: init.method, path })
    if (path === '/api/state') return new Response(JSON.stringify({ loop: { enabled: true } }), { status: 200 })
    if (path === '/api/loop/resume') return new Response(JSON.stringify({ enabled: true }), { status: 200 })
    return new Response(JSON.stringify({ id: 9, status: 'fetching' }), { status: 201 })
  }
  const settings = { ...SETTINGS, executor: { type: 'orca', server: 'build-1', repo: 'acme/storefront', reviewer: 'blake' } }
  const { workspace, dispatcher } = setup(t, { dispatch: settings, boardFetch })
  writeRun(workspace, 'r_1', [item('F-1')])
  const started = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'], through: true })
  assert.equal(calls.filter((call) => call.path === '/api/loop/resume').length, 0, 'the board is not written to when nothing is off')
  assert.deepEqual(started.executor.loop, { enabled: true, resumed: false, detail: 'the revise loop is already on' })
})
test('the server executor is one POST per parent to the server board, and an unreachable server says so', async (t) => {
  const posts = []
  let up = false
  const boardFetch = async (url, init) => {
    if (!up) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })
    if (init.method === 'POST') {
      posts.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) })
      return new Response(JSON.stringify({ id: 12, status: 'fetching' }), { status: 201 })
    }
    if (String(url).endsWith('/api/spawn/12')) {
      return new Response(
        JSON.stringify({
          id: 12,
          status: 'running',
          clusters: [
            { name: 'checkout', issues: '["ACME-2"]', status: 'pr-opened', pr: 214 },
            { name: 'cart', issues: ['ACME-3'], status: 'running', pr: null },
          ],
        }),
        { status: 200 },
      )
    }
    return new Response('{"error":"not found"}', { status: 404 })
  }
  const settings = { ...SETTINGS, executor: { type: 'orca', server: 'build-1', repo: 'acme/storefront', reviewer: 'blake' } }
  const { workspace, dispatcher } = setup(t, { dispatch: settings, boardFetch })
  writeRun(workspace, 'r_1', [item('F-1'), item('F-2')])
  const first = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2'] })
  assert.equal(first.executor.state, 'failed')
  assert.match(first.executor.error, /did not answer/)
  assert.ok(first.items.every((line) => line.key), 'the tracker half stands without the server')

  up = true
  const second = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2'] })
  assert.equal(second.executor.state, 'spawned')
  assert.equal(second.executor.job, '12')
  assert.equal(posts.length, 1)
  assert.equal(posts[0].url, 'http://board.test/api/spawn')
  assert.equal(posts[0].headers['X-Orca-Board'], '1')
  assert.equal(posts[0].headers['Content-Type'], 'application/json')
  assert.deepEqual(posts[0].body, { parent: 'ACME-1', repo: 'acme/storefront' })
  await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2'] })
  assert.equal(posts.length, 1, 'a spawned parent is not spawned again')

  /* Refresh reads the job: each issue's cluster and the PR it opened */
  const panel = await dispatcher.dispatches({ workspace, automation: 'aut_audit1', refresh: true })
  const exec = panel.dispatches[0].executor
  assert.equal(exec.jobStatus, 'running')
  assert.deepEqual(exec.clusters.map((c) => [c.name, c.issues, c.pr]), [['checkout', ['ACME-2'], 214], ['cart', ['ACME-3'], null]])
  assert.equal(exec.readError, '')
})

test('Refresh reads the permission prompt a cluster is stopped on, and the answer clears it', async (t) => {
  const waiting = {
    terminal: 'term_29286b7a-1',
    kind: 'permission',
    title: 'Permission required',
    detail: 'Access external directory /tmp',
    patterns: [],
    options: ['Allow once', 'Allow always', 'Reject'],
  }
  const posted = []
  let stopped = waiting
  const boardFetch = async (url, init) => {
    const path = new URL(String(url)).pathname
    if (init.method === 'POST' && path === '/api/spawn') return new Response(JSON.stringify({ id: 12, status: 'fetching' }), { status: 201 })
    if (path === '/api/spawn/12') {
      return new Response(JSON.stringify({ id: 12, status: 'running', clusters: [{ name: 'cart', issues: '["ACME-2"]', status: 'running', pr: null }] }), { status: 200 })
    }
    if (path === '/api/state') {
      return new Response(JSON.stringify({
        loop: { enabled: true },
        inProgress: [
          { job: 12, parent: 'ACME-1', name: 'cart', status: 'running', idle: true, worktree: { path: '/srv/w' }, waitingInput: stopped },
          { job: 11, parent: 'ACME-0', name: 'other', status: 'running', waitingInput: null },
        ],
      }), { status: 200 })
    }
    const answer = /^\/api\/terminals\/([^/]+)\/answer$/.exec(path)
    if (init.method === 'POST' && answer) {
      posted.push({ terminal: answer[1], body: JSON.parse(init.body), headers: init.headers })
      stopped = null
      return new Response('{"ok":true,"option":"Allow once","index":0}', { status: 200 })
    }
    return new Response('{"error":"not found"}', { status: 404 })
  }
  const settings = { ...SETTINGS, executor: { type: 'orca', server: 'build-1', repo: 'acme/storefront', reviewer: 'blake' } }
  const { workspace, dispatcher } = setup(t, { dispatch: settings, boardFetch })
  writeRun(workspace, 'r_1', [item('F-1')])
  await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'] })

  const panel = await dispatcher.dispatches({ workspace, automation: 'aut_audit1', refresh: true })
  const entry = panel.dispatches[0]
  assert.deepEqual(entry.executor.waiting, waiting, 'the panel gets the board’s own strings')
  assert.equal(entry.executor.jobStatus, 'running', 'a job still says running while it waits')

  /* a page may not pick a terminal or an option of its own */
  await assert.rejects(
    dispatcher.boardAnswer({ workspace, automation: 'aut_audit1', dispatch: entry.id, terminal: 'term_other', option: 'Allow once' }),
    /no longer the one on screen/,
  )
  await assert.rejects(
    dispatcher.boardAnswer({ workspace, automation: 'aut_audit1', dispatch: entry.id, terminal: waiting.terminal, option: 'rm -rf' }),
    /is not one of the options/,
  )
  assert.equal(posted.length, 0, 'a refused answer never reaches the board')

  const answered = await dispatcher.boardAnswer({ workspace, automation: 'aut_audit1', dispatch: entry.id, terminal: waiting.terminal, option: 'Allow once' })
  assert.equal(answered.executor.waiting, null, 'the prompt is gone from the panel')
  assert.equal(answered.executor.answered, 'Allow once')
  assert.deepEqual(posted, [{ terminal: waiting.terminal, body: { option: 'Allow once' }, headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Orca-Board': '1' } }])

  /* answering a prompt that is gone is refused, not sent again */
  await assert.rejects(
    dispatcher.boardAnswer({ workspace, automation: 'aut_audit1', dispatch: entry.id, terminal: waiting.terminal, option: 'Allow once' }),
    /not waiting for input/,
  )
  assert.equal(posted.length, 1)
})

test('a permission confined to /tmp is answered automatically, any other waits for a person', async (t) => {
  const answers = []
  const prompt = (over) => ({
    terminal: 'term_29286b7a-1',
    kind: 'permission',
    title: 'Permission required',
    detail: 'Access external directory /tmp',
    patterns: ['/tmp/*'],
    options: ['Allow once', 'Allow always', 'Reject'],
    ...over,
  })
  let waiting = prompt({})
  const boardFetch = async (url, init) => {
    const path = new URL(String(url)).pathname
    if (init.method === 'POST' && path === '/api/spawn') return new Response(JSON.stringify({ id: 12, status: 'fetching' }), { status: 201 })
    if (path === '/api/spawn/12') {
      return new Response(JSON.stringify({ id: 12, status: 'running', clusters: [{ name: 'cart', issues: '["ACME-2"]', status: 'running', pr: null }] }), { status: 200 })
    }
    if (path === '/api/state') {
      return new Response(JSON.stringify({ loop: { enabled: true }, inProgress: [{ job: 12, parent: 'ACME-1', name: 'cart', status: 'running', waitingInput: waiting }] }), { status: 200 })
    }
    const hit = /^\/api\/terminals\/([^/]+)\/answer$/.exec(path)
    if (init.method === 'POST' && hit) {
      const body = JSON.parse(init.body)
      answers.push(body.option)
      if (waiting && waiting.patterns?.[0] === '/tmp/*') return new Response('{"ok":true}', { status: 200 })
      return new Response('{"error":"boom"}', { status: 500 })
    }
    return new Response('{"error":"not found"}', { status: 404 })
  }
  const settings = { ...SETTINGS, executor: { type: 'orca', server: 'build-1', repo: 'acme/storefront', reviewer: 'blake' } }
  const { workspace, dispatcher } = setup(t, { dispatch: settings, boardFetch })
  writeRun(workspace, 'r_1', [item('F-1')])
  await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'] })

  /* the clock's own pass answers it, with "always", before anyone opens the page */
  const swept = await dispatcher.sweepBoard({ workspace })
  assert.equal(swept.answered, 1)
  assert.deepEqual(answers, ['Allow always'], 'a temp directory is answered once and for ever')
  const afterSweep = JSON.parse(fs.readFileSync(path.join(workspaces.workspaceDir(workspace), FILE), 'utf8')).dispatches[0]
  assert.equal(afterSweep.executor.waiting, null)
  assert.equal(afterSweep.executor.autoAnswered.option, 'Allow always')
  assert.deepEqual(afterSweep.executor.autoAnswered.paths, ['/tmp/*'])

  /* a prompt that is not about /tmp stays a person's: the panel draws its buttons */
  waiting = prompt({ detail: 'Access external directory /srv/secrets', patterns: ['/srv/secrets/*'] })
  const panel = await dispatcher.dispatches({ workspace, automation: 'aut_audit1', refresh: true })
  assert.equal(panel.dispatches[0].executor.waiting.terminal, 'term_29286b7a-1', 'the dialog is still on screen')
  assert.equal(panel.dispatches[0].executor.autoAnswered, undefined, 'nothing was answered for it')
  assert.deepEqual(answers, ['Allow always'], 'a secret path is never answered unclicked')

  /* a permission with no paths named is a person's too */
  waiting = prompt({ detail: 'Run a command', patterns: [] })
  await dispatcher.sweepBoard({ workspace })
  assert.deepEqual(answers, ['Allow always'])
})

test('a PR revise terminal waiting on /tmp is found on state.prs and its Allow always confirmation is answered', async (t) => {
  const answers = []
  const prompt = (over) => ({
    terminal: 'term_29286b7a-2',
    kind: 'permission',
    title: 'Permission required',
    detail: 'Access external directory /tmp',
    patterns: ['/tmp/*'],
    options: ['Allow once', 'Allow always', 'Reject'],
    ...over,
  })
  /* OpenCode's first dialog is Allow always, then a Confirm dialog for the same /tmp rule */
  const stage = () => answers.length === 0
    ? prompt({})
    : answers.length === 1
      ? prompt({ title: 'Always allow', detail: 'This will allow the following patterns until OpenCode is restarted', options: ['Confirm', 'Cancel'] })
      : null
  const boardFetch = async (url, init) => {
    const path = new URL(String(url)).pathname
    if (init.method === 'POST' && path === '/api/spawn') return new Response(JSON.stringify({ id: 12, status: 'fetching' }), { status: 201 })
    if (path === '/api/spawn/12') {
      return new Response(JSON.stringify({ id: 12, status: 'done', clusters: [{ name: 'ui', issues: '["ACME-2"]', status: 'pr-opened', pr: 214 }] }), { status: 200 })
    }
    if (path === '/api/state') {
      return new Response(JSON.stringify({
        loop: { enabled: true },
        inProgress: [],
        prs: [{ repo: 'acme/storefront', number: 214, waitingInput: stage() }],
      }), { status: 200 })
    }
    const hit = /^\/api\/terminals\/([^/]+)\/answer$/.exec(path)
    if (init.method === 'POST' && hit) {
      answers.push(JSON.parse(init.body).option)
      return new Response('{"ok":true}', { status: 200 })
    }
    return new Response('{"error":"not found"}', { status: 404 })
  }
  const settings = { ...SETTINGS, executor: { type: 'orca', server: 'build-1', repo: 'acme/storefront', reviewer: 'blake' } }
  const { workspace, dispatcher } = setup(t, { dispatch: settings, boardFetch })
  writeRun(workspace, 'r_1', [item('F-1')])
  await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'] })

  const first = await dispatcher.sweepBoard({ workspace })
  assert.equal(first.answered, 1)
  assert.deepEqual(answers, ['Allow always'], 'the PR row is matched and the /tmp prompt is answered')
  const second = await dispatcher.sweepBoard({ workspace })
  assert.equal(second.answered, 1)
  assert.deepEqual(answers, ['Allow always', 'Confirm'], 'the Always allow confirmation is answered too')
  const after = JSON.parse(fs.readFileSync(path.join(workspaces.workspaceDir(workspace), FILE), 'utf8')).dispatches[0]
  assert.equal(after.executor.waiting, null)
  assert.equal(after.executor.autoAnswered.option, 'Confirm')
})

test('readiness says which half answers: the ssh host, then the server board', async (t) => {
  const settings = { ...SETTINGS, executor: { type: 'orca', server: 'build-1', repo: 'acme/storefront', reviewer: 'blake' } }
  const health = async (url) =>
    String(url).endsWith('/api/health')
      ? new Response(JSON.stringify({ role: 'server', host: 'build-1', version: '0.0.1' }), { status: 200 })
      : new Response('{}', { status: 404 })
  const { workspace, dispatcher } = setup(t, { dispatch: settings, boardFetch: health })
  const ok = await dispatcher.readiness({ workspace, automation: 'aut_audit1' })
  assert.deepEqual(ok.rows.map((row) => [row.id, row.ok]), [['ssh', true], ['board', true]])
  assert.match(ok.rows[1].detail, /orca-board 0\.0\.1 on build-1/)

  const none = await dispatcher.readiness({ workspace, automation: 'aut_audit1', server: '' })
  assert.deepEqual(none.rows.map((row) => [row.id, row.ok]), [['ssh', false]], 'an empty field is the first gap')
  const bad = await dispatcher.readiness({ workspace, automation: 'aut_audit1', server: '-oProxyCommand=x' })
  assert.match(bad.rows[0].detail, /not an ssh host name/, 'an option-shaped host never reaches ssh')

  /* a local board answering on the far end is not a server board */
  const local = createDispatcher({
    runner: makeRunner(),
    tracker: fakeTracker,
    board: createServerClient({ fetch: async () => new Response(JSON.stringify({ role: 'local' }), { status: 200 }), origin: 'http://board.test' }),
  })
  const wrong = await local.readiness({ workspace, automation: 'aut_audit1' })
  assert.deepEqual(wrong.rows.map((row) => [row.id, row.ok]), [['ssh', true], ['board', false]])
})

test('the Dispatches panel carries the tracker origin a key becomes a link from', async (t) => {
  const { workspace, dispatcher } = setup(t)
  writeRun(workspace, 'r_1', [item('F-1')])
  await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'], through: false })
  const panel = await dispatcher.dispatches({ workspace, automation: 'aut_audit1' })
  assert.equal(panel.tracker.base, 'https://tracker.example.test', 'the origin the write used, never a host the window guessed')
  assert.equal(panel.dispatches[0].parent.key, 'ACME-1')
  assert.equal(panel.dispatches[0].items[0].key, 'ACME-2')
})
test('the server executor needs a server, a repository and a reviewer before it can act', () => {
  const base = { kind: 'code', tracker: { project: 'ACME', parentProject: 'DEMO' }, pick: ['high'] }
  assert.deepEqual(automations.dispatchGaps(automations.dispatchOf({ ...base, executor: { type: 'orca' } })), [
    'name the server (an ssh host)',
    'name the GitHub repository',
    'pick the reviewer entity',
  ])
  const saved = automations.dispatchOf({ ...base, executor: { type: 'orca', server: '--evil host', repo: 'acme/storefront', reviewer: 'blake' } })
  assert.equal(saved.executor.server, 'evilhost', 'no leading dash, no space')
  assert.equal(saved.executor.reviewer, 'blake')
  assert.equal(
    automations.dispatchOf({ ...base, kind: 'general', executor: { type: 'entity', entity: 'blake', reviewer: 'x' } }).executor.reviewer,
    '',
    'a reviewer only on the server executor',
  )
})

test('auto stops at YouTrack unless through-to-executor is opted in', async (t) => {
  const { workspace, runner, dispatcher } = setup(t, { dispatch: { ...SETTINGS, kind: 'general', pick: ['high'], executor: { type: 'entity', entity: 'blake' }, auto: { enabled: true } } })
  writeRun(workspace, 'r_1', [item('F-1')])
  const entry = await dispatcher.autoDispatch(workspace, 'r_1')
  assert.equal(entry.auto.filed, 1)
  assert.equal(runner.started.length, 0, 'YouTrack only is the default')
})

test('the project picker reads the tracker it will write to', async (t) => {
  const { workspace, dispatcher } = setup(t)
  /* the sheet's *Issues go to* options: the keys the token can write to, sorted */
  assert.deepEqual(await dispatcher.projects({ workspace }), [
    { key: 'ACME', name: 'ACME' },
    { key: 'DEMO', name: 'DEMO' },
  ])
})

test('a workspace with no YouTrack server says so when the picker asks', async (t) => {
  const workspace = fresh(t)
  const dispatcher = createDispatcher({ tracker: trackerOf })
  await assert.rejects(() => dispatcher.projects({ workspace }), /mcp.json/)
})
test('the tracker comes from mcp.json, and the token never rides on an error', async (t) => {
  const workspace = fresh(t)
  assert.throws(() => trackerOf(workspace), (error) => error.code === 'youtrack-missing')
  workspaces.writeMcp({
    id: workspace,
    servers: { youtrack: { type: 'http', url: 'https://tracker.example.test/mcp', headers: { Authorization: 'Bearer perm-secret-not-real' } } },
  })
  const tracker = trackerOf(workspace)
  assert.equal(tracker.base, 'https://tracker.example.test', 'the REST origin, never the /mcp path')
  const client = createClient({ ...tracker, fetch: async () => new Response('{"error":"Unauthorized"}', { status: 401 }) })
  await assert.rejects(client.createIssue({ project: 'ACME', summary: 's' }), (error) => {
    assert.equal(error.code, 'youtrack-token')
    assert.ok(!error.message.includes('perm-secret'))
    return true
  })
})

test('code or general is read from facts', async (t) => {
  const workspace = fresh(t)
  assert.equal(githubRepoOf(SSH_ORIGIN), 'acme/storefront')
  assert.equal(githubRepoOf('https://github.com/acme/storefront'), 'acme/storefront')
  assert.equal(githubRepoOf('https://git.example.test/acme/storefront.git'), '')
  assert.deepEqual(pathsIn('Audit C:/work/storefront and ~/src/shop, not http://x.'), ['C:/work/storefront', '~/src/shop'])

  const git = async (dir, args) => {
    if (dir !== '/work/storefront') throw new Error('not a git work tree')
    return args[0] === 'rev-parse' ? 'true' : SSH_ORIGIN
  }
  const detector = createDetector({ git, exists: (dir) => dir === '/work/storefront', orca: async () => [{ displayName: 'shop', path: '/work/storefront' }] })
  const record = { entity: 'nobody', prompt: 'Audit /work/storefront and @orca:shop.' }
  const code = await detector.detect({ workspace, record, items: { state: 'items', repo: '', items: [item('F-1')] } })
  assert.equal(code.suggest, 'code')
  assert.equal(code.repo, 'acme/storefront')
  assert.deepEqual(code.signals.map((signal) => [signal.n, signal.ok]), [[1, false], [2, true], [3, true], [4, false], [5, true]])

  const general = await createDetector({ git, exists: () => false, orca: async () => { throw new Error('orca is not installed, or not on PATH.') } })
    .detect({ workspace, record: { entity: 'nobody', prompt: 'Review the YouTube channel. @orca:shop' }, items: null })
  assert.equal(general.suggest, 'general')
  assert.equal(general.repo, '')
  assert.match(general.signals.find((signal) => signal.n === 2).detail, /orca is not installed/)
})

/* ── existing YouTrack issues (ENTITY-140) ─────────────────────────── */

const issueIn = (summary, { repo = 'acme/storefront', location = 'src/f-1.js:12', kind = 'bug', ...extra } = {}) =>
  `The path ignores the discount.\n\nKind: \`${kind}\`\nLocation: \`${location}\`\nRepository: \`${repo}\``

test('an open existing issue is reused: no parent, no writes, no field edits', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t)
  const existing = youtrack.seedIssue({
    project: 'ACME',
    summary: 'Fix F-1',
    description: issueIn('Fix F-1', { priority: 'Minor' }),
    priority: 'Minor',
  })
  writeRun(workspace, 'r_1', [item('F-1')])

  const preview = await dispatcher.preview({ workspace, automation: 'aut_audit1', runId: 'r_1' })
  assert.equal(preview.items[0].state, 'existing')
  assert.equal(preview.items[0].key, existing.idReadable)
  assert.match(preview.items[0].matchWhy, /acme\/storefront.*src\/f-1\.js.*fix f-1/i)

  const receipt = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'], through: false })
  assert.equal(receipt.parent.key, '')
  assert.equal(receipt.parent.skipped, true)
  assert.equal(receipt.items[0].key, existing.idReadable)
  assert.equal(receipt.items[0].existingKey, existing.idReadable)
  assert.equal(receipt.items[0].match, 'existing')
  assert.match(receipt.items[0].matchWhy, /acme\/storefront/)
  assert.equal(youtrack.writes().length, 0, 'reusing files nothing: no parent, child, link or priority command')
  assert.equal(youtrack.issues.get(existing.idReadable).priority, 'Minor', 'existing priority left untouched')
  assert.equal(youtrack.issues.get(existing.idReadable).summary, 'Fix F-1', 'existing title left untouched')
  assert.equal(youtrack.issues.get(existing.idReadable).description.includes('Acceptance'), false, 'existing description left untouched')

  const again = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'], through: false })
  assert.equal(youtrack.writes().length, 0, 'a retry stays idempotent')
  assert.equal(again.items[0].key, existing.idReadable)
})

test('a report where every picked item exists creates no parent and no issues', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t)
  const a = youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-1', description: issueIn('Fix F-1') })
  const b = youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-2', description: issueIn('Fix F-2', { location: 'src/f-2.js:8' }) })
  writeRun(workspace, 'r_1', [item('F-1'), item('F-2', 'high', { location: 'src/f-2.js:8' })])

  const preview = await dispatcher.preview({ workspace, automation: 'aut_audit1', runId: 'r_1' })
  assert.deepEqual(preview.items.map((row) => [row.id, row.state, row.key]), [
    ['F-1', 'existing', a.idReadable],
    ['F-2', 'existing', b.idReadable],
  ])

  const receipt = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2'], through: false })
  assert.equal(receipt.parent.key, '')
  assert.equal(receipt.parent.skipped, true)
  assert.deepEqual(receipt.items.map((line) => line.existingKey), [a.idReadable, b.idReadable])
  assert.equal(youtrack.writes().length, 0)
  assert.equal([...youtrack.issues.values()].length, 2)
})

test('a mixed report creates only fresh issues and links reused ones safely', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t)
  const existing = youtrack.seedIssue({
    project: 'ACME',
    summary: 'Fix F-1',
    description: issueIn('Fix F-1'),
    priority: 'Minor',
  })
  writeRun(workspace, 'r_1', [item('F-1', 'critical'), item('F-2', 'high')])

  const preview = await dispatcher.preview({ workspace, automation: 'aut_audit1', runId: 'r_1' })
  const byId = Object.fromEntries(preview.items.map((row) => [row.id, row]))
  assert.equal(byId['F-1'].state, 'existing')
  assert.equal(byId['F-2'].state, 'new')

  const receipt = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2'], through: false })
  assert.equal(receipt.parent.key, 'ACME-2', 'only the fresh item needs a parent')
  const reused = receipt.items.find((line) => line.id === 'F-1')
  const created = receipt.items.find((line) => line.id === 'F-2')
  assert.equal(reused.key, existing.idReadable)
  assert.equal(reused.match, 'existing')
  assert.equal(reused.linked, true)
  assert.equal(created.match, 'created')
  assert.equal(created.key, 'ACME-3')
  assert.deepEqual(youtrack.issues.get(existing.idReadable).links, ['ACME-2'])
  assert.equal(youtrack.issues.get(existing.idReadable).priority, 'Minor', 'reused priority is never overwritten')
  assert.equal(youtrack.issues.get(existing.idReadable).description, issueIn('Fix F-1'))
  assert.deepEqual(youtrack.issues.get('ACME-3').links, ['ACME-2'])
  assert.equal(youtrack.issues.get('ACME-3').priority, 'Major')
  assert.equal([...youtrack.issues.values()].filter((issue) => issue.summary === 'Fix F-1').length, 1, 'no duplicate for the existing issue')

  const writes = youtrack.writes().length
  const again = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2'], through: false })
  assert.equal(youtrack.writes().length, writes, 'a retry neither files nor links twice')
  assert.equal(again.parent.key, 'ACME-2')
  assert.equal(again.items.find((line) => line.id === 'F-1').linked, true)
})

test('matching uses repository + normalized path/title and does not reuse resolved issues', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t)
  const otherRepo = youtrack.seedIssue({
    project: 'ACME',
    summary: 'Fix F-1',
    description: issueIn('Fix F-1', { repo: 'acme/other' }),
  })
  const resolved = youtrack.seedIssue({
    project: 'ACME',
    summary: 'Fix F-2',
    description: issueIn('Fix F-2', { location: 'src/f-2.js:12' }),
    resolved: 1765000000000,
  })
  const spaced = youtrack.seedIssue({
    project: 'ACME',
    summary: '  FIX   F-3 ',
    description: 'Repository: https://github.com/ACME/Storefront.git\nLocation: ./SRC/F-3.js:99\nKind: BUG',
  })
  writeRun(workspace, 'r_1', [
    item('F-1'),
    item('F-2', 'high', { location: 'src/f-2.js:12' }),
    item('F-3', 'high', { title: 'Fix F-3', location: 'src/f-3.js:12' }),
  ])

  const preview = await dispatcher.preview({ workspace, automation: 'aut_audit1', runId: 'r_1' })
  const byId = Object.fromEntries(preview.items.map((row) => [row.id, row]))
  assert.equal(byId['F-1'].state, 'new', 'the same title/location in another repository is not a match')
  assert.equal(byId['F-2'].state, 'new', 'a resolved-only match is not reused automatically')
  assert.match(byId['F-2'].matchWhy, /resolved match not reused/)
  assert.ok(byId['F-2'].candidates.some((row) => row.key === resolved.idReadable && row.resolved))
  assert.equal(byId['F-3'].state, 'existing', 'case and whitespace are normalized')
  assert.equal(byId['F-3'].key, spaced.idReadable)
  assert.match(byId['F-3'].matchWhy, /src\/f-3\.js/)
  assert.equal(byId['F-1'].candidates.length, 0, 'another repository is not even a candidate')
  assert.ok(youtrack.requests.some((request) => request.method === 'GET' && request.path === '/api/issues' && /project:\s*ACME/.test(request.query?.query || '')))

  const receipt = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2', 'F-3'], through: false })
  assert.equal(receipt.items.find((line) => line.id === 'F-1').match, 'created')
  assert.equal(receipt.items.find((line) => line.id === 'F-2').match, 'created')
  assert.equal(receipt.items.find((line) => line.id === 'F-3').match, 'existing')
  assert.equal(receipt.items.find((line) => line.id === 'F-3').key, spaced.idReadable)
  assert.equal(youtrack.issues.get(resolved.idReadable).links.length, 0, 'the resolved issue is left untouched')
  const searches = youtrack.requests.filter((request) => request.path === '/api/issues' && !/^issue id:/.test(request.query?.query || ''))
  assert.ok(searches.some((request) => /#Unresolved/.test(request.query.query)), 'automatic lookup asks for open issues')
})

test('an explicit issueKey or issue alias forces reuse and validates project and readability', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t)
  const forced = youtrack.seedIssue({
    project: 'ACME',
    summary: 'Different wording entirely',
    description: issueIn('Different wording entirely', { location: 'src/other.js:1' }),
    resolved: 1765000000000,
  })
  const other = youtrack.seedIssue({ project: 'DEMO', summary: 'Fix F-2', description: issueIn('Fix F-2') })
  writeRun(workspace, 'r_1', [
    item('F-1', 'high', { issue: forced.idReadable }),
    item('F-2', 'high', { issueKey: other.idReadable }),
    item('F-3', 'high', { issueKey: 'ACME-999' }),
  ])

  const preview = await dispatcher.preview({ workspace, automation: 'aut_audit1', runId: 'r_1' })
  const byId = Object.fromEntries(preview.items.map((row) => [row.id, row]))
  assert.equal(byId['F-1'].state, 'existing')
  assert.equal(byId['F-1'].key, forced.idReadable, 'an explicit key forces even a resolved issue')
  assert.match(byId['F-1'].matchWhy, /issue key named in the report/)
  assert.equal(byId['F-2'].state, 'error')
  assert.match(byId['F-2'].error, /belongs to DEMO, not ACME/)
  assert.equal(byId['F-3'].state, 'error')
  assert.match(byId['F-3'].error, /ACME-999 was not found or is not readable/)

  const receipt = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2', 'F-3'], through: false })
  assert.equal(receipt.parent.skipped, true)
  assert.equal(receipt.items.find((line) => line.id === 'F-1').match, 'existing')
  assert.equal(receipt.items.find((line) => line.id === 'F-1').key, forced.idReadable)
  assert.equal(receipt.items.find((line) => line.id === 'F-2').match, 'error')
  assert.equal(receipt.items.find((line) => line.id === 'F-3').match, 'error')
  assert.equal(youtrack.writes().length, 0, 'an invalid explicit key never falls back to blind creation')
})

test('ambiguous matches need a choice; a person can pick existing, force create, or the rule can ask', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t)
  const a = youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-1', description: issueIn('Fix F-1') })
  const b = youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-1', description: issueIn('Fix F-1') })
  writeRun(workspace, 'r_1', [item('F-1')])

  const preview = await dispatcher.preview({ workspace, automation: 'aut_audit1', runId: 'r_1' })
  assert.equal(preview.items[0].state, 'needs-choice')
  assert.deepEqual(preview.items[0].candidates.map((row) => row.key), [a.idReadable, b.idReadable])

  const blocked = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'], through: false })
  assert.equal(blocked.items[0].match, 'needs-match')
  assert.match(blocked.items[0].error, /Needs a match choice/)
  assert.equal(blocked.parent.skipped, true)
  assert.equal(youtrack.writes().length, 0, 'ambiguity never creates a duplicate')

  const chosen = await dispatcher.dispatch({
    workspace,
    automation: 'aut_audit1',
    runId: 'r_1',
    itemIds: ['F-1'],
    through: false,
    choices: { 'F-1': { action: 'reuse', key: b.idReadable } },
  })
  assert.equal(chosen.items[0].match, 'existing')
  assert.equal(chosen.items[0].key, b.idReadable)
  assert.equal(youtrack.writes().length, 0)

  /* a unique match can still be forced to Create new explicitly */
  const c = youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-2', description: issueIn('Fix F-2', { location: 'src/f-2.js:12' }) })
  writeRun(workspace, 'r_2', [item('F-2', 'high', { location: 'src/f-2.js:12' })], { minutesAgo: 20 })
  const created = await dispatcher.dispatch({
    workspace,
    automation: 'aut_audit1',
    runId: 'r_2',
    itemIds: ['F-2'],
    through: false,
    choices: { 'F-2': { action: 'create' } },
  })
  assert.equal(created.items[0].match, 'created')
  assert.notEqual(created.items[0].key, c.idReadable)
  assert.equal([...youtrack.issues.values()].filter((issue) => issue.summary === 'Fix F-2').length, 2)

  const ask = setup(t, { dispatch: { ...SETTINGS, existing: 'ask' } })
  const asked = ask.youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-1', description: issueIn('Fix F-1') })
  writeRun(ask.workspace, 'r_1', [item('F-1')])
  const askPreview = await ask.dispatcher.preview({ workspace: ask.workspace, automation: 'aut_audit1', runId: 'r_1' })
  assert.equal(askPreview.items[0].state, 'needs-choice')
  const askBlocked = await ask.dispatcher.dispatch({ workspace: ask.workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'], through: false })
  assert.equal(askBlocked.items[0].match, 'needs-match')
  assert.equal(ask.youtrack.writes().length, 0)
  const askChosen = await ask.dispatcher.dispatch({
    workspace: ask.workspace,
    automation: 'aut_audit1',
    runId: 'r_1',
    itemIds: ['F-1'],
    through: false,
    choices: { 'F-1': { action: 'reuse', key: asked.idReadable } },
  })
  assert.equal(askChosen.items[0].match, 'existing')

  const createOnly = setup(t, { dispatch: { ...SETTINGS, existing: 'create' } })
  createOnly.youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-1', description: issueIn('Fix F-1') })
  writeRun(createOnly.workspace, 'r_1', [item('F-1')])
  const createPreview = await createOnly.dispatcher.preview({ workspace: createOnly.workspace, automation: 'aut_audit1', runId: 'r_1' })
  assert.equal(createPreview.items[0].state, 'new')
  const createReceipt = await createOnly.dispatcher.dispatch({ workspace: createOnly.workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'], through: false })
  assert.equal(createReceipt.items[0].match, 'created')
  assert.equal(
    createOnly.youtrack.requests.filter((request) => request.path === '/api/issues' && /project:/.test(request.query?.query || '')).length,
    0,
    'the always-create rule does not even search',
  )
})

test('a YouTrack search failure writes nothing for that item and never falls back to blind creation', async (t) => {
  const manual = setup(t, { fail: { search: 1 } })
  writeRun(manual.workspace, 'r_1', [item('F-1')])
  const preview = await manual.dispatcher.preview({ workspace: manual.workspace, automation: 'aut_audit1', runId: 'r_1' })
  assert.equal(preview.items[0].state, 'error')
  assert.match(preview.items[0].error, /YouTrack answered 500 — search is down/)

  manual.youtrack.failing.search = 1
  const failed = await manual.dispatcher.dispatch({ workspace: manual.workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'], through: false })
  assert.equal(failed.items[0].match, 'error')
  assert.match(failed.items[0].error, /search is down/)
  assert.equal(failed.parent.skipped, true)
  assert.equal(manual.youtrack.writes().length, 0, 'a lookup failure never creates a duplicate')

  const recovered = await manual.dispatcher.dispatch({ workspace: manual.workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'], through: false })
  assert.equal(recovered.items[0].match, 'created')
  assert.equal([...manual.youtrack.issues.values()].filter((issue) => issue.summary === 'Fix F-1').length, 1)

  const auto = setup(t, { dispatch: { ...SETTINGS, auto: { enabled: true } }, fail: { search: 1 } })
  writeRun(auto.workspace, 'r_1', [item('F-1')])
  const entry = await auto.dispatcher.autoDispatch(auto.workspace, 'r_1')
  assert.equal(entry.auto.state, 'failed')
  assert.match(entry.auto.error, /search is down/)
  assert.equal(entry.items[0].match, 'error')
  assert.equal(auto.youtrack.writes().length, 0)
  assert.equal(await auto.dispatcher.autoDispatch(auto.workspace, 'r_1'), null, 'a failed auto dispatch is not retried forever')
  auto.youtrack.failing.search = 0
  const retried = await auto.dispatcher.dispatch({
    workspace: auto.workspace,
    automation: 'aut_audit1',
    runId: 'r_1',
    itemIds: entry.auto.picked,
    through: false,
  })
  assert.equal(retried.items[0].match, 'created')
})

test('auto dispatch uses remote lookup, reuses existing issues, caps only fresh items and reuses the matched parent', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, { dispatch: { ...SETTINGS, auto: { enabled: true, cap: 2 } } })
  const existing = youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-1', description: issueIn('Fix F-1') })
  writeRun(workspace, 'r_1', [
    item('F-1', 'critical'),
    item('F-2', 'high'),
    item('F-3', 'medium'),
    item('F-4', 'low'),
  ], { minutesAgo: 20 })
  const first = await dispatcher.autoDispatch(workspace, 'r_1')
  assert.equal(first.auto.state, 'done')
  assert.equal(first.auto.filed, 2, 'F-2 and F-3 are fresh; F-1 is existing and F-4 is below the pick')
  assert.equal(first.auto.existing, 1)
  assert.equal(first.auto.already, 1)
  assert.equal(first.auto.picked.includes('F-1'), false, 'reused items are not in the retry pick')
  assert.equal(first.items.find((line) => line.id === 'F-1').key, existing.idReadable)
  assert.deepEqual(youtrack.issues.get(existing.idReadable).links, [first.parent.key])
  assert.equal([...youtrack.issues.values()].filter((issue) => issue.summary === 'Fix F-1').length, 1)

  writeRun(workspace, 'r_2', [
    item('G-1', 'high', { title: 'Fix F-1', location: 'src/f-1.js:12' }),
    item('F-9', 'high'),
  ], { minutesAgo: 10 })
  const second = await dispatcher.autoDispatch(workspace, 'r_2')
  assert.equal(second.auto.state, 'done')
  assert.equal(second.auto.filed, 1)
  assert.equal(second.auto.existing, 1)
  assert.equal(second.parent.key, first.parent.key, 'the parent associated with the reused work is reused')
  assert.equal(second.parent.reused, true)
  assert.equal([...youtrack.issues.values()].filter((issue) => /^Code audit — /.test(issue.summary)).length, 1)
  assert.ok(second.items.find((line) => line.id === 'G-1').already)

  writeRun(workspace, 'r_3', [
    item('H-1', 'high', { title: 'Fix F-1', location: 'src/f-1.js:12' }),
    item('F-10', 'high'),
    item('F-11', 'high'),
    item('F-12', 'high'),
  ], { minutesAgo: 5 })
  const over = await dispatcher.autoDispatch(workspace, 'r_3')
  assert.equal(over.auto.state, 'over-cap')
  assert.equal(over.auto.count, 3, 'only the three fresh items count toward the cap of 2')
  assert.equal(Object.keys(over.items || {}).length, 0)
})

test('auto dispatch records ambiguity as needs-match and never files or retries it on its own', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, { dispatch: { ...SETTINGS, auto: { enabled: true } } })
  youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-1', description: issueIn('Fix F-1') })
  youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-1', description: issueIn('Fix F-1') })
  writeRun(workspace, 'r_1', [item('F-1')])
  const entry = await dispatcher.autoDispatch(workspace, 'r_1')
  assert.equal(entry.auto.state, 'needs-match')
  assert.equal(entry.auto.needsMatch, 1)
  assert.equal(entry.auto.filed, 0)
  assert.equal(entry.items[0].match, 'needs-match')
  assert.match(entry.items[0].error, /Needs a match choice/)
  assert.equal(youtrack.writes().length, 0)
  assert.equal(await dispatcher.autoDispatch(workspace, 'r_1'), null, 'it does not retry on its own forever')

  /* a person resolves it in the dialog: the entry settles to done */
  const settled = await dispatcher.dispatch({
    workspace,
    automation: 'aut_audit1',
    runId: 'r_1',
    itemIds: ['F-1'],
    through: false,
    choices: { 'F-1': { action: 'create' } },
  })
  assert.equal(settled.auto.state, 'done')
  assert.equal(settled.auto.needsMatch, 0)

  /* a mixed run still files fresh items while an ambiguous item waits */
  youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-2', description: issueIn('Fix F-2', { location: 'src/f-2.js:12' }) })
  youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-2', description: issueIn('Fix F-2', { location: 'src/f-2.js:12' }) })
  writeRun(workspace, 'r_2', [item('F-2', 'high', { location: 'src/f-2.js:12' }), item('F-9')], { minutesAgo: 5 })
  const mixed = await dispatcher.autoDispatch(workspace, 'r_2')
  assert.equal(mixed.auto.state, 'needs-match')
  assert.equal(mixed.auto.filed, 1)
  assert.equal(mixed.auto.needsMatch, 1)
  assert.equal(mixed.items.find((line) => line.id === 'F-2').match, 'needs-match')
  assert.equal(mixed.items.find((line) => line.id === 'F-9').match, 'created')
  assert.equal([...youtrack.issues.values()].filter((issue) => issue.summary === 'Fix F-2').length, 2, 'no new issue for the ambiguous item')
})

test('the executor does not start a duplicate run for an existing issue that is already active', async (t) => {
  const settings = { ...SETTINGS, executor: { type: 'entity', entity: 'blake' } }
  const { workspace, youtrack, runner, dispatcher } = setup(t, { dispatch: settings })
  const existing = youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-1', description: issueIn('Fix F-1') })
  writeRun(workspace, 'r_1', [item('F-1')], { minutesAgo: 20 })
  const first = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'], through: true })
  assert.equal(first.items[0].key, existing.idReadable)
  assert.equal(first.items[0].executor.state, 'running')
  assert.equal(runner.started.length, 1)
  assert.match(runner.started[0].prompt, new RegExp(`^${existing.idReadable}:`))

  writeRun(workspace, 'r_2', [item('F-1')], { minutesAgo: 5 })
  const second = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_2', itemIds: ['F-1'], through: true })
  assert.equal(second.items[0].key, existing.idReadable)
  assert.equal(second.items[0].executor.state, 'reused')
  assert.match(second.items[0].executor.detail, /already active/)
  assert.equal(runner.started.length, 1, 'no second agent or run for the already-active existing issue')
})

test('an existing issue with an active server cluster is not linked or spawned a second time', async (t) => {
  const spawns = []
  const boardFetch = async (url, init) => {
    const path = new URL(String(url)).pathname
    if (path === '/api/state') {
      return new Response(JSON.stringify({ loop: { enabled: true }, inProgress: [{ job: 7, parent: 'ACME-0', name: 'cart', status: 'running', waitingInput: null }] }), { status: 200 })
    }
    if (init.method === 'POST' && path === '/api/spawn') {
      spawns.push(JSON.parse(init.body))
      return new Response(JSON.stringify({ id: 12, status: 'fetching' }), { status: 201 })
    }
    return new Response('{}', { status: 404 })
  }
  const settings = { ...SETTINGS, executor: { type: 'orca', server: 'build-1', repo: 'acme/storefront', reviewer: 'blake' } }
  const { workspace, youtrack, dispatcher } = setup(t, { dispatch: settings, boardFetch })
  const existing = youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-1', description: issueIn('Fix F-1') })
  youtrack.issues.get(existing.idReadable).links.push('ACME-0')
  writeRun(workspace, 'r_1', [item('F-1'), item('F-2')])
  const receipt = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2'], through: true })
  const reused = receipt.items.find((line) => line.id === 'F-1')
  assert.equal(reused.match, 'existing')
  assert.match(reused.linkSkipped, /server board cluster/)
  assert.equal(youtrack.issues.get(existing.idReadable).links.includes(receipt.parent.key), false, 'not linked into a fresh parent that would spawn it again')
  assert.equal(spawns.length, 1)
  assert.equal(spawns[0].parent, receipt.parent.key)
  assert.notEqual(receipt.parent.key, 'ACME-0')
  assert.equal(receipt.items.find((line) => line.id === 'F-2').match, 'created')

  writeRun(workspace, 'r_2', [item('F-1')], { minutesAgo: 5 })
  const allExisting = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_2', itemIds: ['F-1'], through: true })
  assert.equal(allExisting.parent.skipped, true)
  assert.equal(spawns.length, 1, 'an all-existing report spawns no job at all')
})

test('auto through starts only fresh items and never matched existing issues', async (t) => {
  const settings = {
    ...SETTINGS,
    executor: { type: 'entity', entity: 'blake' },
    auto: { enabled: true, through: true },
  }
  const { workspace, youtrack, runner, dispatcher } = setup(t, { dispatch: settings })
  const existing = youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-1', description: issueIn('Fix F-1') })
  writeRun(workspace, 'r_1', [item('F-1'), item('F-2')])
  const entry = await dispatcher.autoDispatch(workspace, 'r_1')
  assert.equal(entry.auto.state, 'done')
  assert.equal(entry.auto.filed, 1)
  assert.equal(entry.auto.existing, 1)
  const reused = entry.items.find((line) => line.id === 'F-1')
  assert.equal(reused.key, existing.idReadable)
  assert.equal(reused.executor.state, 'reused')
  assert.equal(runner.started.length, 1)
  assert.doesNotMatch(runner.started[0].prompt, new RegExp(`^${existing.idReadable}:`))
  assert.equal(entry.items.find((line) => line.id === 'F-2').match, 'created')
  assert.ok(['running', 'queued'].includes(entry.items.find((line) => line.id === 'F-2').executor.state))
})

test('existing-issue search is scoped to the configured project', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t)
  const other = youtrack.seedIssue({ project: 'DEMO', summary: 'Fix F-1', description: issueIn('Fix F-1') })
  writeRun(workspace, 'r_1', [item('F-1')])
  const preview = await dispatcher.preview({ workspace, automation: 'aut_audit1', runId: 'r_1' })
  assert.equal(preview.items[0].state, 'new')
  const search = youtrack.requests
    .filter((request) => request.method === 'GET' && request.path === '/api/issues' && !/^issue id:/.test(request.query?.query || ''))
    .at(-1)
  assert.match(search.query.query, /project:\s*ACME/)
  const receipt = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1'], through: false })
  assert.equal(receipt.items[0].match, 'created')
  assert.notEqual(receipt.items[0].key, other.idReadable)
  assert.equal(youtrack.issues.get(other.idReadable).links.length, 0)
})

test('a resolved previous parent is not reused for fresh work', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, { dispatch: { ...SETTINGS, auto: { enabled: true } } })
  writeRun(workspace, 'r_1', [item('F-1')], { minutesAgo: 20 })
  const first = await dispatcher.autoDispatch(workspace, 'r_1')
  assert.equal(first.parent.key, 'ACME-1')
  youtrack.issues.get('ACME-1').resolved = 1765000000000
  youtrack.issues.get('ACME-1').state = 'Resolved'
  writeRun(workspace, 'r_2', [item('F-1'), item('F-9')], { minutesAgo: 5 })
  const second = await dispatcher.autoDispatch(workspace, 'r_2')
  assert.equal(second.auto.state, 'done')
  assert.equal(second.parent.reused, false)
  assert.notEqual(second.parent.key, 'ACME-1', 'a resolved parent is not reused for fresh work')
  assert.equal([...youtrack.issues.values()].filter((issue) => /^Code audit — /.test(issue.summary)).length, 2)
})

test('an unreadable board state fails closed for an existing issue link', async (t) => {
  const boardFetch = async (url) => {
    const path = new URL(String(url)).pathname
    if (path === '/api/state') return new Response('{"error":"state unavailable"}', { status: 500 })
    return new Response('{}', { status: 404 })
  }
  const settings = { ...SETTINGS, executor: { type: 'orca', server: 'build-1', repo: 'acme/storefront', reviewer: 'blake' } }
  const { workspace, youtrack, dispatcher } = setup(t, { dispatch: settings, boardFetch })
  youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-1', description: issueIn('Fix F-1') })
  writeRun(workspace, 'r_1', [item('F-1'), item('F-2')])
  const receipt = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_1', itemIds: ['F-1', 'F-2'], through: false })
  const reused = receipt.items.find((line) => line.id === 'F-1')
  assert.equal(reused.match, 'existing')
  assert.match(reused.linkSkipped, /server board state could not be read/)
  assert.equal(youtrack.issues.get('ACME-1').links.length, 0, 'the existing issue is not linked when the board cannot prove it idle')
  assert.equal(receipt.items.find((line) => line.id === 'F-2').match, 'created')
})

test('a cached receipt key that cannot be read fails the auto dispatch instead of creating a duplicate', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, { dispatch: { ...SETTINGS, auto: { enabled: true } } })
  writeRun(workspace, 'r_1', [item('F-1')], { minutesAgo: 20 })
  const first = await dispatcher.autoDispatch(workspace, 'r_1')
  assert.equal(first.auto.filed, 1)
  youtrack.failing.read = 1
  writeRun(workspace, 'r_2', [item('F-1')], { minutesAgo: 5 })
  const failed = await dispatcher.autoDispatch(workspace, 'r_2')
  assert.equal(failed.auto.state, 'failed')
  assert.match(failed.auto.error, /issue read is down/)
  assert.equal(failed.items[0].match, 'error')
  assert.equal([...youtrack.issues.values()].filter((issue) => issue.summary === 'Fix F-1').length, 1, 'no blind duplicate on a read failure')
  const retried = await dispatcher.dispatch({ workspace, automation: 'aut_audit1', runId: 'r_2', itemIds: ['F-1'], through: false })
  assert.equal(retried.items[0].match, 'existing')
  assert.equal(retried.items[0].key, first.items[0].key)
  assert.equal(youtrack.writes().filter((request) => request.path === '/api/issues').length, 2, 'only the first run created parent + issue')
})

test('a cached receipt whose link failed is still read back and reused on a later run', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, {
    dispatch: { ...SETTINGS, auto: { enabled: true } },
    fail: { relate: 1 },
  })
  writeRun(workspace, 'r_1', [item('F-1')], { minutesAgo: 20 })
  const first = await dispatcher.autoDispatch(workspace, 'r_1')
  assert.equal(first.auto.state, 'failed')
  assert.equal(first.items[0].key, 'ACME-2')
  assert.equal(first.items[0].linked, false)
  assert.match(first.items[0].error, /link to ACME-1 failed/)

  writeRun(workspace, 'r_2', [item('F-1')], { minutesAgo: 5 })
  const second = await dispatcher.autoDispatch(workspace, 'r_2')
  assert.equal(second.auto.state, 'done')
  assert.equal(second.auto.filed, 0)
  assert.equal(second.auto.existing, 1)
  assert.equal(second.items[0].key, 'ACME-2', 'the open issue from the failed-link receipt is reused')
  assert.equal([...youtrack.issues.values()].filter((issue) => issue.summary === 'Fix F-1').length, 1)
})

test('a mixed auto dispatch whose existing link failed settles when every un-settled line is retried', async (t) => {
  const { workspace, youtrack, dispatcher } = setup(t, {
    dispatch: { ...SETTINGS, auto: { enabled: true } },
    fail: { relate: 1 },
  })
  const existing = youtrack.seedIssue({ project: 'ACME', summary: 'Fix F-1', description: issueIn('Fix F-1') })
  writeRun(workspace, 'r_1', [item('F-1'), item('F-2')], { minutesAgo: 20 })
  const first = await dispatcher.autoDispatch(workspace, 'r_1')
  assert.equal(first.auto.state, 'failed')
  assert.equal(first.items.find((line) => line.id === 'F-1').match, 'existing')
  assert.match(first.items.find((line) => line.id === 'F-1').error, new RegExp(`link to ${first.parent.key} failed`))
  assert.equal(first.auto.picked.includes('F-1'), false, 'auto.picked stays the fresh-item pick')

  const retried = await dispatcher.dispatch({
    workspace,
    automation: 'aut_audit1',
    runId: 'r_1',
    itemIds: ['F-1'],
    through: false,
  })
  assert.equal(retried.auto.state, 'done')
  assert.equal(retried.auto.filed, 1)
  assert.equal(retried.auto.existing, 1)
  assert.equal(retried.items.find((line) => line.id === 'F-1').linked, true)
  assert.deepEqual(youtrack.issues.get(existing.idReadable).links, [first.parent.key])
})

test('the existing-issue rule defaults to reuse and round-trips ask/create', () => {
  const base = { kind: 'code', tracker: { project: 'ACME' } }
  assert.equal(automations.dispatchOf(base).existing, 'reuse', 'an old dispatch record defaults to reuse')
  assert.equal(automations.dispatchOf({ ...base, existing: 'ask' }).existing, 'ask')
  assert.equal(automations.dispatchOf({ ...base, existing: 'create' }).existing, 'create')
  assert.equal(automations.dispatchOf({ ...base, existing: 'bogus' }).existing, 'reuse')
  assert.deepEqual(automations.EXISTING_RULES, ['reuse', 'ask', 'create'])
})
