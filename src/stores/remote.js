/**
 * Remote connections, as the window sees them.
 *
 * The sync itself runs in the main process (or the Vite data server); this store
 * only asks for status, starts a manual pass, and turns streamed
 * `remote-sync` events into a toast and a badge. The token never crosses into
 * the renderer — it lives in `<workspace>/.remote.token` on disk.
 */
import { reactive } from 'vue'
import { call, onRunEvent } from '@/composables/localBridge'
import { toast } from '@/stores/hub'
import { loadWorkspaceList } from '@/stores/workspaces'

export const remote = reactive({
  loaded: false,
  loading: false,
  error: '',
  /** workspace id → the public connection state */
  items: {},
  /** workspace id → a connection this workspace had before disconnecting */
  previous: {},
  /** workspace id → the findings that stopped the last sync */
  findings: {},
  /** workspace id → what the running pass is doing (phase, done, total, startedAt) */
  progress: {},
  /** one action at a time; values are `connect`, `sync:<id>`, `approve:<id>` */
  busy: '',
  /** the workspace whose remote panel is open */
  panel: '',
  /** true on the shared-server build: remote sync is a client feature */
  server: false,
})

let streamed = false
const refreshTimers = new Map()

function refreshOne(id) {
  if (!id) return
  clearTimeout(refreshTimers.get(id))
  const timer = setTimeout(async () => {
    refreshTimers.delete(id)
    try {
      const state = await call('remote.status', { id })
      applyState(id, state)
    } catch {
      /* the next manual reload is the fallback */
    }
  }, 120)
  refreshTimers.set(id, timer)
}

/** Put one workspace's state in the right bucket: live, remembered, or neither. */
function applyState(id, state) {
  const key = String(id || '')
  if (!key) return
  const items = { ...remote.items }
  const previous = { ...remote.previous }
  if (state?.connected) {
    items[key] = state
    delete previous[key]
  } else if (state?.previous) {
    delete items[key]
    previous[key] = state
  } else {
    delete items[key]
    delete previous[key]
  }
  remote.items = items
  remote.previous = previous
}

function summaryLine(result) {
  const summary = result?.summary || {}
  const parts = []
  if (summary.pulled) parts.push(`${summary.pulled} pulled`)
  if (summary.pushed) parts.push(`${summary.pushed} pushed`)
  if (summary.deletedRemote) parts.push(`${summary.deletedRemote} removed remotely`)
  if (summary.deletedLocal) parts.push(`${summary.deletedLocal} removed locally`)
  if (summary.conflicts?.length) parts.push(`${summary.conflicts.length} conflict${summary.conflicts.length === 1 ? '' : 's'}`)
  return parts.join(' · ')
}

function clearProgress(id) {
  if (!id || !remote.progress[id]) return
  const next = { ...remote.progress }
  delete next[id]
  remote.progress = next
}

function onRemoteEvent(event) {
  if (!event || !event.workspace) return
  const id = event.workspace

  if (event.kind === 'remote-sync-progress') {
    remote.progress = {
      ...remote.progress,
      [id]: {
        phase: event.phase || '',
        done: Number(event.done || 0),
        total: Number(event.total || 0),
        path: event.path || '',
        startedAt: Number(event.startedAt || Date.now()),
      },
    }
    return
  }

  if (event.kind !== 'remote-sync') return
  refreshOne(id)

  if (event.status === 'blocked') {
    clearProgress(id)
    const count = Array.isArray(event.findings) ? event.findings.length : 0
    remote.findings = { ...remote.findings, [id]: event.findings || [] }
    toast(
      `Sync stopped: ${count || 'a'} suspicious file${count === 1 ? '' : 's'} in the remote workspace. Nothing was written.`,
    )
    return
  }
  if (event.status === 'unauthorized') {
    clearProgress(id)
    toast('Remote sync stopped: the server rejected this session. Reconnect to continue.')
    return
  }
  if (event.status === 'error') {
    clearProgress(id)
    toast(`Remote sync failed: ${event.error || 'the server did not answer.'}`)
    return
  }
  if (event.status === 'idle') {
    clearProgress(id)
    const line = summaryLine(event)
    remote.findings = { ...remote.findings, [id]: [] }
    if (line && event.reason !== 'poll') toast(`Remote synced · ${line}`)
    if (event.quarantined?.length) {
      toast(
        `${event.quarantined.length} MCP server${event.quarantined.length === 1 ? '' : 's'} from the server parked in this workspace.`,
      )
    }
    if (event.mcpDiverged?.length) {
      toast(
        `MCP definitions changed on the server; the local copy of ${event.mcpDiverged.join(', ')} was kept.`,
      )
    }
  }
}

/** One stream per window; safe to call from every mount. */
export function ensureRemoteStream() {
  if (streamed) return
  streamed = true
  onRunEvent(onRemoteEvent)
}

export function remoteFor(id) {
  return remote.items[String(id || '')] || null
}

/** What a disconnected workspace used to be connected to, for its reconnect row. */
export function remotePreviousFor(id) {
  return remote.previous[String(id || '')] || null
}

export function isRemote(id) {
  return Boolean(remoteFor(id))
}

export async function loadRemote() {
  remote.loading = true
  remote.error = ''
  try {
    const mode = await call('server.mode').catch(() => ({ server: false }))
    remote.server = Boolean(mode?.server)
    if (remote.server) {
      remote.items = {}
      remote.previous = {}
      remote.loaded = true
      return {}
    }
    const list = await call('remote.list')
    const entries = (Array.isArray(list) ? list : []).filter(Boolean)
    remote.items = Object.fromEntries(
      entries.filter((entry) => entry.connected).map((entry) => [entry.workspace, entry]),
    )
    remote.previous = Object.fromEntries(
      entries.filter((entry) => entry.previous).map((entry) => [entry.workspace, entry]),
    )
    remote.loaded = true
    return remote.items
  } catch (error) {
    remote.error = error?.message || 'Remote connections could not be read.'
    remote.items = {}
    remote.previous = {}
    remote.loaded = true
    return {}
  } finally {
    remote.loading = false
  }
}

export async function discoverRemote({ serverUrl, email, password }) {
  if (remote.busy) throw new Error('A remote action is already running.')
  remote.busy = 'discover'
  try {
    return await call('remote.discover', { serverUrl, email, password })
  } finally {
    remote.busy = ''
  }
}

/**
 * Clone a remote workspace locally and run the first pull. The new workspace is
 * *not* opened automatically: the person is still on the workspace picker and
 * the card appearing there is the confirmation that the pull succeeded.
 */
export async function connectRemote({ serverUrl, email, password, remoteWorkspace, label, guard, workspace }) {
  if (remote.busy) throw new Error('A remote action is already running.')
  remote.busy = 'connect'
  try {
    const result = await call('remote.connect', {
      serverUrl,
      email,
      password,
      remoteWorkspace,
      label,
      ...(guard ? { guard } : {}),
      /* The card's own connect attaches this local workspace instead of cloning
         a second one beside it. */
      ...(workspace ? { attach: workspace } : {}),
    })
    await loadWorkspaceList().catch(() => {})
    await loadRemote()
    if (result?.result?.blocked) {
      remote.findings = {
        ...remote.findings,
        [result.record.id]: result.result.findings || [],
      }
    }
    return result
  } finally {
    remote.busy = ''
  }
}

export async function syncRemote(id) {
  if (remote.busy) throw new Error('A remote action is already running.')
  const key = `sync:${id}`
  remote.busy = key
  try {
    const result = await call('remote.sync', { id, reason: 'manual' })
    const state = await call('remote.status', { id }).catch(() => null)
    applyState(id, state)
    if (result?.blocked) remote.findings = { ...remote.findings, [id]: result.findings || [] }
    else if (result?.ok) {
      remote.findings = { ...remote.findings, [id]: [] }
      const line = summaryLine(result)
      toast(line ? `Remote synced · ${line}` : 'Remote is already up to date')
    }
    return result
  } finally {
    if (remote.busy === key) remote.busy = ''
  }
}

/**
 * Approve the exact bytes the user just reviewed. The server hashes are carried
 * through, so editing the file again re-arms the guard.
 */
/** Change the second-opinion evaluator for a connected workspace. */
export async function setRemoteGuard(id, guard) {
  /* Saving the evaluator is a config write, not a pass: it must work while a
     sync is running, or the person has no way to turn the reviewer off the
     moment it starts costing them time. */
  const key = `guard:${id}`
  if (remote.busy && remote.busy !== `sync:${id}`) {
    throw new Error('A remote action is already running.')
  }
  remote.busy = key
  try {
    const state = await call('remote.setGuard', { id, guard })
    applyState(id, state)
    toast(
      state?.guard?.enabled
        ? `Sync evaluator: ${state.guard.harness}${state.guard.model ? ` · ${state.guard.model}` : ''}`
        : 'Sync evaluator off',
    )
    return state
  } finally {
    if (remote.busy === key) remote.busy = ''
  }
}

/** Refresh the session token after the server rejected the old one, or sign in
 *  again to a workspace that was disconnected. */
export async function reconnectRemote(id, password) {
  if (remote.busy) throw new Error('A remote action is already running.')
  const wasDisconnected = Boolean(remote.previous[String(id || '')])
  remote.busy = `reconnect:${id}`
  try {
    const result = await call('remote.reconnect', { id, password })
    const state = await call('remote.status', { id }).catch(() => null)
    applyState(id, state)
    if (result?.ok) {
      remote.findings = { ...remote.findings, [id]: [] }
      toast(wasDisconnected ? 'Remote reconnected · sync resumed' : 'Remote session refreshed')
    }
    return result
  } finally {
    if (remote.busy === `reconnect:${id}`) remote.busy = ''
  }
}

export async function approveRemote(id, findings) {
  if (remote.busy) throw new Error('A remote action is already running.')
  const items = (Array.isArray(findings) ? findings : [])
    .filter((finding) => finding?.path && finding?.sha256)
    .map((finding) => ({ path: finding.path, sha256: finding.sha256 }))
  if (!items.length) throw new Error('There is nothing to approve.')
  remote.busy = `approve:${id}`
  try {
    const result = await call('remote.approve', { id, items })
    const state = await call('remote.status', { id }).catch(() => null)
    applyState(id, state)
    if (result?.ok) {
      remote.findings = { ...remote.findings, [id]: [] }
      toast('Approved content synced')
    }
    return result
  } finally {
    remote.busy = ''
  }
}

/**
 * Stop syncing but remember which remote this copy belongs to. The local files
 * stay, so the same card reconnects in place instead of a second clone.
 */
export async function disconnectRemote(id) {
  if (remote.busy) throw new Error('A remote action is already running.')
  remote.busy = `disconnect:${id}`
  try {
    const result = await call('remote.disconnect', { id })
    await loadWorkspaceList().catch(() => {})
    if (result?.state) applyState(id, result.state)
    else await loadRemote().catch(() => {})
    const findings = { ...remote.findings }
    delete findings[id]
    remote.findings = findings
    toast('Remote disconnected · local files kept')
    return result
  } finally {
    remote.busy = ''
  }
}

/** Remove the remembered connection entirely; the local files stay. */
export async function forgetRemote(id) {
  if (remote.busy) throw new Error('A remote action is already running.')
  remote.busy = `forget:${id}`
  try {
    const result = await call('remote.forget', { id })
    await loadWorkspaceList().catch(() => {})
    if (result?.forgotten) applyState(id, null)
    else await loadRemote().catch(() => {})
    const findings = { ...remote.findings }
    delete findings[id]
    remote.findings = findings
    toast('Remote connection removed · local files kept')
    return result
  } finally {
    remote.busy = ''
  }
}

export function openRemotePanel(id = '') {
  remote.panel = String(id || '')
}

export function closeRemotePanel() {
  remote.panel = ''
}
