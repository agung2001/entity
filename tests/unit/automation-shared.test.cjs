/**
 * Workspace automations as live definitions with linked local runners
 * (ENTITY-139). The bugs this pins:
 *
 * - **workspace automation never runs on a server.** A `scope: 'shared'` record is
 *   a definition: no clock fires it and `ran`/`fired` refuse it.
 * - **pulling is not a detached copy.** Enabling locally creates a runner row with
 *   `sourceId`; prompt/settings are overlaid live from the workspace definition, so
 *   a synced edit reaches every local runner automatically.
 * - **local runtime stays local.** Scheduler, credentials, webhook token, run logs
 *   and last run belong to the runner, not the workspace file.
 * - **assignment is management metadata.** Owner/admin can assign members; every
 *   member can enable a local runner.
 * - **sharing a personal automation keeps it running here.** The local row becomes
 *   a linked runner in the same write (ENTITY-141), with its id, status, runtime and
 *   webhook URL intact; moving the definition back detaches that runner again.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-shared-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const { createScheduler } = require('../../electron/automation-scheduler.cjs')

let seq = 0
function fresh(t) {
  const id = workspaces.create({ label: `shared-${(seq += 1)}` }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(id), { recursive: true, force: true }))
  return id
}

const dir = (workspace) => workspaces.workspaceDir(workspace)
const personalFile = (workspace) => path.join(dir(workspace), automations.FILE)
const sharedFile = (workspace, id) => path.join(dir(workspace), 'automations', `${id}.json`)
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

const draft = (extra = {}) => ({
  name: 'Weekly KPIs',
  entity: 'ada',
  prompt: 'Measure the week.',
  output: 'run_only',
  trigger: { kind: 'schedule', time: { kind: 'at', time: '08:00' }, days: { kind: 'every' }, tz: 'UTC' },
  ...extra,
})

const AVERY = { name: 'Avery', email: 'avery@example.test' }
const BLAKE = { name: 'Blake', email: 'blake@example.test' }

test('a file written before scope existed loads as personal, unchanged', (t) => {
  const workspace = fresh(t)
  const row = {
    id: 'aut_old111',
    name: 'Morning brief',
    entity: 'ada',
    prompt: 'Write the brief.',
    output: 'artifact',
    status: 'active',
    trigger: { kind: 'schedule', time: { kind: 'at', time: '07:00' }, days: { kind: 'every' }, tz: 'UTC' },
    createdAt: '2026-03-01T00:00:00.000Z',
  }
  fs.writeFileSync(personalFile(workspace), JSON.stringify({ schema: 1, automations: [row] }))
  const [record] = automations.read({ workspace }).automations
  assert.equal(record.scope, 'personal')
  assert.ok(!('kpis' in record), 'the old KPI sheet is not part of the record')
  assert.equal(record.owner, null)
  assert.equal(automations.scopeOf('anything else'), 'personal')
  assert.equal(automations.scopeOf('shared'), 'shared')
  assert.equal(fs.existsSync(path.join(dir(workspace), 'automations')), false, 'a read writes nothing')
})

test('a shared record lives in its own synced file, and automations.json keeps only personal rows', (t) => {
  const workspace = fresh(t)
  automations.create({ workspace, automation: draft({ name: 'Mine' }), actor: AVERY })
  const before = fs.readFileSync(personalFile(workspace), 'utf8')
  const answer = automations.create({ workspace, automation: draft({ scope: 'shared' }), actor: AVERY })
  const shared = answer.automations.find((row) => row.name === 'Weekly KPIs')

  assert.equal(shared.scope, 'shared')
  assert.deepEqual(shared.owner, AVERY, 'the owner is the account the main process passed')
  assert.equal(fs.readFileSync(personalFile(workspace), 'utf8'), before, 'one record, one write: the personal file is untouched')
  const onDisk = readJson(sharedFile(workspace, shared.id))
  assert.equal(onDisk.schema, 1)
  assert.equal(onDisk.automation.id, shared.id)
  assert.equal(onDisk.automation.scope, 'shared')
  assert.ok(!('lastRun' in onDisk.automation) && !('lastFiring' in onDisk.automation), 'runtime is never in the definition')
  /* what an older build reads: the same shape, personal rows only */
  const old = readJson(personalFile(workspace))
  assert.deepEqual(old.automations.map((row) => row.name), ['Mine'])

  /* a name is unique across both homes */
  assert.throws(() => automations.create({ workspace, automation: draft({ name: 'weekly kpis' }) }), /already exists/)
})

test('sharing a personal automation keeps a linked local runner on this machine', (t) => {
  const workspace = fresh(t)
  const created = automations.create({ workspace, automation: draft(), actor: AVERY }).automations[0]
  automations.ran({ workspace, id: created.id, lastRun: { runId: 'run_local1', at: '2026-03-04T08:00:05.000Z', ms: 900 } })

  const moved = automations.update({
    workspace,
    id: created.id,
    patch: { scope: 'shared', prompt: 'Shared prompt.' },
    actor: AVERY,
  })
  const shared = moved.automations.find((row) => row.scope === 'shared')
  const runner = moved.automations.find((row) => row.sourceId === shared.id)
  assert.ok(shared && runner)
  assert.notEqual(shared.id, created.id, 'the definition has its own id')
  assert.equal(runner.id, created.id, 'the local runner keeps the old id, history and webhook URL')
  assert.equal(runner.scope, 'personal')
  assert.equal(runner.localRunner, true)
  assert.equal(runner.prompt, 'Shared prompt.')
  assert.equal(runner.lastRun.runId, 'run_local1')

  const personal = readJson(personalFile(workspace)).automations
  assert.equal(personal.length, 1, 'the personal row stays as the linked runner')
  assert.equal(personal[0].id, created.id)
  assert.equal(personal[0].sourceId, shared.id)
  assert.equal(personal[0].lastRun.runId, 'run_local1')
  const definition = readJson(sharedFile(workspace, shared.id)).automation
  assert.equal(definition.scope, 'shared')
  assert.equal(definition.prompt, 'Shared prompt.')
  assert.ok(!('lastRun' in definition) && !('sourceId' in definition) && !('localRunner' in definition))

  /* workspace edits still reach the local runner live */
  automations.update({ workspace, id: shared.id, patch: { prompt: 'Updated prompt.' }, actor: AVERY })
  assert.equal(automations.read({ workspace }).automations.find((row) => row.id === created.id).prompt, 'Updated prompt.')

  /* moving the definition back detaches the runner instead of leaving an orphan */
  const back = automations.update({ workspace, id: shared.id, patch: { scope: 'personal' }, actor: AVERY })
  assert.equal(back.automations.length, 1)
  assert.equal(back.automations[0].id, created.id)
  assert.equal(back.automations[0].scope, 'personal')
  assert.equal(back.automations[0].sourceId, undefined)
  assert.equal(back.automations[0].prompt, 'Updated prompt.')
  assert.equal(back.automations[0].lastRun.runId, 'run_local1')
  assert.equal(fs.existsSync(sharedFile(workspace, shared.id)), false, 'the shared copy goes, and a sync carries the delete')
  assert.throws(() => automations.update({ workspace, id: created.id, patch: { scope: 'everyone' } }), /who an automation can be for/)
})

test('sharing preserves a paused status and keeps its webhook URL on the local runner', (t) => {
  const workspace = fresh(t)
  const created = automations.create({
    workspace,
    automation: draft({ name: 'On push', trigger: { kind: 'webhook', events: ['push'] } }),
    actor: AVERY,
  }).automations[0]
  const beforeUrl = automations.token({ workspace, id: created.id }).url
  const beforeToken = JSON.parse(fs.readFileSync(path.join(dir(workspace), automations.TOKEN_FILE), 'utf8')).tokens[created.id]
  automations.setStatus({ workspace, id: created.id, status: 'paused' })

  const moved = automations.update({ workspace, id: created.id, patch: { scope: 'shared' }, actor: AVERY })
  const shared = moved.automations.find((row) => row.scope === 'shared')
  const runner = moved.automations.find((row) => row.sourceId === shared.id)
  assert.equal(runner.id, created.id)
  assert.equal(runner.status, 'paused', 'the local pause survives the share')
  assert.equal(automations.token({ workspace, id: runner.id }).url, beforeUrl, 'the webhook sender URL does not move')
  const tokens = JSON.parse(fs.readFileSync(path.join(dir(workspace), automations.TOKEN_FILE), 'utf8')).tokens
  assert.equal(tokens[runner.id], beforeToken)
  assert.ok(tokens[shared.id], 'the shared definition has its own token entry')
  assert.notEqual(tokens[shared.id], tokens[runner.id])
  const definition = readJson(sharedFile(workspace, shared.id)).automation
  assert.ok(!JSON.stringify(definition).includes(tokens[runner.id]), 'the runner token never enters the synced definition')
})

test('a personal automation shared to the workspace still fires locally through its runner', async (t) => {
  const workspace = fresh(t)
  const created = automations.create({ workspace, automation: draft({ output: 'artifact' }), actor: AVERY }).automations[0]
  const stored = readJson(personalFile(workspace))
  stored.automations[0].createdAt = '2026-03-01T00:00:00.000Z'
  fs.writeFileSync(personalFile(workspace), JSON.stringify(stored, null, 2))
  automations.update({ workspace, id: created.id, patch: { scope: 'shared' }, actor: AVERY })

  const laptop = fakeRunner()
  await createScheduler({ runner: laptop, now: () => new Date('2026-03-04T08:00:20.000Z'), host: false }).tick()
  assert.equal(laptop.starts.length, 1, 'the linked runner fires at the schedule the shared definition never fires')
  assert.equal(laptop.starts[0].automation, created.id)
  assert.ok(!laptop.starts[0].note.includes('shared'), 'it runs as a local runner, not a shared server job')
})

test('enabling a workspace automation creates a linked local runner, not a detached copy', (t) => {
  const workspace = fresh(t)
  const shared = automations.create({ workspace, automation: draft({ scope: 'shared', prompt: 'First prompt.' }), actor: AVERY }).automations[0]

  const enabled = automations.enableLocal({ workspace, id: shared.id, actor: AVERY })
  const runner = enabled.automations.find((row) => row.sourceId === shared.id)
  assert.ok(runner, 'a local runner row exists')
  assert.equal(runner.scope, 'personal', 'it is a local row, not a second shared definition')
  assert.equal(runner.prompt, 'First prompt.')
  assert.equal(runner.source.name, 'Weekly KPIs')
  assert.equal(enabled.automations.filter((row) => row.id === shared.id).length, 1, 'the workspace definition stays one row')

  /* idempotent: enabling twice does not create a second runner */
  const again = automations.enableLocal({ workspace, id: shared.id, actor: AVERY })
  assert.equal(again.automations.filter((row) => row.sourceId === shared.id).length, 1)

  /* workspace prompt/settings update flows to the linked runner automatically */
  automations.update({ workspace, id: shared.id, patch: { prompt: 'Updated prompt.', icon: '🚀' }, actor: AVERY })
  const refreshed = automations.read({ workspace }).automations.find((row) => row.id === runner.id)
  assert.equal(refreshed.prompt, 'Updated prompt.', 'prompt syncs from workspace definition')
  assert.equal(refreshed.icon, '🚀', 'settings sync from workspace definition')
  assert.equal(refreshed.sourceId, shared.id)

  /* local runner workspace-owned fields are read-only; only status is local */
  assert.throws(() => automations.update({ workspace, id: runner.id, patch: { prompt: 'local edit' }, actor: AVERY }), /workspace definition/i)
  automations.setStatus({ workspace, id: runner.id, status: 'paused' })
  assert.equal(automations.read({ workspace }).automations.find((row) => row.id === runner.id).status, 'paused', 'local pause stays local')
  assert.equal(automations.read({ workspace }).automations.find((row) => row.id === shared.id).status, 'active', 'the definition is not paused')

  /* the workspace file never stores local runtime/runner state */
  const onDisk = readJson(sharedFile(workspace, shared.id)).automation
  assert.ok(!('sourceId' in onDisk) && !('lastRun' in onDisk) && !('localRunner' in onDisk))
})

test('assignment is management metadata and preserves de-duplicated members', (t) => {
  const workspace = fresh(t)
  const shared = automations.create({ workspace, automation: draft({ scope: 'shared' }), actor: AVERY }).automations[0]

  const assigned = automations.assign({ workspace, id: shared.id, assignees: [AVERY, BLAKE, { name: 'Blake', email: 'BLAKE@example.test' }, { name: '', email: '' }], actor: AVERY })
  const row = assigned.automations.find((entry) => entry.id === shared.id)
  assert.deepEqual(row.assignees.map((entry) => entry.email), ['avery@example.test', 'blake@example.test'])
  assert.deepEqual(row.assignees[1].assignedBy, AVERY)
  assert.ok(Number.isFinite(Date.parse(row.assignees[0].assignedAt)))

  const cleared = automations.assign({ workspace, id: shared.id, assignees: [], actor: AVERY })
  assert.equal(cleared.automations.find((entry) => entry.id === shared.id).assignees, undefined)

  const personal = automations.create({ workspace, automation: draft({ name: 'Mine' }), actor: AVERY }).automations.find((entry) => entry.name === 'Mine')
  assert.throws(() => automations.assign({ workspace, id: personal.id, assignees: [BLAKE], actor: AVERY }), /workspace automation/i)
})

test('a webhook token is minted per local runner, never synced in the definition', (t) => {
  const workspace = fresh(t)
  const shared = automations.create({
    workspace,
    automation: draft({ scope: 'shared', name: 'On push', trigger: { kind: 'webhook', events: ['push'] } }),
    actor: AVERY,
  }).automations.find((entry) => entry.name === 'On push')
  const enabled = automations.enableLocal({ workspace, id: shared.id, actor: AVERY })
  const runner = enabled.automations.find((row) => row.sourceId === shared.id)
  assert.equal(runner.trigger.kind, 'webhook')
  assert.notEqual(runner.trigger.tokenRef, shared.trigger.tokenRef)
  const url = automations.token({ workspace, id: runner.id }).url
  assert.match(url, new RegExp(runner.id.replace(/^aut_/, '')))
  const tokens = JSON.parse(fs.readFileSync(path.join(dir(workspace), automations.TOKEN_FILE), 'utf8')).tokens
  assert.ok(tokens[runner.id])
  const onDisk = readJson(sharedFile(workspace, shared.id)).automation
  assert.ok(!JSON.stringify(onDisk).includes(tokens[runner.id]), 'the local token never enters the synced definition')
})

test('workspace definitions are never fired by any clock; local runners fire on their machine', async (t) => {
  const workspace = fresh(t)
  const shared = automations.create({
    workspace,
    automation: draft({ scope: 'shared', output: 'artifact' }),
    actor: AVERY,
  }).automations[0]
  /* written before the clock's occurrence, so 08:00 is owed if anything runs it */
  fs.writeFileSync(
    sharedFile(workspace, shared.id),
    JSON.stringify({ schema: 1, automation: { ...readJson(sharedFile(workspace, shared.id)).automation, createdAt: '2026-03-01T00:00:00.000Z' } }),
  )
  const now = () => new Date('2026-03-04T08:00:20.000Z')

  const laptop = fakeRunner()
  await createScheduler({ runner: laptop, now, host: false }).tick()
  await createScheduler({ runner: laptop, now, host: true }).tick()
  assert.equal(laptop.starts.length, 0, 'a workspace definition never fires, even in the server process')

  /* enabling locally creates a scheduler-owned runner that fires here, once */
  automations.enableLocal({ workspace, id: shared.id, actor: AVERY })
  /* the runner was enabled after the test's fixed clock; stamp its creation before
     the occurrence so 08:00 is owed, as it would be for a real long-lived runner */
  const stored = readJson(personalFile(workspace))
  const row = stored.automations.find((entry) => entry.sourceId === shared.id)
  row.createdAt = '2026-03-01T00:00:00.000Z'
  fs.writeFileSync(personalFile(workspace), JSON.stringify(stored, null, 2))
  const runnerClock = createScheduler({ runner: laptop, now, host: false })
  await runnerClock.tick()
  assert.equal(laptop.starts.length, 1)
  assert.match(laptop.starts[0].prompt, /Measure the week\./)
  assert.ok(!laptop.starts[0].note.includes('shared'), 'a local runner writes locally, not through a server shelf rule')

  await runnerClock.tick()
  await createScheduler({ runner: laptop, now: () => new Date('2026-03-04T08:01:00.000Z'), host: false }).tick()
  assert.equal(laptop.starts.length, 1, 'one occurrence, one local run')
})

test('a local runner whose workspace definition was removed stands down safely', async (t) => {
  const workspace = fresh(t)
  const shared = automations.create({ workspace, automation: draft({ scope: 'shared' }), actor: AVERY }).automations[0]
  const enabled = automations.enableLocal({ workspace, id: shared.id, actor: AVERY })
  const runner = enabled.automations.find((row) => row.sourceId === shared.id)
  automations.remove({ workspace, id: shared.id })
  const orphan = automations.read({ workspace }).automations.find((row) => row.id === runner.id)
  assert.equal(orphan.sourceMissing, true)
  assert.equal(orphan.prompt, 'Measure the week.', 'the cached copy still renders')
  const laptop = fakeRunner()
  await createScheduler({ runner: laptop, now: () => new Date('2026-03-04T08:00:20.000Z') }).tick()
  assert.equal(laptop.starts.length, 0, 'a source-removed runner does not fire')
})

test('old server firing receipts and run summaries are ignored on read and never attached', (t) => {
  const workspace = fresh(t)
  const record = automations.create({ workspace, automation: draft({ scope: 'shared' }), actor: AVERY }).automations[0]
  const home = path.join(dir(workspace), 'automations', record.id)
  fs.mkdirSync(path.join(home, 'runs'), { recursive: true })
  fs.writeFileSync(path.join(home, 'firing.json'), JSON.stringify({ schema: 1, lastFiring: { occurrence: '2026-03-04T08:00:00.000Z', at: '2026-03-04T08:00:03.000Z', outcome: 'started', runId: 'run_srv1' } }))
  fs.writeFileSync(path.join(home, 'runs', 'run_srv1.json'), JSON.stringify({ schema: 1, runId: 'run_srv1', at: '2026-03-04T08:00:03.000Z', ok: true, ms: 10, state: 'ok', where: 'server', wrote: [] }))
  const read = automations.read({ workspace }).automations.find((entry) => entry.id === record.id)
  assert.equal(read.lastRun, null)
  assert.equal(read.lastFiring, null)
  assert.equal(read.summaries, undefined)
  assert.throws(() => automations.ran({ workspace, id: record.id, lastRun: { runId: 'run_x', at: '2026-03-04T08:00:03.000Z', ms: 1 } }), /enable it on a machine/i)
  assert.throws(() => automations.fired({ workspace, id: record.id, firing: { occurrence: '2026-03-04T08:00:00.000Z', outcome: 'started' } }), /enable it on a machine/i)
})

test('summaries are capped, and a file that does not parse is named and never removed', (t) => {
  const workspace = fresh(t)
  const record = automations.create({ workspace, automation: draft({ scope: 'shared' }), actor: AVERY }).automations[0]
  for (let n = 0; n < automations.SUMMARY_KEEP + 3; n += 1) {
    const at = new Date(Date.UTC(2026, 2, 1, 0, n)).toISOString()
    automations.writeSummary({ workspace, id: record.id, runId: `run_${String(n).padStart(3, '0')}`, patch: { at, ok: true, ms: 10, state: 'ok' } })
  }
  const kept = automations.summaries({ workspace, id: record.id })
  assert.equal(kept.length, automations.SUMMARY_KEEP)
  assert.equal(kept.at(-1).runId, 'run_003', 'the oldest go first')

  const broken = path.join(dir(workspace), 'automations', 'aut_bad999.json')
  fs.writeFileSync(broken, '{ "schema": 1, "automation": { "id": ')
  const answer = automations.read({ workspace })
  assert.equal(answer.unreadable.length, 1)
  assert.equal(answer.unreadable[0].file, 'automations/aut_bad999.json')
  automations.setStatus({ workspace, id: record.id, status: 'paused' })
  assert.ok(fs.existsSync(broken), 'a write never removes a file it could not read')
})

function fakeRunner() {
  const starts = []
  return {
    starts,
    activeFor: () => '',
    async start(args) {
      starts.push(args)
      return { runId: `run_${args.automation}_${starts.length}`, entity: args.name }
    },
  }
}

test('a personal record still fires on the machine that holds it', async (t) => {
  const workspace = fresh(t)
  fs.writeFileSync(
    personalFile(workspace),
    JSON.stringify({
      schema: 1,
      automations: [{ ...draft(), id: 'aut_mine11', status: 'active', createdAt: '2026-03-01T00:00:00.000Z' }],
    }),
  )
  const laptop = fakeRunner()
  await createScheduler({ runner: laptop, now: () => new Date('2026-03-04T08:00:20.000Z') }).tick()
  assert.equal(laptop.starts.length, 1)
})

test('the surfaces have Workspace/Local tabs, Enable on this machine, and assignment', () => {
  const root = path.join(__dirname, '..', '..')
  const list = fs.readFileSync(path.join(root, 'src', 'views', 'AutomationsView.vue'), 'utf8')
  const filters = fs.readFileSync(path.join(root, 'src', 'composables', 'useAutomationsFilters.js'), 'utf8')
  const view = fs.readFileSync(path.join(root, 'src', 'views', 'AutomationView.vue'), 'utf8')
  const row = fs.readFileSync(path.join(root, 'src', 'components', 'automation', 'AutomationRow.vue'), 'utf8')
  const dialog = fs.readFileSync(path.join(root, 'src', 'components', 'automation', 'AutomationAssignDialog.vue'), 'utf8')
  const editDialog = fs.readFileSync(path.join(root, 'src', 'components', 'automation', 'AutomationDialog.vue'), 'utf8')
  const rpc = fs.readFileSync(path.join(root, 'electron', 'rpc.cjs'), 'utf8')
  assert.match(list, /role="tablist" aria-label="Automation scope"/)
  assert.match(list, /setScopeTab\('workspace'\)/)
  assert.match(list, /setScopeTab\('local'\)/)
  assert.match(list, /enableAutomationLocal/)
  assert.match(filters, /assignmentOptions/)
  assert.match(filters, /label: 'Unassigned'/)
  assert.match(list, /groupOf/)
  assert.match(view, /Enable on this machine/)
  assert.match(view, /AutomationAssignDialog/)
  assert.match(view, /synced from workspace/)
  assert.match(view, /saved\.id !== id\.value/)
  assert.match(row, /enableLocal/)
  assert.match(row, /From workspace/)
  assert.match(dialog, /useDialogDismiss/)
  assert.match(editDialog, /row\.name === name\.value/)
  assert.match(rpc, /'automations\.enableLocal'/)
  assert.match(rpc, /'automations\.assign'/)
})
