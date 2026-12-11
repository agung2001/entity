/**
 * The first page a configured server must answer with.
 *
 * The renderer picks between the sign-in door and the first-run wizard from
 * "is there a workspace on disk" — true on a desktop profile, false on a shared
 * server that has accounts but no workspace yet. That question cannot be asked
 * of `workspace.list` before a session exists: the server answers 401 for every
 * call behind the wall, so an empty list there would read as a first run and the
 * wizard would try to register a second account, which the server refuses with
 * "This server already has accounts."
 *
 * So the guard needs one call the server answers *before* authentication, and
 * this test pins the facts it rests on. The real server process is started here
 * rather than a stub, because the fact is about this process's routing.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const EMAIL = 'admin@example.test'
const PASSWORD = 'a long server password'

/** A port that was free a moment ago. The child binds it, not this process. */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

function post(port, fn, args, cookie = '') {
  const body = JSON.stringify({ fn, args: args || {} })
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: '/__entity/call',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          ...(cookie ? { cookie } : {}),
        },
        timeout: 5000,
      },
      (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          let payload = {}
          try {
            payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          } catch {
            /* an empty body stays empty */
          }
          resolve({ status: res.statusCode, payload, cookie: res.headers['set-cookie'] })
        })
      },
    )
    req.once('timeout', () => reject(new Error(`${fn} did not answer`)))
    req.once('error', reject)
    req.end(body)
  })
}

/** The real server on a temp profile, with its first administrator from env. */
async function boot() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-server-signin-'))
  const port = await freePort()
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.cjs')], {
    cwd: ROOT,
    env: {
      ...process.env,
      ENTITY_HOME: home,
      ENTITY_HOST: '127.0.0.1',
      ENTITY_PORT: String(port),
      ENTITY_ADMIN_EMAIL: EMAIL,
      ENTITY_ADMIN_PASSWORD: PASSWORD,
      ENTITY_ALLOWED_ORIGINS: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  child.stdout.on('data', (chunk) => {
    log += String(chunk)
  })
  child.stderr.on('data', (chunk) => {
    log += String(chunk)
  })
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the server never listened:\n${log}`)), 15000)
    const poll = setInterval(() => {
      if (!log.includes('listening on')) return
      clearInterval(poll)
      clearTimeout(timer)
      resolve()
    }, 25)
    child.once('exit', (code) => {
      clearInterval(poll)
      clearTimeout(timer)
      reject(new Error(`the server exited (${code}):\n${log}`))
    })
  })
  return {
    port,
    home,
    close: () =>
      new Promise((resolve) => {
        child.once('exit', () => resolve())
        child.kill('SIGTERM')
        setTimeout(() => child.kill('SIGKILL'), 5000).unref()
      }),
    cleanup: () => fs.rmSync(home, { recursive: true, force: true }),
  }
}

test('a configured server tells the guard to sign in, before any session exists', async () => {
  const server = await boot()
  try {
    /* The one answer a browser with no cookie may read: the mode and how many
       accounts already exist. The guard turns `accounts > 0` into /login. */
    const mode = await post(server.port, 'server.mode')
    assert.equal(mode.status, 200)
    assert.deepEqual(mode.payload.data, { server: true, accounts: 1 })

    const status = await post(server.port, 'auth.status')
    assert.equal(status.payload.data.exists, true, 'the store has someone in it')
    assert.equal(status.payload.data.user, null, 'and this browser has no session')

    /* Everything behind the wall refuses, which is why an empty workspace list
       here cannot be read as "nothing has been set up yet". */
    const list = await post(server.port, 'workspace.list')
    assert.equal(list.status, 401)
    assert.match(list.payload.error, /Sign in to this server first/)

    /* The wizard's silent registration is exactly what produced the reported
       sentence, so the refusal is the behaviour a returning visitor must never
       be able to reach. */
    const register = await post(server.port, 'auth.register', {
      email: 'admin@studio-mac',
      name: 'owner',
      password: '123456',
      role: 'owner',
    })
    assert.equal(register.payload.ok, false)
    assert.match(register.payload.error, /already has accounts/)

    /* Signing in is the door the guard now opens, and it makes the same call
       above answer. */
    const signIn = await post(server.port, 'auth.verify', { ident: EMAIL, password: PASSWORD })
    assert.equal(signIn.payload.data.ok, true)
    const cookie = String(signIn.cookie?.[0] || '').split(';')[0]
    assert.match(cookie, /^entity_session=/)
    const after = await post(server.port, 'workspace.list', {}, cookie)
    assert.equal(after.status, 200)
  } finally {
    await server.close()
    server.cleanup()
  }
})
