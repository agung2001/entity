/**
 * A fake Threads Graph API, as an injectable `fetch` — the Outbox tests publish
 * to this and never to Meta.
 *
 * It answers the calls `electron/connectors/threads/publish.cjs` makes (create a
 * container, publish it, read the permalink back) plus the two the account card
 * makes when a token is pasted and renewed (`GET /v1.0/me`, `GET
 * /refresh_access_token`), and records every request so a test can count posts.
 *
 * `fail.publish = n` refuses the next n `threads_publish` calls **after** the
 * container exists — the case a retry must resume rather than repeat.
 *
 * The data is invented: the account is `avery`, permalinks live under
 * `threads.example.test`.
 */
function createFakeThreads({ username = 'avery', fail = {} } = {}) {
  const containers = new Map()
  const posts = new Map()
  const requests = []
  const failing = { ...fail }
  let next = 17_900_000_000_000_000n

  const reply = (status, body) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const take = (kind) => {
    if (failing[kind] > 0) {
      failing[kind] -= 1
      return true
    }
    return false
  }
  const newId = () => String((next += 1n))

  async function fetch(input, init = {}) {
    const url = new URL(String(input))
    const method = String(init.method || 'GET').toUpperCase()
    const form = new URLSearchParams(String(init.body || ''))
    const token = form.get('access_token') || url.searchParams.get('access_token') || String(init.headers?.authorization || '').replace(/^Bearer\s+/i, '')
    requests.push({ method, path: url.pathname, form: Object.fromEntries(form) })
    if (!token) return reply(400, { error: { message: 'An access token is required.', code: 190 } })

    if (method === 'GET' && url.pathname === '/refresh_access_token') {
      return reply(200, { access_token: token, token_type: 'bearer', expires_in: 5_184_000 })
    }
    if (method === 'GET' && url.pathname === '/access_token') {
      return reply(200, { access_token: token, token_type: 'bearer', expires_in: 5_184_000 })
    }
    if (method === 'GET' && url.pathname === '/v1.0/me') {
      return reply(200, { id: '1000000000000001', username })
    }
    if (method === 'POST' && url.pathname === '/v1.0/me/threads') {
      if (take('container')) return reply(400, { error: { message: 'The container was refused.' } })
      const id = newId()
      containers.set(id, { id, text: form.get('text') || '', replyTo: form.get('reply_to_id') || '', published: '' })
      return reply(200, { id })
    }
    if (method === 'POST' && url.pathname === '/v1.0/me/threads_publish') {
      const container = containers.get(form.get('creation_id') || '')
      if (!container) return reply(400, { error: { message: 'That container does not exist.' } })
      if (container.published) return reply(400, { error: { message: 'That container is already published.' } })
      if (take('publish')) return reply(500, { error: { message: 'An unexpected error has occurred. Please retry your request later.' } })
      const id = newId()
      container.published = id
      const shortcode = `Fk${id.slice(-8)}`
      posts.set(id, { id, text: container.text, replyTo: container.replyTo, permalink: `https://threads.example.test/@${username}/post/${shortcode}` })
      return reply(200, { id })
    }
    const read = /^\/v1\.0\/(\d+)$/.exec(url.pathname)
    if (method === 'GET' && read && posts.has(read[1])) {
      return reply(200, { id: read[1], permalink: posts.get(read[1]).permalink })
    }
    return reply(404, { error: { message: 'no such route' } })
  }

  return { fetch, posts, containers, requests, failing }
}

module.exports = { createFakeThreads }
