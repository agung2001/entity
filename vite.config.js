import { fileURLToPath, URL } from 'node:url'
import { createRequire } from 'node:module'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

const require = createRequire(import.meta.url)
/* The same modules the Electron main process uses. One parser, one runner, one
   call table — the browser dev server and the packaged app cannot drift apart. */
const ELECTRON_DIR = fileURLToPath(new URL('./electron/', import.meta.url))
const RPC_PATH = require.resolve('./electron/rpc.cjs')
const WATCH_PATH = require.resolve('./electron/workspace-watch.cjs')
const STORE_PATH = require.resolve('./electron/workspace-store.cjs')
const REGISTRY_PATH = require.resolve('./electron/child-registry.cjs')
const REMOTE_SYNC_PATH = require.resolve('./electron/remote-sync.cjs')

/** Resolved each time: the dev server drops `electron/*.cjs` from the module
    cache on edit, and a cached registry would forget processes it still owns. */
function registry() {
  return require(REGISTRY_PATH)
}

/**
 * Local data for `npm run dev` (and `npm run preview`).
 *
 * In Electron the renderer goes through the preload bridge. In a plain browser
 * there is no bridge, so the Vite server mounts the same call table at
 * `POST /__entity/call` and streams run events at `GET /__entity/events`.
 * These routes exist only in the dev/preview server; a static deploy has none of
 * them, and the renderer shows an honest empty state instead of inventing data.
 */
/**
 * The browser has no Electron shell, so the dev server performs the same
 * actions: reveal a file, open a folder, open a web link, open VS Code. A
 * missing binary rejects, which reaches the renderer as an honest toast
 * instead of a button that looks alive and does nothing.
 *
 * `spawn` is used directly (never a shell) so a path with spaces or `&` is one
 * argument to the program, not syntax.
 */
function runDetached(cmd, args) {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true })
    } catch (error) {
      reject(error)
      return
    }
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

function revealFile(file) {
  const target = path.resolve(String(file || ''))
  if (process.platform === 'darwin') return runDetached('open', ['-R', target])
  if (process.platform === 'win32') return runDetached('explorer.exe', ['/select,', target])
  return runDetached('xdg-open', [path.dirname(target)])
}

function openFolder(dir) {
  const target = path.resolve(String(dir || ''))
  if (process.platform === 'win32') return runDetached('explorer.exe', [target])
  if (process.platform === 'darwin') return runDetached('open', [target])
  return runDetached('xdg-open', [target])
}

function openExternal(url) {
  const target = String(url || '')
  if (!/^https?:\/\//i.test(target)) throw new Error('Only web links can be opened here.')
  if (process.platform === 'win32') {
    return runDetached('rundll32.exe', ['url.dll,FileProtocolHandler', target])
  }
  if (process.platform === 'darwin') return runDetached('open', [target])
  return runDetached('xdg-open', [target])
}

/** The editor reports success by exiting 0; a missing app must not look opened. */
function runToExit(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 8000, windowsHide: true }, (error) => {
      if (error) return reject(error)
      resolve()
    })
  })
}

/**
 * Open a folder (or file) in VS Code. `newWindow` matters when the target is a
 * *second checkout of the same repository* — a review worktree beside the person's
 * own: reusing the window would replace the project they are working in.
 */
async function openInEditor(target, { newWindow = false } = {}) {
  const flag = newWindow ? '--new-window' : '--reuse-window'
  const candidates = []
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || ''
    candidates.push(['code.cmd', [flag, target]])
    if (local) {
      candidates.push([
        path.join(local, 'Programs', 'Microsoft VS Code', 'Code.exe'),
        [flag, target],
      ])
    }
  } else if (process.platform === 'darwin') {
    candidates.push(['code', [flag, target]])
    candidates.push(['open', ['-a', 'Visual Studio Code', target]])
  } else {
    candidates.push(['code', [flag, target]])
    candidates.push(['code-insiders', [flag, target]])
  }

  for (const [cmd, args] of candidates) {
    try {
      await runToExit(cmd, args)
      return { editor: 'vscode', app: cmd }
    } catch {
      /* try the next route */
    }
  }
  throw new Error(
    'VS Code was not found. Install it and make the `code` command available, then try again.',
  )
}

function localDataPlugin() {
  /** live SSE responses — one per open window */
  const clients = new Set()
  let rpc = null
  let watcher = null

  /** one SSE frame per event, to every open window */
  function push(event) {
    if (event?.kind === 'workspace-changed' && event.workspace) {
      try {
        require(REMOTE_SYNC_PATH).noteLocalChange(event.workspace)
      } catch {
        /* reported by the next poll */
      }
    }
    const line = `data: ${JSON.stringify(event)}\n\n`
    for (const res of clients) {
      try {
        res.write(line)
      } catch {
        clients.delete(res)
      }
    }
  }

  function getRpc() {
    if (rpc) return rpc
    const { createRpc } = require(RPC_PATH)
    rpc = createRpc({
      emit: push,
      reveal: revealFile,
      openPath: openFolder,
      openExternal,
      openInEditor,
      /* `npm run dev` runs on this machine, for this user; the shared server
         build is the one that must never hand out a shell. */
      terminal: true,
    })
    return rpc
  }

  /**
   * The same watch the packaged app runs, so `npm run dev` in a browser behaves
   * like the window: an agent editing its own file reloads the list here too.
   */
  function startWatcher() {
    if (watcher) return
    const { watchWorkspaces } = require(WATCH_PATH)
    const { WORKSPACES_DIR } = require(STORE_PATH)
    watcher = watchWorkspaces({ root: WORKSPACES_DIR, emit: push })
  }

  async function resetRpc() {
    try {
      await rpc?.closeAll('reload')
    } catch {
      /* the dev server is reloading anyway */
    }
    rpc = null
    /* A reload must also take down what the old call table started: the new
       module instances have no handle on those children, and a dev server that
       leaks a harness per edit is the same bug as leaking one per quit. */
    try {
      await registry().stopAll({ graceMs: 1500 })
    } catch {
      /* the next spawn still journals, so a crash is covered */
    }
    for (const key of Object.keys(require.cache)) {
      /* The registry keeps the live-child map; re-requiring it would start a new
         instance that does not know which pids this process still owns. */
      if (key.startsWith(ELECTRON_DIR) && key !== REGISTRY_PATH) delete require.cache[key]
    }
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0
      const chunks = []
      req.on('data', (chunk) => {
        size += chunk.length
        /* a prompt is text; 2 MB is far more than any of these calls needs */
        if (size > 2 * 1024 * 1024) {
          reject(new Error('Request body too large.'))
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      req.on('error', reject)
    })
  }

  function mount(middlewares) {
    middlewares.use(async (req, res, next) => {
      let url
      try {
        url = new URL(req.url || '/', 'http://localhost')
      } catch {
        return next()
      }
      if (!url.pathname.startsWith('/__entity/')) return next()

      const send = (status, payload) => {
        res.statusCode = status
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.end(JSON.stringify(payload))
      }

      try {
        if (url.pathname === '/__entity/events') {
          res.statusCode = 200
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.setHeader('Connection', 'keep-alive')
          res.write(': connected\n\n')
          clients.add(res)
          req.on('close', () => clients.delete(res))
          return
        }

        if (url.pathname === '/__entity/call' && req.method === 'POST') {
          const raw = await readBody(req)
          let payload = {}
          try {
            payload = raw ? JSON.parse(raw) : {}
          } catch {
            return send(400, { ok: false, error: 'Malformed JSON body.' })
          }
          const result = await getRpc().call(payload?.fn, payload?.args)
          return send(result.ok ? 200 : 400, result)
        }

        /* Compatibility reads: the same data the call table returns. */
        if (url.pathname === '/__entity/ssh-hosts') {
          const result = await getRpc().call('ssh.hosts')
          return send(200, result.data)
        }
        if (url.pathname === '/__entity/ssh-probe') {
          const alias = url.searchParams.get('alias') || ''
          if (!alias) return send(400, { error: 'alias is required' })
          const result = await getRpc().call('ssh.probe', { alias })
          return send(200, result.data)
        }
        if (url.pathname === '/__entity/skills') {
          const result = await getRpc().call('skills.scan')
          return send(200, result.data)
        }
        if (url.pathname === '/__entity/skill') {
          const result = await getRpc().call('skills.read', {
            harness: url.searchParams.get('harness') || '',
            name: url.searchParams.get('name') || '',
          })
          if (!result.data) return send(404, { error: 'skill not found' })
          return send(200, result.data)
        }
        return send(404, { error: 'unknown local endpoint' })
      } catch (error) {
        return send(500, { ok: false, error: String(error?.message || error) })
      }
    })
  }

  /**
   * Whatever ends the process — Ctrl-C, a restart, `server.close()`, a crash
   * that still runs exit handlers — stops the children this server started.
   * The journal covers the case where none of that runs.
   */
  function installShutdown(server, logger) {
    try {
      const reaped = registry().reapOrphans({ log: (line) => logger.info(`[entity] ${line}`) })
      if (reaped.length) logger.info(`[entity] reaped ${reaped.length} orphaned child process(es)`)
    } catch {
      /* an unreadable temp directory is not a reason to refuse to serve */
    }

    const shutdown = () => {
      try {
        rpc?.closeAll('shutdown')
      } catch {
        /* still stop what the registry knows about */
      }
      try {
        registry().stopAllSync()
      } catch {
        /* nothing left to stop */
      }
    }
    server.httpServer?.once('close', shutdown)
    /* Vite's CLI owns SIGINT/SIGTERM and closes the server; this handler is the
       path that survives even when the event loop is being torn down. */
    process.once('exit', shutdown)
  }

  return {
    name: 'entity-local-data',
    configureServer(server) {
      mount(server.middlewares)
      startWatcher()
      installShutdown(server, server.config.logger)

      /* electron/*.cjs sits outside the module graph; drop it when it changes so
         `/__entity/*` reflects the edit without restarting the server. */
      server.watcher.add(ELECTRON_DIR)
      server.watcher.on('change', (file) => {
        if (file.startsWith(ELECTRON_DIR)) void resetRpc()
      })
    },
    configurePreviewServer(server) {
      mount(server.middlewares)
      /* `npm run preview` runs the same call table, so it can start the same
         harnesses. It gets the same cleanup, not a lesser one. */
      installShutdown(server, server.config.logger)
    },
  }
}

// `base: './'` keeps asset paths relative so the built app also loads from
// the `file://` protocol inside Electron.
export default defineConfig({
  base: './',
  plugins: [vue(), localDataPlugin()],
  resolve: {
    /* One copy of the CodeMirror core. `codemirror` imports `@codemirror/state`
       statically while `CodeEditor.vue` imports it dynamically, and the bundler
       emitted a chunk for each — so `EditorState.readOnly` came from a class the
       extension set had never seen and the editor refused to start
       ("Unrecognized extension value in extension set … multiple instances of
       @codemirror/state"). Deduping resolves both specifiers to one module, in
       the dev pre-bundle and in `dist/`. */
    dedupe: ['@codemirror/state'],
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    // Deliberately not Vite's default 5173, which other projects tend to hold.
    // strictPort is off: with a port clash Vite moves to the next free one, and
    // `scripts/dev-desktop.mjs` reads the port that was actually bound.
    port: Number(process.env.VITE_DEV_PORT) || 5183,
    strictPort: false,
    // Vite answers a request only when its `Host` header is localhost or a
    // literal IP, so `npm run dev:lan` on a phone is served only if the name in
    // the QR is allowed by name. `.ts.net` is every tailnet's MagicDNS suffix
    // (one length-prefixed label per tailnet), which is exactly the one host a
    // phone arrives as; the Tailscale panel sets
    // `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS` to this machine's suffix and Vite
    // merges it on top of this list. Still no wildcard over the internet: a bare
    // `true` would allow any Host, and that is the DNS-rebinding hole this
    // setting exists to close.
    allowedHosts: ['.ts.net'],
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
