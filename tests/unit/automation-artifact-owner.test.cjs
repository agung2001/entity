/**
 * Automation artifact ownership (ENTITY-143).
 *
 * The bug: two automations ran at once, both wrote their report inside the other
 * run's clock window, and the SRI run's Wrote cell showed the Threads page. The
 * rule is now evidence first — the run's own `artifact://` references and the
 * artifact's stamped origin — with the time window kept only as a fallback for a
 * silent legacy run. Deletion uses the same derivation, so it must never remove
 * another overlapping run's file.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-artifact-owner-'))

const workspaces = require('../../electron/workspace-store.cjs')
const artifacts = require('../../electron/artifact-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const { createRunner } = require('../../electron/runner-local.cjs')
const { createRunDeleter } = require('../../electron/automation-runs.cjs')
const { itemsOfRun } = require('../../electron/automation-items.cjs')

const loadFiring = () => import('../../electron/automation-firing.mjs')

let seq = 0
function fresh(t, label = 'artifacts') {
  const id = workspaces.create({ label: `${label}-${(seq += 1)}` }).id
  t.after(() => fs.rmSync(workspaces.workspaceDir(id), { recursive: true, force: true }))
  return id
}

function writeRun(workspace, id, { automation = 'aut_sri1', startedAt, endedAt, stdout = '' }) {
  const dir = path.join(workspaces.workspaceDir(workspace), 'runs')
  fs.mkdirSync(dir, { recursive: true })
  const ms = Date.parse(endedAt) - Date.parse(startedAt)
  const lines = [
    {
      runId: id,
      workspace,
      seq: 1,
      at: startedAt,
      kind: 'state',
      data: { status: 'running', entity: 'ada', harness: 'pi', prompt: 'Report.', automation, startedAt },
    },
    ...(stdout ? [{ runId: id, workspace, seq: 2, at: startedAt, kind: 'stdout', data: stdout }] : []),
    { runId: id, workspace, seq: stdout ? 3 : 2, at: endedAt, kind: 'exit', data: { code: 0, ms, endedAt } },
  ]
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), lines.map((line) => JSON.stringify(line)).join('\n') + '\n')
}

function seedRecord(workspace) {
  fs.writeFileSync(
    path.join(workspaces.workspaceDir(workspace), automations.FILE),
    JSON.stringify({
      schema: 1,
      automations: [
        {
          id: 'aut_sri1',
          name: 'SRI',
          entity: 'ada',
          prompt: 'Report.',
          status: 'active',
          trigger: { kind: 'schedule', time: { kind: 'at', time: '09:00' }, days: { kind: 'every' }, tz: 'UTC' },
          createdAt: '2026-03-01T00:00:00.000Z',
        },
      ],
    }),
  )
}

test('an overlapping run keeps its own artifact: references win over the clock window', async (t) => {
  const { artifactsInRun } = await loadFiring()
  const items = [
    {
      id: 'reports/2026-12-21-threads.html',
      name: '2026-12-21-threads.html',
      modifiedAt: '2026-12-21T09:41:39.294Z',
      origin: '',
    },
    {
      id: 'reports/2026-12-21-hyperframes-sri.html',
      name: '2026-12-21-hyperframes-sri.html',
      modifiedAt: '2026-12-21T09:42:51.234Z',
      origin: '',
    },
  ]
  const sri = {
    id: 'r_sri',
    startedAt: '2026-12-21T09:37:17.599Z',
    endedAt: '2026-12-21T09:42:58.156Z',
    artifactRefs: ['reports/2026-12-21-hyperframes-sri.html'],
  }
  const threads = {
    id: 'r_threads',
    startedAt: '2026-12-21T09:37:01.944Z',
    endedAt: '2026-12-21T09:41:53.934Z',
    artifactRefs: ['reports/2026-12-21-threads.html'],
  }
  assert.deepEqual(artifactsInRun(sri, items).map((item) => item.id), ['reports/2026-12-21-hyperframes-sri.html'])
  assert.deepEqual(artifactsInRun(threads, items).map((item) => item.id), ['reports/2026-12-21-threads.html'])

  /* A legacy/silent run still falls back to the window, as before. */
  const legacy = { id: 'r_legacy', startedAt: sri.startedAt, endedAt: sri.endedAt }
  assert.equal(artifactsInRun(legacy, items).length, 2)

  /* Once an origin is stamped, it decides even without output references. */
  const stamped = items.map((item) => ({
    ...item,
    origin: item.id.includes('threads') ? 'r_threads' : 'r_sri',
  }))
  assert.deepEqual(
    artifactsInRun({ id: 'r_sri', startedAt: sri.startedAt, endedAt: sri.endedAt }, stamped).map((item) => item.id),
    ['reports/2026-12-21-hyperframes-sri.html'],
  )
  assert.deepEqual(
    artifactsInRun({ id: 'r_threads', startedAt: threads.startedAt, endedAt: threads.endedAt }, stamped).map((item) => item.id),
    ['reports/2026-12-21-threads.html'],
  )

  /* A run with a silent legacy rival still does not steal a file stamped to it. */
  const rival = stamped.find((item) => item.origin === 'r_threads')
  assert.deepEqual(
    artifactsInRun({ id: 'r_other', startedAt: sri.startedAt, endedAt: sri.endedAt }, [rival]).map((item) => item.id),
    [],
  )
})

test('run summaries and reads carry the artifact references from the journal', (t) => {
  const workspace = fresh(t)
  const stdout = 'Report: [artifact://artifacts/reports/2026-12-21-threads.html](x) and artifact://reports/2026-12-21-hyperframes-sri.html'
  writeRun(workspace, 'r_refs', {
    startedAt: '2026-12-21T09:37:17.599Z',
    endedAt: '2026-12-21T09:42:58.156Z',
    stdout,
  })
  const runner = createRunner()
  const summary = runner.list({ workspace }).find((run) => run.id === 'r_refs')
  assert.deepEqual(summary.artifactRefs, [
    'reports/2026-12-21-threads.html',
    'reports/2026-12-21-hyperframes-sri.html',
  ])
  const detail = runner.read({ workspace, runId: 'r_refs' })
  assert.deepEqual(detail.artifactRefs, summary.artifactRefs)
})

test('a rolled-up list item carries the stamped origin; deletion follows the same owner', async (t) => {
  const workspace = fresh(t)
  seedRecord(workspace)
  const sri = artifacts.saveText({ workspace, name: '2026-12-21-hyperframes-sri.html', text: '<p>sri</p>' })
  const threads = artifacts.saveText({ workspace, name: '2026-12-21-threads.html', text: '<p>threads</p>' })
  const fileOf = (id) => artifacts.absolute(workspaces.open(workspace), id)
  fs.utimesSync(fileOf(sri.id), new Date('2026-12-21T09:42:51Z'), new Date('2026-12-21T09:42:51Z'))
  fs.utimesSync(fileOf(threads.id), new Date('2026-12-21T09:41:39Z'), new Date('2026-12-21T09:41:39Z'))

  const sriRun = 'r_sri'
  const threadsRun = 'r_threads'
  writeRun(workspace, sriRun, {
    automation: 'aut_sri1',
    startedAt: '2026-12-21T09:37:17.599Z',
    endedAt: '2026-12-21T09:42:58.156Z',
    stdout: 'artifact://reports/2026-12-21-hyperframes-sri.html',
  })
  writeRun(workspace, threadsRun, {
    automation: 'aut_tip2',
    startedAt: '2026-12-21T09:37:01.944Z',
    endedAt: '2026-12-21T09:41:53.934Z',
    stdout: 'artifact://artifacts/reports/2026-12-21-threads.html',
  })
  artifacts.stampOrigins({ workspace, threadId: sriRun, ids: [sri.id] })
  artifacts.stampOrigins({ workspace, threadId: threadsRun, ids: [threads.id] })
  const listed = artifacts.list({ workspace }).items
  assert.equal(listed.find((item) => item.id === sri.id).origin, sriRun)
  assert.equal(listed.find((item) => item.id === threads.id).origin, threadsRun)

  const runner = createRunner()
  const deleter = createRunDeleter({ runner })
  await assert.rejects(
    deleter.deleteRun({
      workspace,
      automation: 'aut_sri1',
      runId: sriRun,
      deleteArtifacts: true,
      artifacts: [threads.id],
    }),
    /was not written by this run/,
  )
  const gone = await deleter.deleteRun({
    workspace,
    automation: 'aut_sri1',
    runId: sriRun,
    deleteArtifacts: true,
    artifacts: [sri.id],
  })
  assert.deepEqual(gone.removed.artifacts, [sri.id])
  assert.equal(artifacts.list({ workspace }).items.some((item) => item.id === sri.id), false)
  assert.equal(artifacts.list({ workspace }).items.some((item) => item.id === threads.id), true, 'the other run keeps its file')
})

test('a report reader picks the run’s own referenced page when two reports overlap', async (t) => {
  const workspace = fresh(t)
  const reports = path.join(workspaces.workspaceDir(workspace), 'artifacts', 'reports')
  fs.mkdirSync(reports, { recursive: true })
  const item = { id: 'SRI-1', title: 'Fix it', priority: 'high', kind: 'docs', description: 'd', acceptance: 'a' }
  fs.writeFileSync(
    path.join(reports, 'sri.html'),
    `<script type="application/json" id="entity-items">${JSON.stringify({ schema: 1, items: [item] })}</script>`,
  )
  fs.writeFileSync(
    path.join(reports, 'threads.html'),
    '<script type="application/json" id="entity-post">{"schema":1,"posts":[{"text":"hello"}]}</script>',
  )
  const sriAt = new Date('2026-12-21T09:42:51Z')
  const threadsAt = new Date('2026-12-21T09:41:39Z')
  fs.utimesSync(path.join(reports, 'sri.html'), sriAt, sriAt)
  fs.utimesSync(path.join(reports, 'threads.html'), threadsAt, threadsAt)
  writeRun(workspace, 'r_sri', {
    startedAt: '2026-12-21T09:37:17.599Z',
    endedAt: '2026-12-21T09:42:58.156Z',
    stdout: 'artifact://reports/sri.html',
  })
  const runner = createRunner()
  const run = runner.read({ workspace, runId: 'r_sri' })
  const found = await itemsOfRun({ workspace, run })
  assert.equal(found.state, 'items')
  assert.equal(found.artifact, 'reports/sri.html')
})
