#!/usr/bin/env node
/**
 * The fake YouTrack (`fake-youtrack.cjs`) over HTTP, for a manual pass on a scratch
 * profile: point a workspace's `mcp.json` `youtrack` server at it and Dispatch
 * writes here instead of to a real tracker.
 *
 *   node tests/support/fake-youtrack-server.cjs [port]      # default 18765
 *
 *   mcp.json → "youtrack": { "type": "http", "url": "http://127.0.0.1:18765/mcp",
 *                            "headers": { "Authorization": "Bearer any-test-token" } }
 *
 * Projects `ACME` and `DEMO` exist. `GET /__issues` prints what was filed. Every
 * timer and socket is this process's own; nothing is written to disk.
 */
const http = require('node:http')
const { createFakeYouTrack } = require('./fake-youtrack.cjs')

const port = Number(process.argv[2]) || 18765
const tracker = createFakeYouTrack()

http
  .createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    if (req.url === '/__issues') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify([...tracker.issues.values()], null, 2))
      return
    }
    const body = Buffer.concat(chunks).toString('utf8')
    const answer = await tracker.fetch(`http://127.0.0.1:${port}${req.url}`, {
      method: req.method,
      headers: { Authorization: req.headers.authorization || '' },
      body: body || undefined,
    })
    res.writeHead(answer.status, { 'Content-Type': 'application/json' })
    res.end(await answer.text())
    console.log(`${req.method} ${req.url} → ${answer.status}`)
  })
  .listen(port, '127.0.0.1', () => console.log(`fake YouTrack on http://127.0.0.1:${port} (ACME, DEMO)`))
