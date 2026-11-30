/**
 * Watch `~/.entity/workspaces` so the window notices files it did not write.
 *
 * An agent rewriting its own instructions through the CLI is one writer; a
 * person with `$EDITOR` is another; `git checkout` is a third. The three-readers
 * promise in `entity-store.cjs` only holds if the window stops believing its
 * last read, and re-reading on a timer is both wasteful and laggy.
 *
 * Two filters keep this from becoming a load source:
 *   - only the paths that change what a run *is* — `entities/`, `skills/`,
 *     `workspace.json`, `mcp.json`. Run logs (`runs/*.jsonl`) are appended every
 *     50 ms during a run and must never wake the renderer.
 *   - one event per workspace per quiet period, because a single write is
 *     several filesystem events on macOS.
 */
const fs = require('node:fs')

/* Every live watcher, so a directory move can detach them all first. */
const running = new Set()

const RELEVANT = [
  /^entities\/.+\.md$/,
  /^skills\//,
  /^workspace\.json$/,
  /^mcp\.json$/,
  /* Artifacts are not read by the entity list, but they are part of a remote
     workspace. Including them here is what makes a local artifact edit push
     without waiting for the six-hour poll. The renderer reload is debounced and
     cheap; the sync pass hashes only changed files. */
  /^artifacts\//,
  /* Thread create/rename/delete from another window. Writes during a turn are
     frequent, so the renderer debounces the list reload and skips it while a
     turn of its own is running. */
  /^chats\//,
  /* A pinned run asking to copy into another workspace. Without this the
     request lands on disk and the window never shows the consent card. */
  /^pending-clone\.json$/,
  /* The same for a run proposing an instruction rewrite. */
  /^pending-write\.json$/,
]

/** `<id>/entities/foo.md` → `{ id, rest }` */
function split(relative) {
  const normalised = String(relative || '').replace(/\\/g, '/')
  const at = normalised.indexOf('/')
  if (at < 0) return { id: normalised, rest: '' }
  return { id: normalised.slice(0, at), rest: normalised.slice(at + 1) }
}

function relevant(rest) {
  return RELEVANT.some((pattern) => pattern.test(rest))
}

function watchWorkspaces({ root, emit = () => {}, onChange = () => {}, debounceMs = 250 } = {}) {
  let watcher = null
  let timer = null
  const pending = new Map()

  function flush() {
    timer = null
    const batch = [...pending.entries()]
    pending.clear()
    for (const [workspace, paths] of batch) {
      const sorted = [...paths].sort()
      /* The main process keeps derived caches of this same tree (the artifact
         shelf a thread attaches from). A writer outside this process is the one
         case it cannot notice itself, so the event is the notice. */
      try {
        onChange({ workspace, paths: sorted })
      } catch {
        /* a listener is not allowed to starve the window of the event */
      }
      emit({ kind: 'workspace-changed', workspace, paths: sorted })
    }
  }

  function attach() {
    if (watcher) return
    try {
      /* recursive is macOS/Windows only; elsewhere this throws and the window
         falls back to re-reading on navigation, which it already does. */
      watcher = fs.watch(root, { recursive: true }, (_event, file) => {
        const { id, rest } = split(file)
        if (!id || id.startsWith('.')) return
        if (!relevant(rest)) return
        if (!pending.has(id)) pending.set(id, new Set())
        pending.get(id).add(rest)
        if (timer) return
        timer = setTimeout(flush, debounceMs)
      })
      watcher.on('error', () => {
        /* a watcher that dies is not a reason to take the app down */
        try {
          watcher.close()
        } catch {
          /* already closed */
        }
        watcher = null
      })
    } catch {
      watcher = null
    }
  }

  function detach() {
    clearTimeout(timer)
    timer = null
    try {
      watcher?.close()
    } catch {
      /* nothing to close */
    }
    watcher = null
  }

  attach()

  const api = {
    close() {
      detach()
      pending.clear()
      running.delete(api)
    },
    watching: () => Boolean(watcher),
    /* Detach the OS handle without forgetting the watcher. Windows refuses to
       rename a directory that `fs.watch(..., { recursive: true })` has open,
       so a workspace id change has to happen with nothing watching the tree. */
    pause() {
      if (!watcher) return false
      detach()
      return true
    },
    resume() {
      attach()
      if (pending.size && !timer) timer = setTimeout(flush, debounceMs)
    },
  }
  running.add(api)
  return api
}

/**
 * Run `fn` with every watcher detached, then reattach.
 *
 * Windows refuses to rename a directory that `fs.watch(..., { recursive: true })`
 * has open, so a workspace id change has to happen while nothing watches the
 * tree. Other platforms rename fine with the watcher live, so this is a plain
 * call there — the macOS FSEvents stream is never interrupted for a move it does
 * not need.
 */
function withoutWatching(fn) {
  if (process.platform !== 'win32') return fn()
  const paused = []
  for (const watcher of running) {
    if (watcher.pause()) paused.push(watcher)
  }
  try {
    return fn()
  } finally {
    for (const watcher of paused) watcher.resume()
  }
}

module.exports = { watchWorkspaces, withoutWatching, split, relevant }
