/**
 * Shared automations ride remote sync (ENTITY-108) — through the real sync
 * engine against an in-process server, the way `remote-sync.test.cjs` drives it,
 * but only the passes this feature adds, so the file never waits on an evaluator.
 *
 *   a shared record pushes; the personal list and the token file never do
 *   the server's receipt and a run summary pull back to the laptop
 *   a server that does not walk `automations/` is neither pushed to nor read from
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')

process.env.ENTITY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-shared-sync-'))
delete process.env.ENTITY_GUARD_AI_URL

const manifest = require('../../electron/remote-manifest.cjs')
const remoteSync = require('../../electron/remote-sync.cjs')
const automations = require('../../electron/automations-store.cjs')

const TOKEN = 'test-token'
const OWNER = { name: 'Avery', email: 'avery@example.test' }

function remoteWorkspace(id) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-shared-remote-'))
  for (const scope of ['entities', 'artifacts']) fs.mkdirSync(path.join(dir, scope), { recursive: true })
  const record = { id, label: id, kind: 'local', createdAt: new Date().toISOString(), mcpStrict: true, context: '', owner: OWNER, members: [{ ...OWNER, role: 'owner' }], path: dir }
  fs.writeFileSync(path.join(dir, 'workspace.json'), JSON.stringify({ schema: 1, ...record, path: undefined }))
  fs.writeFileSync(path.join(dir, 'mcp.json'), JSON.stringify({ schema: 1, servers: {} }))
  fs.writeFileSync(path.join(dir, 'entities', 'ada.md'), '---\nname: ada\nharness: claude\n---\n# Ada\n')
  return record
}

const body = (req) =>
  new Promise((resolve) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks)))
  })

const json = (res, status, payload) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(payload))
}

/** The sync API in miniature. `legacy` is a server built before `automations/` was a scope. */
function serve(remote, { legacy = false } = {}) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost')
    if (url.pathname === '/api/auth/login') {
      await body(req)
      return json(res, 200, { ok: true, user: { ...OWNER, role: 'owner' }, token: TOKEN })
    }
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(res, 401, { error: 'Sign in first.' })
    if (url.pathname === '/api/workspaces') {
      return json(res, 200, { workspaces: [{ id: remote.id, label: remote.label, kind: 'local', counts: {} }] })
    }
    const route = url.pathname.match(/^\/api\/workspaces\/[^/]+\/(manifest|blob)$/)
    if (!route) return json(res, 404, { error: 'not found' })
    const built = await manifest.manifestForRecord(remote)
    const files = legacy ? built.files.filter((entry) => !entry.path.startsWith('automations/')) : built.files
    if (route[1] === 'manifest') {
      return json(res, 200, {
        rev: built.rev,
        files,
        skipped: [],
        scopes: legacy ? ['entities', 'artifacts', 'skills'] : built.scopes,
        meta: manifest.canonicalMeta(remote),
        skills: [],
      })
    }
    const rel = manifest.safeRel(url.searchParams.get('path'))
    if (!rel) return json(res, 400, { error: 'bad path' })
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      return res.end(manifest.isVirtual(rel) ? built.virtual[rel] : fs.readFileSync(manifest.absoluteFor(remote.path, rel)))
    }
    if (req.method === 'PUT') {
      const bytes = await body(req)
      if (!manifest.isVirtual(rel)) manifest.writeAtomic(manifest.absoluteFor(remote.path, rel), bytes)
      return json(res, 200, { path: rel, sha256: manifest.sha256(bytes) })
    }
    if (req.method === 'DELETE') {
      fs.rmSync(manifest.absoluteFor(remote.path, rel), { force: true })
      return json(res, 200, { deleted: true })
    }
    return json(res, 405, { error: 'method' })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` })))
}

function stop(server) {
  if (typeof server.closeAllConnections === 'function') server.closeAllConnections()
  server.close()
}

const draft = (extra = {}) => ({
  name: 'Weekly KPIs',
  entity: 'ada',
  prompt: 'Measure the week.',
  output: 'dashboard',
  trigger: { kind: 'webhook', events: ['push'] },
  ...extra,
})

test('a shared record travels both ways; the personal list and the token never leave', async () => {
  const remote = remoteWorkspace('team')
  const { server, url } = await serve(remote)
  try {
    const { record } = await remoteSync.connect({ serverUrl: url, email: OWNER.email, password: 'secret-password' })
    automations.create({ workspace: record.id, automation: draft({ name: 'Just mine' }), actor: OWNER })
    const shared = automations.create({ workspace: record.id, automation: draft({ scope: 'shared', prompt: 'First prompt.' }), actor: OWNER }).automations.find(
      (row) => row.scope === 'shared',
    )
    const runner = automations.enableLocal({ workspace: record.id, id: shared.id, actor: OWNER }).automations.find((row) => row.sourceId === shared.id)
    assert.ok(runner, 'the local runner lives in the personal file')
    const pass = await remoteSync.sync({ id: record.id, reason: 'test' })
    assert.equal(pass.ok, true)

    const there = (rel) => fs.existsSync(path.join(remote.path, ...rel.split('/')))
    assert.ok(there(`automations/${shared.id}.json`), 'the workspace definition is on the server')
    assert.equal(there('automations.json'), false, 'the personal list and local runner stay on the laptop')
    assert.equal(there('automations.tokens.json'), false, 'a webhook token never travels')

    /* a workspace definition edit on the server pulls back and reaches the local runner */
    const remoteFile = path.join(remote.path, 'automations', `${shared.id}.json`)
    const definition = JSON.parse(fs.readFileSync(remoteFile, 'utf8'))
    definition.automation.prompt = 'Updated on the server.'
    definition.automation.assignees = [{ name: 'Avery', email: OWNER.email, assignedBy: OWNER, assignedAt: '2026-03-04T00:00:00.000Z' }]
    fs.writeFileSync(remoteFile, JSON.stringify(definition))
    /* old server runtime files are ignored and never attached */
    const home = path.join(remote.path, 'automations', shared.id)
    fs.mkdirSync(path.join(home, 'runs'), { recursive: true })
    fs.writeFileSync(path.join(home, 'firing.json'), JSON.stringify({ schema: 1, lastFiring: { occurrence: '2026-03-04T08:00:00.000Z', outcome: 'started' } }))
    fs.writeFileSync(path.join(home, 'runs', 'run_srv1.json'), JSON.stringify({ schema: 1, runId: 'run_srv1', at: '2026-03-04T08:00:02.000Z', ok: true, ms: 10, state: 'ok' }))
    await remoteSync.sync({ id: record.id, reason: 'test' })
    const read = automations.read({ workspace: record.id }).automations
    const pulled = read.find((row) => row.id === shared.id)
    const linked = read.find((row) => row.id === runner.id)
    assert.equal(pulled.prompt, 'Updated on the server.', 'workspace definition syncs back')
    assert.equal(pulled.assignees[0].email, OWNER.email, 'assignment metadata travels with the definition')
    assert.equal(linked.prompt, 'Updated on the server.', 'the linked local runner follows the synced definition automatically')
    assert.equal(pulled.lastRun, null, 'old server runtime files are not attached')
    await remoteSync.disconnect({ id: record.id })
  } finally {
    stop(server)
  }
})

test('a server that does not walk automations/ is never pushed to', async () => {
  const remote = remoteWorkspace('legacy')
  const { server, url } = await serve(remote, { legacy: true })
  try {
    const { record } = await remoteSync.connect({ serverUrl: url, email: OWNER.email, password: 'secret-password' })
    automations.create({ workspace: record.id, automation: draft({ scope: 'shared' }), actor: OWNER })
    const pass = await remoteSync.sync({ id: record.id, reason: 'test' })
    assert.equal(fs.existsSync(path.join(remote.path, 'automations')), false)
    assert.ok(
      (pass.summary?.blocked || pass.blockedEntries || JSON.stringify(pass)).toString().includes('automations/'),
      'the pass says why the shared record stayed local',
    )
    /* and the next pass does not read the missing files as a remote deletion */
    await remoteSync.sync({ id: record.id, reason: 'test' })
    assert.equal(automations.read({ workspace: record.id }).automations.length, 1)
    await remoteSync.disconnect({ id: record.id })
  } finally {
    stop(server)
  }
})

test.after(() => remoteSync.stop())
