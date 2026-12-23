/**
 * SSH transport shared by the remote automation runtime.
 *
 * Every call is non-interactive (`BatchMode=yes`), never puts a secret in argv,
 * and writes POSIX paths under the target user's `$HOME/.entity`.
 */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const quote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`
const homes = new Map()

function assertAlias(alias) {
  const value = String(alias || '').trim()
  if (!value || value.startsWith('-') || !/^[A-Za-z0-9_.:@-]+$/.test(value)) {
    throw new Error('That is not a valid ssh host alias.')
  }
  return value
}

function sshArgs(alias) {
  return [
    '-o',
    'BatchMode=yes',
    '-o',
    'ConnectTimeout=10',
    '-o',
    'StrictHostKeyChecking=accept-new',
    '-o',
    'LogLevel=ERROR',
    '-T',
    assertAlias(alias),
  ]
}

function lastLine(value) {
  const lines = String(value || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  return lines[lines.length - 1] || ''
}

function run(bin, args, { input = null, timeout = 120_000, maxBuffer = 16 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let bytes = 0
    let settled = false
    const finish = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve({ stdout, stderr })
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
      finish(new Error(`${bin} timed out after ${Math.round(timeout / 1000)}s`))
    }, timeout)
    timer.unref?.()
    child.on('error', (error) => finish(error))
    child.stdout.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes > maxBuffer) {
        try {
          child.kill()
        } catch {
          /* already gone */
        }
        finish(new Error(`${bin} output exceeded ${maxBuffer} bytes`))
        return
      }
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 32_000) stderr += chunk.toString('utf8')
    })
    child.on('close', (code, signal) => {
      if (code === 0) return finish(null)
      const detail = lastLine(stderr) || lastLine(stdout)
      finish(new Error(detail || `${bin} exited with code ${code ?? '?'}${signal ? ` (${signal})` : ''}`))
    })
    if (input !== null && input !== undefined) child.stdin.end(input)
    else child.stdin.end()
  })
}

function remotePath(home, ...parts) {
  return [home, ...parts].join('/').replace(/\/+/g, '/')
}

async function sshText(alias, command, opts = {}) {
  const result = await run('ssh', [...sshArgs(alias), command], opts)
  return result.stdout
}

async function sshInput(alias, command, input, opts = {}) {
  const result = await run('ssh', [...sshArgs(alias), command], { ...opts, input })
  return result.stdout
}

async function remoteHome(alias) {
  const key = assertAlias(alias)
  if (homes.has(key)) return homes.get(key)
  const home = (await sshText(key, 'printf %s "$HOME"', { timeout: 30_000 })).trim()
  if (!home) throw new Error(`${key} did not report a home directory.`)
  homes.set(key, home)
  return home
}

async function makeDirs(alias, dirs) {
  const clean = dirs.filter(Boolean).map(quote)
  if (!clean.length) return
  await sshText(alias, `mkdir -p ${clean.join(' ')}`, { timeout: 30_000 })
}

async function writeFile(alias, target, content, mode = 0o600) {
  const value = String(target || '')
  if (!value.startsWith('/') || /[\r\n\0]/.test(value)) throw new Error('A target path must be absolute.')
  const dir = path.posix.dirname(value)
  const staged = `${value}.${process.pid}.${Date.now()}.tmp`
  const octal = (Number(mode) & 0o777).toString(8).padStart(3, '0')
  const command = [
    `mkdir -p ${quote(dir)}`,
    `umask 077`,
    `cat > ${quote(staged)}`,
    `chmod ${octal} ${quote(staged)}`,
    `mv ${quote(staged)} ${quote(value)}`,
  ].join(' && ')
  await sshInput(alias, command, content, { timeout: 60_000 })
}

async function readFile(alias, target) {
  const value = String(target || '')
  if (!value.startsWith('/') || /[\r\n\0]/.test(value)) throw new Error('A target path must be absolute.')
  const out = await sshText(alias, `if [ -f ${quote(value)} ]; then cat ${quote(value)}; fi`, { timeout: 30_000 })
  return out === '' ? null : out
}

async function uploadTree(alias, localDir, remoteDir) {
  const walk = (dir, rel = '') => {
    const files = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const next = rel ? `${rel}/${entry.name}` : entry.name
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) files.push(...walk(full, next))
      else if (entry.isFile()) files.push({ rel: next, full })
    }
    return files
  }
  const files = walk(localDir)
  await makeDirs(alias, files.map((file) => `${remoteDir}/${path.posix.dirname(file.rel)}`))
  for (const file of files) {
    await writeFile(alias, `${remoteDir}/${file.rel}`, fs.readFileSync(file.full), 0o600)
  }
}

async function scpDownload(alias, remoteTarget, localPath, opts = {}) {
  const key = assertAlias(alias)
  await run(
    'scp',
    ['-q', '-r', '-p', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=accept-new', `${key}:${remoteTarget}`, localPath],
    { timeout: 180_000, ...opts },
  )
}

module.exports = {
  assertAlias,
  quote,
  remotePath,
  remoteHome,
  sshText,
  sshInput,
  makeDirs,
  writeFile,
  readFile,
  uploadTree,
  scpDownload,
}
