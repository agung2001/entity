/**
 * The GitHub login Entity works as (ENTITY-112).
 *
 * `gh` itself is never started here: a fake `exec` stands in for
 * `gh auth token --user <login>`, and the profile is a scratch `ENTITY_HOME`, so a
 * test never reads or writes the developer's real `~/.entity` or their keyring.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-gh-account-'))
process.env.ENTITY_HOME = home

const account = require('../../electron/connectors/github/account.cjs')
const { ghTransport } = require('../../electron/review-github.cjs')

const LOGINS = [
  { login: 'avery-bot', host: 'github.com', active: true, refused: false },
  { login: 'blake-ci', host: 'github.com', active: false, refused: false },
  { login: 'casey-old', host: 'github.com', active: false, refused: true },
]
const TOKEN = 'example-token-not-real'

function fakeExec(calls, answer = TOKEN) {
  return (bin, args, options) => {
    calls.push({ bin, args, options })
    if (answer instanceof Error) throw answer
    return Buffer.from(`${answer}\n`)
  }
}

test.after(() => fs.rmSync(home, { recursive: true, force: true }))

test('nothing named: the machine active login answers and no environment is added', () => {
  account.save({ login: '' })
  assert.equal(account.read(), '')
  const calls = []
  assert.deepEqual(account.env({ binary: () => 'gh', exec: fakeExec(calls) }), {})
  assert.equal(calls.length, 0, 'no gh spawn when no login is named')
})

test('save keeps a login gh holds, and refuses one it does not or whose token is refused', () => {
  assert.equal(account.save({ login: 'blake-ci', logins: LOGINS }), 'blake-ci')
  assert.equal(account.read(), 'blake-ci')
  const stored = JSON.parse(fs.readFileSync(path.join(home, account.FILE), 'utf8'))
  assert.deepEqual(stored, { schema: 1, login: 'blake-ci' }, 'the file holds the name only — never a token')
  assert.throws(() => account.save({ login: 'nobody-here', logins: LOGINS }), /gh holds no login called @nobody-here/)
  assert.throws(() => account.save({ login: 'casey-old', logins: LOGINS }), /token is refused/)
  assert.throws(() => account.save({ login: '--user', logins: LOGINS }), /not a login/)
  assert.equal(account.read(), 'blake-ci', 'a refusal changes nothing')
  account.save({ login: '' })
  assert.equal(account.read(), '')
})

test('env hands one spawn the named login token, and git the gh helper for github.com only', () => {
  account.forget()
  const calls = []
  const env = account.env({ login: 'blake-ci', binary: () => 'C:\\Program Files\\GitHub CLI\\gh.exe', exec: fakeExec(calls) })
  assert.deepEqual(calls[0].args, ['auth', 'token', '--hostname', 'github.com', '--user', 'blake-ci'])
  assert.equal(env.GH_TOKEN, TOKEN)
  assert.equal(env.GIT_CONFIG_COUNT, '2')
  assert.equal(env.GIT_CONFIG_KEY_0, 'credential.https://github.com.helper')
  assert.equal(env.GIT_CONFIG_VALUE_0, '', 'the person own helpers are reset for this child only')
  assert.equal(env.GIT_CONFIG_VALUE_1, '!"C:/Program Files/GitHub CLI/gh.exe" auth git-credential')
  assert.equal(env.GIT_TERMINAL_PROMPT, '0')
})

test('the key is held in memory for a few minutes, then asked for again', () => {
  account.forget()
  const calls = []
  let clock = 1_000
  const now = () => clock
  account.env({ login: 'blake-ci', binary: () => 'gh', exec: fakeExec(calls), now })
  account.env({ login: 'blake-ci', binary: () => 'gh', exec: fakeExec(calls), now })
  assert.equal(calls.length, 1)
  clock += account.HOLD_MS + 1
  account.env({ login: 'blake-ci', binary: () => 'gh', exec: fakeExec(calls), now })
  assert.equal(calls.length, 2)
})

test('a named login whose key gh cannot hand over is a refusal, never the machine login', () => {
  account.forget()
  const failure = Object.assign(new Error('exit 1'), { stderr: Buffer.from('no oauth token found for github.com account blake-ci\n') })
  assert.throws(
    () => account.env({ login: 'blake-ci', binary: () => 'gh', exec: fakeExec([], failure) }),
    (error) => error.code === 'github-account' && /@blake-ci/.test(error.message) && /no oauth token found/.test(error.message),
  )
  assert.throws(() => account.env({ login: 'blake-ci', binary: () => 'gh', exec: fakeExec([], '') }), /holds no token for @blake-ci/)
})

test('helperOf quotes a path and leaves a bare name bare', () => {
  assert.equal(account.helperOf('gh'), '!gh auth git-credential')
  assert.equal(account.helperOf('/opt/homebrew/bin/gh'), '!"/opt/homebrew/bin/gh" auth git-credential')
})

test('gh api carries the login env, and none when no login is named', async () => {
  const seen = []
  const exec = (bin, args, options, done) => {
    seen.push(options)
    setImmediate(() => done(null, '{"login":"blake-ci"}', ''))
    return { stdin: { end() {} } }
  }
  const named = ghTransport({ binary: () => 'gh', exec, accountEnv: () => ({ GH_TOKEN: TOKEN }) })
  assert.deepEqual(await named('GET', '/user'), { login: 'blake-ci' })
  assert.equal(seen[0].env.GH_TOKEN, TOKEN)
  assert.ok(seen[0].env.PATH || seen[0].env.Path, 'the rest of the environment is kept')

  const machine = ghTransport({ binary: () => 'gh', exec, accountEnv: () => ({}) })
  await machine('GET', '/user')
  assert.equal(seen[1].env, undefined, 'no env option: the inherited one, unchanged')
})

test('gh api refuses, without spawning, when the named login has no key', async () => {
  let spawned = 0
  const exec = () => {
    spawned += 1
    return {}
  }
  const api = ghTransport({
    binary: () => 'gh',
    exec,
    accountEnv: () => {
      throw Object.assign(new Error('Entity works as @blake-ci on GitHub, but gh could not hand over its token'), { code: 'github-account' })
    },
  })
  await assert.rejects(api('GET', '/user'), (error) => error.code === 'github' && /@blake-ci/.test(error.message))
  assert.equal(spawned, 0)
})
