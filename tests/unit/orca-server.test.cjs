/**
 * The server's orca-board through Entity's own ssh tunnel (ENTITY-111).
 *
 * `ssh` itself is never started here: a fake `spawn` stands in for it. One fake
 * opens a real loopback listener on the port the `-L` argument names — the shape
 * of a tunnel that came up — and one exits with ssh's own sentence on stderr.
 */
const net = require('node:net')
const { EventEmitter } = require('node:events')
const test = require('node:test')
const assert = require('node:assert/strict')

const { hostOf, openTunnel, createServerClient, jobView } = require('../../electron/orca-server.cjs')

/** A child process that is a listener on the forwarded port, until it is killed. */
function upTunnel(calls) {
  return (cmd, args) => {
    calls.push({ cmd, args })
    const child = new EventEmitter()
    child.stderr = new EventEmitter()
    const forward = args[args.indexOf('-L') + 1]
    const port = Number(forward.split(':')[1])
    const server = net.createServer((socket) => socket.destroy()).listen(port, '127.0.0.1')
    child.kill = () => {
      server.close()
      setImmediate(() => child.emit('exit', 0))
    }
    return child
  }
}

/** A child process that is ssh failing to connect. */
function downTunnel() {
  return () => {
    const child = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => {}
    setTimeout(() => {
      child.stderr.emit('data', Buffer.from('ssh: connect to host build-1 port 22: Connection timed out\r\n'))
      child.emit('exit', 255)
    }, 20)
    return child
  }
}

test('a host name never looks like an option', () => {
  assert.equal(hostOf('build-1'), 'build-1')
  assert.equal(hostOf(' build.example.test '), 'build.example.test')
  for (const bad of ['', '-oProxyCommand=x', 'a b', 'host;rm', 'x'.repeat(81)]) {
    assert.throws(() => hostOf(bad), /not an ssh host name/, bad)
  }
})

test('the tunnel forwards a free loopback port to the board, and closes', async () => {
  const calls = []
  const tunnel = await openTunnel('build-1', { spawn: upTunnel(calls) })
  assert.match(tunnel.base, /^http:\/\/127\.0\.0\.1:\d+$/)
  const { args } = calls[0]
  assert.equal(calls[0].cmd, 'ssh')
  assert.ok(args.includes('-N') && args.includes('ExitOnForwardFailure=yes') && args.includes('BatchMode=yes'))
  assert.match(args[args.indexOf('-L') + 1], /^127\.0\.0\.1:\d+:127\.0\.0\.1:17768$/)
  assert.equal(args.at(-1), 'build-1', 'the host is the last argument, after every option')
  tunnel.close()
})

test('ssh failing is one sentence with ssh’s own last line', async () => {
  await assert.rejects(openTunnel('build-1', { spawn: downTunnel(), timeoutMs: 3000 }), (error) => {
    assert.equal(error.code, 'orca-server')
    assert.match(error.message, /^build-1 could not be reached over ssh — ssh: connect to host build-1 port 22: Connection timed out\.$/)
    return true
  })
})

test('spawn, job and health go through one tunnel each, closed after', async () => {
  const opened = []
  const tunnel = async (host) => {
    const record = { host, closed: false }
    opened.push(record)
    return { base: 'http://127.0.0.1:40001', close: () => (record.closed = true) }
  }
  const seen = []
  const fetch = async (url, init) => {
    seen.push({ url: String(url), method: init.method, headers: init.headers })
    if (String(url).endsWith('/api/spawn') && init.method === 'POST') return new Response('{"error":"a job is running","id":7}', { status: 409 })
    if (String(url).endsWith('/api/spawn/7')) return new Response(JSON.stringify({ status: 'running', clusters: [{ name: 'cart', issues: 'ACME-2,ACME-3', status: 'running' }] }), { status: 200 })
    if (String(url).endsWith('/api/health')) return new Response('{"role":"server","host":"build-1","version":"0.0.1"}', { status: 200 })
    return new Response('nope', { status: 500 })
  }
  const client = createServerClient({ fetch, tunnel, origin: '' })
  assert.equal(await client.spawn({ server: 'build-1', parent: 'DEMO-1', repo: 'acme/storefront' }), '7', 'a running job for the parent is the same answer')
  const job = await client.job({ server: 'build-1', id: '7' })
  assert.deepEqual(job.clusters[0].issues, ['ACME-2', 'ACME-3'])
  assert.deepEqual(await client.health({ server: 'build-1' }), { role: 'server', host: 'build-1', version: '0.0.1' })
  assert.equal(opened.length, 3)
  assert.ok(opened.every((record) => record.closed && record.host === 'build-1'))
  assert.equal(seen[0].headers['X-Orca-Board'], '1', 'the board’s CSRF header on a POST')
  assert.equal(seen[1].headers['X-Orca-Board'], undefined, 'a GET carries no body headers')
  await assert.rejects(client.job({ server: 'build-1', id: '7; rm' }), /not a spawn job id/)
})

test('a refused spawn names the board’s answer', async () => {
  const client = createServerClient({
    fetch: async () => new Response('{"error":"repo acme/storefront is not added to Orca on this server"}', { status: 400 }),
    origin: 'http://board.test',
  })
  await assert.rejects(client.spawn({ server: 'build-1', parent: 'DEMO-1', repo: 'acme/storefront' }), /answered 400 — repo acme\/storefront is not added to Orca/)
})

test('jobView keeps what the panel draws and drops what is not an issue key', () => {
  const view = jobView({ status: 'running', clusters: [{ name: 'x', issues: '["ACME-1","nope"]', status: 'pr-opened', pr: '214' }, { issues: null }] })
  assert.deepEqual(view.clusters[0], { name: 'x', issues: ['ACME-1'], status: 'pr-opened', pr: 214, error: '' })
  assert.deepEqual(view.clusters[1].issues, [])
  assert.equal(view.clusters[1].pr, null)
})
