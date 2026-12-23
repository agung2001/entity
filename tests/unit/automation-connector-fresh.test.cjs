/**
 * Automation runs ask connectors for live numbers, never the dashboard cache.
 * The shared mention resolver is the automation's bridge to connector words; the
 * `freshConnectors` flag it receives must reach sentence-sources.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-automation-fresh-'))

const workspaces = require('../../electron/workspace-store.cjs')
const mentionRef = require('../../electron/mention-ref.cjs')
const sentenceSources = require('../../electron/sentence-sources.cjs')

test('an automation turn reads connector words fresh and never from cache', async (t) => {
  const ws = workspaces.create({ label: 'fresh-connector' })
  t.after(() => fs.rmSync(workspaces.workspaceDir(ws.id), { recursive: true, force: true }))
  const record = workspaces.open(ws.id)
  const original = sentenceSources.read
  const calls = []
  sentenceSources.read = async (args) => {
    calls.push(args)
    return { text: 'LIVE SALES READ', sources: [{ id: 'lynk', rows: 1 }] }
  }
  t.after(() => {
    sentenceSources.read = original
  })

  const fresh = await mentionRef.rewrite(record, 'what sold this week', { freshConnectors: true })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].fresh, true)
  assert.ok(calls[0].timeoutMs >= 120_000)
  assert.match(fresh.text, /LIVE SALES READ/)
  assert.equal(fresh.reads, 'LIVE SALES READ')

  const cached = await mentionRef.rewrite(record, 'what sold this week')
  assert.equal(calls.length, 2)
  assert.notEqual(calls[1].fresh, true)
})
