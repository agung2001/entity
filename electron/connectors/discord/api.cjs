/**
 * Discord's write-only transport.
 *
 * A Discord incoming webhook is bound to one channel and cannot read history or
 * post as a bot, so the connector is a destination list plus one send verb. The
 * sender itself is the release broadcast's sender (`scripts/broadcast-release.mjs`):
 * one implementation for Discord's 2 000-character content limit, `429 retry_after`
 * and 5xx retries.
 */
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const SITE = 'https://discord.com'
const TEXT_MAX = 2000
const MAX_PARTS = 5
const FETCH_TIMEOUT_MS = 20_000

const text = (value, max = 200) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const clean = (value) => String(value ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim()
const lengthOf = (value) => [...String(value || '')].length

function coded(code, message, extra = {}) {
  const error = new Error(message)
  error.code = code
  Object.assign(error, extra)
  return error
}

/** The release script's sender, loaded once. It stays ESM because CI runs it. */
let senderPromise = null
function sender() {
  if (!senderPromise) {
    const script = path.join(__dirname, '..', '..', '..', 'scripts', 'broadcast-release.mjs')
    senderPromise = import(pathToFileURL(script).href)
  }
  return senderPromise
}

/** The same rule the release script applies before a webhook is ever called. */
function assertWebhook(url) {
  let parsed
  try {
    parsed = new URL(String(url || '').trim())
  } catch {
    throw coded('discord-webhook', 'That is not a Discord webhook URL.')
  }
  if (parsed.protocol !== 'https:') throw coded('discord-webhook', 'A Discord webhook URL must start with https://.')
  if (!/(^|\.)discord(app)?\.com$/.test(parsed.hostname)) {
    throw coded('discord-webhook', `That host (${parsed.hostname}) is not a discord.com host — nothing was sent.`)
  }
  if (!parsed.pathname.startsWith('/api/webhooks/')) {
    throw coded('discord-webhook', 'A Discord webhook URL must have a /api/webhooks/ path — nothing was sent.')
  }
  return parsed.toString()
}

function webhookInfo(url) {
  const cleanUrl = assertWebhook(url)
  const parsed = new URL(cleanUrl)
  const parts = parsed.pathname.split('/').filter(Boolean)
  return {
    url: cleanUrl,
    id: text(parts[2], 80),
    token: text(parts[3], 200),
    hint: `…${String(url || '').trim().slice(-4)}`,
  }
}

function saidOf(raw, status) {
  try {
    const parsed = JSON.parse(String(raw || ''))
    const said = parsed?.message || parsed?.error || parsed?.detail
    if (said) return text(said, 300)
  } catch {
    /* a non-JSON page is still a status */
  }
  return `HTTP ${status}`
}

/** A webhook's own metadata. One GET; it posts nothing. */
async function testWebhook(webhook) {
  const info = webhookInfo(webhook)
  let response
  try {
    response = await fetch(info.url, {
      method: 'GET',
      headers: { Accept: 'application/json', 'user-agent': 'entity-discord-connector' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
  } catch {
    throw coded('discord-upstream', 'Discord did not answer within 20 seconds.')
  }
  const raw = await response.text().catch(() => '')
  if (response.status === 404) {
    throw coded('discord-gone', 'gone · 404 · deleted — Discord says this webhook no longer exists.', { status: 404, reason: 'deleted' })
  }
  if (!response.ok) {
    throw coded('discord-upstream', `Discord refused the webhook check: ${response.status} ${saidOf(raw, response.status)}`, { status: response.status })
  }
  let body = {}
  try {
    body = raw ? JSON.parse(raw) : {}
  } catch {
    throw coded('discord-upstream', 'Discord returned an unreadable webhook payload.')
  }
  if (!body || typeof body !== 'object') throw coded('discord-upstream', 'Discord returned an empty webhook payload.')
  return {
    id: text(body.id, 80) || info.id,
    name: text(body.name, 120) || text(body.channel_id, 80) || 'Discord channel',
    channel: text(body.channel_id, 80),
    guild: text(body.guild_id, 80),
    type: Number(body.type) || 1,
    hint: info.hint,
  }
}

/** The message body exactly as typed: line breaks survive, nothing is truncated. */
function checkText(value) {
  const body = clean(value)
  if (!body) throw coded('discord-empty', 'A message cannot be empty. Write the message first.')
  const length = lengthOf(body)
  if (length > TEXT_MAX) {
    throw coded(
      'discord-too-long',
      `That message is ${length} characters and Discord allows ${TEXT_MAX}. Nothing was sent — cut ${length - TEXT_MAX}.`,
      { length, limit: TEXT_MAX },
    )
  }
  return body
}

function checkParts(values) {
  const list = Array.isArray(values) ? values : [values]
  if (!list.length) throw coded('discord-empty', 'A message needs at least one part.')
  if (list.length > MAX_PARTS) {
    throw coded('discord-parts', `Discord sends at most ${MAX_PARTS} parts. Nothing was sent.`, { parts: list.length, max: MAX_PARTS })
  }
  return list.map((value, index) => {
    try {
      return checkText(value)
    } catch (problem) {
      if (problem?.code === 'discord-too-long') {
        throw coded(problem.code, `Part ${index + 1}: ${problem.message}`, {
          length: problem.length,
          limit: problem.limit,
          part: index + 1,
        })
      }
      throw coded(problem?.code || 'discord-empty', `Part ${index + 1}: ${problem?.message || 'it is not a message.'}`, {
        part: index + 1,
      })
    }
  })
}

function errorOf(problem, fallback = 'Discord did not accept the message.') {
  const status = Number(problem?.status) || 0
  const raw = String(problem?.body || problem?.message || '')
  if (status === 404) {
    return coded('discord-gone', 'gone · 404 · deleted — the webhook was deleted in Discord.', {
      status: 404,
      reason: 'deleted',
      attempts: problem?.attempts,
      retries: problem?.retries,
      waitedMs: problem?.waitedMs,
    })
  }
  if (status === 429) {
    return coded('discord-rate-limit', 'still rate-limited — not sent', {
      status: 429,
      reason: 'rate-limited',
      retryAfterMs: Number(problem?.retryAfterMs) || 0,
      attempts: problem?.attempts,
      retries: problem?.retries,
      waitedMs: problem?.waitedMs,
    })
  }
  const said = saidOf(raw, status || 'error')
  return coded('discord-upstream', status ? `Discord refused the message (${status}): ${said}` : String(problem?.message || fallback), {
    status,
    attempts: problem?.attempts,
    retries: problem?.retries,
    waitedMs: problem?.waitedMs,
  })
}

async function sendOne({ webhook, text: draft, guild = '', channel = '' } = {}) {
  const info = webhookInfo(webhook)
  const body = checkText(draft)
  const script = await sender()
  let sent
  try {
    sent = await script.sendWebhook(info.url, { content: body }, { quiet: true, wait: true })
  } catch (problem) {
    throw errorOf(problem)
  }
  const message = sent?.body && typeof sent.body === 'object' ? sent.body : {}
  const id = text(message.id, 80)
  if (!id) {
    throw coded('discord-upstream', 'Discord accepted the message but returned no id, so it cannot be linked.', {
      attempts: sent?.attempts,
      retries: sent?.retries,
      waitedMs: sent?.waitedMs,
    })
  }
  const channelId = text(message.channel_id, 80) || text(channel, 80)
  const guildId = text(guild, 80)
  const url = `${SITE}/channels/${guildId || '@me'}/${channelId || 'unknown'}/${id}`
  return {
    id,
    url,
    channel: channelId,
    guild: guildId,
    attempts: sent?.attempts || 1,
    retries: sent?.retries || 0,
    waitedMs: sent?.waitedMs || 0,
    lastWaitMs: sent?.lastWaitMs || 0,
    text: body,
  }
}

module.exports = {
  SITE,
  TEXT_MAX,
  MAX_PARTS,
  FETCH_TIMEOUT_MS,
  text,
  clean,
  lengthOf,
  coded,
  assertWebhook,
  webhookInfo,
  testWebhook,
  checkText,
  checkParts,
  sendOne,
}
