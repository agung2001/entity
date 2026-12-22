/**
 * Explicit context grants for a remote automation target.
 *
 * The desktop keeps only names in `<ws>/runtime-grants.json`; values stay in
 * the machine-local vaults and are filtered into `0600` files on the target by
 * the orchestrator over SSH stdin. Nothing here returns a secret value through
 * status/available reads.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const connectorTokens = require('./connector-tokens.cjs')
const oauthAccounts = require('./oauth-accounts.cjs')

const SCHEMA = 1
const FIELDS = ['secrets', 'tokens', 'oauth', 'mcp']

const rootDir = () => (process.env.ENTITY_HOME ? path.resolve(process.env.ENTITY_HOME) : path.join(os.homedir(), '.entity'))
const workspaceDir = (workspace) => path.join(rootDir(), 'workspaces', String(workspace || ''))
const grantsFile = (workspace) => path.join(workspaceDir(workspace), 'runtime-grants.json')
const secretsFile = () => path.join(rootDir(), 'runtime-secrets.json')

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function writeSecretFile(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const staged = `${file}.${process.pid}.tmp`
  fs.writeFileSync(staged, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(staged, file)
}

function readSecrets() {
  const raw = readJson(secretsFile(), null)
  const secrets = raw?.secrets && typeof raw.secrets === 'object' ? raw.secrets : {}
  const out = {}
  for (const [name, entry] of Object.entries(secrets)) {
    if (entry && typeof entry.value === 'string' && entry.value) out[name] = entry
  }
  return out
}

function secretsStatus() {
  return Object.keys(readSecrets())
    .sort()
    .map((name) => {
      const value = readSecrets()[name].value
      return { name, configured: true, hint: `…${value.slice(-4)}` }
    })
}

function saveSecret({ name, value } = {}) {
  const key = String(name || '').trim()
  if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)) throw new Error('A secret name must start with a letter and use letters, digits or _.')
  const secret = String(value ?? '')
  if (!secret.trim()) throw new Error('A secret value is required.')
  const all = readSecrets()
  all[key] = { value: secret, savedAt: new Date().toISOString() }
  writeSecretFile(secretsFile(), { schema: SCHEMA, secrets: all })
  return secretsStatus().find((entry) => entry.name === key)
}

function forgetSecret({ name } = {}) {
  const key = String(name || '').trim()
  const all = readSecrets()
  if (!key || !all[key]) return null
  delete all[key]
  writeSecretFile(secretsFile(), { schema: SCHEMA, secrets: all })
  return { name: key, forgotten: true }
}

function emptyGrants() {
  return { secrets: [], tokens: [], oauth: [], mcp: [] }
}

function listGrants(workspace, alias) {
  const raw = readJson(grantsFile(workspace), null)
  const source = raw?.targets?.[String(alias || '')] || {}
  const out = emptyGrants()
  for (const field of FIELDS) {
    out[field] = Array.isArray(source[field]) ? [...new Set(source[field].map(String).filter(Boolean))] : []
  }
  return out
}

function readGrants(workspace, alias) {
  return listGrants(workspace, alias)
}

function oauthRows() {
  const raw = readJson(path.join(rootDir(), 'oauth-accounts.json'), null)
  const accounts = raw?.accounts && typeof raw.accounts === 'object' ? raw.accounts : {}
  const list = []
  for (const [connector, rows] of Object.entries(accounts)) {
    for (const row of Array.isArray(rows) ? rows : []) {
      const email = String(row?.email || '')
      const localpart = String(row?.localpart || email.split('@')[0] || '')
      if (!email && !localpart) continue
      const id = `${connector}:${email || localpart}`
      list.push({ id, label: `${connector} · ${email || localpart}`, localpart })
    }
  }
  return list
}

function mcpServers(workspace) {
  const raw = readJson(path.join(workspaceDir(workspace), 'mcp.json'), null)
  const servers = raw?.servers && typeof raw.servers === 'object' ? raw.servers : {}
  return servers
}

function available({ workspace } = {}) {
  const tokensStore = connectorTokens.read()
  const tokens = Object.keys(tokensStore.tokens || {})
    .sort()
    .map((id) => {
      const status = connectorTokens.statusOf(id)
      return { id, label: id, hint: status.hint }
    })
  return {
    secrets: secretsStatus(),
    tokens,
    oauth: oauthRows().map(({ id, label }) => ({ id, label })),
    mcp: Object.keys(mcpServers(workspace))
      .sort()
      .map((id) => ({ id, label: id })),
  }
}

function setGrants({ workspace, alias, grants = {} } = {}) {
  const target = String(alias || '').trim()
  if (!target) throw new Error('Choose a target machine first.')
  const have = available({ workspace })
  const sets = {
    secrets: new Set(have.secrets.map((entry) => entry.name)),
    tokens: new Set(have.tokens.map((entry) => entry.id)),
    oauth: new Set(have.oauth.map((entry) => entry.id)),
    mcp: new Set(have.mcp.map((entry) => entry.id)),
  }
  const next = emptyGrants()
  for (const field of FIELDS) {
    const values = Array.isArray(grants?.[field]) ? grants[field] : []
    const clean = [...new Set(values.map(String).filter(Boolean))]
    for (const id of clean) {
      if (!sets[field].has(id)) throw new Error(`${id} is not available on this machine.`)
    }
    next[field] = clean
  }
  const raw = readJson(grantsFile(workspace), null)
  const store = raw?.schema === SCHEMA && raw.targets && typeof raw.targets === 'object' ? raw : { schema: SCHEMA, targets: {} }
  store.targets[target] = next
  writeSecretFile(grantsFile(workspace), store)
  return next
}

function materialise({ workspace, alias } = {}) {
  const target = String(alias || '')
  const selected = listGrants(workspace, target)
  const localSecrets = readSecrets()
  const chosenSecrets = {}
  for (const name of selected.secrets) {
    if (localSecrets[name]) chosenSecrets[name] = localSecrets[name]
  }

  const localTokens = connectorTokens.read().tokens || {}
  const chosenTokens = {}
  for (const id of selected.tokens) {
    if (localTokens[id]) chosenTokens[id] = localTokens[id]
  }

  const rawAccounts = readJson(path.join(rootDir(), 'oauth-accounts.json'), null)
  const localAccounts = rawAccounts?.accounts && typeof rawAccounts.accounts === 'object' ? rawAccounts.accounts : {}
  const rawSecrets = readJson(path.join(rootDir(), 'oauth-secrets.json'), null)
  const localClients = rawSecrets?.clients && typeof rawSecrets.clients === 'object' ? rawSecrets.clients : {}
  const localOAuthTokens = rawSecrets?.tokens && typeof rawSecrets.tokens === 'object' ? rawSecrets.tokens : {}
  const chosenAccounts = {}
  const chosenOAuthTokens = {}
  const chosenClients = {}
  const neededConnectors = new Set()
  for (const grant of selected.oauth) {
    const split = grant.indexOf(':')
    if (split < 0) continue
    const connector = grant.slice(0, split)
    const who = grant.slice(split + 1)
    const rows = Array.isArray(localAccounts[connector]) ? localAccounts[connector] : []
    const row = rows.find((entry) => entry?.email === who || entry?.localpart === who)
    if (!row) continue
    neededConnectors.add(connector)
    chosenAccounts[connector] = [...(chosenAccounts[connector] || []), row]
    const localpart = String(row.localpart || String(row.email || who).split('@')[0])
    for (const [key, value] of Object.entries(localOAuthTokens)) {
      if (key === `${connector}:${localpart}` || key.startsWith(`${connector}:${localpart}#`)) {
        chosenOAuthTokens[key] = value
      }
    }
  }
  for (const connector of neededConnectors) {
    if (localClients[connector]) chosenClients[connector] = localClients[connector]
  }

  const localMcp = mcpServers(workspace)
  const chosenMcp = {}
  for (const name of selected.mcp) {
    if (localMcp[name]) chosenMcp[name] = localMcp[name]
  }

  const manifest = {
    schema: SCHEMA,
    workspace: String(workspace || ''),
    alias: target,
    grants: selected,
    generatedAt: new Date().toISOString(),
  }
  return {
    manifest,
    files: {
      'runtime-secrets.json': { schema: SCHEMA, secrets: chosenSecrets },
      'connector-tokens.json': { schema: SCHEMA, tokens: chosenTokens },
      'oauth-accounts.json': { schema: SCHEMA, accounts: chosenAccounts },
      'oauth-secrets.json': { schema: SCHEMA, clients: chosenClients, tokens: chosenOAuthTokens },
      'mcp.json': { schema: SCHEMA, servers: chosenMcp },
      'runtime-context.json': manifest,
    },
  }
}

module.exports = {
  FIELDS,
  secretsStatus,
  saveSecret,
  forgetSecret,
  readGrants,
  available,
  setGrants,
  materialise,
}
