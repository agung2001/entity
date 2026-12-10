#!/usr/bin/env node
/**
 * The fake Threads (`fake-threads.cjs`) over HTTP, for a manual pass on a scratch
 * profile: start the app with `ENTITY_THREADS_ORIGIN` pointing here, paste any
 * token on the Threads connector page, and a Post to Threads automation publishes
 * here instead of to Meta.
 *
 *   node tests/support/fake-threads-server.cjs [port] [username]   # 18766, avery
 *   ENTITY_THREADS_ORIGIN=http://127.0.0.1:18766 npm run demo -- --port 5299 --keep
 *
 * `GET /__posts` prints what was posted; `POST /__fail?publish=1` makes the next
 * publish fail after its container exists (the case Retry must resume, not repeat).
 * Nothing is written to disk.
 */
const http = require('node:http')
const { createFakeThreads } = require('./fake-threads.cjs')

const port = Number(process.argv[2]) || 18766
const username = String(process.argv[3] || 'avery')
const threads = createFakeThreads({ username })

http
  .createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const url = new URL(req.url, `http://127.0.0.1:${port}`)
    if (url.pathname === '/__posts') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify([...threads.posts.values()], null, 2))
      return
    }
    if (url.pathname === '/__fail') {
      for (const [kind, count] of url.searchParams) threads.failing[kind] = Number(count) || 0
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(threads.failing))
      return
    }
    const body = Buffer.concat(chunks).toString('utf8')
    const answer = await threads.fetch(url.href, {
      method: req.method,
      headers: { authorization: req.headers.authorization || '' },
      body: body || undefined,
    })
    res.writeHead(answer.status, { 'Content-Type': 'application/json' })
    res.end(await answer.text())
    console.log(`${req.method} ${url.pathname} → ${answer.status}`)
  })
  .listen(port, '127.0.0.1', () => console.log(`fake Threads on http://127.0.0.1:${port} (@${username})`))
