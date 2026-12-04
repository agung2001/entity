/**
 * The one place that spawns an installer.
 *
 * The wizard's step 2 installs Node.js, Git and an agent for the person instead
 * of printing `npm i -g` and wishing them luck. That means a child process, a
 * log a non-technical person can watch, and a Cancel that actually stops it —
 * which belongs in the main process, not the renderer.
 *
 * The renderer may only name a target: `'node'`, `'git'` or a harness id from
 * `META`. Every command, URL and package name comes out of that table, so no
 * string a window sent is ever split into a command. `spawn` is argv-only and
 * never through a shell.
 *
 * Progress reaches the window as run events, on the same stream the rest of the
 * app uses:
 *
 *   { kind: 'harness.install', id, target, phase, line, percent, elapsedMs }
 *
 * `percent` is a number only when the tool printed one (curl's meter, winget's
 * bar); it is `null` otherwise, and the pane draws an indeterminate bar rather
 * than inventing 62%. `state()` answers a view that re-mounted mid-install.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { planSpawn } = require('./exec-plan.cjs')
const harnesses = require('./harness-store.cjs')
const { tilde } = require('./frontmatter.cjs')

const HOME = os.homedir()
const DOWNLOADS = path.join(HOME, 'Downloads')
/* A log pane shows four lines; the whole log is kept for `See the full log` and
   for a bug report. ponytail: 200 lines is the ceiling — an installer that
   prints more than that is a hang, and the pane's answer to that is Cancel. */
const MAX_LINES = 200
const KILL_GRACE_MS = 3000
const TAIL = 2000

const MESSAGES = {
  password: 'the installer needs an administrator password, which entity cannot type',
  network: 'download failed — check your connection',
  permission: 'the installer was refused permission to write',
  unknown: 'the installer stopped before it finished',
}

let live = null
let seq = 0
/* The last installer this process downloaded and did not delete. The failure
   screen offers to open it, and only this exact path may ever be opened — the
   renderer cannot hand this module a path of its own. */
let lastFile = ''

/** A refusal is data, not an exception: every screen that offers an install has
    an answer for one, and none of them needs a stack trace. */
function refuse(reason, message, extra = {}) {
  return { refused: reason, message, ...extra }
}

function curlStep(url, file) {
  return {
    phase: 'downloading',
    file: 'curl',
    args: ['-fL', '-o', file, url],
    parse: 'curl',
    note: `downloading ${path.basename(file)}`,
    /* A partial file is garbage and gets removed. A finished one is the fix the
       failure screen offers ("it is already downloaded"), so it stays. */
    partial: file,
  }
}

/** The steps for one META route, or a refusal when this machine cannot take it. */
function stepsFor(label, spec, platform, pkg) {
  const kind = String(spec?.kind || 'manual')

  if (kind === 'npm') {
    const npm = harnesses.which('npm')
    if (!pkg) return refuse('manual', `${label} is not installable from npm.`, { url: spec?.url || '' })
    if (!npm) {
      return refuse('manual', `${label} installs with npm, and Node.js is not here yet.`, {
        target: 'node',
      })
    }
    return [{ phase: 'installing', file: npm, args: ['i', '-g', pkg], note: `npm i -g ${pkg}` }]
  }

  if (kind === 'brew') {
    const brew = harnesses.which('brew')
    if (!brew) {
      return refuse('manual', `Homebrew is not on this machine, so ${label} needs its own installer.`, {
        command: String(spec?.command || ''),
      })
    }
    const formula = String(spec?.formula || pkg)
    return [{ phase: 'installing', file: brew, args: ['install', formula], note: `brew install ${formula}` }]
  }

  if (kind === 'winget') {
    return [
      {
        phase: 'installing',
        file: 'winget',
        args: [
          'install',
          '--silent',
          '--accept-package-agreements',
          '--accept-source-agreements',
          String(spec?.id || pkg),
        ],
        parse: 'winget',
        elevated: true,
        note: `winget install ${spec?.id || pkg}`,
      },
    ]
  }

  if (kind === 'pkg') {
    const file = path.join(DOWNLOADS, path.basename(String(spec?.url || 'installer.pkg')))
    return [
      curlStep(String(spec?.url || ''), file),
      {
        phase: 'installing',
        file: 'open',
        args: [file],
        elevated: true,
        handoff: 'the installer is open — finish it there, then check again',
        note: 'opening the installer — your Mac may ask for your password',
      },
    ]
  }

  if (kind === 'deb' || kind === 'rpm') {
    const installer = kind === 'deb' ? 'dpkg' : 'rpm'
    if (spec?.url) {
      const file = path.join(DOWNLOADS, path.basename(String(spec.url)))
      return [
        curlStep(String(spec.url), file),
        {
          phase: 'installing',
          file: 'pkexec',
          args: [installer, '-i', file],
          elevated: true,
          note: `${installer} -i ${path.basename(file)} — this asks for your password`,
        },
      ]
    }
    /* A package manager with nothing to download (Git on Linux): the command is
       this table's own string, never the window's. */
    const argv = String(spec?.command || '')
      .split(/\s+/)
      .filter(Boolean)
    if (!argv.length) return refuse('manual', `${label} needs its installer run by hand.`)
    return [
      {
        phase: 'installing',
        file: 'pkexec',
        args: argv,
        elevated: true,
        note: `pkexec ${argv.join(' ')} — this asks for your password`,
      },
    ]
  }

  return refuse('manual', `${label} installs from its maker's own page.`, {
    url: String(spec?.url || ''),
    command: String(spec?.command || ''),
  })
}

function plan(target) {
  const machine = harnesses.probe()
  if (target === 'node' || target === 'git') {
    const row = machine.requirements.find((req) => req.id === target)
    if (!row) return refuse('unknown', `There is no ${target} requirement.`)
    const steps = stepsFor(row.label, row.install, machine.platform, '')
    return steps.refused ? steps : { label: row.label, steps }
  }
  const meta = harnesses.META.find((entry) => entry.id === target)
  if (!meta) return refuse('unknown', `Unknown install target: ${target}.`)
  const spec = meta.install?.[machine.platform] || { kind: 'manual', url: meta.docs }
  const steps = stepsFor(meta.label, spec, machine.platform, meta.pkg)
  return steps.refused ? steps : { label: meta.label, steps }
}

function publish(job, phase, extra = {}) {
  const frame = {
    kind: 'harness.install',
    id: job.id,
    target: job.target,
    phase,
    line: extra.line || '',
    percent: extra.percent === undefined ? job.percent : extra.percent,
    elapsedMs: Date.now() - job.startedAt,
  }
  if (extra.cause) frame.cause = extra.cause
  if (extra.message) frame.message = extra.message
  /* the tilde form, because that is the string the person reads and copies */
  if (extra.file) frame.file = tilde(extra.file)
  try {
    job.emit(frame)
  } catch {
    /* a window that closed mid-install is not a failed install */
  }
}

function push(job, text) {
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\r/g, '').trimEnd()
    if (!line.trim()) continue
    job.lines.push(line)
    if (job.lines.length > MAX_LINES) job.lines.splice(0, job.lines.length - MAX_LINES)
    publish(job, job.phase, { line })
  }
}

function feed(job, step, chunk) {
  const text = String(chunk)
  job.tail = `${job.tail}${text}`.slice(-TAIL)
  if (step.parse === 'curl') {
    /* curl's default meter is `62 24.5M  62 15.2M  0 0 …`: the first column is
       the percentage of total. The meter is not a log line, so it is consumed
       here and only the real output reaches the pane. */
    for (const raw of text.split(/[\r\n]+/)) {
      const line = raw.trim()
      if (!line) continue
      const meter = line.match(/^(\d{1,3})\s+\S+\s+\d{1,3}\s/)
      const percent = meter ? Number(meter[1]) : NaN
      if (Number.isFinite(percent) && percent >= 0 && percent <= 100) {
        job.percent = percent
        publish(job, job.phase)
        continue
      }
      if (/^%\s*Total/.test(line) || /^Dload\s+Upload/.test(line)) continue
      push(job, line)
    }
    return
  }
  if (step.parse === 'winget') {
    const hit = text.match(/(\d{1,3})\s*%/)
    const percent = hit ? Number(hit[1]) : NaN
    if (Number.isFinite(percent) && percent >= 0 && percent <= 100) {
      job.percent = percent
      publish(job, job.phase)
    }
  }
  push(job, text)
}

function classify(job, step) {
  const tail = String(job.tail || '')
  if (/EACCES|EPERM/.test(tail)) return 'permission'
  if (step.parse === 'curl') return 'network'
  return step.elevated ? 'password' : 'unknown'
}

function cleanup(job) {
  for (const step of job.steps) {
    if (!step.partial || step.partial === job.downloaded) continue
    try {
      fs.rmSync(step.partial, { force: true })
    } catch {
      /* nothing to remove */
    }
  }
}

function settle(job, phase, extra = {}) {
  if (job.killer) clearTimeout(job.killer)
  job.killer = null
  job.child = null
  job.phase = phase
  cleanup(job)
  if (job.downloaded) lastFile = job.downloaded
  live = null
  publish(job, phase, { ...extra, file: job.downloaded })
}

function fail(job, step, cause, detail) {
  if (detail) push(job, detail)
  if (cause === 'network') push(job, MESSAGES.network)
  settle(job, 'failed', { cause, message: MESSAGES[cause] })
}

function advance(job) {
  const step = job.steps[job.index]
  if (!step) {
    live = null
    job.phase = 'done'
    publish(job, 'done', {
      percent: job.percent === null ? null : 100,
      message: job.steps[job.steps.length - 1]?.handoff || '',
    })
    return
  }
  job.phase = step.phase
  if (step.note) push(job, step.note)
  publish(job, step.phase)
  if (step.parse === 'curl') {
    try {
      fs.mkdirSync(DOWNLOADS, { recursive: true })
    } catch {
      return fail(job, step, 'permission', `cannot write to ${DOWNLOADS}`)
    }
  }

  let child
  try {
    /* On Windows `npm` is `npm.CMD`, which `spawn` cannot execute; `planSpawn`
       names the real program the shim runs. `spawn` is still called here, so
       `signal()` keeps killing the object it already holds. */
    const plan = planSpawn(step.file, step.args, { env: process.env })
    child = spawn(plan.command, plan.args, {
      cwd: HOME,
      env: process.env,
      shell: false,
      /* its own process group, so Cancel stops what the installer started too */
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...plan.options,
    })
  } catch (error) {
    return fail(job, step, 'unknown', String(error?.message || error))
  }

  job.child = child
  child.stdout?.on('data', (chunk) => feed(job, step, chunk))
  child.stderr?.on('data', (chunk) => feed(job, step, chunk))
  child.on('error', (error) => fail(job, step, 'unknown', String(error?.message || error)))
  child.on('close', (code, signal) => {
    job.child = null
    if (job.cancelled) return settle(job, 'cancelled', { message: 'cancelled — nothing was changed' })
    if (code === 0) {
      if (step.partial) job.downloaded = step.partial
      job.index += 1
      return advance(job)
    }
    return fail(job, step, classify(job, step), `exit ${code}${signal ? ` (${signal})` : ''}`)
  })
}

function signal(child, name) {
  try {
    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, name)
    else child.kill(name)
  } catch {
    try {
      child.kill(name)
    } catch {
      /* already gone */
    }
  }
}

/** Start one install. Returns immediately; the work continues on the child. */
function run({ target } = {}, { emit = () => {} } = {}) {
  if (live) {
    return refuse('conflict', `${live.label} is still installing. Wait for it, or cancel it.`, {
      id: live.id,
      target: live.target,
    })
  }
  const wanted = String(target || '')
  const planned = plan(wanted)
  if (planned.refused) return planned
  if (!planned.steps.length) return refuse('manual', `${planned.label} has no install route here.`)

  seq += 1
  const job = {
    id: `install-${seq}`,
    target: wanted,
    label: planned.label,
    steps: planned.steps,
    index: 0,
    phase: 'preparing',
    percent: null,
    lines: [],
    tail: '',
    startedAt: Date.now(),
    child: null,
    killer: null,
    cancelled: false,
    downloaded: '',
    emit,
  }
  live = job
  publish(job, 'preparing', { line: `${planned.label} — preparing` })
  advance(job)
  return { id: job.id, target: job.target }
}

/** The installer this process downloaded last, if it is still there — the one
    file the failure screen is allowed to reopen. */
function downloaded() {
  if (!lastFile) return ''
  try {
    return fs.statSync(lastFile).isFile() ? lastFile : ''
  } catch {
    return ''
  }
}

/** What a view that re-mounted mid-install needs to catch up. */
function state() {
  if (!live) return { running: false, id: '', target: '', percent: null, lines: [] }
  return {
    running: true,
    id: live.id,
    target: live.target,
    percent: live.percent,
    lines: live.lines.slice(-MAX_LINES),
  }
}

/** Stop the child and its group: SIGTERM, then SIGKILL after a grace period. */
function cancel(id) {
  const job = live
  if (!job) return { cancelled: false }
  if (id && String(id) !== job.id) return { cancelled: false }
  job.cancelled = true
  const child = job.child
  if (!child) {
    settle(job, 'cancelled', { message: 'cancelled — nothing was changed' })
    return { cancelled: true, id: job.id }
  }
  signal(child, 'SIGTERM')
  job.killer = setTimeout(() => signal(child, 'SIGKILL'), KILL_GRACE_MS)
  if (job.killer.unref) job.killer.unref()
  return { cancelled: true, id: job.id }
}

module.exports = { run, state, cancel, downloaded }
