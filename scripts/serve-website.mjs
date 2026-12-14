#!/usr/bin/env node
/**
 * Serve the built marketing site — the Vite multi-page app under `website/`, with every
 * page it builds — so a change can be looked at in a browser without opening the file
 * from disk.
 *
 *   npm run website:build             # write website/dist/
 *   npm run website                   # http://localhost:5185/
 *   npm run website -- --port 5299    # start looking at 5299
 *   npm run website -- --lan          # 0.0.0.0, for a phone on the same network
 *
 * A post's generated images are not in `dist` — the build empties it — so
 * `/blog/media/*` is served from `MEDIA_DIR` (default `website-media/`).
 *
 * A port that is already taken is not an error: the listener moves to the next free
 * one and prints where it landed, like `npm run design`, because a stale socket must
 * not be able to stop the command.
 *
 * The handler is `server/static.cjs` — the same one the server build serves `dist/`
 * with — so the MIME table, the traversal guard and the cache headers are not a second
 * copy here. Nothing outside `website/dist/` and `MEDIA_DIR/` is reachable: those are
 * the two roots, so a page cannot ask for `../package.json` however it spells the path.
 */
import http from 'node:http'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const WEBSITE = path.join(ROOT, 'website', 'dist')
/* Generated images are not in `dist` (the build empties it), so locally they are
   served from their own directory — the same split the image makes with nginx. */
const MEDIA = path.resolve(ROOT, process.env.MEDIA_DIR || 'website-media')
const { createStatic } = createRequire(import.meta.url)('../server/static.cjs')

const args = process.argv.slice(2)
const argOf = (name, fallback = '') => {
  const at = args.indexOf(name)
  return at >= 0 ? args[at + 1] : fallback
}

if (args.includes('--help') || args.includes('-h')) {
  console.log(`
  npm run website [-- --port <n>] [-- --lan]

    --port <n>   start looking here (default 5185, or $PORT);
                 a taken port moves to the next free one, like npm run dev
    --lan        bind 0.0.0.0 instead of loopback, and print the address to use
`)
  process.exit(0)
}

const PORT = Number(argOf('--port', process.env.PORT || 5185))
const LAN = args.includes('--lan')

if (!Number.isInteger(PORT) || PORT <= 0 || PORT > 65535) {
  console.error(`[website] --port needs a number between 1 and 65535, not "${argOf('--port')}"`)
  process.exit(1)
}

/* `spa: false` — one page per entry and its assets, no router, so a path this folder
   does not have falls through to the site's own 404 document, not to the index again. */
const files = createStatic({ distDir: WEBSITE, spa: false })
const media = createStatic({ distDir: MEDIA, spa: false })

if (!files.hasBuild()) {
  console.error(
    `[website] ${path.join('website', 'dist', 'index.html')} is missing — run \`npm run website:build\` first.`,
  )
  process.exit(1)
}

/* The site's own 404 document, read once like `hasBuild`: a rebuild means restarting
   this server, which was already true of every page it serves. */
let notFound = null
try {
  notFound = readFileSync(path.join(WEBSITE, '404.html'))
} catch {
  notFound = null
}

function handle(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  if (files.serve(req, res, url)) return

  if (url.pathname.startsWith('/blog/media/')) {
    const inner = new URL(url.pathname.slice('/blog/media'.length), 'http://localhost')
    if (media.serve(req, res, inner)) return
  }

  if (notFound) {
    res.statusCode = 404
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.setHeader('cache-control', 'no-cache')
    res.end(req.method === 'HEAD' ? undefined : notFound)
    return
  }

  res.statusCode = 404
  res.setHeader('content-type', 'text/plain; charset=utf-8')
  res.setHeader('cache-control', 'no-cache')
  res.end(`no ${url.pathname} in website/dist/\n`)
}

/* The port is a preference, not a promise — the same rule `vite.config.js` states for
   `npm run dev`, where the bound port is what gets reported. `localhost` is two
   addresses, so a port is free only when both loopback families take it; binding one
   would print a URL that can open a *different* server. `--lan` binds `0.0.0.0`. */
const HOSTS = LAN ? ['0.0.0.0'] : ['127.0.0.1', '::1']
const MAX_TRIES = 20

function listen(port, attempt = 0) {
  const servers = HOSTS.map(() => http.createServer(handle))
  let pending = servers.length
  let settled = false

  const report = () => {
    if (port !== PORT) console.log(`[website] ${PORT} was taken, so this is ${port}`)
    console.log(`[website] url http://localhost:${port}/`)
    if (LAN) console.log(`[website] lan http://<your-ip>:${port}/ (bound to 0.0.0.0)`)
    else console.log('[website] localhost only — pass -- --lan to open it from another device')
    console.log('[website] ctrl-c to stop')
  }

  const giveUp = (error) => {
    if (settled) return
    settled = true
    for (const server of servers) server.close(() => {})
    if (error.code === 'EADDRINUSE' && attempt < MAX_TRIES && port < 65535) {
      listen(port + 1, attempt + 1)
      return
    }
    if (error.code === 'EADDRINUSE') {
      console.error(`[website] ${MAX_TRIES + 1} ports from ${PORT} are all taken — pass one yourself:`)
      console.error('[website]   npm run website -- --port <n>')
    } else {
      console.error(`[website] cannot listen on ${port}: ${error.message}`)
    }
    process.exit(1)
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
          report()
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
        report()
      }
    })
  })
}

listen(PORT)
