const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

/* The server resolves its config file at require time. */
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-mcp-server-'))
process.env.ENTITY_HOME = PROFILE

const workspaces = require('../../electron/workspace-store.cjs')
const entities = require('../../electron/entity-store.cjs')
const chats = require('../../electron/chat-store.cjs')
const server = require('../../electron/mcp-server.cjs')

function freePort() {
  return new Promise((resolve) => {
    const socket = net.createServer()
    socket.listen(0, '127.0.0.1', () => {
      const port = socket.address().port
      socket.close(() => resolve(port))
    })
  })
}

/** A listener that is not ours: the other Entity window, from this process's
    point of view. */
function holdPort() {
  return new Promise((resolve) => {
    const socket = net.createServer()
    socket.listen(0, '127.0.0.1', () => {
      resolve({
        port: socket.address().port,
        close: () => new Promise((done) => socket.close(() => done())),
      })
    })
  })
}

let seq = 0

/** A workspace with one entity and one team thread: what a team turn is handed. */
function teamSeeded(label) {
  const record = workspaces.create({ label: `${label}-${++seq}` })
  entities.scaffold({ workspace: record.id, name: 'chief-of-staff', harness: 'pi' })
  const open = workspaces.open(record.id)
  const thread = chats.create({ workspace: open.id, entity: 'chief-of-staff', harness: 'pi' })
  return { record: open, threadId: thread.id }
}

async function toolNames(url) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      authorization: `Bearer ${server.status().token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  const payload = await response.json()
  return { status: response.status, names: (payload.result?.tools || []).map((one) => one.name) }
}

test('the MCP server authenticates and serves workspace tools', async (t) => {
  const workspace = workspaces.create({ label: 'mcp-server' })
  const port = await freePort()
  const started = await server.save({ enabled: true, port, allowWrite: false })
  t.after(() => server.stop())

  assert.equal(started.running, true)
  assert.equal(started.port, port)
  /* 0600 is a POSIX permission bit; Windows has no equivalent. */
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(server.CONFIG_FILE).mode & 0o777, 0o600)
  }

  const headers = {
    authorization: `Bearer ${started.token}`,
    'content-type': 'application/json',
    accept: 'application/json',
  }
  const call = async (method, params = {}) => {
    const response = await fetch(started.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
    return { status: response.status, body: await response.json() }
  }

  const blocked = await fetch(started.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  assert.equal(blocked.status, 401)

  const init = await call('initialize', {})
  assert.equal(init.body.result.serverInfo.name, 'entity')

  const listed = await call('tools/list')
  const names = listed.body.result.tools.map((tool) => tool.name)
  assert.ok(names.includes('list_workspaces'))
  assert.ok(names.includes('list_chats'))
  assert.ok(names.includes('create_entity'))
  assert.ok(names.includes('update_entity'))

  const spaces = await call('tools/call', { name: 'list_workspaces', arguments: {} })
  assert.equal(spaces.body.result.isError, false)
  assert.equal(JSON.parse(spaces.body.result.content[0].text)[0].id, workspace.id)

  const denied = await call('tools/call', {
    name: 'create_entity',
    arguments: { workspace: workspace.id, name: 'from-mcp', description: 'Reads the repo.' },
  })
  assert.equal(denied.body.result.isError, true)

  await server.save({ allowWrite: true })
  const created = await call('tools/call', {
    name: 'create_entity',
    arguments: {
      workspace: workspace.id,
      name: 'from-mcp',
      description: 'Reads the repo.',
      instructions: '# from-mcp\n\nReads the repo.',
    },
  })
  assert.equal(created.body.result.isError, false)
  assert.equal(JSON.parse(created.body.result.content[0].text).name, 'from-mcp')
  assert.equal(fs.existsSync(path.join(workspace.path, 'entities', 'from-mcp.md')), true)

  /* A workspace skill exists, so the starter list has something real to name. */
  const skill = path.join(workspace.path, 'skills', 'design-maka')
  fs.mkdirSync(skill, { recursive: true })
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: design-maka\n---\n\n# design-maka\n')
  const entityFile = path.join(workspace.path, 'entities', 'from-mcp.md')

  const updated = await call('tools/call', {
    name: 'update_entity',
    arguments: { workspace: workspace.id, name: 'from-mcp', startsFrom: ['design-maka'] },
  })
  assert.equal(updated.body.result.isError, false, updated.body.result.content[0].text)
  const payload = JSON.parse(updated.body.result.content[0].text)
  assert.deepEqual(payload.changed, ['starts-from'])
  assert.deepEqual(payload.startsFrom, ['design-maka'])
  /* the body was not a casualty of a config write */
  assert.match(payload.summary, /Reads the repo/)
  assert.match(fs.readFileSync(entityFile, 'utf8'), /^starts-from: design-maka$/m)

  const unknown = await call('tools/call', {
    name: 'update_entity',
    arguments: { workspace: workspace.id, name: 'from-mcp', startsFrom: ['not-a-skill'] },
  })
  assert.equal(unknown.body.result.isError, true)
  assert.match(unknown.body.result.content[0].text, /not-a-skill/)
  assert.match(fs.readFileSync(entityFile, 'utf8'), /^starts-from: design-maka$/m, 'a refused name changed nothing')

  /* `get_entity` states the starter list as a field, not as raw frontmatter —
     an agent asking "what does designer start from?" must not have to parse it. */
  const read = await call('tools/call', {
    name: 'get_entity',
    arguments: { workspace: workspace.id, name: 'from-mcp' },
  })
  assert.deepEqual(JSON.parse(read.body.result.content[0].text).startsFrom, ['design-maka'])

  /* the old argument name still means the same list */
  const alias = await call('tools/call', {
    name: 'update_entity',
    arguments: { workspace: workspace.id, name: 'from-mcp', prefer: ['design-maka'] },
  })
  assert.equal(alias.body.result.isError, false, alias.body.result.content[0].text)
  assert.deepEqual(JSON.parse(alias.body.result.content[0].text).startsFrom, ['design-maka'])
})

/* Paid for once: `npm run dev` and the packaged app share ~/.entity, so they
   share `config.port`. A team turn in the second window died with "Port 4781 is
   already in use" because a sibling window owned the number. They answer two
   different questions and get two different listeners. */
test('a team turn binds its own port, and two members starting together share it', async (t) => {
  await server.save({ enabled: false })
  t.after(() => server.stop())
  const { record, threadId } = teamSeeded('team-port')

  const [first, second] = await Promise.all([
    server.teamEntry({ record, threadId }),
    server.teamEntry({ record, threadId }),
  ])

  const port = Number(new URL(first.url).port)
  assert.equal(Number(new URL(second.url).port), port, 'one listener per process, however at once they start')
  assert.equal(port, server.status().teamPort)
  assert.notEqual(port, server.status().port, 'never the account port another window may own')

  const listed = await toolNames(first.url)
  assert.equal(listed.status, 200)
  assert.ok(listed.names.includes('send_message'))
})

test('an account port another window holds costs the team turn nothing', async (t) => {
  const { record, threadId } = teamSeeded('team-busy-port')
  const other = await holdPort()
  t.after(() => server.stop())
  t.after(() => other.close())

  const saved = await server.save({ enabled: true, port: other.port })
  assert.equal(saved.running, false)
  assert.match(saved.error, /usually another Entity window/, 'the holder is named, not merely detected')
  assert.match(saved.error, /already in use/)

  const entry = await server.teamEntry({ record, threadId })
  const port = Number(new URL(entry.url).port)
  assert.notEqual(port, other.port)
  assert.equal((await toolNames(entry.url)).status, 200)
})

test('the MCP switch turns the account endpoint off, not a team mid-task', async (t) => {
  const { record, threadId } = teamSeeded('team-switch')
  await server.save({ enabled: false })
  t.after(() => server.stop())

  const entry = await server.teamEntry({ record, threadId })
  const port = Number(new URL(entry.url).port)

  const off = await server.save({ enabled: false })
  assert.equal(off.running, false)
  assert.equal(off.teamPort, port, 'a harness already calling this port keeps it')
  assert.equal((await toolNames(entry.url)).status, 200)
})
