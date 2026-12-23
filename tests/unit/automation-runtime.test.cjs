/**
 * remote automation runtime contracts.
 *
 * The fake ssh transport keeps every file in memory so these tests pin the
 * orchestration rules without touching a real host: one crontab marker per
 * workspace, definition/result merge direction, artifact conflicts, and the
 * local scheduler never firing a machine-bound record.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-runtime-test-'))

const workspaces = require('../../electron/workspace-store.cjs')
const automations = require('../../electron/automations-store.cjs')
const grants = require('../../electron/runtime-grants.cjs')
const connectorTokens = require('../../electron/connector-tokens.cjs')
const artifacts = require('../../electron/artifact-store.cjs')
const { createAutomationRuntime, mergeCrontab, VERSION } = require('../../electron/automation-runtime.cjs')
const { createScheduler } = require('../../electron/automation-scheduler.cjs')

class FakeSsh {
  constructor() {
    this.files = new Map()
    this.modes = new Map()
    this.mtimes = new Map()
    this.crontab = '0 1 * * * /usr/bin/true\n'
    this.commands = []
  }
  assertAlias(alias) {
    return String(alias)
  }
  remotePath(home, ...parts) {
    return [home, ...parts].join('/').replace(/\/+/g, '/')
  }
  async remoteHome() {
    return '/root'
  }
  async sshText(alias, command) {
    this.commands.push(command)
    if (command.includes('printf ok')) return 'ok'
    if (command.includes('crontab -l')) return this.crontab
    if (/\bmv '([^']+)' '([^']+)'/.test(command)) {
      const matches = [...command.matchAll(/'([^']+)'/g)].map((match) => match[1])
      const from = matches.find((entry) => entry.includes('.staging-'))
      const to = matches.find((entry) => entry.includes('/runtime/'))
      if (from && to) {
        for (const [file, body] of [...this.files.entries()]) {
          if (!file.startsWith(`${from}/`)) continue
          const next = `${to}${file.slice(from.length)}`
          this.files.set(next, body)
          this.files.delete(file)
        }
      }
    }
    if (/\btick --workspace\b/.test(command)) {
      const workspace = command.match(/tick --workspace\s+(\S+)/)?.[1] || ''
      this.fakeTick(workspace)
    }
    return ''
  }
  async sshInput(alias, command, input) {
    this.commands.push(command)
    if (command === 'crontab -') this.crontab = String(input || '')
    return { stdout: '', stderr: '' }
  }
  async writeFile(alias, target, content, mode = 0o644) {
    this.files.set(target, String(content))
    this.modes.set(target, mode)
  }
  async readFile(alias, target) {
    return this.files.has(target) ? this.files.get(target) : null
  }
  async makeDirs() {}
  async uploadTree(alias, localDir, remoteDir) {
    const walk = (dir, rel = '') => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const next = rel ? `${rel}/${entry.name}` : entry.name
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full, next)
        else this.files.set(`${remoteDir}/${next}`, fs.readFileSync(full, 'utf8'))
      }
    }
    walk(localDir)
  }
  async scpDownload(alias, remotePath, localPath) {
    const prefix = remotePath.endsWith('/.') ? remotePath.slice(0, -2) : remotePath.replace(/\/+$/, '')
    let found = false
    for (const [file, body] of this.files.entries()) {
      if (!file.startsWith(`${prefix}/`)) continue
      found = true
      const rel = file.slice(prefix.length + 1)
      const to = path.join(localPath, ...rel.split('/'))
      fs.mkdirSync(path.dirname(to), { recursive: true })
      fs.writeFileSync(to, body)
      if (this.mtimes.has(file)) {
        const when = this.mtimes.get(file)
        fs.utimesSync(to, when, when)
      }
    }
    if (!found) throw new Error('scp failed: no such directory')
  }
  fakeTick(workspace) {
    const base = `/root/.entity/workspaces/${workspace}`
    const inbound = [...this.files.keys()].filter((file) => file.startsWith(`${base}/inbound/`) && file.endsWith('.json'))
    if (!inbound.length) return
    const records = JSON.parse(this.files.get(`${base}/automations.json`) || '{"automations":[]}')
    for (const file of inbound) {
      const request = JSON.parse(this.files.get(file))
      const record = records.automations.find((row) => row.id === request.automation)
      if (!record) continue
      const at = '2026-12-22T12:00:00.000Z'
      const run = [
        { runId: request.runId, workspace, seq: 1, at, kind: 'state', data: { status: 'running', entity: record.entity, harness: 'pi', dir: '/root', prompt: record.prompt, automation: record.id, startedAt: at } },
        { runId: request.runId, workspace, seq: 2, at, kind: 'stdout', data: 'Report: artifact://reports/server.html\n' },
        { runId: request.runId, workspace, seq: 3, at, kind: 'exit', data: { code: 0, ms: 120, endedAt: at, canceled: false, stoppedBy: '' } },
      ].map((row) => JSON.stringify(row)).join('\n') + '\n'
      this.files.set(`${base}/runs/${request.runId}.jsonl`, run)
      this.files.set(`${base}/artifacts/reports/server.html`, '<html><body>server audit ok</body></html>')
      const when = new Date('2026-12-22T12:00:00.000Z')
      this.mtimes.set(`${base}/artifacts/reports/server.html`, when)
      record.lastRun = { runId: request.runId, at, ok: true, ms: 120, exit: 0, canceled: false, stoppedBy: '' }
      const draft = { id: `${record.id}:${request.runId}`, automation: record.id, state: 'waiting' }
      const outbox = JSON.parse(this.files.get(`${base}/outbox.json`) || '{"schema":1,"drafts":[]}')
      outbox.drafts = [...outbox.drafts.filter((row) => row.id !== draft.id), draft]
      this.files.set(`${base}/outbox.json`, JSON.stringify(outbox))
      this.files.delete(file)
    }
    this.files.set(`${base}/automations.json`, JSON.stringify(records, null, 2))
  }
}

const record = (extra = {}) => ({
  id: 'aut_remote1',
  name: 'Server audit',
  entity: 'ada',
  prompt: 'Audit the server read-only.',
  output: 'artifact',
  icon: '🛡️',
  trigger: { kind: 'schedule', time: { kind: 'at', time: '07:00' }, days: { kind: 'every' }, tz: 'Asia/Jakarta' },
  status: 'active',
  machine: 'build-box',
  model: '',
  catchUp: true,
  catchUpWindow: 24,
  scope: 'personal',
  createdAt: '2026-12-01T00:00:00.000Z',
  lastRun: null,
  lastFiring: null,
  answeredUntil: '',
  ...extra,
})

test('crontab merge replaces only this workspace block and preserves unrelated lines', () => {
  const original = '0 1 * * * /bin/true\n# keep me\n30 2 * * * /bin/echo hi\n'
  const line = '* * * * * /usr/bin/env node /root/.entity/runtime/1.0.0/runtime/automation/entity-automation.mjs tick --workspace build'
  const once = mergeCrontab(original, 'build', line)
  assert.match(once, /# keep me/)
  assert.match(once, /\/bin\/echo hi/)
  assert.match(once, /# entity-automation:build begin/)
  const twice = mergeCrontab(once, 'build', line)
  assert.equal(twice, once)
  assert.equal((twice.match(/entity-automation:build begin/g) || []).length, 1)
  const removed = mergeCrontab(twice, 'build', '')
  assert.doesNotMatch(removed, /entity-automation:build/)
  assert.match(removed, /# keep me/)
  assert.match(removed, /\/bin\/echo hi/)
})

test('runtime context grants filter values and never expose secrets in status', (t) => {
  const ws = workspaces.create({ label: `grants-${Date.now()}` })
  t.after(() => fs.rmSync(workspaces.workspaceDir(ws.id), { recursive: true, force: true }))
  const dir = workspaces.workspaceDir(ws.id)
  fs.writeFileSync(path.join(dir, 'mcp.json'), JSON.stringify({ schema: 1, servers: { youtrack: { url: 'https://example.test/mcp', headers: { Authorization: 'Bearer secret' } } } }))
  connectorTokens.put('clockify', 'token-clockify-1234')
  fs.writeFileSync(path.join(process.env.ENTITY_HOME, 'oauth-accounts.json'), JSON.stringify({
    schema: 1,
    accounts: { threads: [{ email: 'avery@example.test', localpart: 'avery', status: 'connected', addedAt: '2026-12-01T00:00:00Z', scopes: [] }] },
  }))
  fs.writeFileSync(path.join(process.env.ENTITY_HOME, 'oauth-secrets.json'), JSON.stringify({
    schema: 1,
    clients: { threads: { clientId: 'client', clientSecret: 'client-secret' } },
    tokens: { 'threads:avery': { provider: 'threads', refreshToken: 'refresh-token' }, 'threads:other': { provider: 'threads', refreshToken: 'other-token' } },
  }))
  grants.saveSecret({ name: 'website_login', value: 'supersecretvalue' })
  const status = grants.secretsStatus().find((entry) => entry.name === 'website_login')
  assert.equal(status.configured, true)
  assert.doesNotMatch(JSON.stringify(status), /supersecretvalue/)
  grants.setGrants({ workspace: ws.id, alias: 'build-box', grants: { secrets: ['website_login'], tokens: ['clockify'], oauth: ['threads:avery@example.test'], mcp: ['youtrack'] } })
  const packed = grants.materialise({ workspace: ws.id, alias: 'build-box' })
  assert.equal(packed.files['runtime-secrets.json'].secrets.website_login.value, 'supersecretvalue')
  assert.equal(packed.files['connector-tokens.json'].tokens.clockify.token, 'token-clockify-1234')
  assert.deepEqual(Object.keys(packed.files['oauth-secrets.json'].tokens), ['threads:avery'])
  assert.ok(packed.files['mcp.json'].servers.youtrack)
  assert.doesNotMatch(JSON.stringify(packed.manifest), /supersecretvalue|token-clockify|refresh-token/)
  assert.throws(() => grants.setGrants({ workspace: ws.id, alias: 'build-box', grants: { secrets: ['missing'] } }), /not available/)
  grants.setGrants({ workspace: ws.id, alias: 'build-box', grants: {} })
  const empty = grants.materialise({ workspace: ws.id, alias: 'build-box' })
  assert.deepEqual(empty.files['runtime-secrets.json'].secrets, {})
  assert.deepEqual(empty.files['connector-tokens.json'].tokens, {})
  grants.forgetSecret({ name: 'website_login' })
})

test('deploy, sync, pull and trigger keep definitions local and results remote-authoritative', async (t) => {
  const ws = workspaces.create({ label: `runtime-${Date.now()}` })
  const local = workspaces.workspaceDir(ws.id)
  t.after(() => fs.rmSync(local, { recursive: true, force: true }))
  fs.mkdirSync(path.join(local, 'entities'), { recursive: true })
  fs.writeFileSync(path.join(local, 'entities', 'ada.md'), '---\nname: ada\nharness: pi\ndir: ~\n---\n\nYou are Ada, audit the host.\n')
  fs.writeFileSync(path.join(local, 'workspace.json'), JSON.stringify({ schema: 1, id: ws.id, label: 'runtime', kind: 'local', context: 'stay read-only' }))
  const remote = record()
  const localOnly = record({ id: 'aut_local1', name: 'Local only', machine: '' })
  fs.writeFileSync(path.join(local, 'automations.json'), JSON.stringify({ schema: 1, automations: [remote, localOnly] }, null, 2))

  const fake = new FakeSsh()
  const events = []
  const runtime = createAutomationRuntime({ ssh: fake, hosts: () => [{ alias: 'build-box' }], emit: (event) => events.push(event) })
  const first = await runtime.deploy({ workspace: ws.id, alias: 'build-box', record: remote })
  assert.equal(first.installed, true)
  const script = `/root/.entity/runtime/${VERSION}/runtime/automation/entity-automation.mjs`
  assert.ok(fake.files.has(script), 'runtime bundle deployed')
  assert.ok(fake.files.has(`/root/.entity/runtime/${VERSION}/electron/automation-firing.mjs`), 'pure firing module deployed')
  assert.ok(fake.files.has(`/root/.entity/runtime/${VERSION}/electron/chat-transcript.cjs`), 'stream parser deployed')
  assert.ok(fake.files.has(`/root/.entity/runtime/${VERSION}/electron/automation-stream.cjs`), 'stream invocation deployed')
  assert.ok(fake.files.has(`/root/.entity/runtime/${VERSION}/electron/artifact-refs.mjs`), 'shared artifact refs deployed')
  assert.ok(fake.files.has(`/root/.entity/workspaces/${ws.id}/entities/ada.md`))
  assert.match(fake.crontab, /entity-automation:.* begin/)
  assert.match(fake.crontab, /0 1 \* \* \* \/usr\/bin\/true/, 'unrelated crontab preserved')
  const state = JSON.parse(fake.files.get(`/root/.entity/runtime-targets/${ws.id}.json`))
  assert.equal(state.alias, 'build-box')
  const deployedAuto = JSON.parse(fake.files.get(`/root/.entity/workspaces/${ws.id}/automations.json`))
  assert.equal(deployedAuto.automations.length, 1, 'only machine-bound personal records travel')
  assert.equal(deployedAuto.automations[0].id, remote.id)

  deployedAuto.automations[0].lastRun = { runId: 'r_remote', at: '2026-12-22T10:00:00.000Z', ok: true, ms: 50 }
  fake.files.set(`/root/.entity/workspaces/${ws.id}/automations.json`, JSON.stringify(deployedAuto))
  const localRaw = JSON.parse(fs.readFileSync(path.join(local, 'automations.json'), 'utf8'))
  localRaw.automations[0].prompt = 'Audit the server read-only, v2.'
  fs.writeFileSync(path.join(local, 'automations.json'), JSON.stringify(localRaw, null, 2))
  await runtime.syncDefinitions({ workspace: ws.id, alias: 'build-box' })
  const synced = JSON.parse(fake.files.get(`/root/.entity/workspaces/${ws.id}/automations.json`))
  assert.equal(synced.automations[0].prompt, 'Audit the server read-only, v2.')
  assert.equal(synced.automations[0].lastRun.runId, 'r_remote')

  fs.mkdirSync(path.join(local, 'artifacts', 'reports'), { recursive: true })
  fs.writeFileSync(path.join(local, 'artifacts', 'reports', 'security.html'), 'local-version')
  fake.files.set(`/root/.entity/workspaces/${ws.id}/runs/r_remote.jsonl`, '{"kind":"state","data":{"entity":"ada","automation":"aut_remote1"}}\n')
  fake.files.set(`/root/.entity/workspaces/${ws.id}/artifacts/reports/security.html`, '<html>remote security report</html>')
  const pulled = await runtime.pullResults({ workspace: ws.id, alias: 'build-box' })
  assert.equal(pulled.runs, 1)
  assert.equal(pulled.conflicts, 1)
  const personalRoot = artifacts.personalDir(workspaces.open(ws.id))
  assert.equal(fs.readFileSync(path.join(personalRoot, 'reports', 'security.html'), 'utf8'), 'local-version')
  assert.ok(fs.readdirSync(path.join(local, 'artifacts', 'conflicts')).some((name) => name.includes('server')))
  const afterPull = JSON.parse(fs.readFileSync(path.join(local, 'automations.json'), 'utf8'))
  assert.equal(afterPull.automations[0].lastRun.runId, 'r_remote')
  assert.equal(afterPull.automations[0].prompt, 'Audit the server read-only, v2.', 'local definitions stay local')
  await runtime.pullResults({ workspace: ws.id, alias: 'build-box' })
  assert.equal(fs.readdirSync(path.join(local, 'artifacts', 'conflicts')).length, 1, 'second pull is idempotent')

  const answer = await runtime.trigger({ workspace: ws.id, automationId: remote.id })
  assert.equal(answer.remote.alias, 'build-box')
  assert.match(answer.runId, /^r_/)
  await runtime.whenIdle()
  assert.ok(fs.existsSync(path.join(local, 'runs', `${answer.runId}.jsonl`)))
  const served = artifacts.list({ workspace: ws.id }).items.find((item) => item.name === 'server.html')
  assert.ok(served, 'pulled artifact is on the shelf')
  assert.equal(served.scope, 'personal')
  assert.equal(served.origin, answer.runId)
  assert.equal(served.modifiedAt, '2026-12-22T12:00:00.000Z', 'pull keeps the server file mtime')
  assert.ok(served.size > 0)
  const beforeSync = artifacts.list({ workspace: ws.id }).items.length
  await runtime.syncTargets({ workspace: ws.id, force: true })
  assert.equal(artifacts.list({ workspace: ws.id }).items.length, beforeSync, 'a repeated pull does not copy the artifact again')
  assert.ok(runtime.status({ workspace: ws.id }).targets['build-box'].lastPullAt)
  const outbox = JSON.parse(fs.readFileSync(path.join(local, 'outbox.json'), 'utf8'))
  assert.ok(outbox.drafts.some((draft) => draft.id === `${remote.id}:${answer.runId}`))
  assert.ok(events.some((event) => event.kind === 'automations-changed' && event.data.outcome === 'settled'))

  await runtime.remove({ workspace: ws.id, alias: 'build-box' })
  assert.doesNotMatch(fake.crontab, /entity-automation:.* begin/)
  assert.match(fake.crontab, /0 1 \* \* \* \/usr\/bin\/true/)
})

test('the local scheduler never fires a machine-bound record', async (t) => {
  const ws = workspaces.create({ label: `sched-${Date.now()}` })
  t.after(() => fs.rmSync(workspaces.workspaceDir(ws.id), { recursive: true, force: true }))
  const file = path.join(workspaces.workspaceDir(ws.id), automations.FILE)
  fs.writeFileSync(
    file,
    JSON.stringify({
      schema: 1,
      automations: [
        record({
          id: 'aut_due_remote',
          machine: 'build-box',
          trigger: { kind: 'schedule', time: { kind: 'at', times: ['07:00'] }, days: { kind: 'every' }, tz: 'UTC' },
        }),
      ],
    }),
  )
  const started = []
  const scheduler = createScheduler({
    runner: {
      activeFor: () => '',
      async start(args) {
        started.push(args)
        return { runId: 'run_local' }
      },
    },
    now: () => new Date('2026-12-22T07:00:05.000Z'),
  })
  await scheduler.tick()
  assert.equal(started.length, 0)
})
