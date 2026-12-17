/**
 * Telegram's Bot API transport: one bot token, write-only sends to chats.
 *
 * `getMe` verifies the token, `getChat` names a chat before it is written, and
 * `sendMessage` is the one write. The token never appears in an error message or
 * a URL returned to the renderer. Long messages are split into at most five
 * parts (4 096 characters each) and sent in order.
 */
const SITE = 'https://t.me'
const TEXT_MAX = 4096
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

const origin = () => String(process.env.ENTITY_TELEGRAM_ORIGIN || 'https://api.telegram.org').replace(/\/+$/, '')

async function call(token, method, body = {}) {
  const value = String(token || '').trim()
  if (!value) throw coded('telegram-token', 'Telegram needs a bot token first.')
  const url = `${origin()}/bot${value}/${method}`
  let response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
  } catch {
    throw coded('telegram-upstream', 'Telegram did not answer within 20 seconds.')
  }
  const raw = await response.text().catch(() => '')
  let parsed = null
  try {
    parsed = raw ? JSON.parse(raw) : null
  } catch {
    parsed = null
  }
  if (!response.ok || parsed?.ok === false) {
    const status = Number(parsed?.error_code) || response.status
    const description = text(parsed?.description, 300) || `HTTP ${response.status}`
    const code = status === 401 ? 'telegram-token' : 'telegram-upstream'
    throw coded(code, `Telegram refused the request (${status}): ${description}`, {
      status,
      description,
      telegramCode: status,
    })
  }
  return parsed?.result
}

const getMe = (token) => call(token, 'getMe', {})
const getChat = (token, chatId) => call(token, 'getChat', { chat_id: String(chatId || '').trim() })
const sendMessage = (token, chatId, value) =>
  call(token, 'sendMessage', {
    chat_id: /^-?\d+$/.test(String(chatId || '').trim()) ? Number(chatId) : String(chatId || '').trim(),
    text: value,
    disable_web_page_preview: true,
  })

/** Split one message into 4 096-character chunks, never cutting an emoji. */
function splitMessage(value) {
  const body = clean(value)
  if (!body) throw coded('telegram-empty', 'A message cannot be empty. Write the message first.')
  const chars = [...body]
  const chunks = []
  for (let at = 0; at < chars.length; at += TEXT_MAX) chunks.push(chars.slice(at, at + TEXT_MAX).join(''))
  if (chunks.length > MAX_PARTS) {
    throw coded(
      'telegram-too-long',
      `That message becomes ${chunks.length} parts and Telegram sends at most ${MAX_PARTS}. Nothing was sent.`,
      { parts: chunks.length, max: MAX_PARTS, limit: TEXT_MAX },
    )
  }
  return chunks
}

function checkParts(values) {
  const list = Array.isArray(values) ? values : [values]
  const parts = []
  for (const value of list) {
    for (const chunk of splitMessage(value)) parts.push(chunk)
    if (parts.length > MAX_PARTS) {
      throw coded('telegram-too-long', `Telegram sends at most ${MAX_PARTS} parts. Nothing was sent.`, {
        parts: parts.length,
        max: MAX_PARTS,
        limit: TEXT_MAX,
      })
    }
  }
  return parts
}

function failureOf(problem) {
  const status = Number(problem?.status) || Number(problem?.telegramCode) || 0
  const said = String(problem?.description || problem?.message || 'Telegram refused the message.')
  const reason = /not enough rights|CHAT_ADMIN_REQUIRED|not an admin|administrator|can't post|not a member of the channel/i.test(said)
    ? 'not admin'
    : /blocked|not a member|can't initiate|chat not found|deactivated|kicked|user is deactivated/i.test(said)
      ? 'blocked'
      : 'refused'
  const state = reason === 'not admin' ? 'cannot-post' : reason === 'blocked' ? 'unreachable' : 'failed'
  const label = reason === 'not admin' ? 'cannot post' : reason === 'blocked' ? 'cannot reach' : 'failed'
  return coded(
    problem?.code === 'telegram-token' ? 'telegram-token' : state === 'failed' ? 'telegram-upstream' : `telegram-${reason === 'not admin' ? 'not-admin' : 'blocked'}`,
    `${label} · ${status || 'error'} · ${reason} — ${said}`,
    { status, reason, state, description: said },
  )
}

function linkOf(chat, id) {
  const username = String(chat?.username || '').replace(/^@/, '')
  if (username) return `${SITE}/${username}/${id}`
  const chatId = String(chat?.chatId || chat?.id || '')
  if (chatId.startsWith('@')) return `${SITE}/${chatId.slice(1)}/${id}`
  const numeric = chatId.replace(/^-100/, '').replace(/^-/, '')
  return numeric ? `${SITE}/c/${numeric}/${id}` : `${SITE}/`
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
  call,
  getMe,
  getChat,
  sendMessage,
  splitMessage,
  checkParts,
  failureOf,
  linkOf,
}
