/**
 * One `artifact://` normalizer across runner, remote pull, renderer and mentions.
 *
 * The bug: a report written by an automation was on the shelf, but the model
 * wrapped its reference in markdown (`**artifact://…**` or a code span) and each
 * surface trimmed a different suffix. The run dialog said "On the shelf 0".
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-artifact-refs-'))

const workspaces = require('../../electron/workspace-store.cjs')
const artifacts = require('../../electron/artifact-store.cjs')
const { createRunner } = require('../../electron/runner-local.cjs')

test('artifact refs strip markdown wrappers, punctuation and the artifacts prefix', async () => {
  const { artifactRefsIn, normaliseArtifactRef } = await import('../../electron/artifact-refs.mjs')
  const text = [
    'Report written: **artifact://security-audits/2026-12-23-server-security-audit.html**',
    'Finished — `artifact://reports/a.html`.',
    '[open](artifact://reports/b.html)',
    'artifact://artifacts/reports/c.html',
    'same: artifact://reports/a.html',
    'encoded: artifact://reports/with%20space.html',
    'folder: artifact://reports/',
    'bad: artifact://../secret',
  ].join('\n')
  assert.deepEqual(artifactRefsIn(text), [
    'security-audits/2026-12-23-server-security-audit.html',
    'reports/a.html',
    'reports/b.html',
    'reports/c.html',
    'reports/with space.html',
  ])
  assert.equal(normaliseArtifactRef('**artifact://x.html**'), 'x.html')
  assert.equal(normaliseArtifactRef('reports/file_name_.html'), 'reports/file_name_.html')
})

test('artifactsInRun finds the report when the stdout reference is markdown-wrapped', async () => {
  const { artifactsInRun } = await import('../../electron/automation-firing.mjs')
  const items = [
    {
      id: 'security-audits/2026-12-23-server-security-audit.html',
      name: '2026-12-23-server-security-audit.html',
      modifiedAt: '2026-12-23T06:05:00.000Z',
      origin: '',
    },
  ]
  const run = {
    id: 'r_audit',
    startedAt: '2026-12-22T23:00:01.313Z',
    endedAt: '2026-12-22T23:05:37.604Z',
    stdout: 'Report written: **artifact://security-audits/2026-12-23-server-security-audit.html**\n',
  }
  assert.deepEqual(artifactsInRun(run, items).map((item) => item.id), ['security-audits/2026-12-23-server-security-audit.html'])
})

test('read replays step snapshots, keeps full output and repairs an old origin stamp', async (t) => {
  const ws = workspaces.create({ label: `steps-${Date.now()}` })
  t.after(() => fs.rmSync(workspaces.workspaceDir(ws.id), { recursive: true, force: true }))
  const record = workspaces.open(ws.id)
  const saved = artifacts.saveText({ workspace: ws.id, name: 'report.html', text: '<p>audit</p>' })
  const dir = path.join(record.path, 'runs')
  fs.mkdirSync(dir, { recursive: true })
  const startedAt = '2026-12-22T23:00:01.313Z'
  const endedAt = '2026-12-22T23:05:37.604Z'
  const long = 'Report written: **artifact://' + saved.id + '**\n\n' + 'detail '.repeat(120)
  const lines = [
    { runId: 'r_steps', workspace: ws.id, seq: 1, at: startedAt, kind: 'state', data: { status: 'running', entity: 'ada', harness: 'pi', dir: '/tmp', prompt: 'Audit.', automation: 'aut_1', trigger: 'schedule', occurrence: '2026-12-22T23:00:00.000Z', caughtUpFrom: '2026-12-22T23:00:00.000Z', startedAt } },
    { runId: 'r_steps', workspace: ws.id, seq: 2, at: startedAt, kind: 'step', data: { seq: 1, type: 'thinking', at: startedAt, content: 'checking the host' } },
    { runId: 'r_steps', workspace: ws.id, seq: 3, at: startedAt, kind: 'step', data: { seq: 2, type: 'tool_use', tool: 'bash', callId: 'c1', input: { command: 'ss -tulpn' }, at: startedAt } },
    { runId: 'r_steps', workspace: ws.id, seq: 4, at: endedAt, kind: 'step', data: { seq: 2, type: 'tool_use', tool: 'bash', callId: 'c1', input: { command: 'ss -tulpn' }, output: '22/tcp open', endedAt, isError: false } },
    { runId: 'r_steps', workspace: ws.id, seq: 5, at: endedAt, kind: 'stdout', data: long },
    { runId: 'r_steps', workspace: ws.id, seq: 6, at: endedAt, kind: 'exit', data: { code: 0, ms: 336_000, endedAt, canceled: false, stoppedBy: '', usage: { input: 1200, output: 300 }, model: 'test-model' } },
  ]
  fs.writeFileSync(path.join(dir, 'r_steps.jsonl'), lines.map((line) => JSON.stringify(line)).join('\n') + '\n')

  const runner = createRunner()
  const run = runner.read({ workspace: ws.id, runId: 'r_steps' })
  assert.equal(run.trigger, 'schedule')
  assert.equal(run.caughtUpFrom, '2026-12-22T23:00:00.000Z')
  assert.equal(run.stdout, long, 'the full answer is returned, not a 400-character excerpt')
  assert.deepEqual(run.artifactRefs, [saved.id])
  assert.equal(run.steps.length, 2)
  assert.equal(run.steps[0].content, 'checking the host')
  assert.equal(run.steps[1].output, '22/tcp open', 'the later snapshot replaces the earlier one')
  assert.equal(run.steps[1].endedAt, endedAt)
  assert.equal(run.usage.input, 1200)
  assert.equal(run.model, 'test-model')
  assert.equal(artifacts.origins({ workspace: ws.id })[saved.id], 'r_steps', 'reading an old journal repairs its origin')

  const { artifactsInRun } = await import('../../electron/automation-firing.mjs')
  assert.deepEqual(artifactsInRun(run, artifacts.list({ workspace: ws.id }).items).map((item) => item.id), [saved.id])
})
