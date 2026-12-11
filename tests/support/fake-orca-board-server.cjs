#!/usr/bin/env node
/**
 * A fake server orca-board over HTTP, for a manual pass on a scratch profile
 * (ENTITY-111): point Entity at it with `ENTITY_ORCA_BOARD_ORIGIN` and the server
 * executor's spawn, Refresh and Check talk to this instead of a real server — no
 * ssh, no agents.
 *
 *   node tests/support/fake-orca-board-server.cjs [port] [youtrack origin]
 *   ENTITY_ORCA_BOARD_ORIGIN=http://127.0.0.1:18767 npm run demo -- --port 5299
 *
 * Routes, the server board's own: `GET /api/health` (role `server`),
 * `POST /api/spawn {parent, repo}` → a job, `GET /api/spawn/:id` → the job with its
 * clusters. With a fake YouTrack origin (`fake-youtrack-server.cjs`), a job's
 * clusters are the issues that relate to its parent, two to a cluster, and every
 * second cluster has opened a pull request. Nothing is written to disk.
 */
const http = require('node:http')

const port = Number(process.argv[2]) || 18767
const youtrack = process.argv[3] || ''
const jobs = new Map()
let nextId = 41

async function issuesOf(parent) {
  if (!youtrack) return []
  try {
    const all = await (await fetch(`${youtrack.replace(/\/+$/, '')}/__issues`)).json()
    return all.filter((issue) => (issue.links || []).includes(parent)).map((issue) => issue.idReadable || issue.key || issue.id)
  } catch {
    return []
  }
}

async function view(job) {
  const issues = await issuesOf(job.parent)
  const clusters = []
  for (let i = 0; i < issues.length; i += 2) {
    const n = clusters.length
    clusters.push({
      name: ['checkout', 'cart', 'images', 'pricing', 'search'][n % 5],
      key: `storefront-${n + 1}`,
      issues: JSON.stringify(issues.slice(i, i + 2)),
      status: n % 2 === 0 ? 'pr-opened' : 'running',
      pr: n % 2 === 0 ? 214 + n : null,
      error: null,
    })
  }
  return { ...job, status: clusters.length ? 'running' : 'proposing', clusters }
}

const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

http
  .createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const url = new URL(req.url, `http://127.0.0.1:${port}`)
    console.log(`${req.method} ${url.pathname}`)
    if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { role: 'server', host: 'build-1', version: '0.0.1' })
    if (req.method === 'POST' && url.pathname === '/api/spawn') {
      if (req.headers['x-orca-board'] !== '1') return send(res, 403, { error: 'missing X-Orca-Board header' })
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      if (!/^[A-Z][A-Z0-9]+-\d+$/.test(String(body.parent || ''))) return send(res, 400, { error: 'parent must be an issue id' })
      const running = [...jobs.values()].find((job) => job.parent === body.parent)
      if (running) return send(res, 409, { error: 'a job is already running for this parent', id: running.id })
      const job = { id: (nextId += 1), parent: body.parent, repo: String(body.repo || ''), status: 'fetching' }
      jobs.set(job.id, job)
      return send(res, 201, job)
    }
    const match = /^\/api\/spawn\/(\d+)$/.exec(url.pathname)
    if (req.method === 'GET' && match) {
      const job = jobs.get(Number(match[1]))
      return job ? send(res, 200, await view(job)) : send(res, 404, { error: 'job not found' })
    }
    return send(res, 404, { error: 'not found' })
  })
  .listen(port, '127.0.0.1', () => console.log(`fake orca-board (server) on http://127.0.0.1:${port}`))
