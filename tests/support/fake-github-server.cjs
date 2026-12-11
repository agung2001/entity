#!/usr/bin/env node
/**
 * The fake GitHub (`fake-github.cjs`) over HTTP, for a manual pass of the review
 * loop on a scratch profile (ENTITY-111):
 *
 *   node tests/support/fake-github-server.cjs [port] [seed.json]      # default 18768
 *   ENTITY_GITHUB_API_ORIGIN=http://127.0.0.1:18768 npm run demo -- --port 5299
 *
 * `seed.json` is `{ "pulls": [{ "repo": "acme/storefront", "number": 214, "title",
 * "body", "head": { "ref", "sha" }, "labels": ["orca:needs-review"] }] }`. The pull
 * requests' heads must exist in the repository the loop clones
 * (`ENTITY_REVIEW_GIT_URL`). `GET /__state` prints every PR's labels and comments.
 * Nothing is written to disk.
 */
const fs = require('node:fs')
const http = require('node:http')
const { createFakeGithub } = require('./fake-github.cjs')

const port = Number(process.argv[2]) || 18768
const hub = createFakeGithub()
if (process.argv[3]) {
  for (const pr of JSON.parse(fs.readFileSync(process.argv[3], 'utf8')).pulls || []) hub.addPull(pr.repo || 'acme/storefront', pr)
}

http
  .createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    if (req.url === '/__state') {
      const out = {}
      for (const [name, repo] of hub.repos) {
        out[name] = [...repo.pulls.entries()].map(([number, pr]) => ({ number, labels: pr.labels.map((row) => row.name), comments: repo.comments.get(number) }))
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(out, null, 2))
      return
    }
    const body = Buffer.concat(chunks).toString('utf8')
    const answer = await hub.fetch(`http://127.0.0.1:${port}${req.url}`, { method: req.method, body: body || undefined })
    res.writeHead(answer.status, { 'Content-Type': 'application/json' })
    res.end(await answer.text())
    console.log(`${req.method} ${req.url} → ${answer.status}`)
  })
  .listen(port, '127.0.0.1', () => console.log(`fake GitHub on http://127.0.0.1:${port}`))
