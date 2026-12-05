/**
 * Harness discovery and per-machine paths.
 *
 * These CLIs are usually on PATH, but a version manager or an app bundle often
 * puts one somewhere else. This module owns the machine-wide override file
 * (`~/.entity/harnesses.json`) and the model hints each installed CLI can
 * report. A chat or run resolves its command through here before spawning, so
 * the saved path is the one actually used.
 *
 * The list is the six CLIs `runner-local.cjs` can actually invoke — an id with
 * no invocation would be a row whose switch spawns nothing — and it is the one
 * list: the renderer reads it through `harness.list`, `entity-store.cjs`
 * validates `harness:` against it, and the skill scan walks the same ids.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { planSpawn } = require('./exec-plan.cjs')
const workspaces = require('./workspace-store.cjs')
const { expandHome, MACHINE_NAME, tilde } = require('./frontmatter.cjs')

const HOME = os.homedir()
const CONFIG = path.join(workspaces.ROOT, 'harnesses.json')
const MODEL_TTL = 60_000

/* Every fact the wizard's step 2 needs about a harness. `pkg` is the npm
   package that installs it, verified against the registry (`npm view <pkg>
   version`) — an empty string is the fact "not npm-installable", not a gap.
   `docs` is the one canonical setup/sign-in page per entry: the wizard's
   `Setup` opens it, and the Harnesses settings keeps its own `Open guide`
   behaviour, deliberately not unified. `size` is the approximated download or
   install footprint, `''` when there is no single number to stand behind.
   `install` is the per-platform route `harness-install.cjs` takes, and it is
   the only place a package name or a URL becomes a command. */
const npmAll = () => ({ darwin: { kind: 'npm' }, win32: { kind: 'npm' }, linux: { kind: 'npm' } })

const META = [
  {
    id: 'claude',
    label: 'Claude Code',
    command: 'claude',
    pkg: '@anthropic-ai/claude-code',
    docs: 'https://docs.claude.com/en/docs/claude-code/overview',
    size: '',
    account: 'sign-in after',
    blurb:
      'The most reliable at multi-step work: it reads a file, edits it and runs the command to check.',
    /* Product advice, not machine order: the first CLI the probe happens to
       find must never be what the card recommends. */
    recommended: true,
    install: npmAll(),
  },
  {
    id: 'codex',
    label: 'Codex',
    command: 'codex',
    pkg: '@openai/codex',
    docs: 'https://developers.openai.com/codex/cli/',
    size: '',
    account: 'paid plan or API key',
    blurb: "OpenAI's agent. Needs a paid ChatGPT plan or an API key of your own.",
    install: npmAll(),
  },
  {
    id: 'opencode',
    label: 'opencode',
    command: 'opencode',
    pkg: 'opencode-ai',
    docs: 'https://opencode.ai/docs/',
    size: '',
    account: 'bring your own key',
    blurb: 'Open source, and any model it can reach — some of them free.',
    install: npmAll(),
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    command: 'gemini',
    pkg: '@google/gemini-cli',
    docs: 'https://github.com/google-gemini/gemini-cli',
    size: '122 MB',
    account: 'free tier, sign-in after',
    blurb: "Google's agent, free on a Google account.",
    install: npmAll(),
  },
  {
    id: 'ollama',
    label: 'Ollama',
    command: 'ollama',
    /* Not on npm: the `ollama` package there is the JS client, not the server. */
    pkg: '',
    docs: 'https://ollama.com',
    size: '',
    account: 'no account needed',
    blurb: 'Runs the model on this computer with no account, and about 8 GB of disk for the weights.',
    install: {
      darwin: { kind: 'brew', formula: 'ollama' },
      win32: { kind: 'winget', id: 'Ollama.Ollama' },
      linux: {
        kind: 'manual',
        url: 'https://ollama.com/download/linux',
        command: 'curl -fsSL https://ollama.com/install.sh | sh',
      },
    },
  },
  {
    id: 'pi',
    label: 'pi',
    command: 'pi',
    pkg: '@earendil-works/pi-coding-agent',
    docs: 'https://github.com/earendil-works/pi',
    size: '25 MB',
    account: 'bring your own key',
    blurb: 'A small agent that runs on the providers you already have keys for.',
    install: npmAll(),
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    command: 'agy',
    /* Ships inside Google's editor, not as a package. */
    pkg: '',
    docs: 'https://antigravity.google',
    size: '',
    account: 'sign-in after',
    blurb: "Google's editor with an agent built in; the command arrives with the app.",
    install: {
      darwin: { kind: 'manual', url: 'https://antigravity.google/download', command: '' },
      win32: { kind: 'manual', url: 'https://antigravity.google/download', command: '' },
      linux: { kind: 'manual', url: 'https://antigravity.google/download', command: '' },
    },
  },
  {
    id: 'hermes',
    label: 'Hermes Agent',
    command: 'hermes',
    /* A Python tool with its own installer; the npm `hermes-agent` is an
       unofficial bridge, so it is deliberately not offered here. */
    pkg: '',
    docs: 'https://github.com/NousResearch/hermes-agent',
    size: '',
    account: 'bring your own key',
    blurb: 'An agent that keeps its own memory and writes its own skills as it goes.',
    install: {
      darwin: {
        kind: 'manual',
        url: 'https://hermes-agent.nousresearch.com',
        command: 'curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash',
      },
      win32: {
        kind: 'manual',
        url: 'https://hermes-agent.nousresearch.com',
        command: 'iex (irm https://hermes-agent.nousresearch.com/install.ps1)',
      },
      linux: {
        kind: 'manual',
        url: 'https://hermes-agent.nousresearch.com',
        command: 'curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash',
      },
    },
  },
]

const cache = new Map()

/* One shape for the whole file, so a write of either key cannot drop the other.
   A file with no `enabled` map means every harness is on — that is what an
   upgrade from `schema: 1` reads as, and what an unreadable file reads as. */
function configShape(value) {
  const paths = value?.paths && typeof value.paths === 'object' ? value.paths : {}
  const enabled = value?.enabled && typeof value.enabled === 'object' ? value.enabled : {}
  return { schema: 2, paths, enabled }
}

function readConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG, 'utf8'))
    return raw && typeof raw === 'object' && raw.paths && typeof raw.paths === 'object'
      ? configShape(raw)
      : configShape(null)
  } catch {
    return configShape(null)
  }
}

function writeConfig(value) {
  const tmp = `${CONFIG}.${process.pid}.tmp`
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true })
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, CONFIG)
  return value
}

function executable(file) {
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile()) return false
    if (process.platform !== 'win32') fs.accessSync(file, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

function which(command) {
  const name = String(command || '')
  if (!name) return ''
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean)
  const exts =
    process.platform === 'win32'
      ? String(process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';')
      : ['']
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${name}${ext}`)
      if (executable(candidate)) return candidate
    }
  }
  return ''
}

function metaFor(id) {
  return META.find((entry) => entry.id === id) || null
}

/** The configured path wins; otherwise PATH decides. */
function resolvedPath(id) {
  const meta = metaFor(id)
  if (!meta) return ''
  const custom = String(readConfig().paths[id] || '').trim()
  if (custom) return expandHome(custom)
  return which(meta.command)
}

function binary(id) {
  const meta = metaFor(id)
  if (!meta) return ''
  return resolvedPath(id) || meta.command
}

/* ── how much context a model actually holds ─────────────────────────
 *
 * A turn that outgrows its window does not get slower by degrees: the harness
 * stops, writes a summary of its own transcript, and starts again with less than
 * it had read. That is invisible in the chat unless something counts it — and
 * uncounted, it reads as "this app is slow", which is not what happened.
 *
 * One measured turn shows the size of it. On a 128K model a design turn
 * compacted **13 times in 58 minutes**, and 16 of those minutes were the
 * summaries. The same work on a 1M model never compacted once. The model was the
 * only difference, and the number that explains it was already on disk.
 *
 * It is read from the two files pi itself merges (`models.json`, the user's, and
 * `models-store.json`, the catalogs it has fetched) rather than from
 * `pi --list-models`, which spawns a process and costs about a second — a
 * second that would be spent on every turn to explain a cost it did not cause.
 * Anything the files do not name answers 0, and 0 means "not known", never
 * "small": a guess here would be a warning about the wrong model.
 */
const CATALOG_TTL = 30_000
/* one entry per directory asked, so a test can point this at a fixture without
   the real profile's catalog leaking into it */
const catalogCache = new Map()

function readJsonQuiet(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** One provider's models, in the shape `modelCatalog()` answers. */
function adoptModels(groups, into) {
  if (!groups || typeof groups !== 'object') return into
  for (const [provider, entry] of Object.entries(groups)) {
    const rows = Array.isArray(entry?.models) ? entry.models : []
    for (const row of rows) {
      const id = String(row?.id || '').trim()
      const context = Number(row?.contextWindow) || 0
      if (!id || !context || !provider) continue
      into[`${provider}/${id}`] = {
        context,
        maxOut: Number(row?.maxTokens) || 0,
        thinking: Boolean(row?.reasoning),
        images: Array.isArray(row?.input) ? row.input.includes('image') : false,
      }
    }
  }
  return into
}

/** Every model this machine can name, with the window it holds. */
function modelCatalog(dir = path.join(HOME, '.pi', 'agent')) {
  const cached = catalogCache.get(dir)
  if (cached && Date.now() - cached.at < CATALOG_TTL) return cached.value
  const value = {}
  for (const file of [path.join(dir, 'models.json'), path.join(dir, 'models-store.json')]) {
    const doc = readJsonQuiet(file)
    if (!doc || typeof doc !== 'object') continue
    /* `models.json` nests providers under `providers`; the store pi writes is
       provider-first. Accept both instead of pinning this to one file's shape. */
    adoptModels(doc.providers && typeof doc.providers === 'object' ? doc.providers : doc, value)
  }
  catalogCache.set(dir, { at: Date.now(), value })
  return value
}

/**
 * The window a turn's model holds, in tokens — 0 when this machine cannot say.
 *
 * A thread may carry the model bare (`CODING`, from a build that stored pi's
 * `defaultModel` whole) or provider-qualified. A bare name that exactly one
 * provider offers is that one; a name two providers offer is ambiguous and is
 * answered 0 rather than guessed, because the warning it feeds must never name
 * a window the chosen model does not have.
 */
function contextWindow(id, model, dir) {
  if (String(id || '') !== 'pi') return 0
  const text = String(model || '').trim()
  if (!text) return 0
  const catalog = modelCatalog(dir)
  if (catalog[text]) return catalog[text].context
  const suffixed = Object.keys(catalog).filter((key) => key.endsWith(`/${text}`))
  if (suffixed.length === 1) return catalog[suffixed[0]].context
  return 0
}

function list() {
  const config = readConfig()
  return META.map((meta) => {
    const custom = String(config.paths[meta.id] || '').trim()
    const found = resolvedPath(meta.id)
    return {
      id: meta.id,
      label: meta.label,
      command: meta.command,
      path: found ? tilde(found) : '',
      absolutePath: found,
      installed: Boolean(found) && executable(found),
      /* a missing key is on: the file predates the preference */
      enabled: config.enabled[meta.id] !== false,
      custom: Boolean(custom),
      customPath: custom ? tilde(expandHome(custom)) : '',
    }
  })
}

function setPath({ id, path: value } = {}) {
  const meta = metaFor(String(id || ''))
  if (!meta) throw new Error('Unknown harness.')
  const wanted = String(value || '').trim()
  const config = readConfig()
  const paths = { ...(config.paths || {}) }
  if (!wanted) {
    delete paths[meta.id]
  } else {
    const absolute = expandHome(wanted)
    if (!executable(absolute)) {
      throw new Error(`${tilde(absolute)} is not an executable file.`)
    }
    paths[meta.id] = absolute
  }
  writeConfig({ ...configShape(config), paths })
  cache.delete(meta.id)
  return list().find((entry) => entry.id === meta.id)
}

/**
 * The machine-wide on/off switch. Never the last one: an entity or a thread
 * whose harness is off fails loudly on the next message, and zero enabled
 * harnesses would make every new-thread action fail the same way.
 */
function setEnabled({ id, enabled } = {}) {
  const meta = metaFor(String(id || ''))
  if (!meta) throw new Error('Unknown harness.')
  const config = readConfig()
  const wanted = { ...config.enabled, [meta.id]: Boolean(enabled) }
  const left = META.filter((entry) => wanted[entry.id] !== false)
  if (!left.length) {
    throw new Error(
      `${meta.label} is the only harness on. Turn another on before turning this one off.`,
    )
  }
  writeConfig({ ...configShape(config), enabled: wanted })
  return list().find((entry) => entry.id === meta.id)
}

/** Refuses to spawn a harness this machine has turned off. `binary()` is used
    for version probes too, so the guard lives at the three spawn sites. */
function assertEnabled(id) {
  const meta = metaFor(String(id || ''))
  if (!meta) throw new Error('Unknown harness.')
  if (readConfig().enabled[meta.id] !== false) return
  throw new Error(`${meta.label} is turned off on this machine. Turn it on in Account → Harnesses.`)
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function stringAt(value, keys) {
  let current = value
  for (const key of keys) {
    if (!current || typeof current !== 'object') return ''
    current = current[key]
  }
  return typeof current === 'string' ? current.trim() : ''
}

function configuredModel(id) {
  if (id === 'claude') {
    const settings = readJson(path.join(HOME, '.claude', 'settings.json'))
    return (
      stringAt(settings, ['model']) ||
      stringAt(settings, ['env', 'ANTHROPIC_MODEL']) ||
      stringAt(settings, ['env', 'CLAUDE_CODE_MODEL'])
    )
  }
  if (id === 'codex') {
    let text = ''
    try {
      text = fs.readFileSync(path.join(HOME, '.codex', 'config.toml'), 'utf8')
    } catch {
      /* not installed or no config */
    }
    return text.match(/^\s*model\s*=\s*["']([^"']+)["']/m)?.[1]?.trim() || ''
  }
  if (id === 'gemini') {
    const settings = readJson(path.join(HOME, '.gemini', 'settings.json'))
    return (
      stringAt(settings, ['model']) ||
      stringAt(settings, ['model', 'name']) ||
      stringAt(settings, ['general', 'model']) ||
      ''
    )
  }
  if (id === 'pi') {
    const settings = readJson(path.join(HOME, '.pi', 'agent', 'settings.json'))
    return stringAt(settings, ['model']) || stringAt(settings, ['defaultModel'])
  }
  if (id === 'ollama') {
    /* Ollama has no "default model" setting: `ollama run` requires a name, and
       whichever one was pulled last is not a choice anybody made. The first of
       its own list is the honest prefill, and `models()` already reads it. */
    return ''
  }
  if (id === 'opencode') {
    return ''
  }
  return ''
}

function configuredProvider(id) {
  if (id !== 'pi') return ''
  const settings = readJson(path.join(HOME, '.pi', 'agent', 'settings.json'))
  return stringAt(settings, ['defaultProvider']) || stringAt(settings, ['provider']) || ''
}

/**
 * pi resolves a model against every provider it has authenticated, so a bare
 * `defaultModel` without its `defaultProvider` can be ambiguous and refuse to
 * start. This turns a name into the single string pi can act on, without
 * inventing a provider for a name the local listing does not know.
 */
function resolvePiModel(model, { binaryPath = '', provider = '', models: list = null } = {}) {
  const text = String(model || '').trim()
  if (!text) return { model: '', providers: [], status: 'empty' }

  const byProvider = new Map()
  for (const row of list === null ? cliModels('pi', binaryPath || resolvedPath('pi')) : list || []) {
    const value = String(row || '')
    const cut = value.indexOf('/')
    if (cut <= 0) continue
    const name = value.slice(0, cut)
    if (!byProvider.has(name)) byProvider.set(name, new Set())
    byProvider.get(name).add(value.slice(cut + 1))
  }

  const cut = text.indexOf('/')
  const head = cut < 0 ? text : text.slice(0, cut)
  if (byProvider.has(head)) return { model: text, providers: [head], status: 'qualified' }

  const candidates = [...byProvider].filter(([, ids]) => ids.has(text)).map(([name]) => name).sort()
  if (provider && candidates.includes(provider)) {
    return { model: `${provider}/${text}`, providers: candidates, status: 'resolved' }
  }
  if (candidates.length === 1) {
    return { model: `${candidates[0]}/${text}`, providers: candidates, status: 'resolved' }
  }
  if (candidates.length > 1) {
    /* A listing-only answer hides providers pi would accept, so let pi name
       them. Never used to choose a value — the input comes back unchanged. */
    const reported = list === null ? resolverPiChoices(text, binaryPath || resolvedPath('pi')) : []
    const providers = reported.length ? [...new Set(reported.map(providerId))].sort() : candidates
    return { model: text, providers, status: 'ambiguous' }
  }
  /* A configured provider only adopts a bare id. Something already shaped as
     `provider/model` is left alone even when the listing omits that provider. */
  if (provider && cut < 0) return { model: `${provider}/${text}`, providers: [], status: 'resolved' }
  return { model: text, providers: [], status: 'unknown' }
}

/** The `provider/model` names pi lists in its ambiguity error, if it is one. */
function piModelChoices(text) {
  /* Model ids contain dots (`deepseek-v4.1-flash`), so this stops at the
     sentence end, not the first dot. */
  const match = String(text || '').match(/is ambiguous across providers:\s*(.+?)\.(?:\s|$)/s)
  if (!match) return []
  return match[1]
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
}

function providerId(qualified) {
  const value = String(qualified || '')
  const cut = value.indexOf('/')
  return cut > 0 ? value.slice(0, cut) : value
}

/**
 * pi's resolver knows providers `--list-models` omits, so the list it prints is
 * the one a chooser has to offer. Asked only when the listing already says
 * ambiguous: every listed provider is authenticated, so pi stops in its
 * resolver and no turn runs.
 */
function resolverPiChoices(model, binaryPath) {
  if (!binaryPath) return []
  const plan = planSpawn(binaryPath, ['--no-session', '--model', String(model || ''), '-p', ''])
  const result = spawnSync(plan.command, plan.args, {
    encoding: 'utf8',
    timeout: 8000,
    maxBuffer: 1024 * 1024,
    env: process.env,
    ...plan.options,
  })
  if (result.error) return []
  return piModelChoices(`${result.stderr || ''}\n${result.stdout || ''}`)
}

/** The spawn path's version: uses the cached listing, so it never spawns pi. */
function qualifyPiModel(model) {
  return resolvePiModel(model, { models: models({ id: 'pi' }).models }).model
}

function runModels(binaryPath, args) {
  if (!binaryPath) return ''
  /* A Windows harness is a `.cmd` shim; `exec-plan` names the program it runs
     so the model list is not empty just because the CLI is not an `.exe`. */
  const plan = planSpawn(binaryPath, args)
  const result = spawnSync(plan.command, plan.args, {
    encoding: 'utf8',
    timeout: 6000,
    maxBuffer: 4 * 1024 * 1024,
    env: process.env,
    ...plan.options,
  })
  if (result.error || result.status !== 0) return ''
  return String(result.stdout || '')
}

function cliModels(id, binaryPath) {
  if (id === 'pi') {
    const text = runModels(binaryPath, ['--list-models'])
    if (!text) return []
    const out = []
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || /^provider\s+model\b/i.test(trimmed)) continue
      const match = trimmed.match(/^(\S+)\s+(\S+)/)
      if (!match) continue
      out.push(`${match[1]}/${match[2]}`)
    }
    return out
  }
  if (id === 'opencode') {
    const text = runModels(binaryPath, ['models'])
    if (!text) return []
    return text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !/\s/.test(line))
  }
  if (id === 'ollama') {
    /* `ollama list` is a fixed-width table: NAME, ID, SIZE, MODIFIED. The name is
       the first column and it is the part before the digest, so a line is split
       on two-or-more spaces rather than on whitespace (`gpt-oss:20b` is one
       token and a model may not be). */
    const text = runModels(binaryPath, ['list'])
    if (!text) return []
    return text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !/^NAME\b/i.test(line))
      .map((line) => line.split(/\s{2,}/)[0].trim())
      .filter(Boolean)
  }
  return []
}

function models({ id, force = false } = {}) {
  const meta = metaFor(String(id || ''))
  if (!meta) throw new Error('Unknown harness.')
  const cached = cache.get(meta.id)
  if (!force && cached && Date.now() - cached.at < MODEL_TTL) return cached.value

  const found = resolvedPath(meta.id)
  const detected = []
  let fromCli = []
  let source = 'none'
  if (found && executable(found)) {
    fromCli = cliModels(meta.id, found)
    if (fromCli.length) {
      detected.push(...fromCli)
      source = 'cli'
    }
  }
  const raw = configuredModel(meta.id)
  /* pi's `defaultModel` is provider-relative; prefixing it with the configured
     `defaultProvider` is what keeps the prefill out of pi's ambiguity error. */
  const configured =
    meta.id === 'pi' && raw
      ? resolvePiModel(raw, { models: fromCli, provider: configuredProvider('pi') }).model
      : raw
  if (configured) {
    detected.unshift(configured)
    if (source !== 'cli') source = 'config'
  }
  /* No built-in names: a model is offered only when this machine can name it,
     either from the CLI's own listing or from the config the CLI already has. */
  const models = [...new Set(detected)]
  /* the window each offered model holds, keyed by the same string the picker
     hands back — the renderer needs it to say what a choice costs */
  const catalog = meta.id === 'pi' ? modelCatalog() : {}
  const context = {}
  for (const name of models) {
    const window = Number(catalog[name]?.context) || 0
    if (window) context[name] = window
  }
  const value = {
    id: meta.id,
    models,
    default: configured || '',
    source,
    detected: detected.length > 0,
    context,
  }
  cache.set(meta.id, { at: Date.now(), value })
  return value
}

/** A read-only inventory of this machine, shaped like `machine-scan.cjs` facts. */
function snapshot() {
  const installed = list().filter((entry) => entry.installed)
  const harnesses = installed.map((entry) => {
    let detail = { models: [], default: '', source: 'none' }
    try {
      detail = models({ id: entry.id })
    } catch {
      /* one broken CLI must not hide the others */
    }
    return {
      id: entry.id,
      label: entry.label,
      path: entry.absolutePath,
      models: detail.models,
      default: detail.default,
      source: detail.source,
    }
  })
  return {
    hostname: MACHINE_NAME,
    platform: process.platform,
    arch: process.arch,
    harnesses,
  }
}

/* ── the wizard's step 2: what this machine has, and what it would need ─────
   Two sections on that screen — the groundwork (Node.js required, Git
   optional) and the agent — so this is the one read that answers both. Nothing
   here throws on a missing binary: "not found" is an answer, and the wizard
   renders it.

   `ready` is "installed and configured", which is not the same as "installed":
   a CLI with a bin and no model answers its first turn with an error, and that
   is the failure the wizard exists to prevent. */

/** Two entries have no config probe in this repo (`configuredModel` returns ''
    for both), so demanding a model would mark a working install "setup needed"
    forever. ponytail: the ceiling is that a binary with nothing pulled still
    reads ready; the upgrade path is a real probe per harness — `ollama list`
    for the first, `opencode auth list` for the second. */
const NO_CONFIG_PROBE = new Set(['ollama', 'opencode'])

/** `--version` with a cap, never through a shell, and never fatal. */
function versionOf(binaryPath, prefix) {
  if (!binaryPath) return ''
  try {
    const result = spawnSync(binaryPath, ['--version'], {
      encoding: 'utf8',
      timeout: 2000,
      maxBuffer: 256 * 1024,
      env: process.env,
    })
    if (result.error || result.status !== 0) return ''
    const first = String(result.stdout || result.stderr || '').split(/\r?\n/)[0]
    return first.replace(new RegExp(`^${prefix}\\s*`), '').trim()
  } catch {
    return ''
  }
}

/** `{ id, name }` on Linux, from the one file that always has it. */
function osRelease() {
  try {
    const text = fs.readFileSync('/etc/os-release', 'utf8')
    const field = (key) =>
      String(text.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1] || '')
        .trim()
        .replace(/^["']|["']$/g, '')
    const id = field('ID')
    if (!id) return null
    return { id, name: field('PRETTY_NAME') || field('NAME') || id }
  } catch {
    return null
  }
}

/* Which package format a distro takes. The two families cover every id this
   list can see; anything else is `manual`, and the person gets a command to
   copy instead of a download that would not install. */
const DEB = new Set([
  'debian', 'ubuntu', 'linuxmint', 'pop', 'elementary', 'zorin', 'kali', 'raspbian', 'devuan', 'mx',
])
const RPM = new Set([
  'fedora', 'rhel', 'centos', 'rocky', 'almalinux', 'ol', 'amzn', 'opensuse', 'suse', 'mageia',
])

const NODE_VERSION = '22.11.0'
const GIT_WINDOWS = 'Git.Git'

/** The groundwork: two rows, in the order the screen shows them. */
function requirementsFor(platform, distro) {
  const node = `node-v${NODE_VERSION}`
  const deb = DEB.has(distro?.id || '')
  const rpm = RPM.has(distro?.id || '')
  const nodeInstall =
    platform === 'darwin'
      ? {
          kind: 'pkg',
          url: `https://nodejs.org/dist/v${NODE_VERSION}/${node}.pkg`,
          fallback: 'brew install node@22',
        }
      : platform === 'win32'
        ? {
            kind: 'winget',
            id: 'OpenJS.NodeJS.LTS',
            url: `https://nodejs.org/dist/v${NODE_VERSION}/${node}-x64.msi`,
            fallback: 'winget install OpenJS.NodeJS.LTS',
          }
        : deb
          ? {
              kind: 'deb',
              url: `https://deb.nodesource.com/node_22.x/pool/main/n/nodejs/nodejs_${NODE_VERSION}-1nodesource1_${process.arch === 'arm64' ? 'arm64' : 'amd64'}.deb`,
              fallback: 'sudo apt-get install -y nodejs',
            }
          : {
              /* NodeSource publishes no stable .rpm file path — the repository
                 is dnf-only — so an rpm distro gets the line to paste rather
                 than a download that 404s. ponytail: the ceiling is two
                 commands instead of one click; the upgrade path is
                 `dnf install -y nodejs:22` once that module is common. */
              kind: 'manual',
              url: 'https://github.com/nodesource/distributions',
              command: rpm
                ? 'curl -fsSL https://rpm.nodesource.com/setup_22.x | sudo bash - && sudo dnf install -y nodejs'
                : 'curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash - && sudo apt-get install -y nodejs',
            }
  const gitInstall =
    platform === 'darwin'
      ? { kind: 'brew', formula: 'git', command: 'xcode-select --install' }
      : platform === 'win32'
        ? { kind: 'winget', id: GIT_WINDOWS }
        : {
            kind: deb ? 'deb' : rpm ? 'rpm' : 'manual',
            command: `sudo ${deb ? 'apt-get' : 'dnf'} install -y git`,
          }

  const nodePath = which('node')
  const gitPath = which('git')
  return [
    {
      id: 'node',
      label: 'Node.js',
      optional: false,
      installed: Boolean(nodePath) && executable(nodePath),
      version: versionOf(nodePath, 'v'),
      size: '78 MB',
      disk: '~200 MB',
      account: 'no account needed',
      install: nodeInstall,
    },
    {
      id: 'git',
      label: 'Git',
      optional: true,
      installed: Boolean(gitPath) && executable(gitPath),
      version: versionOf(gitPath, 'git version'),
      size: '',
      disk: '~50 MB',
      account: 'no account needed',
      install: gitInstall,
    },
  ]
}

/** installed / configured / ready for one harness. `probe()` calls this too, so
    there is one definition of "ready" in the app. */
function readiness(id) {
  const meta = metaFor(String(id || ''))
  if (!meta) throw new Error('Unknown harness.')
  const found = resolvedPath(meta.id)
  const installed = Boolean(found) && executable(found)
  const model = installed ? configuredModel(meta.id) : ''
  const configured = Boolean(model)
  return {
    installed,
    configured,
    ready: installed && (configured || NO_CONFIG_PROBE.has(meta.id)),
    model,
  }
}

function probe(platform) {
  const own = process.platform
  /* The OS strip is a convenience: the person can ask to see another OS's
     download, and the rows below change to it. Anything the renderer sends is
     normalised back to the three names, and an unknown value means "the real
     one" — the strip can never invent a fourth platform. */
  const wanted = ['darwin', 'win32', 'linux'].includes(platform) ? platform : own
  const os = wanted === 'win32' ? 'win32' : wanted === 'darwin' ? 'darwin' : 'linux'
  const distro = os === 'linux' ? osRelease() : null
  const requirements = requirementsFor(os, distro)
  const harnesses = META.map((meta) => {
    const state = readiness(meta.id)
    const route = meta.install?.[os] || { kind: 'manual' }
    return {
      id: meta.id,
      label: meta.label,
      bin: meta.command,
      installed: state.installed,
      configured: state.configured,
      ready: state.ready,
      pkg: meta.pkg,
      docs: meta.docs,
      size: meta.size,
      account: meta.account,
      blurb: meta.blurb,
      recommended: Boolean(meta.recommended),
      /* Whether a click installs it for the person (`Install`) or opens the
         maker's own page (`Setup`) — a manual route is a different button, and
         the renderer must not offer a promise the main process refuses. */
      installable: route.kind !== 'manual',
    }
  })
  return {
    platform: os,
    arch: process.arch,
    osLabel: os === 'darwin' ? 'macOS' : os === 'win32' ? 'Windows' : 'Linux',
    detected: own === 'win32' ? 'win32' : own === 'darwin' ? 'darwin' : 'linux',
    distro,
    requirements,
    harnesses,
    recommended: META.find((meta) => meta.recommended)?.id || '',
    counts: {
      installed: harnesses.filter((row) => row.installed).length,
      ready: harnesses.filter((row) => row.ready).length,
      total: harnesses.length,
    },
  }
}

module.exports = {
  CONFIG,
  META,
  list,
  probe,
  readiness,
  NODE_VERSION,
  binary,
  resolvedPath,
  setPath,
  setEnabled,
  assertEnabled,
  models,
  cliModels,
  /** The context window a `pi` model holds, in tokens; 0 when unknown. */
  contextWindow,
  configuredProvider,
  resolvePiModel,
  qualifyPiModel,
  piModelChoices,
  snapshot,
  which,
}
