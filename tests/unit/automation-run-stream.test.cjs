/**
 * An automation run streams JSON steps into its journal, just like a chat turn:
 * thinking, tool calls with input/output, and the final answer. The dialog draws
 * those steps; the artifact rule still reads the final answer.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-run-stream-'))

const workspaces = require('../../electron/workspace-store.cjs')
const entities = require('../../electron/entity-store.cjs')
const harnesses = require('../../electron/harness-store.cjs')
const artifacts = require('../../electron/artifact-store.cjs')
const { createRunner } = require('../../electron/runner-local.cjs')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('a local automation journal carries parsed steps and full output', { skip: process.platform === 'win32' }, async (t) => {
  const ws = workspaces.create({ label: `run-stream-${Date.now()}` })
  t.after(() => fs.rmSync(workspaces.workspaceDir(ws.id), { recursive: true, force: true }))
  entities.scaffold({ workspace: ws.id, name: 'ada', harness: 'pi' })
  const report = artifacts.saveText({ workspace: ws.id, name: 'reports/audit.html', text: '<p>audit</p>' })

  const fake = path.join(process.env.ENTITY_HOME, 'fake-pi.sh')
  fs.writeFileSync(
    fake,
    `#!/bin/sh\ncat >/dev/null\n` +
      `printf '%s\\n' '{"type":"message_update","assistantMessageEvent":{"type":"thinking_delta","delta":"Checking the host."}}'\n` +
      `printf '%s\\n' '{"type":"tool_execution_start","toolName":"bash","toolCallId":"c1","args":{"command":"echo ok"}}'\n` +
      `printf '%s\\n' '{"type":"tool_execution_end","toolCallId":"c1","toolName":"bash","result":{"content":[{"type":"text","text":"ok"}]}}'\n` +
      `printf '%s\\n' '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"Report written: **artifact://${report.id}**"}],"stopReason":"end_turn","usage":{"input":12,"output":4}}}'\n`,
    { mode: 0o755 },
  )
  harnesses.setPath({ id: 'pi', path: fake })
  const runner = createRunner()
  const started = await runner.start({ workspace: ws.id, name: 'ada', prompt: 'Audit.', automation: 'aut_a', trigger: 'schedule', occurrence: '2026-12-22T23:00:00.000Z', caughtUpFrom: '2026-12-22T23:00:00.000Z' })
  let run = null
  for (let i = 0; i < 80; i += 1) {
    try {
      run = runner.read({ workspace: ws.id, runId: started.runId })
      if (run.status !== 'running') break
    } catch {
      /* the first journal line may not have landed yet */
    }
    await sleep(50)
  }
  assert.ok(run, 'the run journal was written')
  assert.equal(run.status, 'ok')
  assert.equal(run.trigger, 'schedule')
  assert.equal(run.caughtUpFrom, '2026-12-22T23:00:00.000Z')
  assert.equal(run.stdout, `Report written: **artifact://${report.id}**`, 'the final answer is stdout, not raw JSON')
  const think = run.steps.find((step) => step.type === 'thinking')
  const tool = run.steps.find((step) => step.type === 'tool_use')
  const text = run.steps.find((step) => step.type === 'text')
  assert.equal(think?.content, 'Checking the host.')
  assert.equal(tool?.tool, 'bash')
  assert.equal(tool?.input?.command, 'echo ok')
  assert.equal(tool?.output, 'ok')
  assert.match(text?.content || '', new RegExp(report.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.equal(run.usage?.input, 12)
  assert.deepEqual(run.artifactRefs, [report.id])
  assert.equal(artifacts.origins({ workspace: ws.id })[report.id], started.runId)
  const { artifactsInRun } = await import('../../electron/automation-firing.mjs')
  assert.deepEqual(artifactsInRun(run, artifacts.list({ workspace: ws.id }).items).map((item) => item.id), [report.id])
})
