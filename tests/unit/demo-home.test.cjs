/* The demo must never resolve `~` to the real profile (ENTITY-110): on Windows
   os.homedir() reads USERPROFILE, so a scratch HOME alone still leaked the real
   ~/.ssh/config and folders into the demo. */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'scripts', 'demo-home.mjs')).href)

test('homeEnv points every home variable at one directory', async () => {
  const { homeEnv } = await load()
  const win = homeEnv('C:\\work\\entity\\.tmp\\demo\\home')
  if (process.platform === 'win32') {
    assert.equal(win.HOME, 'C:\\work\\entity\\.tmp\\demo\\home')
    assert.equal(win.USERPROFILE, win.HOME)
    assert.equal(win.HOMEDRIVE, 'C:')
    assert.equal(win.HOMEPATH, '\\work\\entity\\.tmp\\demo\\home')
  }
  const posix = homeEnv(path.resolve('scratch-home'))
  assert.equal(posix.USERPROFILE, posix.HOME)
})

test('os.homedir() in a child started with homeEnv is the scratch home', async () => {
  const { homeEnv } = await load()
  const dir = path.resolve(__dirname, '..', '..', '.tmp', 'demo-home-test')
  const out = spawnSync(process.execPath, ['-e', 'process.stdout.write(require("os").homedir())'], {
    env: { ...process.env, ...homeEnv(dir) },
    encoding: 'utf8',
  })
  assert.equal(path.resolve(out.stdout), dir)
})

test('the demo server is spawned with the scratch home, not HOME alone', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'demo.mjs'), 'utf8')
  assert.match(src, /\.\.\.homeEnv\(DEMO\.scratch\)/)
  assert.doesNotMatch(src, /^\s*HOME: DEMO\.scratch,/m)
})
