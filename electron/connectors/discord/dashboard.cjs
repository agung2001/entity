/**
 * Discord's workspace state: destinations in `connectors.json`, webhooks in the
 * `0600` token vault under `discord:<destinationId>`. A read returns only
 * `{ configured, hint }` for each secret — never the URL.
 */
const connectorStore = require('../../connector-store.cjs')
const connectorTokens = require('../../connector-tokens.cjs')
const api = require('./api.cjs')

const ID = 'discord'
const secretKey = (destinationId) => `${ID}:${destinationId}`

const slug = (value) =>
  String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '')

function destinationsOf(workspace) {
  return connectorStore.fieldsOf({ workspace, id: ID }).destinations
}

function saveDestinations(workspace, destinations) {
  return connectorStore.setFields({ workspace, id: ID, fields: { destinations } })
}

function read({ workspace } = {}) {
  const destinations = destinationsOf(workspace).map((row) => {
    const status = connectorTokens.statusOf(secretKey(row.id))
    return {
      ...row,
      secret: { configured: Boolean(status.configured), hint: status.configured ? status.hint : '' },
    }
  })
  return {
    connector: ID,
    destinations,
    totals: {
      count: destinations.length,
      usable: destinations.filter((row) => row.secret.configured && row.last?.state !== 'gone').length,
    },
  }
}

async function testWebhook({ webhook } = {}) {
  const info = await api.testWebhook(webhook)
  return {
    ok: true,
    detail: `${info.name}${info.guild ? ` · guild ${info.guild}` : ''}${info.channel ? ` · channel ${info.channel}` : ''} — reachable; this check posted nothing.`,
    webhook: info,
  }
}

async function saveDestination({ workspace, id = '', label = '', webhook } = {}) {
  const info = await api.testWebhook(webhook)
  const existing = destinationsOf(workspace)
  let destId = slug(id || label || info.name || `channel-${info.channel}`)
  if (!destId) destId = `channel-${slug(info.channel) || 'webhook'}`
  const old = existing.find((row) => row.id === destId) || null
  const row = {
    id: destId,
    label: api.text(label, 80) || old?.label || api.text(info.name, 80) || `#${info.channel || 'discord'}`,
    guild: info.guild,
    guildName: old?.guildName || '',
    channel: info.channel,
    channelName: info.name,
    kind: 'channel',
    addedAt: old?.addedAt || new Date().toISOString(),
    last: null,
  }
  const next = old ? existing.map((entry) => (entry.id === destId ? row : entry)) : [...existing, row]
  saveDestinations(workspace, next)
  connectorTokens.put(secretKey(destId), String(webhook || '').trim())
  const state = read({ workspace })
  return { ...state, destination: state.destinations.find((entry) => entry.id === destId) || null }
}

function removeDestination({ workspace, id = '' } = {}) {
  const destId = slug(id)
  if (!destId) throw new Error('Which Discord destination should be removed?')
  const existing = destinationsOf(workspace)
  if (!existing.some((row) => row.id === destId)) {
    throw new Error(`No Discord destination called “${id}”.`)
  }
  saveDestinations(
    workspace,
    existing.filter((row) => row.id !== destId),
  )
  connectorTokens.forget(secretKey(destId))
  return read({ workspace })
}

function noteLast(workspace, id, last) {
  const existing = destinationsOf(workspace)
  const next = existing.map((row) => (row.id === id ? { ...row, last } : row))
  saveDestinations(workspace, next)
}

async function send({ workspace, destination, text } = {}) {
  const destId = slug(destination)
  const row = destinationsOf(workspace).find((entry) => entry.id === destId)
  if (!row) throw new Error(`No Discord destination called “${destination}”. Nothing was sent.`)
  const webhook = connectorTokens.tokenFor(secretKey(destId))
  if (!webhook) {
    throw new Error(`No webhook is saved for ${row.label}. Replace it on the Discord connector page. Nothing was sent.`)
  }
  try {
    const receipt = await api.sendOne({
      webhook,
      text,
      guild: row.guild,
      channel: row.channel,
    })
    noteLast(workspace, destId, {
      at: new Date().toISOString(),
      state: 'sent',
      code: '200',
      reason: '',
      detail: `message ${receipt.id}`,
    })
    return { ...receipt, destination: destId, label: row.label }
  } catch (problem) {
    const gone = problem?.code === 'discord-gone'
    noteLast(workspace, destId, {
      at: new Date().toISOString(),
      state: gone ? 'gone' : problem?.code === 'discord-rate-limit' ? 'rate-limited' : 'failed',
      code: String(problem?.status || (problem?.code === 'discord-rate-limit' ? 429 : '')),
      reason: gone ? 'deleted' : problem?.code === 'discord-rate-limit' ? 'rate-limited' : 'refused',
      detail: String(problem?.message || problem).slice(0, 200),
    })
    throw problem
  }
}

async function sendProposal({ threadId, proposal } = {}) {
  const held = require('../../message-proposals.cjs').take(String(threadId || ''), String(proposal || ''))
  if (!held || held.connector !== ID) {
    throw new Error('That Discord draft is no longer waiting — propose it again.')
  }
  const sent = await send({
    workspace: held.workspace,
    destination: held.destination,
    text: held.text,
  })
  require('../../message-proposals.cjs').drop(String(threadId || ''), String(proposal || ''))
  return sent
}

module.exports = {
  ID,
  secretKey,
  slug,
  read,
  testWebhook,
  saveDestination,
  removeDestination,
  send,
  sendProposal,
}
