/**
 * The GitHub login Entity works as — `~/.entity/gh-account.json` (ENTITY-112).
 *
 * `gh` can hold several logins and sends the *active* one's key. Switching it
 * (`gh auth switch`) moves every terminal on the machine, which is the wrong lever
 * when only Entity's own work needs another account: the review loop, the clone a
 * review tests, a run's `gh pr list`. So Entity names its login here and the
 * machine's active login stays as it is.
 *
 *   { "schema": 1, "login": "avery-bot" }      empty or missing = the machine's active login
 *
 * **The token is never stored.** Each time Entity spawns `gh` or `git` for its work,
 * `env()` asks `gh auth token --user <login>` for that login's key and hands it to
 * that one process as `GH_TOKEN`; git reaches the same key through
 * `gh auth git-credential`, set for github.com with `GIT_CONFIG_COUNT` so the
 * person's own credential helpers are untouched outside the child. The answer is
 * held in this process's memory for a few minutes, never written to a file, a log or
 * a reply to the renderer.
 *
 * Machine-wide and never synced, like `gh.json`: which logins `gh` holds is a fact
 * about this computer.
 */
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { root } = require('../_binary.cjs')
const { tilde } = require('../../frontmatter.cjs')

const FILE = 'gh-account.json'
const SCHEMA = 1
const HOST = 'github.com'
const LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/
const TOKEN_TIMEOUT_MS = 8_000
/* Long enough that a review tick's dozen `gh api` calls cost one lookup, short
   enough that `gh auth refresh` or a sign-out lands within minutes. */
const HOLD_MS = 5 * 60_000

const file = () => path.join(root(), FILE)

function coded(message) {
  const error = new Error(message)
  error.code = 'github-account'
  return error
}

/** The login Entity works as, or `''` for the machine's active login. A bad file reads as `''`. */
function read() {
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf8'))
    const login = typeof raw?.login === 'string' ? raw.login.trim() : ''
    return LOGIN_RE.test(login) ? login : ''
  } catch {
    return ''
  }
}

function write(login) {
  const at = file()
  const tmp = `${at}.${process.pid}.tmp`
  try {
    fs.mkdirSync(path.dirname(at), { recursive: true })
    fs.writeFileSync(tmp, `${JSON.stringify({ schema: SCHEMA, login }, null, 2)}\n`, 'utf8')
    fs.renameSync(tmp, at)
  } catch (error) {
    try {
      fs.unlinkSync(tmp)
    } catch {
      /* nothing was staged */
    }
    throw coded(`${tilde(at)} is not writable (${String(error?.message || error)}). Nothing changed.`)
  }
}

const held = new Map()

/** Drop every held key — the login changed, or a test wants a clean slate. */
function forget() {
  held.clear()
}

/**
 * Name the login, or clear it with `''`. `logins` is what `gh auth status` just
 * reported: a login gh does not hold, or holds with a refused token, is refused
 * here rather than stored and left to fail at the first review.
 */
function save({ login, logins = [] } = {}) {
  const wanted = String(login || '').trim()
  if (!wanted) {
    write('')
    forget()
    return ''
  }
  if (!LOGIN_RE.test(wanted)) throw coded('That is not a login gh could hold.')
  const entry = logins.find((row) => row.login === wanted && (row.host || HOST) === HOST)
  if (!entry) throw coded(`gh holds no login called @${wanted} on ${HOST}. Sign it in with gh auth login, then pick it.`)
  if (entry.refused) throw coded(`@${wanted}'s token is refused, so Entity cannot work as it. Run gh auth login again.`)
  write(wanted)
  forget()
  return wanted
}

/** `gh auth token --user <login>` — the key, from gh's own store, for one spawn. */
function tokenOf(login, { binary, exec = execFileSync, now = Date.now } = {}) {
  const hit = held.get(login)
  if (hit && now() - hit.at < HOLD_MS) return hit.token
  let out = ''
  try {
    out = String(
      exec(binary(), ['auth', 'token', '--hostname', HOST, '--user', login], {
        timeout: TOKEN_TIMEOUT_MS,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      }) || '',
    ).trim()
  } catch (error) {
    const said = String(error?.stderr || '').trim().split(/\r?\n/).filter(Boolean).pop()
    throw coded(
      error?.code === 'ENOENT'
        ? 'gh is not installed on this machine, so Entity cannot work as its GitHub login.'
        : `Entity works as @${login} on GitHub, but gh could not hand over its token — ${said || 'gh auth token failed'}. Sign it in again with gh auth login, or pick another login in Connectors → GitHub CLI.`,
    )
  }
  if (!out) throw coded(`gh holds no token for @${login}. Sign it in again with gh auth login.`)
  held.set(login, { at: now(), token: out })
  return out
}

/** git's credential helper value for the `gh` Entity spawns: `!"<path>" auth git-credential`. */
function helperOf(bin) {
  const text = String(bin || 'gh').replace(/\\/g, '/')
  return /[\s"]/.test(text) || text.includes('/') ? `!"${text}" auth git-credential` : `!${text} auth git-credential`
}

/**
 * The environment one `gh` or `git` spawn needs to act as Entity's login — `{}` when
 * none is named, so the machine's active login answers exactly as before. Throws a
 * coded sentence when a login is named but its key cannot be had: falling back to the
 * machine's login would do the work as somebody else.
 */
function env({ binary = () => require('./path.cjs').githubBinary(), exec, now, login = read() } = {}) {
  if (!login) return {}
  const token = tokenOf(login, { binary, exec, now })
  return {
    GH_TOKEN: token,
    /* An empty helper resets the list git built from the person's own config, then
       gh answers for github.com with the key above. Only this child sees it. */
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: `credential.https://${HOST}.helper`,
    GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: `credential.https://${HOST}.helper`,
    GIT_CONFIG_VALUE_1: helperOf(binary()),
    GIT_TERMINAL_PROMPT: '0',
  }
}

module.exports = { FILE, HOST, LOGIN_RE, HOLD_MS, file, read, save, env, forget, helperOf }
