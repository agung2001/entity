/**
 * The one Discord webhook sender this app has.
 *
 * `scripts/broadcast-release.mjs` and the Discord message connector both need the
 * same two facts: which URLs are real Discord webhooks, and how to retry the
 * answers Discord asks for (429 with `retry_after`, 5xx). Keeping the sender here
 * means the broadcast script imports it instead of carrying a second copy.
 */
const USER_AGENT = 'entity-message'
const MAX_ATTEMPTS = 4

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Strip a webhook URL's query string before it can reach a log line. */
function safeUrl(url) {
  try {
    const parsed = new URL(String(url))
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return '(unparseable webhook URL)'
  }
}

/**
 * Refuse anything that is not an https Discord webhook URL. This runs before any
 * request is made, in the release broadcaster and in the connector's send verb.
 */
function assertWebhook(url) {
  let parsed
  try {
    parsed = new URL(String(url))
  } catch {
    throw new Error('DISCORD_WEBHOOK_URL is not a URL')
  }
  if (parsed.protocol !== 'https:') throw new Error('DISCORD_WEBHOOK_URL must be https')
  if (!/(^|\.)discord(app)?\.com$/i.test(parsed.hostname)) {
    throw new Error(`DISCORD_WEBHOOK_URL is not a discord.com host (${parsed.hostname})`)
  }
  if (!parsed.pathname.startsWith('/api/webhooks/')) {
    throw new Error('DISCORD_WEBHOOK_URL is not a webhook path')
  }
  return parsed.toString()
}

/**
 * One webhook POST, with the retries Discord asks for: 429 carries a
 * `retry_after` in seconds, 5xx is worth another try, everything else 4xx is our
 * own mistake and retrying only wastes the rate limit.
 *
 * Answers the parsed JSON body when there is one (a `?wait=true` post answers the
 * created message with its id), otherwise `{ ok: true, status }`.
 */
async function send(webhookUrl, payload, { userAgent = USER_AGENT, wait = false, log = null } = {}) {
  const target = new URL(webhookUrl)
  if (wait) target.searchParams.set('wait', 'true')
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const response = await fetch(target.toString(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': userAgent },
      body: JSON.stringify(payload),
    })

    if (response.ok) {
      if (log) log(`sent to ${safeUrl(webhookUrl)}`)
      const raw = await response.text().catch(() => '')
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      return body && typeof body === 'object' ? body : { ok: true, status: response.status }
    }

    const text = await response.text().catch(() => '')
    const retryable = response.status === 429 || response.status >= 500
    if (!retryable || attempt === MAX_ATTEMPTS) {
      const error = new Error(`Discord refused the payload: ${response.status} ${response.statusText} ${text}`.trim())
      error.status = response.status
      try {
        error.body = text ? JSON.parse(text) : null
      } catch {
        error.body = null
      }
      throw error
    }

    let waitMs = attempt * 2000
    if (response.status === 429) {
      let retryAfter = Number(response.headers.get('retry-after')) || 0
      if (!retryAfter) {
        try {
          retryAfter = Number(JSON.parse(text || '{}').retry_after ?? 0)
        } catch {
          retryAfter = 0
        }
      }
      if (retryAfter > 0) waitMs = Math.ceil(retryAfter * 1000)
    }
    if (log) log(`attempt ${attempt} failed (${response.status}); retrying in ${waitMs}ms`)
    await sleep(waitMs)
  }
}

module.exports = { USER_AGENT, MAX_ATTEMPTS, safeUrl, assertWebhook, send }
