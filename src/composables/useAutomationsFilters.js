/**
 * Shared view state for the Automations list and its shell rail.
 *
 * The filters live in the app's second-tier rail (`AutomationsFilterRail`)
 * while the list stays in `AutomationsView`; both read the same reactive state
 * from here so a checkbox in the rail filters the rows on the page.
 */
import { computed, reactive, ref, watch } from 'vue'
import {
  lastRunText,
  normaliseDays,
  normaliseTrigger,
  outputWord,
  statusOf,
  triggerLine,
} from '@/lib/schedule'
import { assigneeKeys, assigneeLabel, assigneeKey } from '@/lib/assignees'
import { automations, isShared } from '@/stores/automations'
import { activeWorkspace } from '@/stores/workspaces'

export const STATUS_FACETS = [
  { id: 'active', label: 'Active' },
  { id: 'paused', label: 'Paused' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'done', label: 'Done' },
  { id: 'archived', label: 'Archived' },
]
export const CADENCE_FACETS = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekdays', label: 'Weekdays' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'interval', label: 'Interval' },
  { id: 'once', label: 'Once' },
  { id: 'event', label: 'On an event' },
]
export const FIRING_FACETS = [
  { id: 'ok', label: 'Ran ok' },
  { id: 'failed', label: 'Failed' },
  { id: 'missed', label: 'Missed' },
  { id: 'never', label: 'Never ran' },
  { id: 'stopped', label: 'Stopped' },
  { id: 'blocked', label: 'Blocked' },
]
export const UNASSIGNED_FILTER = 'unassigned'
export const ORIGIN_FACETS = [
  { id: 'workspace', label: 'From workspace' },
  { id: 'personal', label: 'Personal' },
]
export const VIEWS = [
  { id: 'all', label: 'All', status: [] },
  { id: 'active', label: 'Active', status: ['active'] },
  { id: 'attention', label: 'Needs a machine', status: ['blocked'] },
  { id: 'paused', label: 'Paused', status: ['paused'] },
  { id: 'done', label: 'Done', status: ['done'] },
]

export const selected = reactive({
  status: [],
  cadence: [],
  entity: [],
  firings: [],
  assignment: [],
  origin: [],
})
export const scopeTab = ref('local')
export const query = ref('')
export const newAutomationTick = ref(0)

export function requestNewAutomation() {
  newAutomationTick.value += 1
}

export const reading = computed(
  () => !automations.error && (automations.loading || !automations.loaded),
)

function statusKey(row) {
  if (row.blocked) return 'blocked'
  if (row.status === 'paused') return 'paused'
  if (row.status === 'archived') return 'archived'
  if (statusOf(row) === 'done') return 'done'
  return 'active'
}

function cadenceKey(row) {
  if (row.trigger?.kind === 'webhook') return 'event'
  const model = normaliseTrigger(row.trigger)
  if (!model) return 'once'
  if (model.time?.kind === 'every' || model.days?.kind === 'interval') return 'interval'
  if (model.days?.kind === 'once') return 'once'
  if (model.days?.kind === 'every') return 'daily'
  const days = normaliseDays(model.days?.daysOfWeek)
  if (days.length === 5 && [1, 2, 3, 4, 5].every((n) => days.includes(n))) return 'weekdays'
  return 'weekly'
}

function entityKey(row) {
  return row.entity || '__none'
}

function assignmentKeys(row) {
  const keys = assigneeKeys(row).map((key) => `member:${key}`)
  return keys.length ? keys : [UNASSIGNED_FILTER]
}

function facetKeys(facet, row) {
  const value = facet.keys ? facet.keys(row) : facet.key(row)
  return Array.isArray(value) ? value : [value]
}

function originKey(row) {
  return row.sourceId ? 'workspace' : 'personal'
}

function firingKey(row) {
  if (row.blocked) return 'blocked'
  if (statusOf(row) === 'missed') return 'missed'
  const last = row.lastRun
  if (!last || !last.at) return 'never'
  if (last.canceled) return 'stopped'
  if (last.ok === false) return 'failed'
  return 'ok'
}

export const scopedItems = computed(() =>
  automations.items.filter((row) => (scopeTab.value === 'workspace' ? isShared(row) : !isShared(row))),
)
export const workspaceCount = computed(() => automations.items.filter((row) => isShared(row)).length)
export const localCount = computed(() => automations.items.filter((row) => !isShared(row)).length)
export const sortLabel = computed(() => (scopeTab.value === 'workspace' ? 'Assignments' : 'Next firing'))

const assignmentOptions = computed(() => {
  const seen = new Map()
  const add = (entry) => {
    const key = assigneeKey(entry)
    if (!key || seen.has(key)) return
    seen.set(key, { id: `member:${key}`, label: assigneeLabel(entry) || key })
  }
  for (const member of activeWorkspace.value?.members || []) add(member)
  for (const row of scopedItems.value) for (const entry of row.assignees || []) add(entry)
  const members = [...seen.values()].sort((a, b) => a.label.localeCompare(b.label))
  return [...members, { id: UNASSIGNED_FILTER, label: 'Unassigned' }]
})

watch(assignmentOptions, (options) => {
  const valid = new Set(options.map((option) => option.id))
  const next = selected.assignment.filter((id) => valid.has(id))
  if (next.length !== selected.assignment.length) {
    selected.assignment.splice(0, selected.assignment.length, ...next)
  }
})

const entityOptions = computed(() => {
  const seen = new Map()
  for (const row of scopedItems.value) {
    const id = entityKey(row)
    if (!seen.has(id)) seen.set(id, { id, label: row.entity || 'No entity' })
  }
  return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label))
})

const facets = computed(() => {
  const base = [
    { id: 'status', label: 'Status', options: STATUS_FACETS, key: statusKey },
    { id: 'cadence', label: 'Cadence', options: CADENCE_FACETS, key: cadenceKey },
    { id: 'entity', label: 'Entity', options: entityOptions.value, key: entityKey },
  ]
  if (scopeTab.value === 'workspace') {
    return [
      ...base,
      { id: 'assignment', label: 'Assignment', options: assignmentOptions.value, keys: assignmentKeys },
    ]
  }
  return [
    ...base,
    { id: 'origin', label: 'Origin', options: ORIGIN_FACETS, key: originKey },
    { id: 'firings', label: 'Firings', options: FIRING_FACETS, key: firingKey },
  ]
})

const needle = computed(() => query.value.trim().toLowerCase())

function matchesQuery(row, q) {
  if (!q) return true
  const line = triggerLine(row)
  const last = lastRunText(row)
  return [
    row.name,
    row.entity,
    line.when,
    line.time,
    line.detail,
    outputWord(row.output, row.post?.connector || 'threads'),
    last.when,
    last.detail,
  ].some((field) => String(field || '').toLowerCase().includes(q))
}

function matchesExcept(row, skipId) {
  if (!matchesQuery(row, needle.value)) return false
  for (const facet of facets.value) {
    if (facet.id === skipId) continue
    const chosen = selected[facet.id]
    if (!chosen.length) continue
    const keys = facetKeys(facet, row)
    if (!chosen.some((id) => keys.includes(id))) return false
  }
  return true
}

export const rowsFiltered = computed(() =>
  scopedItems.value.filter((row) => matchesExcept(row, null)),
)
export const total = computed(() => scopedItems.value.length)
export const shownCount = computed(() => rowsFiltered.value.length)

export const facetGroups = computed(() =>
  facets.value.map((facet) => ({
    id: facet.id,
    label: facet.label,
    options: facet.options.map((option) => ({
      ...option,
      count:
        reading.value || automations.error
          ? '—'
          : scopedItems.value.filter(
              (row) => matchesExcept(row, facet.id) && facetKeys(facet, row).includes(option.id),
            ).length,
    })),
  })),
)

export function toggleFacet(axis, id) {
  const list = selected[axis]
  const index = list.indexOf(id)
  if (index >= 0) list.splice(index, 1)
  else list.push(id)
}

export function applyView(view) {
  for (const axis of Object.keys(selected)) selected[axis] = []
  query.value = ''
  if (view.status.length) selected.status = [...view.status]
}

export function setScopeTab(next) {
  if (scopeTab.value === next) return
  scopeTab.value = next
  for (const axis of Object.keys(selected)) selected[axis] = []
}

export function isView(view) {
  if (query.value.trim()) return false
  for (const axis of Object.keys(selected)) {
    if (axis === 'status') continue
    if (selected[axis].length) return false
  }
  const current = [...selected.status].sort().join(',')
  return current === [...view.status].sort().join(',')
}

function optionLabel(axis, id) {
  const facet = facets.value.find((entry) => entry.id === axis)
  return facet?.options.find((option) => option.id === id)?.label || id
}

const axisLabel = (axis) => facets.value.find((entry) => entry.id === axis)?.label || axis

export const chips = computed(() => {
  const out = []
  const q = query.value.trim()
  if (q) out.push({ id: 'query', label: `Search: ${q}`, remove: () => (query.value = '') })
  for (const facet of facets.value) {
    const axis = facet.id
    for (const id of selected[axis] || []) {
      out.push({
        id: `${axis}:${id}`,
        label: `${axisLabel(axis)}: ${optionLabel(axis, id)}`,
        remove: () => toggleFacet(axis, id),
      })
    }
  }
  return out
})

/* Leaving a workspace for another resets the shared rail state, not the list. */
watch(
  () => automations.workspace,
  (next, previous) => {
    if (!previous || next === previous) return
    for (const axis of Object.keys(selected)) selected[axis] = []
    query.value = ''
    scopeTab.value = 'local'
  },
)
