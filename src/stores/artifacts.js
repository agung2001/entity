/**
 * Workspace artifacts are files under `<ws>/artifacts`. The renderer only sees
 * metadata and, on demand, text or a data URL; it never gets a filesystem path.
 */
import { reactive } from 'vue'
import { call, onRunEvent } from '@/composables/localBridge'
import { createReadCache, signatureOf } from '@/lib/artifact-read-cache'
import { hub } from '@/stores/hub'

export const artifacts = reactive({
  loading: false,
  loaded: false,
  error: '',
  workspace: '',
  path: '',
  items: [],
  /* The rail's filter, in the store rather than in the panel: the artifact page
     is a route, so pressing a scope would otherwise reset it on navigation. */
  scope: 'personal',
  counts: { personal: 0, shared: 0 },
  /* How many times the bytes this window read have been declared not-current.
     A surface that painted an artifact remembers the generation it painted at
     and asks again when this moves. It is bumped only when an entry was really
     dropped, so a turn that saved nothing costs no re-read. */
  revision: 0,
})

/* Read-once-per-version cache. A thread renders its attached screenshots and
   documents every time it is opened; re-reading a data URL over the call table
   for each visit is pure waste. The entry is stamped with the file's own
   signature, so a harness that rewrites the file in place is a miss rather than
   yesterday's bytes — see `src/lib/artifact-read-cache.js`. */
const reads = createReadCache({ limit: 24 })
const readKey = (workspace, id) => `${workspace}:${id}`

/* Anything painted from the cache is now a claim about a version that moved. */
function readsMoved() {
  artifacts.revision += 1
}

function forgetRead(workspace, id) {
  if (id) {
    if (reads.drop(readKey(workspace, id))) readsMoved()
    return
  }
  if (reads.dropWhere((key) => key.startsWith(`${workspace}:`))) readsMoved()
}

/**
 * The version of an artifact this window knows the file to be — `modifiedAt:size`
 * from the shelf row, empty while the shelf has not been read.
 *
 * A read answers with bytes from *some* version; asking for a file the shelf has
 * already moved on from is how the cache would re-serve the turn before. An
 * empty signature means the shelf has not been read yet and cannot contradict
 * the entry.
 */
export function artifactSignature(id) {
  if (!id || artifacts.workspace !== hub.workspace) return ''
  return signatureOf(artifacts.items.find((entry) => entry.id === id))
}

/**
 * A shelf read is the only thing in this window that knows a file changed
 * without the window writing it — a harness revising its own output, the sync
 * engine, a script. An entry stamped with an older version must go, or the next
 * mount would paint bytes that are no longer on disk.
 */
function forgetStaleReads(workspace) {
  if (artifacts.workspace !== workspace) return
  const current = new Map(artifacts.items.map((item) => [item.id, signatureOf(item)]))
  const prefix = `${workspace}:`
  const dropped = reads.dropWhere((key, entry) => {
    if (!key.startsWith(prefix)) return false
    const now = current.get(key.slice(prefix.length))
    /* A row the shelf no longer lists keeps its entry: reading it again answers
       "no longer exists", which the card already knows how to say. */
    return Boolean(now) && Boolean(entry.signature) && entry.signature !== now
  })
  if (dropped) readsMoved()
}

export function resetArtifacts() {
  artifacts.loading = false
  artifacts.loaded = false
  artifacts.error = ''
  artifacts.workspace = ''
  artifacts.path = ''
  artifacts.items = []
  artifacts.counts = { personal: 0, shared: 0 }
  if (reads.clear()) readsMoved()
}

/* ── a file written outside this window ────────────────────────────────
   The workspace watcher names the paths that changed, `artifacts/` included: a
   turn in another window, a render script, the sync engine. Those bytes are not
   the ones cached, so the entries the event names go and their surfaces ask
   again. One subscription per window, the shape `runs.js` uses; the shelf reload
   is debounced because a render batch is a dozen writes. */
let streaming = false
let reloadTimer = 0

/* `artifacts/design/page/index.html` (or the same suffix inside a personal
   root) → `design/page/index.html`, the id the read cache is keyed by. */
function changedArtifactIds(paths) {
  const ids = new Set()
  for (const file of paths || []) {
    const path = String(file || '')
    const at = path.indexOf('artifacts/')
    if (at < 0) continue
    const id = path.slice(at + 'artifacts/'.length)
    if (id) ids.add(id)
  }
  return [...ids]
}

function scheduleShelfReload() {
  clearTimeout(reloadTimer)
  reloadTimer = setTimeout(() => {
    reloadTimer = 0
    if (!artifacts.loaded || artifacts.workspace !== hub.workspace) return
    loadArtifacts(hub.workspace).catch(() => {})
  }, 400)
}

function ensureArtifactStream() {
  if (streaming) return
  streaming = true
  try {
    onRunEvent((event) => {
      if (event?.kind !== 'workspace-changed') return
      if (event.workspace !== hub.workspace) return
      const ids = changedArtifactIds(event.paths)
      if (!ids.length) return
      /* Only the files the event names: a render batch of fifteen screenshots
         must not make every other card in the window ask again. */
      for (const id of ids) forgetRead(hub.workspace, id)
      /* A turn of this window settles through `refreshArtifacts`, which reads
         the shelf once; re-walking it for every screenshot it saves would be
         the same work forty times. */
      if (Object.keys(hub.chat.sending || {}).length) return
      scheduleShelfReload()
    })
  } catch {
    /* no stream in this build: the turn-done refresh still covers the shelf */
    streaming = false
  }
}

/**
 * Take back the files nobody shared.
 *
 * The shared tree is what an export and a remote sync carry, and it used to fill
 * two ways: `share()` (a rename plus an index entry) and anything that wrote a
 * path under `artifacts/` directly — an agent told to leave its screenshot on
 * "the workspace artifact shelf", a render script, a hand-run command. Those
 * files were never shared, but they sat in the shared tree and a colleague got
 * them on the next sync. The store moves them to the personal root, where every
 * other unshared file lives; nothing is deleted, and a name the person already
 * has is kept as `<name>-2`.
 *
 * Run once per workspace from the shelf's own read, not on a timer: the moment
 * somebody looks at their artifacts is the moment to fix them.
 */
const adopted = new Set()

export async function adoptUnclaimedArtifacts(workspace = hub.workspace) {
  if (!workspace || adopted.has(workspace)) return null
  adopted.add(workspace)
  try {
    const result = await call('artifact.adopt', { workspace })
    if (result?.adopted?.length) {
      /* A file that changed shelf changes the list and the counts. */
      artifacts.loaded = false
      forgetRead(workspace)
    }
    return result
  } catch {
    /* the read below still answers; a failed adoption is not a failed shelf */
    return null
  }
}

export async function loadArtifacts(workspace = hub.workspace) {
  if (!workspace) {
    resetArtifacts()
    return []
  }
  ensureArtifactStream()
  /* Before the list, so the counts the panel paints are the ones it kept. */
  await adoptUnclaimedArtifacts(workspace)
  if (artifacts.workspace !== workspace) {
    artifacts.items = []
    artifacts.path = ''
  }
  artifacts.loading = true
  artifacts.error = ''
  try {
    const data = await call('artifact.list', { workspace })
    artifacts.workspace = workspace
    artifacts.path = data?.path || ''
    artifacts.items = data?.items || []
    artifacts.counts = data?.counts || { personal: 0, shared: 0 }
    artifacts.loaded = true
    forgetStaleReads(workspace)
    return artifacts.items
  } catch (error) {
    artifacts.error = error?.message || 'Could not read the workspace artifacts.'
    artifacts.workspace = workspace
    artifacts.items = []
    artifacts.loaded = false
    return []
  } finally {
    artifacts.loading = false
  }
}

function bytesToBase64(buffer) {
  const bytes = new Uint8Array(buffer)
  const chunk = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export async function uploadArtifact(file) {
  const buffer = await file.arrayBuffer()
  const dataUrl = `data:${file.type || 'application/octet-stream'};base64,${bytesToBase64(buffer)}`
  const item = await call('artifact.upload', {
    workspace: hub.workspace,
    name: file.name,
    dataUrl,
  })
  await loadArtifacts()
  forgetRead(hub.workspace, item?.id)
  return item
}

export async function saveTextArtifact(name, text) {
  const item = await call('artifact.saveText', {
    workspace: hub.workspace,
    name,
    text,
  })
  await loadArtifacts()
  return item
}

export async function readArtifact(id) {
  const workspace = hub.workspace
  const key = readKey(workspace, id)
  const signature = artifactSignature(id)
  const hit = reads.get(key, signature)
  if (hit !== undefined) return hit
  const value = await call('artifact.read', { workspace, id })
  reads.set(key, signatureOf(value) || signature, value)
  return value
}

/** A `.dashboard` file checked by the main process, with its sibling history. */
export async function readDashboard(id) {
  return call('artifact.dashboard', { workspace: hub.workspace, id })
}

/**
 * Re-read the shelf after a turn.
 *
 * The harness may have rewritten files in place, so the bytes this window read
 * earlier can be the version from before the turn. `loadArtifacts` compares
 * every row's signature with what the cache holds and drops only the entries
 * that moved, bumping `artifacts.revision` — a turn that saved nothing keeps
 * its read-once memory, and a turn that revised a screenshot makes the next
 * paint read that one file again.
 */
export async function refreshArtifacts(workspace = hub.workspace) {
  if (workspace !== hub.workspace) {
    /* nothing on screen belongs to that room: the entries cannot be validated
       against a shelf this window is not reading, so they go */
    forgetRead(workspace)
    return null
  }
  return loadArtifacts(workspace)
}

export async function downloadArtifact(id) {
  return call('artifact.download', { workspace: hub.workspace, id })
}

export async function removeArtifact(id) {
  const result = await call('artifact.remove', { workspace: hub.workspace, id })
  forgetRead(hub.workspace, id)
  await loadArtifacts()
  return result
}

/**
 * Erase part of the shelf, from settings → Artifacts.
 *
 * `scope` is `shared` (`artifacts/` with its archive and its trash), `personal`
 * (this account's `.personal/<account>/artifacts/`) or `all`. The main process
 * removes the files; the window re-reads the shelf it was showing, so the counts,
 * the rail panel and the open preview cannot keep naming a file that is gone.
 */
export async function eraseArtifacts(scope = 'all') {
  const result = await call('artifact.eraseAll', { workspace: hub.workspace, scope })
  forgetRead(hub.workspace)
  hub.artifact.open = ''
  await loadArtifacts()
  return result
}

/** Both scope moves are the same shape: write the index, then re-read the shelf
 *  so the counts and the row's place come from the store, not from here. */
async function moveScope(channel, id) {
  const item = await call(channel, { workspace: hub.workspace, id })
  forgetRead(hub.workspace, id)
  await loadArtifacts()
  return item
}

export async function shareArtifact(id) {
  return moveScope('artifact.share', id)
}

export async function unshareArtifact(id) {
  return moveScope('artifact.unshare', id)
}

/**
 * Whether a row is the signed-in member's own. A personal file always is; a
 * shared one answers with the owner the store stamped, compared to the account
 * this window is signed in as. Used by the shelf's row and the artifact bar so
 * the two cannot disagree about who owns a file.
 *
 * The email decides, never the name: a display name is editable in this very
 * window, so matching it would draw every owner's controls to anyone who typed
 * that name into their profile. The name fallback covers an artifact stamped
 * before the email was, read against a profile that has no email either.
 */
export function ownsArtifact(item) {
  if (!item || item.scope !== 'shared') return true
  const owner = item.owner || {}
  const email = String(owner.email || '').toLowerCase()
  const mine = String(hub.account?.email || hub.session?.email || '').toLowerCase()
  if (email) return Boolean(mine) && email === mine
  if (mine) return false
  const username = String(hub.account?.username || hub.session?.user || '').toLowerCase()
  return Boolean(username) && String(owner.name || '').toLowerCase() === username
}

/**
 * Save an editor draft back to the artifact it came from. The read cache for
 * that id is dropped, so the next open sees the bytes that are now on disk.
 */
export async function writeArtifactText(id, text) {
  const item = await call('artifact.writeText', {
    workspace: hub.workspace,
    id,
    text,
  })
  forgetRead(hub.workspace, id)
  await loadArtifacts()
  return item
}

export async function revealArtifact(id) {
  return call('artifact.reveal', { workspace: hub.workspace, id })
}

/**
 * Open an artifact with the verb its extension allows (`editor`, `browser`).
 * The server re-checks the verb against the file's own capabilities, so a dead
 * button here is a message, never a shell.
 */
export async function openArtifact(id, how) {
  return call('artifact.open', { workspace: hub.workspace, id, how })
}
