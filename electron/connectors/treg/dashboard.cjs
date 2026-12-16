/**
 * Treg's Connections surface, read and driven from Entity's main process.
 *
 * The provider directory and a team's connected accounts/keys are the same data
 * https://treg.to/app#connections draws (`/oauth/providers` and `/connections`).
 * Everything here is main-process only: the Treg token is read from the 0600
 * vault, the team slug from workspace fields, and the renderer receives a
 * sanitized provider/connection list — never a Treg token, a provider key or a
 * raw secret object. A provider key pasted in Entity is posted once to Treg and
 * never stored, logged or returned.
 */
const api = require('./api.cjs')

const text = api.text

function cleanList(value, limit = 12, max = 60) {
  return Array.isArray(value)
    ? value.slice(0, limit).map((entry) => text(entry, max)).filter(Boolean)
    : []
}

function authFor(workspace) {
  const token = require('../../connector-tokens.cjs').tokenFor('treg')
  if (!token) {
    throw new Error('Treg has no API key on this machine yet. Paste one on the connector’s page.')
  }
  let org = ''
  try {
    if (workspace) {
      org = text(
        require('../../connector-store.cjs').fieldsOf({ workspace, id: 'treg' }).org,
        80,
      )
    }
  } catch {
    org = ''
  }
  return { token, org }
}

function cleanProvider(raw) {
  const methods = Array.isArray(raw?.authorization_methods)
    ? raw.authorization_methods.slice(0, 8).map((method) => ({
        name: text(method?.name, 60),
        display_name: text(method?.display_name, 100),
        configured: method?.configured !== false,
        capabilities: cleanList(method?.capabilities, 8, 40),
        connect_capability: text(method?.connect_capability, 40),
      }))
    : []
  return {
    service: text(raw?.service, 80),
    display_name: text(raw?.display_name || raw?.service, 120),
    category: text(raw?.category || 'Other', 80),
    summary: text(raw?.summary, 400),
    auth_kind: text(raw?.auth_kind, 20),
    token_label: text(raw?.token_label, 60),
    configured: raw?.configured !== false,
    setup_url: /^https?:\/\//i.test(String(raw?.setup_url || '')) ? text(raw.setup_url, 500) : '',
    setup_action_label: text(raw?.setup_action_label, 120),
    setup_steps: cleanList(raw?.setup_steps, 8, 240),
    setup_note: text(raw?.setup_note, 300),
    consent_notice: text(raw?.consent_notice, 300),
    capabilities: cleanList(raw?.capabilities, 12, 40),
    default_capability: text(raw?.default_capability, 40),
    connect_default_capability: text(raw?.connect_default_capability, 40),
    supports_discovery: raw?.supports_discovery === true,
    resource_label: text(raw?.resource_label, 60),
    resource_plural: text(raw?.resource_plural, 60),
    authorization_methods: methods,
  }
}

function cleanConnection(raw) {
  return {
    id: String(raw?.id ?? ''),
    provider: text(raw?.provider, 80),
    name: text(raw?.name, 140),
    paused: raw?.paused === true,
    paused_message: text(raw?.paused_message, 300),
    expiry_state: text(raw?.expiry_state, 40),
    health: text(raw?.health, 40),
    capabilities: cleanList(raw?.capabilities, 12, 40),
    missing_capabilities: cleanList(raw?.missing_capabilities, 12, 40),
    extra_credential_note: text(raw?.extra_credential_note, 300),
    extra_credential_label: text(raw?.extra_credential_label, 120),
    needs_extra_credential:
      raw?.needs_extra_credential === true ||
      (Boolean(raw?.extra_credential_note) && raw?.health !== 'ok'),
    supports_discovery: raw?.supports_discovery === true,
    resource_ref: text(raw?.resource_ref, 160),
    resource_name: text(raw?.resource_name, 180),
    resource_label: text(raw?.resource_label, 60),
    resource_plural: text(raw?.resource_plural, 60),
    authorization_method: text(raw?.authorization_method, 80),
  }
}

function capabilityFor(provider) {
  const methods = Array.isArray(provider?.authorization_methods)
    ? provider.authorization_methods
    : []
  const configured = methods.filter((method) => method?.configured !== false)
  const wanted = text(
    provider?.connect_default_capability || provider?.default_capability,
    40,
  )
  const preferred =
    configured.find((method) => cleanList(method?.capabilities, 12, 40).includes(wanted)) ||
    configured[0] ||
    methods[0]
  if (text(preferred?.connect_capability, 40)) return text(preferred.connect_capability, 40)
  const capabilities = cleanList(preferred?.capabilities, 12, 40)
  if (wanted && capabilities.includes(wanted)) return wanted
  return capabilities[capabilities.length - 1] || wanted || ''
}

async function connections({ workspace } = {}) {
  const { token, org } = authFor(workspace)
  const [providers, list] = await Promise.all([
    api.listProviders(token, { org }),
    api.listConnections(token, { org }),
  ])
  return {
    providers: providers.filter((provider) => provider?.configured !== false).map(cleanProvider),
    connections: list.map(cleanConnection).filter((entry) => entry.provider),
    readAt: new Date().toISOString(),
  }
}

async function connectToken({ workspace, provider, token: providerToken } = {}) {
  const { token, org } = authFor(workspace)
  const service = text(provider, 80)
  if (!service) throw new Error('Which provider is this key for?')
  await api.connectProviderToken(token, {
    provider: service,
    providerToken,
    org,
  })
  return { ok: true }
}

async function connectStart({ workspace, provider } = {}) {
  const { token, org } = authFor(workspace)
  const service = text(provider, 80)
  if (!service) throw new Error('Which provider should Treg connect?')
  const providers = await api.listProviders(token, { org })
  const found = providers.find((entry) => entry?.service === service)
  if (!found) throw new Error(`No Treg provider called “${service}”.`)
  if (found.auth_kind === 'key' || found.auth_kind === 'token') {
    throw new Error(`${text(found.display_name || service, 80)} uses an API key — paste it instead.`)
  }
  const started = await api.startOAuth(token, {
    provider: service,
    capability: capabilityFor(found),
    org,
  })
  return { consent_url: started.consentUrl, state: started.state }
}

async function connectStatus({ workspace, state } = {}) {
  const { token, org } = authFor(workspace)
  return api.oauthStatus(token, state, { org })
}

async function disconnect({ workspace, id } = {}) {
  const { token, org } = authFor(workspace)
  await api.disconnectConnection(token, id, { org })
  return { ok: true }
}

module.exports = {
  connections,
  connectToken,
  connectStart,
  connectStatus,
  disconnect,
  cleanProvider,
  cleanConnection,
  capabilityFor,
}
