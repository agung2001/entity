#!/usr/bin/env node
/**
 * Serve the design gallery — the static shape pages under `design/` — so they can
 * be read in a browser while you work on a component.
 *
 *   npm run design                    # http://localhost:5184/
 *   npm run design -- --port 5299     # start looking at 5299
 *   npm run design -- --lan           # 0.0.0.0, for a phone on the same network
 *
 * A port that is already taken is not an error: the listener moves to the next
 * free one and prints where it landed, because a second dev server or a stale
 * browser socket must not be able to stop the command.
 *
 * The pages have no build step and open from `file://`; this exists so a click
 * from one page to the next, `entity-mark.js` and the browser's own key handling
 * behave the way they will in the app. The handler is `server/static.cjs` — the
 * same one the server build serves `dist/` with — so the MIME table, the
 * traversal guard and directory → `index.html` are not a second copy here.
 *
 * Nothing outside `design/` is reachable: the root is that one directory, so a
 * page cannot ask for `../package.json` however it spells the path.
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DESIGN = path.join(ROOT, 'design')
const { createStatic } = createRequire(import.meta.url)('../server/static.cjs')

const args = process.argv.slice(2)
const argOf = (name, fallback = '') => {
  const at = args.indexOf(name)
  return at >= 0 ? args[at + 1] : fallback
}

if (args.includes('--help') || args.includes('-h')) {
  console.log(`
  npm run design [-- --port <n>] [-- --lan]

    --port <n>   start looking here (default 5184, or $PORT);
                 a taken port moves to the next free one, like npm run dev
    --lan        bind 0.0.0.0 instead of 127.0.0.1, and print the address to use
`)
  process.exit(0)
}

const PORT = Number(argOf('--port', process.env.PORT || 5184))
const LAN = args.includes('--lan')

if (!Number.isInteger(PORT) || PORT <= 0 || PORT > 65535) {
  console.error(`[design] --port needs a number between 1 and 65535, not "${argOf('--port')}"`)
  process.exit(1)
}

/* `spa: false` — the gallery has no router, so a path it does not have is a 404
   rather than the index again. */
const files = createStatic({ distDir: DESIGN, spa: false })

if (!files.hasBuild()) {
  console.error(`[design] ${path.join('design', 'index.html')} is missing — nothing to serve.`)
  process.exit(1)
}

/** The pages on disk, so the one-line summary and the 404 agree with the folder. */
const PAGES = fs
  .readdirSync(DESIGN)
  .filter((name) => name.endsWith('.html') && name !== 'index.html')
  .map((name) => name.replace(/\.html$/, ''))
  .sort()

function handle(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  if (files.serve(req, res, url)) return
  res.statusCode = 404
  res.setHeader('content-type', 'text/plain; charset=utf-8')
  res.setHeader('cache-control', 'no-cache')
  res.end(`no ${url.pathname} in design/\n\npages: ${PAGES.join(', ')}\n`)
}

/* The port is a preference, not a promise — the same rule `vite.config.js` states
   for `npm run dev`, where `strictPort` is off and the bound port is what gets
   reported. Another dev server, a second copy of this one, or a browser holding
   5184 must not turn `npm run design` into an error message.

   `localhost` is two addresses, and binding only `127.0.0.1` is how this command
   printed a URL that opened a *different* server: a Vite that had `[::1]:5184`
   left `127.0.0.1:5184` free, the bind succeeded, and `http://localhost:5184/`
   resolved to the Vite. So a port is free only when both loopback families take
   it, and the gallery listens on both. `--lan` binds `0.0.0.0`, like `dev:lan`. */
const HOSTS = LAN ? ['0.0.0.0'] : ['127.0.0.1', '::1']
const MAX_TRIES = 20

function listen(port, attempt = 0) {
  const servers = HOSTS.map(() => http.createServer(handle))
  let pending = servers.length
  let settled = false

  const giveUp = (error) => {
    if (settled) return
    settled = true
    for (const server of servers) server.close(() => {})
    if (error.code === 'EADDRINUSE' && attempt < MAX_TRIES && port < 65535) {
      listen(port + 1, attempt + 1)
      return
    }
    if (error.code === 'EADDRINUSE') {
      console.error(`[design] ${MAX_TRIES + 1} ports from ${PORT} are all taken — pass one yourself:`)
      console.error('[design]   npm run design -- --port <n>')
      process.exit(1)
    }
    if (error.code === 'EACCES') {
      console.error(`[design] port ${port} needs a privilege this user does not have.`)
      process.exit(1)
    }
    throw error
  }

  servers.forEach((server, index) => {
    const host = HOSTS[index]
    server.once('error', (error) => {
      /* A machine with IPv6 switched off has no `::1`; that is not a clash. */
      if (host === '::1' && (error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT')) {
        if (settled) return
        pending -= 1
        if (pending === 0) {
          settled = true
          report(port)
        }
        return
      }
      giveUp(error)
    })
    server.listen(port, host, () => {
      if (settled) return
      pending -= 1
      if (pending === 0) {
        settled = true
        report(port)
      }
    })
  })
}

function report(bound) {
  console.log(`[design] design/ — ${PAGES.length} pages beside the index, no build step`)
  if (bound !== PORT) console.log(`[design] ${PORT} was taken, so this is ${bound}`)
  console.log(`[design] url http://localhost:${bound}/`)
  if (LAN) console.log(`[design] lan http://<your-ip>:${bound}/ (bound to 0.0.0.0)`)
  else console.log('[design] localhost only — pass -- --lan to open it from another device')
  console.log('[design] ctrl-c to stop')
}

listen(PORT)
