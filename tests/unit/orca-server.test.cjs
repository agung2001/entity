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

const { hostOf, openTunnel, createServerClient, jobView, waitingView } = require('../../electron/orca-server.cjs')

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
test('state reads the dialog a cluster is stopped on, and nothing else', async () => {
  const client = createServerClient({
    origin: 'http://board.test',
    fetch: async () => new Response(JSON.stringify({
      loop: { enabled: true },
      inProgress: [
        { job: 2, parent: 'DEMO-172', name: 'build', status: 'running', idle: true, worktree: { path: '/srv/w' },
          waitingInput: { terminal: 'term_29286b7a-1', kind: 'permission', title: 'Permission required', detail: 'Access external directory /tmp', options: ['Allow once', 'Allow always', 'Reject'] } },
        { job: 1, parent: 'DEMO-166', name: 'dev', status: 'running', waitingInput: null, waiting: 'not a dialog' },
      ],
      prs: [
        { repo: 'acme/storefront', number: 214, waitingInput: { terminal: 'term_29286b7a-2', kind: 'permission', title: 'Permission required', detail: 'Access external directory /tmp', patterns: ['/tmp/*'], options: ['Allow once', 'Allow always', 'Reject'] } },
        { repo: 'acme/storefront', number: 215, waitingInput: null },
      ],
    }), { status: 200 }),
  })
  const state = await client.state({ server: 'build-1' })
  assert.equal(state.loop.enabled, true)
  assert.deepEqual(state.running[0].waiting, { terminal: 'term_29286b7a-1', kind: 'permission', title: 'Permission required', detail: 'Access external directory /tmp', patterns: [], options: ['Allow once', 'Allow always', 'Reject'] })
  assert.equal(state.running[1].waiting, null)
  assert.deepEqual(state.prs, [{ repo: 'acme/storefront', number: 214, waiting: { terminal: 'term_29286b7a-2', kind: 'permission', title: 'Permission required', detail: 'Access external directory /tmp', patterns: ['/tmp/*'], options: ['Allow once', 'Allow always', 'Reject'] } }], 'a PR revise terminal waiting prompt is kept; a prompt-less PR is dropped')
})

test('an answer is one POST with the option, and the board’s refusals are sentences', async () => {
  const seen = []
  let status = 200
  const client = createServerClient({
    origin: 'http://board.test',
    fetch: async (url, init) => {
      seen.push({ url: String(url), method: init.method, headers: init.headers, body: init.body })
      return new Response(status === 200 ? '{"ok":true,"option":"Allow once","index":0}' : JSON.stringify({ error: status === 404 ? 'this terminal is not waiting for input on the board' : 'an answer is already being sent to this terminal' }), { status })
    },
  })
  assert.deepEqual(await client.answer({ server: 'build-1', terminal: 'term_29286b7a-1', option: 'Allow once', options: ['Allow once', 'Reject'] }), { ok: true, option: 'Allow once', terminal: 'term_29286b7a-1' })
  assert.equal(seen[0].url, 'http://board.test/api/terminals/term_29286b7a-1/answer')
  assert.equal(seen[0].method, 'POST')
  assert.equal(seen[0].headers['X-Orca-Board'], '1')
  assert.deepEqual(JSON.parse(seen[0].body), { option: 'Allow once' })

  status = 404
  await assert.rejects(client.answer({ server: 'build-1', terminal: 'term_29286b7a-1', option: 'Allow once' }), /not waiting for input any more/)
  status = 409
  await assert.rejects(client.answer({ server: 'build-1', terminal: 'term_29286b7a-1', option: 'Allow once' }), /already being sent/)
})

test('the terminal and the option are checked before anything is sent', async () => {
  let calls = 0
  const client = createServerClient({ origin: 'http://board.test', fetch: async () => (calls += 1, new Response('{}', { status: 200 })) })
  await assert.rejects(client.answer({ server: 'build-1', terminal: '../etc/passwd', option: 'Allow once' }), /not a board terminal handle/)
  await assert.rejects(client.answer({ server: 'build-1', terminal: 'term_1', option: 'rm -rf', options: ['Allow once'] }), /is not one of the options/)
  await assert.rejects(client.answer({ server: 'build-1', terminal: 'term_1', option: '' }), /is not one of the options/)
  assert.equal(calls, 0, 'a refused answer never reaches the board')
})

test('waitingView drops a prompt without a usable terminal', () => {
  assert.equal(waitingView(null), null)
  assert.equal(waitingView({ title: 'x', options: ['yes'] }), null)
  assert.equal(waitingView({ terminal: 'a/b', options: ['yes'] }), null)
  assert.deepEqual(waitingView({ terminal: 'term_1' }), { terminal: 'term_1', kind: 'input', title: 'Waiting for input', detail: '', patterns: [], options: [] })
})

