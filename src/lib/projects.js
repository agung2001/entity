/**
 * Project helpers shared by the index, the project page and the rail.
 *
 * A project's identity is an emoji tile, never an entity's pixel face; its rail
 * rows wear an emoji of the work and name the entity on the second line. The
 * fixed set here mirrors `electron/project-store.cjs` — the main process is the
 * one that enforces uniqueness, this list is what the picker offers.
 */
export const PROJECT_EMOJI = [
  '🌱', '❄️', '📚', '🗂️', '🖼️', '🔎', '🚀', '🎯',
  '🧪', '🛠️', '📝', '📦', '🎨', '💡', '🧭', '🔭',
  '🧠', '⚡', '🌊', '🍀', '🏆', '🔔', '🧩', '💫',
]

export const WORK_EMOJI = ['💬', '✍️', '🔎', '🖼️', '✂️', '📊', '🛠️', '⏰']

export const PROJECT_STATUSES = ['active', 'paused', 'archived']

export const STATUS_LABEL = { active: 'active', paused: 'paused', archived: 'archived' }

export function needsYou(thread, held = 0) {
  if (!thread) return false
  if (thread.failed) return true
  if (held > 0) return true
  if (thread.team && !thread.team.planApprovedAt) return true
  return false
}

const plural = (n, one, many) => (n === 1 ? one : many)

/** The state word a rail row prints: needs you / running 6 m / failed 10:41 / done 11:12. */
export function threadStateWord(thread, now = Date.now()) {
  if (!thread) return 'done'
  if (thread.working) {
    const since = Date.parse(thread.updatedAt || '')
    if (Number.isFinite(since) && now - since > 60_000) {
      return `running ${Math.max(1, Math.round((now - since) / 60_000))} m`
    }
    return 'running'
  }
  if (thread.failed) {
    const at = new Date(thread.updatedAt || '')
    return `failed ${clock(at)}`
  }
  if (needsYou(thread)) return 'needs you'
  const at = new Date(thread.updatedAt || '')
  return `done ${clock(at)}`
}

function clock(date) {
  if (!Number.isFinite(date.getTime())) return ''
  try {
    return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
  } catch {
    return ''
  }
}

export function workEmojiOf(thread, project) {
  if (thread?.coordinator) return project?.emoji || '💬'
  return thread?.emoji || '💬'
}

export function contextCount(context) {
  const files = Number(context?.files) || 0
  const folders = Number(context?.folders) || 0
  return `${files} ${plural(files, 'file', 'files')} · ${folders} ${plural(folders, 'folder', 'folders')}`
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function shortDate(iso) {
  const date = new Date(iso || '')
  if (!Number.isFinite(date.getTime())) return ''
  return `${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}`
}

export function agoOf(iso, now = Date.now()) {
  const at = Date.parse(iso || '')
  if (!Number.isFinite(at)) return 'never'
  const ms = Math.max(0, now - at)
  if (ms < 60_000) return 'just now'
  const mins = Math.floor(ms / 60_000)
  if (mins < 60) return `${mins} min ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  const date = new Date(at)
  return `${date.getDate()} ${MONTHS_SHORT[date.getMonth()]} ${date.getFullYear()}`
}

/** The status of a project row in the index. */
export function statusWord(project) {
  return STATUS_LABEL[project?.status] || 'active'
}
