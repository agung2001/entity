/**
 * The shared plumbing for the two write-only message connectors: Discord (one
 * webhook per channel) and Telegram (one bot token, chats added via getChat).
 *
 * All three doors use this module: the connector page's Send, an automation's
 * "Send a message" Output, and a chat proposal card. A destination is a non-secret
 * row in the connector's `fields.destinations` (synced with the workspace); the
 * credential lives in `connector-tokens.json` (0600, last-four hint only) on this
 * machine. A send is one verb (`send`) and writes a receipt in `<ws>/outbox.json`
 * naming the destination, with each part's own id so Retry never sends it twice.
 */
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const workspaces = require('./workspace-store.cjs')
const connectorStore = require('./connector-store.cjs')
const tokens = require('./connector-tokens.cjs')
const webhook = require('./message-webhook.cjs')

const CONNECTORS = ['discord', 'telegram']
const LIMITS = { discord: 2000, telegram: 4096 }
const MAX_PARTS = 5
const OUTBOX_FILE = 'outbox.json'
const USER_AGENT = 'entity-message'

const coded = (code, message, data = {}) => Object.assign(new Error(message), { code, ...data })
const codePoints = (value) => [...String(value ?? '')]

/** Preserve deliberate line breaks; nothing is truncated here. */
function bodyOf(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

function connectorOf(value) {
  const connector = String(value || '').trim().toLowerCase()
  if (!CONNECTORS.includes(connector)) {
    throw coded('message-connector', `Unknown message connector “${value || ''}”. Choose Discord or Telegram.`)
  }
  return connector
}

function ensureInstalled(workspace, connector) {
  if (!workspace) throw coded('message-workspace', 'Which workspace should this message connector use?')
  workspaces.open(workspace)
  if (!connectorStore.isInstalled({ workspace, id: connector })) {
    throw coded('message-not-installed', `${connector === 'discord' ? 'Discord' : 'Telegram'} is not installed in this workspace — install it on its connector page first.`)
  }
}

const overLabel = (count, limit, part = 1, total = 1) =>
  total > 1 ? `over · part ${part} · ${count} / ${limit}` : `over · ${count} / ${limit}`

/**
 * Split a long Telegram message into ordered parts, each at most `limit` code
 * points. Prefer a newline or a space near the cut so a part does not end in the
 * middle of a word; never drop or cut characters from the message.
 */
function splitText(text, limit, maxParts = MAX_PARTS) {
  const chars = codePoints(text)
  if (chars.length <= limit) return [text]
  const parts = []
  let start = 0
  while (start < chars.length) {
    if (parts.length >= maxParts) {
      throw coded('message-over', `over · ${chars.length} / ${limit * maxParts}`, {
        count: chars.length,
        limit: limit * maxParts,
      })
    }
    let end = Math.min(chars.length, start + limit)
    if (end < chars.length) {
      const window = chars.slice(start, end).join('')
      const floor = Math.max(0, Math.floor(window.length * 0.6))
      const nl = window.lastIndexOf('\n')
      const sp = window.lastIndexOf(' ')
      const cut = nl > floor ? nl : sp > floor ? sp : -1
      if (cut > 0) end = start + codePoints(window.slice(0, cut)).length
    }
    const piece = chars.slice(start, end).join('').trim()
    if (piece) parts.push(piece)
    start = end
    while (start < chars.length && /\s/.test(chars[start])) start += 1
  }
  return parts
}

/** Check one authored part against a connector's limit. Refused, never cut. */
function checkPart(connector, value, { part = 1, total = 1 } = {}) {
  const name = connectorOf(connector)
  const body = bodyOf(value)
  if (!body) throw coded('message-empty', 'A message cannot be empty. Write the message first.')
  const count = codePoints(body).length
  const limit = LIMITS[name]
  if (count > limit) {
    throw coded('message-over', overLabel(count, limit, part, total), { count, limit, part })
  }
  return body
}

/** Every authored part through the same check; answers the normalized bodies. */
function checkParts(connector, texts) {
  const list = Array.isArray(texts) ? texts : []
  if (!list.length) throw coded('message-empty', 'A message needs at least one part.')
  if (list.length > MAX_PARTS) {
    throw coded('message-invalid', `A message is at most ${MAX_PARTS} parts.`)
  }
  return list.map((value, index) => {
    try {
      return checkPart(connector, value, { part: index + 1, total: list.length })
    } catch (problem) {
      if (problem?.code === 'message-empty') {
        throw coded('message-empty', `Part ${index + 1}: ${problem.message}`)
      }
      throw problem
    }
  })
}

/**
 * Prepare the parts a send verb will deliver.
 *
 * Discord refuses a text over 2000 characters (`over · 2140 / 2000`) and never
 * cuts it. Telegram splits a long text into ordered parts of at most 4096
 * characters (at most five), so a 9000-character message becomes three parts.
 */
function prepareParts(connector, { text, parts } = {}) {
  const name = connectorOf(connector)
  if (Array.isArray(parts)) return checkParts(name, parts)
  const body = bodyOf(text)
  if (!body) throw coded('message-empty', 'A message cannot be empty. Write the message first.')
  if (name === 'telegram') {
    const list = splitText(body, LIMITS.telegram, MAX_PARTS)
    return list.map((piece, index) => checkPart(name, piece, { part: index + 1, total: list.length }))
  }
  return [checkPart(name, body, { part: 1, total: 1 })]
}

/* ── destinations ──────────────────────────────────────────────────── */

function wordOf(dest) {
  const status = String(dest?.status || 'unchecked')
  if (status === 'ok') return 'ok'
  if (status === 'gone') return ['gone', dest.code, dest.detail].filter(Boolean).join(' · ')
  if (status === 'cannot reach') return ['cannot reach', dest.code, dest.detail].filter(Boolean).join(' · ')
  return status === 'unchecked' ? 'not tested yet' : status
}

const selectable = (dest) => Boolean(dest) && dest.status !== 'gone' && dest.status !== 'cannot reach'

function hintOf(connector, dest) {
  if (connector === 'discord') {
    const secret = tokens.secretFor(`discord:${dest.id}`)
    return secret ? `…${secret.slice(-4)}` : ''
  }
  const status = tokens.statusOf('telegram')
  return status.configured ? status.hint : ''
}

function decorate(connector, dest) {
  return { ...dest, word: wordOf(dest), selectable: selectable(dest), hint: hintOf(connector, dest) }
}

function readDestinations(workspace, connector) {
  return connectorStore.fieldsOf({ workspace, id: connector }).destinations || []
}

function saveDestinations(workspace, connector, list) {
  connectorStore.setFields({ workspace, id: connector, fields: { destinations: list } })
  return list
}

/** `message.destinations` — the list for one connector (or both when omitted). */
function destinations({ workspace, connector } = {}) {
  const wanted = connector ? [connectorOf(connector)] : CONNECTORS
  const out = []
  for (const name of wanted) {
    const credential =
      name === 'telegram'
        ? (() => {
            const status = tokens.statusOf('telegram')
            return { configured: status.configured, hint: status.hint }
          })()
        : null
    const list = readDestinations(workspace, name).map((dest) => decorate(name, dest))
    if (connector) {
      return {
        connector: name,
        label: name === 'discord' ? 'Discord' : 'Telegram',
        limit: LIMITS[name],
        maxParts: MAX_PARTS,
        credential,
        destinations: list,
      }
    }
    for (const dest of list) out.push({ connector: name, ...dest })
  }
  return {
    limit: LIMITS,
    maxParts: MAX_PARTS,
    destinations: out,
    connectors: CONNECTORS.map((name) => {
      const status = name === 'telegram' ? tokens.statusOf('telegram') : { configured: false, hint: '' }
      return { connector: name, label: name === 'discord' ? 'Discord' : 'Telegram', credential: status, destinations: out.filter((row) => row.connector === name) }
    }),
  }
}

function findDestination(workspace, connector, wanted) {
  const key = String(wanted ?? '')
  if (!key) return null
  return readDestinations(workspace, connector).find((dest) => dest.id === key || dest.name === key) || null
}

/** Why a destination cannot be used right now, or '' when it can. */
function destinationProblem(workspace, connector, wanted) {
  const name = connectorOf(connector)
  const dest = findDestination(workspace, name, wanted)
  if (!dest) return 'that destination is not on the connector page any more — add it again'
  if (name === 'discord' && !tokens.secretFor(`discord:${dest.id}`)) {
    return 'its webhook credential is not on this machine — Replace it on the Discord connector page'
  }
  if (name === 'telegram' && !tokens.secretFor('telegram')) {
    return 'the Telegram bot token is not on this machine — add it on the Telegram connector page'
  }
  if (dest.status === 'gone') return `it is ${wordOf(dest)} — Replace the webhook on the connector page`
  if (dest.status === 'cannot reach') return `it is ${wordOf(dest)} — open the Telegram connector page and check the chat`
  return ''
}

/* ── provider probes ───────────────────────────────────────────────── */

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options)
  const text = await response.text().catch(() => '')
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  return { response, body, text }
}

async function discordWebhookCheck(url) {
  const valid = webhook.assertWebhook(url)
  let result
  try {
    result = await fetchJson(valid, {
      method: 'GET',
      headers: { accept: 'application/json', 'user-agent': USER_AGENT },
    })
  } catch (error) {
    const problem = coded('message-network', `Discord webhook could not be reached: ${String(error?.message || error)}`)
    problem.status = 0
    throw problem
  }
  const { response, body, text } = result
  if (response.ok) {
    return { status: 'ok', data: body && typeof body === 'object' ? body : {} }
  }
  const said = String(body?.message || body?.error || text || response.statusText || '').slice(0, 120)
  if (response.status === 404) {
    return { status: 'gone', code: '404', detail: 'deleted', data: body || null, said }
  }
  const detail = response.status === 401 ? 'unauthorized' : response.status === 403 ? 'forbidden' : 'refused'
  return { status: 'cannot reach', code: String(response.status), detail, data: body || null, said }
}

function telegramUrl(token, method, query = '') {
  return `https://api.telegram.org/bot${encodeURIComponent(token)}/${method}${query ? `?${query}` : ''}`
}

function telegramFailure(response, body, text) {
  const code = Number(body?.error_code || response.status || 0)
  const description = String(body?.description || text || response.statusText || '').slice(0, 160)
  const detail =
    code === 403 ? 'blocked' : code === 400 && /not found/i.test(description) ? 'not found' : code === 401 ? 'unauthorized' : 'refused'
  return { status: 'cannot reach', code: String(code || response.status || 0), detail, description }
}

async function telegramGetMe(token) {
  if (!String(token || '').trim()) throw coded('message-token', 'Paste a Telegram bot token first — there is none on this machine to check.')
  let result
  try {
    result = await fetchJson(telegramUrl(token, 'getMe'), {
      method: 'GET',
      headers: { accept: 'application/json', 'user-agent': USER_AGENT },
    })
  } catch (error) {
    throw coded('message-network', `Telegram could not be reached: ${String(error?.message || error)}`)
  }
  const { response, body, text } = result
  if (response.ok && body?.ok && body.result) return body.result
  const failure = telegramFailure(response, body, text)
  const problem = coded(failure.code === '401' ? 'message-token' : 'message-network', `Telegram refused the bot token — ${failure.code} ${failure.description || failure.detail}`.trim())
  problem.status = Number(failure.code) || response.status
  throw problem
}

async function telegramGetChat(token, chatId) {
  const handle = String(chatId ?? '').trim()
  if (!handle) throw coded('message-chat', 'A Telegram chat needs an id or @username.')
  if (!String(token || '').trim()) throw coded('message-token', 'Paste a Telegram bot token first — there is none on this machine to check.')
  let result
  try {
    result = await fetchJson(telegramUrl(token, 'getChat', `chat_id=${encodeURIComponent(handle)}`), {
      method: 'GET',
      headers: { accept: 'application/json', 'user-agent': USER_AGENT },
    })
  } catch (error) {
    return { status: 'cannot reach', code: '0', detail: 'network', description: String(error?.message || error), data: null }
  }
  const { response, body, text } = result
  if (response.ok && body?.ok && body.result) {
    return { status: 'ok', data: body.result }
  }
  return { ...telegramFailure(response, body, text), data: body?.result || null }
}

/* ── destination verbs ─────────────────────────────────────────────── */

function credentialProblem(connector) {
  if (connector === 'telegram' && !tokens.secretFor('telegram')) {
    return coded('message-token', 'Paste a Telegram bot token first — the page saves it after getMe accepts it.')
  }
  return null
}

/** Add one destination. The URL/host check runs before any request. */
async function addDestination({ workspace, connector, url, label, chatId, chat } = {}) {
  const name = connectorOf(connector)
  ensureInstalled(workspace, name)
  const existing = readDestinations(workspace, name)
  if (name === 'discord') {
    const raw = String(url || '').trim()
    if (!raw) throw coded('message-url', 'Paste the Discord webhook URL — the channel cannot be added without one.')
    /* This throws before fetch is called when the host or path is wrong. */
    webhook.assertWebhook(raw)
    const check = await discordWebhookCheck(raw)
    const id = `d_${crypto.randomBytes(5).toString('hex')}`
    const webhookName = String(check.data?.name || '').trim()
    const entry = {
      id,
      name: String(label || '').trim() || webhookName || (check.data?.channel_id ? `Channel ${check.data.channel_id}` : 'Discord webhook'),
      handle: String(check.data?.id || ''),
      status: check.status,
      code: check.code || '',
      detail: check.detail || '',
      checkedAt: new Date().toISOString(),
    }
    tokens.setSecret(`discord:${id}`, raw)
    saveDestinations(workspace, name, [...existing, connectorStore.destinationOf(entry)])
    return destinations({ workspace, connector: name })
  }
  const problem = credentialProblem(name)
  if (problem) throw problem
  const handle = String(chatId ?? chat ?? '').trim()
  if (!handle) throw coded('message-chat', 'Add a Telegram chat id or @username.')
  const token = tokens.secretFor('telegram')
  const check = await telegramGetChat(token, handle)
  const id = `t_${crypto.randomBytes(5).toString('hex')}`
  const result = check.data || {}
  const entry = {
    id,
    name: String(label || '').trim() || String(result.title || result.username || handle),
    handle: String(result.id ?? handle),
    status: check.status,
    code: check.code || '',
    detail: check.detail || '',
    checkedAt: new Date().toISOString(),
  }
  saveDestinations(workspace, name, [...existing, connectorStore.destinationOf(entry)])
  return destinations({ workspace, connector: name })
}

/** Replace a destination's credential (Discord's Replace) or chat handle. */
async function replaceDestination({ workspace, connector, id, url, label, chatId, chat } = {}) {
  const name = connectorOf(connector)
  ensureInstalled(workspace, name)
  const existing = readDestinations(workspace, name)
  const at = existing.findIndex((dest) => dest.id === String(id || ''))
  if (at < 0) throw coded('message-destination', 'That destination is not on the connector page any more.')
  const old = existing[at]
  if (name === 'discord') {
    const raw = String(url || '').trim()
    if (!raw) throw coded('message-url', 'Paste the replacement Discord webhook URL.')
    webhook.assertWebhook(raw)
    const check = await discordWebhookCheck(raw)
    tokens.setSecret(`discord:${old.id}`, raw)
    const next = {
      ...old,
      name: String(label || '').trim() || old.name,
      handle: String(check.data?.id || ''),
      status: check.status,
      code: check.code || '',
      detail: check.detail || '',
      checkedAt: new Date().toISOString(),
    }
    existing[at] = connectorStore.destinationOf(next)
    saveDestinations(workspace, name, existing)
    return destinations({ workspace, connector: name })
  }
  const problem = credentialProblem(name)
  if (problem) throw problem
  const handle = String(chatId ?? chat ?? '').trim()
  if (!handle) throw coded('message-chat', 'A Telegram chat needs an id or @username.')
  const token = tokens.secretFor('telegram')
  const check = await telegramGetChat(token, handle)
  const result = check.data || {}
  existing[at] = connectorStore.destinationOf({
    ...old,
    name: String(label || '').trim() || String(result.title || result.username || old.name),
    handle: String(result.id ?? handle),
    status: check.status,
    code: check.code || '',
    detail: check.detail || '',
    checkedAt: new Date().toISOString(),
  })
  saveDestinations(workspace, name, existing)
  return destinations({ workspace, connector: name })
}

function removeDestination({ workspace, connector, id } = {}) {
  const name = connectorOf(connector)
  ensureInstalled(workspace, name)
  const existing = readDestinations(workspace, name)
  const found = existing.find((dest) => dest.id === String(id || ''))
  if (!found) throw coded('message-destination', 'That destination is not on the connector page any more.')
  saveDestinations(workspace, name, existing.filter((dest) => dest.id !== found.id))
  if (name === 'discord') tokens.forgetSecret(`discord:${found.id}`)
  return destinations({ workspace, connector: name })
}

/** Test one or every destination; a 404/403 is recorded, never hidden. */
async function testDestination({ workspace, connector, id } = {}) {
  const name = connectorOf(connector)
  ensureInstalled(workspace, name)
  const existing = readDestinations(workspace, name)
  const targets = id ? existing.filter((dest) => dest.id === String(id)) : existing
  if (id && !targets.length) throw coded('message-destination', 'That destination is not on the connector page any more.')
  const next = [...existing]
  for (const dest of targets) {
    const at = next.findIndex((row) => row.id === dest.id)
    let result
    if (name === 'discord') {
      const secret = tokens.secretFor(`discord:${dest.id}`)
      if (!secret) {
        result = { status: 'gone', code: '404', detail: 'deleted' }
      } else {
        try {
          result = await discordWebhookCheck(secret)
        } catch (error) {
          result = { status: 'cannot reach', code: String(error.status || '0'), detail: 'network' }
        }
      }
    } else {
      const token = tokens.secretFor('telegram')
      result = await telegramGetChat(token, dest.handle)
    }
    next[at] = connectorStore.destinationOf({
      ...dest,
      status: result.status,
      code: result.code || '',
      detail: result.detail || '',
      ...(name === 'telegram' && result.data ? { handle: String(result.data.id ?? dest.handle) } : {}),
      checkedAt: new Date().toISOString(),
    })
  }
  saveDestinations(workspace, name, next)
  return destinations({ workspace, connector: name })
}

/** Save the Telegram bot token after getMe accepts it. */
async function saveTelegramToken({ workspace, token } = {}) {
  ensureInstalled(workspace, 'telegram')
  const value = String(token || '').trim()
  if (!value) throw coded('message-token', 'Paste a Telegram bot token first.')
  const me = await telegramGetMe(value)
  tokens.setSecret('telegram', value)
  return { ...destinations({ workspace, connector: 'telegram' }), bot: { id: me.id, username: me.username || '', name: me.first_name || '' } }
}

/* ── outbox receipts ───────────────────────────────────────────────── */

const outboxFile = (workspace) => path.join(workspaces.open(workspace).path, OUTBOX_FILE)

function readOutbox(workspace) {
  const file = outboxFile(workspace)
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { schema: 1, drafts: [] }
    throw coded('message-outbox', `${OUTBOX_FILE} could not be read (${error.message}).`)
  }
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed?.drafts)) throw new Error('no draft list')
    return { schema: 1, drafts: parsed.drafts.filter((entry) => entry && typeof entry === 'object' && entry.id) }
  } catch (error) {
    throw coded('message-outbox', `${OUTBOX_FILE} is not readable JSON (${String(error.message).slice(0, 120)}) — fix or move it first.`)
  }
}

function saveOutboxEntry(workspace, entry) {
  const data = readOutbox(workspace)
  const at = data.drafts.findIndex((row) => row.id === entry.id)
  entry.updatedAt = new Date().toISOString()
  if (at < 0) data.drafts.push(entry)
  else data.drafts[at] = entry
  workspaces.writeJson(outboxFile(workspace), data)
  return entry
}

/** Read every message receipt recorded in `<ws>/outbox.json` (newest first). */
function receipts({ workspace, connector = '', destination = '' } = {}) {
  return readOutbox(workspace)
    .drafts.filter(
      (row) =>
        row.kind === 'message' &&
        row.state !== 'waiting' &&
        (!connector || row.connector === connector) &&
        (!destination || row.destination === destination),
    )
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
}

/* ── the one send verb ─────────────────────────────────────────────── */

/** Deliver one already-validated part. Returns `{ id, url }`. */
async function deliverPart({ workspace, connector, destination, text }) {
  const name = connectorOf(connector)
  const dest = findDestination(workspace, name, destination)
  if (!dest) throw coded('message-destination', 'That destination is not on the connector page any more — add it again.')
  if (dest.status === 'gone' || dest.status === 'cannot reach') {
    throw coded('message-destination', `${dest.name} is ${wordOf(dest)} — nothing was sent.`)
  }
  const body = String(text ?? '')
  if (name === 'discord') {
    const secret = tokens.secretFor(`discord:${dest.id}`)
    if (!secret) throw coded('message-destination', `${dest.name} has no webhook credential on this machine — Replace it on the Discord connector page.`)
    const url = webhook.assertWebhook(secret)
    let answer
    try {
      answer = await webhook.send(url, { content: body }, { userAgent: USER_AGENT, wait: true })
    } catch (error) {
      const problem = coded('message-network', String(error?.message || error))
      problem.status = error?.status || 0
      throw problem
    }
    const id = String(answer?.id || `discord-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`)
    const webhookUrl =
      answer?.guild_id && answer?.channel_id && answer?.id
        ? `https://discord.com/channels/${answer.guild_id}/${answer.channel_id}/${answer.id}`
        : ''
    return { id, url: webhookUrl, destination: dest.id, destinationName: dest.name }
  }
  const token = tokens.secretFor('telegram')
  if (!token) throw coded('message-token', 'Paste a Telegram bot token on the Telegram connector page first.')
  const chatId = String(dest.handle || '').trim()
  if (!chatId) throw coded('message-chat', `${dest.name} has no Telegram chat id.`)
  let response
  let result
  try {
    response = await fetch(telegramUrl(token, 'sendMessage'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': USER_AGENT },
      body: JSON.stringify({ chat_id: chatId, text: body }),
    })
    const raw = await response.text().catch(() => '')
    try {
      result = raw ? JSON.parse(raw) : null
    } catch {
      result = null
    }
  } catch (error) {
    throw coded('message-network', `Telegram could not be reached: ${String(error?.message || error)}`)
  }
  if (!response.ok || !result?.ok) {
    const failure = telegramFailure(response, result, '')
    const problem = coded('message-network', `Telegram refused the message — ${failure.code} ${failure.detail}${failure.description ? `: ${failure.description}` : ''}`)
    problem.status = Number(failure.code) || response.status
    throw problem
  }
  const id = String(result.result?.message_id ?? `telegram-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`)
  return { id, url: '', destination: dest.id, destinationName: dest.name }
}

/**
 * `message.send` — prepare, deliver in order and record the receipt.
 *
 * Each part is saved the moment the provider answers, and a part that already
 * has an id is never sent again. A failing part stops the chain before the next.
 */
async function send({ workspace, connector, destination, text, parts, id = '', automation = '', runId = '', runStartedAt = '', by = 'person' } = {}) {
  const name = connectorOf(connector)
  ensureInstalled(workspace, name)
  const dest = findDestination(workspace, name, destination)
  if (!dest) {
    throw coded('message-destination', 'No destination is picked — add one on the Discord or Telegram connector page, then choose it here.')
  }
  const problem = destinationProblem(workspace, name, dest.id)
  if (problem) throw coded('message-destination', `That destination cannot be used — ${problem}.`)
  const bodies = prepareParts(name, { text, parts })
  const receiptId = String(id || `message:${name}:${crypto.randomBytes(6).toString('hex')}`)
  const now = () => new Date().toISOString()
  const entry = {
    id: receiptId,
    kind: 'message',
    connector: name,
    destination: dest.id,
    destinationName: dest.name,
    automation: String(automation || ''),
    runId: String(runId || ''),
    runStartedAt: String(runStartedAt || ''),
    account: '',
    artifact: '',
    createdAt: now(),
    updatedAt: '',
    state: 'sending',
    parts: bodies.map((body) => ({ text: body, id: '', url: '', postedAt: '', error: '' })),
    edited: false,
    refused: null,
    auto: null,
    error: '',
    by: String(by || 'person'),
    publishedAt: '',
    discardedAt: '',
  }
  saveOutboxEntry(workspace, entry)
  for (const [index, part] of entry.parts.entries()) {
    if (part.id) continue
    try {
      const sent = await deliverPart({ workspace, connector: name, destination: dest.id, text: part.text })
      part.id = String(sent.id || '')
      part.url = String(sent.url || '')
      part.postedAt = now()
      part.error = ''
      saveOutboxEntry(workspace, entry)
    } catch (failure) {
      const said = String(failure?.message || failure).slice(0, 300)
      part.error = said
      entry.state = 'failed'
      entry.error = entry.parts.length > 1 ? `part ${index + 1}: ${said}` : said
      saveOutboxEntry(workspace, entry)
      return receiptOf(entry)
    }
  }
  entry.state = 'published'
  entry.publishedAt = now()
  entry.error = ''
  saveOutboxEntry(workspace, entry)
  return receiptOf(entry)
}

function receiptOf(entry) {
  return {
    ok: entry.state === 'published',
    id: entry.id,
    connector: entry.connector,
    destination: entry.destination,
    destinationName: entry.destinationName,
    state: entry.state,
    parts: entry.parts,
    error: entry.error || '',
    at: entry.publishedAt || entry.updatedAt || entry.createdAt || '',
  }
}

/** Retry a recorded message entry: a part with an id is never sent again. */
async function retryEntry({ workspace, entry } = {}) {
  if (!entry || entry.kind !== 'message') throw coded('message-entry', 'That entry is not a recorded message.')
  const dest = findDestination(workspace, entry.connector, entry.destination)
  if (!dest) throw coded('message-destination', 'That destination is not on the connector page any more.')
  const problem = destinationProblem(workspace, entry.connector, dest.id)
  if (problem) throw coded('message-destination', `That destination cannot be used — ${problem}.`)
  entry.state = 'sending'
  entry.error = ''
  saveOutboxEntry(workspace, entry)
  for (const [index, part] of entry.parts.entries()) {
    if (part.id) continue
    try {
      const sent = await deliverPart({ workspace, connector: entry.connector, destination: dest.id, text: part.text })
      part.id = String(sent.id || '')
      part.url = String(sent.url || '')
      part.postedAt = new Date().toISOString()
      part.error = ''
      saveOutboxEntry(workspace, entry)
    } catch (failure) {
      const said = String(failure?.message || failure).slice(0, 300)
      part.error = said
      entry.state = 'failed'
      entry.error = entry.parts.length > 1 ? `part ${index + 1}: ${said}` : said
      saveOutboxEntry(workspace, entry)
      return receiptOf(entry)
    }
  }
  entry.state = 'published'
  entry.publishedAt = new Date().toISOString()
  saveOutboxEntry(workspace, entry)
  return receiptOf(entry)
}

/** Retry a receipt by its id, for the connector page's failed-send state. */
async function retryReceipt({ workspace, id } = {}) {
  const entry = readOutbox(workspace).drafts.find((row) => row.id === String(id || '') && row.kind === 'message')
  if (!entry) throw coded('message-entry', 'That receipt is not in the workspace Outbox any more.')
  return retryEntry({ workspace, entry })
}

module.exports = {
  CONNECTORS,
  LIMITS,
  MAX_PARTS,
  OUTBOX_FILE,
  bodyOf,
  codePoints,
  overLabel,
  splitText,
  checkPart,
  checkParts,
  prepareParts,
  wordOf,
  selectable,
  destinations,
  findDestination,
  destinationProblem,
  addDestination,
  replaceDestination,
  removeDestination,
  testDestination,
  saveTelegramToken,
  receipts,
  readOutbox,
  saveOutboxEntry,
  deliverPart,
  send,
  retryEntry,
  retryReceipt,
  receiptOf,
}
