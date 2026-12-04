/**
 * Automations — every saved turn this workspace has, read from
 * `automations.json`.
 *
 * One store because one record is drawn in four places: the list, the month, the
 * page and the rail's count. Every write answers with the whole list, which is
 * what keeps those four agreeing without a Refresh.
 *
 * The list is *completed* here, not in the main process, because two of its facts
 * are derived and only the renderer holds their inputs:
 *
 * - **`blocked`** comes from the fleet's probes (`src/stores/fleet.js:25`). A
 *   stored `blocked` goes stale the moment a machine answers, and then the list
 *   lies in the one place it must not.
 * - **the sort's second key** is the next firing, derived from the trigger by
 *   `src/lib/schedule.js` — one implementation, so `Daily 07:00` in a row and
 *   `Next two · …` in the dialog can never disagree.
 */
import { reactive } from 'vue'
import { call } from '@/composables/localBridge'
import { computed } from 'vue'
import { moodGlyph, markFor } from '@/composables/entityMark'
import { nextRuns } from '@/lib/schedule'
import { fleet } from '@/stores/fleet'
import { hub } from '@/stores/hub'

export const automations = reactive({
  loading: false,
  loaded: false,
  error: '',
  workspace: '',
  items: [],
})

export const resetAutomations = () => {
  automations.loading = false
  automations.loaded = false
  automations.error = ''
  automations.workspace = ''
  automations.items = []
}

/** The rail's number: every automation in the workspace, 0 until a read lands. */
export const automationCount = () => (automations.loaded ? automations.items.length : 0)

/**
 * The entity field's rows, built the way New goal builds its "Planned by" list: the
 * mark, the name, the harness, and the entity's mood emoji as the row's glyph. One
 * list for the dialog and for the page's own edit, so the two selectors cannot
 * diverge into two ideas of what an entity is.
 */
export const entityChoices = computed(() =>
  (hub.agents || []).map((entry) => ({
    id: entry.id || entry.name,
    label: entry.name,
    meta: entry.harnessLabel,
    glyph: moodGlyph(markFor(hub.workspace, entry.id || entry.name, entry.mark).mood),
  })),
)

/** `blocked` is the machine's answer, not a field on disk. */
const blockedFor = (record) => {
  if (record.status !== 'active') return false
  const machine = String(record.machine || '')
  if (!machine) return false
  return (fleet.probes[machine]?.state) !== 'ok'
}

const RANK = { blocked: 0, paused: 1, active: 2, archived: 3 }
const NEXT = new Map()
/* `blocked` is not a stored status: a record it is true for is still `active` on
   disk, so the rank has to read the flag and not the word. */
const rankOf = (record) => RANK[record.blocked ? 'blocked' : record.status] ?? RANK.active

function order(a, b) {
  const rank = rankOf(a) - rankOf(b)
  if (rank) return rank
  const left = NEXT.get(a.id)
  const right = NEXT.get(b.id)
  if (left && right) return left - right
  if (left) return -1
  if (right) return 1
  return a.name.localeCompare(b.name)
}

/** Adopt the whole list a read or a write answered with, so there is one path. */
export function applyAutomations(workspace, answer) {
  const now = new Date()
  automations.workspace = workspace
  automations.loaded = true
  automations.error = ''
  NEXT.clear()
  automations.items = (Array.isArray(answer?.automations) ? answer.automations : [])
    .map((record) => ({ ...record, blocked: blockedFor(record) }))
    .map((record) => {
      const runs = ['active', 'blocked'].includes(record.status)
        ? nextRuns(record.trigger, { from: now, anchor: record.lastRun?.at || null })
        : []
      NEXT.set(record.id, runs[0]?.getTime() || 0)
      return { ...record, nextRuns: runs.map((when) => when.toISOString()) }
    })
    .sort(order)
  return automations.items
}

export async function loadAutomations(workspace = hub.workspace) {
  if (!workspace) {
    resetAutomations()
    return []
  }
  if (automations.workspace !== workspace) {
    automations.items = []
    automations.loaded = false
  }
  automations.loading = true
  automations.error = ''
  try {
    return applyAutomations(workspace, await call('automations.read', { workspace, probes: fleet.probes }))
  } catch (problem) {
    /* The message names the file and the line — it is the fix, not an apology. */
    automations.error = problem?.message || 'The automation list could not be read.'
    return automations.items
  } finally {
    automations.loading = false
  }
}

async function write(fn, args, workspace = hub.workspace) {
  const answer = await call(fn, { workspace, probes: fleet.probes, ...args })
  applyAutomations(workspace, answer)
  return answer
}

export const automate = (automation, workspace) =>
  write('automations.create', { automation: { ...automation, createdBy: hub.session?.name || '' } }, workspace)

/** `paused` · `active` (resume) · `archived` · `active` (restore). */
export const setAutomationStatus = (id, status, workspace) =>
  write('automations.status', { id, status }, workspace)

export const rotateWebhook = (id, workspace) => write('automations.rotate', { id }, workspace)

/** The page's own edit — prompt, name, entity, model override, output, machine, trigger. */
export const updateAutomation = (id, patch, workspace) =>
  write('automations.update', { id, patch }, workspace)

/** Delete the saved turn and its webhook token. Runs already started stay in the
    entity's history — this removes the reason to run, not what it did. */
export const deleteAutomation = (id, workspace) => write('automations.delete', { id }, workspace)

/** `Copy`: the full URL is built in main at click time and never sits in the DOM. */
export async function webhookUrl(id, workspace = hub.workspace) {
  return (await call('automations.token', { workspace, id }))?.url || ''
}

/** Stamp the row's last-run cell after `run.start` answered with a run id. */
export const stampRun = (id, runId, workspace) =>
  write('automations.ran', { id, lastRun: { runId, at: new Date().toISOString(), ok: true, ms: 0 } }, workspace)

export const automationById = (id) =>
  automations.items.find((entry) => entry.id === String(id || '')) || null

/** The filter's four numbers, in the order the seg draws them. */
export function statusCounts() {
  const rows = automations.items
  const count = (name) => rows.filter((row) => row.status === name).length
  return {
    all: rows.length,
    active: count('active') - rows.filter((row) => row.blocked).length,
    paused: count('paused'),
    blocked: rows.filter((row) => row.blocked).length,
    archived: count('archived'),
  }
}

/** The page's Next-firings panel: derived, never stored (§8). */
export const firingsOf = (record, count = 3) =>
  record
    ? nextRuns(record.trigger, { from: new Date(), anchor: record.lastRun?.at || null, count }).map((when) =>
        when.toISOString(),
      )
    : []
