<script setup>
/**
 * Automations — the destination's landing page (ENTITY-128).
 *
 * The page is two columns under its own title: a sticky filter rail on the
 * left (saved views plus the four facet axes) and a list column that is exactly
 * a search/filter bar and the table grouped by next firing. Every number is
 * stated once: facet counts on the left, the applied chips and `N of 7 shown`
 * above the rows, and the status folded into the row's own next/last cells.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AutomationDialog from '@/components/automation/AutomationDialog.vue'
import AutomationDeleteDialog from '@/components/automation/AutomationDeleteDialog.vue'
import AutomationRow from '@/components/automation/AutomationRow.vue'
import AutomationsSubnav from '@/components/automation/AutomationsSubnav.vue'
import NavIcon from '@/components/NavIcon.vue'
import UiIcon from '@/components/UiIcon.vue'
import { isEditable } from '@/lib/dom'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { lastRunText, owedFiring, statusOf, triggerLine } from '@/lib/schedule'
import { SAMPLES, samplePrefill } from '@/lib/automationSamples'
import { noteFor } from '@/lib/runlog'
import {
  automate,
  automations,
  firingsOf,
  loadAutomations,
  setAutomationStatus,
  stampRun,
  statusCounts,
} from '@/stores/automations'
import { loadEntities } from '@/stores/entities'
import { startRun } from '@/stores/runs'
import { loadFleet } from '@/stores/fleet'
import { hub, toast } from '@/stores/hub'

const route = useRoute()
const router = useRouter()
const workspace = computed(() => String(route.params.workspace || ''))

const query = ref('')
const searchEl = ref(null)
const searchKey = shortcutLabel('inventory-search')
const dialog = ref(false)
const template = ref(null)
const fresh = ref('')
const deleting = ref(null)
const sort = ref('next')
const viewId = ref('all')
const selected = reactive({ status: [], cadence: [], entity: [], firings: [] })

function clearFacets() {
  for (const axis of ['status', 'cadence', 'entity', 'firings']) selected[axis] = []
}

const SAVED_VIEWS = [
  { id: 'all', label: 'All automations', pick: () => clearFacets() },
  {
    id: 'running',
    label: 'Running',
    pick: () => {
      clearFacets()
      selected.status = ['active']
    },
  },
  {
    id: 'attention',
    label: 'Needs attention',
    pick: () => {
      clearFacets()
      selected.status = ['blocked', 'missed']
    },
  },
  {
    id: 'paused',
    label: 'Paused',
    pick: () => {
      clearFacets()
      selected.status = ['paused']
    },
  },
  {
    id: 'archived',
    label: 'Archived',
    pick: () => {
      clearFacets()
      selected.status = ['archived']
    },
  },
]

function pickView(entry) {
  entry.pick()
  viewId.value = entry.id
  sort.value = sort.value || 'next'
}

function toggleFacet(axis, value) {
  const list = selected[axis]
  const next = list.includes(value) ? list.filter((item) => item !== value) : [...list, value]
  selected[axis] = next
  viewId.value = ''
}

const counts = computed(() => statusCounts())
const missed = computed(() => {
  const groups = { no_machine: 0, skipped: 0, too_old: 0, total: 0 }
  let window = 0
  for (const row of automations.items) {
    const cause = owedFiring(row)?.cause
    if (!cause) continue
    groups[cause] += 1
    groups.total += 1
    if (cause === 'too_old') {
      const hours = Number(row.catchUpWindow)
      window = window ? Math.min(window, hours) : hours
    }
  }
  return { ...groups, window: window || 24 }
})
const missedBits = computed(() => {
  const m = missed.value
  const bits = []
  if (m.no_machine) bits.push(`${m.no_machine} ${m.no_machine === 1 ? 'needs' : 'need'} a machine`)
  if (m.skipped) bits.push(`${m.skipped} ${m.skipped === 1 ? 'has' : 'have'} catch up off`)
  if (m.too_old) bits.push(`${m.too_old} ${m.too_old === 1 ? 'is' : 'are'} older than the ${m.window} h window`)
  return bits.join(' · ')
})

/* ── the four facet axes ─────────────────────────────────────────────────
   Each axis is mutually exclusive and covers every row, so its option counts
   sum to the total. `blocked` is a derived state and is written as what it is:
   waiting for a machine — never counted under Active as well. */
const statusKey = (row) => statusOf(row)
const cadenceKey = (row) => {
  const trigger = row?.trigger || {}
  if (trigger.kind === 'webhook') return 'webhook'
  if (trigger.time?.kind === 'every') return 'interval'
  if (trigger.days?.kind === 'once') return 'once'
  if (trigger.days?.kind === 'every') return 'daily'
  const days = trigger.days?.daysOfWeek || []
  if (days.length === 5 && [1, 2, 3, 4, 5].every((day) => days.includes(day))) return 'weekdays'
  return 'weekly'
}
const nextFiringOf = (row) => {
  if (row.status !== 'active') return null
  if (row.blocked) return firingsOf(row, 1)[0] || null
  const status = statusOf(row)
  if (status === 'done' || status === 'missed') return null
  return firingsOf(row, 1)[0] || null
}
const firingsKey = (row) => {
  const next = nextFiringOf(row)
  if (!next) return 'none'
  const when = new Date(next)
  const now = new Date()
  const sameDay =
    when.getFullYear() === now.getFullYear() && when.getMonth() === now.getMonth() && when.getDate() === now.getDate()
  if (sameDay) return 'today'
  if (when.getTime() - now.getTime() <= 7 * 86_400_000) return 'week'
  return 'later'
}

const FACET_DEFS = [
  {
    id: 'status',
    label: 'Status',
    options: [
      { id: 'active', label: 'Active' },
      { id: 'paused', label: 'Paused' },
      { id: 'blocked', label: 'Waiting for a machine' },
      { id: 'missed', label: 'Missed' },
      { id: 'done', label: 'Done' },
      { id: 'archived', label: 'Archived' },
    ],
    key: statusKey,
  },
  {
    id: 'cadence',
    label: 'Cadence',
    options: [
      { id: 'daily', label: 'Daily' },
      { id: 'weekdays', label: 'Weekdays' },
      { id: 'weekly', label: 'Weekly' },
      { id: 'once', label: 'Once' },
      { id: 'interval', label: 'Interval' },
      { id: 'webhook', label: 'Webhook' },
    ],
    key: cadenceKey,
  },
  { id: 'entity', label: 'Entity', options: [], key: (row) => String(row.entity || '') },
  {
    id: 'firings',
    label: 'Firings',
    options: [
      { id: 'today', label: 'Today' },
      { id: 'week', label: 'Next 7 days' },
      { id: 'later', label: 'Later' },
      { id: 'none', label: 'No next firing' },
    ],
    key: firingsKey,
  },
]

const facetGroups = computed(() =>
  FACET_DEFS.map((group) => {
    const options =
      group.id === 'entity'
        ? [...new Set(automations.items.map((row) => String(row.entity || '')).filter(Boolean))]
            .sort((a, b) => a.localeCompare(b))
            .map((entity) => ({ id: entity, label: entity }))
        : group.options
    return {
      ...group,
      options: options.map((option) => ({
        ...option,
        count: automations.items.filter((row) => group.key(row) === option.id).length,
      })),
    }
  }),
)

const rows = computed(() =>
  automations.items.filter((row) =>
    FACET_DEFS.every((group) => {
      const picked = selected[group.id]
      return !picked.length || picked.includes(group.key(row))
    }),
  ),
)

const loading = computed(() => !automations.loaded)
const reading = computed(() => !automations.error && (automations.loading || !automations.loaded))
const total = computed(() => automations.items.length)
const newKey = shortcutLabel('new-automation')

const needle = computed(() => query.value.trim().toLowerCase())
const shown = computed(() => {
  const q = needle.value
  const filtered = q
    ? rows.value.filter((row) =>
        [row.name, row.entity, triggerLine(row).when, triggerLine(row).time, triggerLine(row).detail, row.status, lastRunText(row).detail].some(
          (field) => String(field || '').toLowerCase().includes(q),
        ),
      )
    : rows.value
  return [...filtered].sort((a, b) => {
    if (sort.value === 'name') return String(a.name || '').localeCompare(String(b.name || ''))
    const an = nextFiringOf(a)
    const bn = nextFiringOf(b)
    if (an && bn) return String(an).localeCompare(String(bn)) || String(a.name || '').localeCompare(String(b.name || ''))
    if (an) return -1
    if (bn) return 1
    return String(a.name || '').localeCompare(String(b.name || ''))
  })
})

const activeChips = computed(() => {
  const chips = []
  for (const group of facetGroups.value) {
    for (const id of selected[group.id]) {
      const option = group.options.find((entry) => entry.id === id)
      chips.push({ axis: group.id, id, label: option?.label || id })
    }
  }
  return chips
})

function removeChip(chip) {
  selected[chip.axis] = selected[chip.axis].filter((value) => value !== chip.id)
  viewId.value = ''
}

const DAY_LABEL = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
const dayKey = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

const groups = computed(() => {
  if (sort.value === 'name') {
    return shown.value.length ? [{ key: 'name', next: '', label: 'By name', rows: shown.value }] : []
  }
  const map = new Map()
  for (const row of shown.value) {
    const next = nextFiringOf(row)
    const key = next ? dayKey(new Date(next)) : 'none'
    if (!map.has(key)) map.set(key, { key, next: next || '', rows: [] })
    map.get(key).rows.push(row)
  }
  const nowKey = dayKey(new Date())
  return [...map.values()]
    .sort((a, b) => {
      if (a.key === 'none') return 1
      if (b.key === 'none') return -1
      return a.key.localeCompare(b.key)
    })
    .map((group) => ({
      ...group,
      label:
        group.key === 'none'
          ? 'No next firing'
          : group.key === nowKey
            ? 'Today'
            : DAY_LABEL.format(new Date(group.next)),
    }))
})

function openDialog(from = null) {
  template.value = from ? samplePrefill(from) : null
  dialog.value = true
}

async function create(form) {
  return await automate(form, workspace.value)
}

function onCreated(record) {
  dialog.value = false
  template.value = null
  fresh.value = record?.id || ''
  window.setTimeout(() => (fresh.value = ''), 240)
}

async function onStatus(id, status) {
  try {
    await setAutomationStatus(id, status, workspace.value)
  } catch (problem) {
    toast(problem?.message || 'That was not saved.')
  }
}

async function runNow(record) {
  if (!record || record.blocked) return
  try {
    const answer = await startRun({
      name: record.entity,
      prompt: record.prompt,
      model: record.model || '',
      note: noteFor(record),
      automation: record.id,
    })
    if (answer?.runId) await stampRun(record.id, answer.runId, workspace.value)
    toast(`Run started — ${record.name}`)
  } catch (problem) {
    toast(problem?.message || 'The run could not start.')
  }
}

function onAction(action, record) {
  if (action === 'run') return runNow(record)
  if (action === 'bind') return router.push({ name: 'machines', params: { workspace: workspace.value } })
  if (action === 'pause') return onStatus(record.id, 'paused')
  if (action === 'resume') return onStatus(record.id, 'active')
  if (action === 'delete') return (deleting.value = record)
  if (action === 'restore') return onStatus(record.id, 'active')
}

function onDeleted(record) {
  toast(`Deleted ${record?.name || 'the automation'}`)
}

function onKey(event) {
  if (matchesShortcut('new-automation', event)) {
    if (dialog.value) return
    event.preventDefault()
    event.stopPropagation()
    openDialog()
    return
  }
  if (!matchesShortcut('inventory-search', event)) return
  if (dialog.value || isEditable(event.target)) return
  event.preventDefault()
  const input = searchEl.value
  if (input instanceof HTMLInputElement) {
    input.focus()
    input.select()
  }
}

function reload() {
  loadAutomations(workspace.value).catch(() => {})
}

onMounted(() => {
  loadFleet().catch(() => {})
  loadEntities(workspace.value).catch(() => {})
  if (!automations.loaded || automations.workspace !== workspace.value) loadAutomations(workspace.value)
})
onMounted(() => window.addEventListener('keydown', onKey, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true))
</script>

<template>
  <div class="view detail-view automations-list-view">
    <AutomationsSubnav>
      <template #actions>
        <button
          class="btn btn-sm"
          type="button"
          :disabled="automations.loading"
          :title="`Read ${hub.workspacePath ? `${hub.workspacePath}/automations.json` : 'automations.json'} again`"
          @click="reload"
        >
          <UiIcon name="refresh" />
          {{ automations.loading ? 'Reading…' : 'Reload' }}
        </button>
        <button class="btn btn-sm btn-primary" type="button" @click="openDialog()">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
            <path d="M8 3.5v9M3.5 8h9" />
          </svg>
          New automation <span class="btn-kbd">{{ newKey }}</span>
        </button>
      </template>
    </AutomationsSubnav>

    <div class="ent-band automations-page automations-band">
      <div class="automations-layout">
        <aside class="automations-filter-rail" aria-label="Filter automations">
          <div class="afr-group">
            <h2 class="afr-head">Saved views</h2>
            <button
              v-for="entry in SAVED_VIEWS"
              :key="entry.id"
              type="button"
              class="afr-view"
              :aria-pressed="viewId === entry.id ? 'true' : 'false'"
              @click="pickView(entry)"
            >
              {{ entry.label }}
            </button>
          </div>

          <div v-for="group in facetGroups" :key="group.id" class="afr-group">
            <h2 class="afr-head">{{ group.label }}</h2>
            <button
              v-for="option in group.options"
              :key="option.id"
              type="button"
              class="afr-facet"
              :aria-pressed="selected[group.id].includes(option.id) ? 'true' : 'false'"
              @click="toggleFacet(group.id, option.id)"
            >
              <span class="afr-dot" aria-hidden="true"></span>
              <span class="afr-label">{{ option.label }}</span>
              <b>{{ reading ? '—' : option.count }}</b>
            </button>
          </div>
        </aside>

        <div class="automations-main">
          <div class="alist-bar">
            <h1 class="alist-title">Automations</h1>
            <label class="ent-search">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
                <circle cx="7" cy="7" r="4.2" />
                <path d="M10.2 10.2L14 14" />
              </svg>
              <input
                id="inventory-search"
                ref="searchEl"
                v-model="query"
                type="search"
                placeholder="Search name, entity, trigger…"
                aria-label="Search automations"
                autocomplete="off"
                spellcheck="false"
              />
              <kbd class="search-kbd" aria-hidden="true">{{ searchKey }}</kbd>
            </label>
            <button class="alist-sort" type="button" @click="sort = sort === 'next' ? 'name' : 'next'">
              Sort · {{ sort === 'next' ? 'Next firing' : 'Name' }}
            </button>
            <span class="alist-count">{{ shown.length }} of {{ total }} shown</span>
            <div v-if="activeChips.length" class="alist-chips" aria-label="Applied filters">
              <span v-for="chip in activeChips" :key="`${chip.axis}:${chip.id}`" class="alist-chip">
                {{ chip.label }}
                <button
                  type="button"
                  class="alist-chip-x"
                  :aria-label="`Remove ${chip.label}`"
                  @click="removeChip(chip)"
                >
                  ×
                </button>
              </span>
            </div>
          </div>

          <div class="alist">
            <div v-if="automations.error" class="ent-ribbon" role="status">
              <div class="ent-ribbon-b">
                <b>Could not read the automation list</b>
                <p class="mono">{{ automations.error }}</p>
              </div>
              <button class="btn btn-sm" type="button" @click="reload">Try again</button>
            </div>
            <div v-else-if="automations.unreadable.length" class="ent-ribbon" role="status">
              <div class="ent-ribbon-b">
                <b>
                  {{ automations.unreadable.length === 1 ? 'One row' : `${automations.unreadable.length} rows` }}
                  {{ automations.unreadable.some((entry) => entry.file) ? 'could not be read' : 'in automations.json could not be read' }}
                </b>
                <p class="mono">
                  <template v-for="(entry, index) in automations.unreadable" :key="entry.file || entry.row">
                    {{ index ? ' · ' : '' }}{{ entry.file ? entry.file : `row ${entry.row}` }}{{ entry.name ? ` “${entry.name}”` : '' }}: {{ entry.why }}
                  </template>
                </p>
                <p>It is kept in the file as it was written — fix it there and it comes back.</p>
              </div>
              <button class="btn btn-sm" type="button" @click="reload">Read again</button>
            </div>

            <div v-if="loading" class="arows" aria-busy="true" aria-label="Reading the automation list">
              <div v-for="n in 3" :key="n" class="arow">
                <span class="ico"><span class="skel" :style="{ width: '22px', height: '22px', borderRadius: 'var(--r-xs)' }"></span></span>
                <span class="nm">
                  <span class="skel" :style="{ width: `${64 - n * 8}%`, height: '12px' }"></span>
                  <span class="skel" :style="{ width: `${38 - n * 3}%`, height: '9px', marginTop: '3px' }"></span>
                </span>
                <span class="c-agent"><span class="skel" :style="{ width: '64px', height: '16px' }"></span></span>
                <span class="c-trg"><span class="skel" :style="{ width: '70%', height: '12px' }"></span></span>
                <span class="c-last"><span class="skel" :style="{ width: '70%', height: '12px' }"></span></span>
                <span></span>
              </div>
            </div>

            <template v-else>
              <template v-if="!total">
                <div class="blank">
                  <NavIcon name="clock" />
                  <h3>No automations yet</h3>
                  <p>
                    An automation is a saved turn with a reason to start it. Pick a starting point — you can edit
                    every word of it before it exists.
                  </p>
                  <div class="row">
                    <button class="btn" type="button" @click="openDialog()">New automation</button>
                  </div>
                </div>
                <div class="cxns">
                  <button v-for="(entry, index) in SAMPLES" :key="entry.name" class="cxn" type="button" @click="openDialog(entry)">
                    <span class="cxn-mk">{{ String(index + 1).padStart(2, '0') }}</span>
                    <span class="cxn-b">
                      <b>{{ entry.name }}</b>
                      <span>{{ entry.summary }}</span>
                      <span class="uses">{{ entry.uses }}</span>
                    </span>
                    <span class="go">Use</span>
                  </button>
                </div>
              </template>

              <template v-else>
                <div class="ahead">
                  <span></span><span>Name</span><span>Entity</span><span>Next</span><span>Last</span><span></span>
                </div>

                <div v-if="shown.length" class="arows">
                  <template v-for="group in groups" :key="group.key">
                    <div class="agroup">{{ group.label }}</div>
                    <AutomationRow
                      v-for="row in group.rows"
                      :key="row.id"
                      :automation="row"
                      :fresh="fresh === row.id"
                      :workspace="workspace"
                      @action="onAction"
                    />
                  </template>
                </div>
                <p v-else class="pempty">
                  <template v-if="query.trim()">No automation matches <b>{{ query.trim() }}</b>.</template>
                  <template v-else>No automation matches the filters. Remove a chip to widen the list.</template>
                </p>

                <div v-if="missed.total" class="notebar late" role="status">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
                    <circle cx="8" cy="8" r="5.6" />
                    <path d="M8 7.2v3.4M8 5.4v.1" />
                  </svg>
                  <div class="nb-b">
                    <b>{{ missed.total === 1 ? 'One firing was missed and not caught up.' : `${missed.total} firings were missed and not caught up.` }}</b>
                    <span>{{ missedBits }}</span>
                  </div>
                </div>
                <div v-if="counts.blocked" class="notebar" role="status">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
                    <circle cx="8" cy="8" r="5.6" />
                    <path d="M8 7.2v3.4M8 5.4v.1" />
                  </svg>
                  <p>
                    <b>Waiting for a machine.</b>
                    {{ counts.blocked === 1 ? 'One automation cannot run' : `${counts.blocked} automations cannot run` }}
                    until a harness is bound.
                  </p>
                  <div class="grow-r">
                    <button class="btn btn-sm" type="button" @click="router.push({ name: 'machines', params: { workspace } })">
                      Bind a machine
                    </button>
                  </div>
                </div>
              </template>
            </template>
          </div>
        </div>
      </div>
    </div>

    <AutomationDialog
      v-if="dialog"
      :workspace="workspace"
      :template="template"
      :taken="automations.items.map((row) => row.name)"
      :create="create"
      @close="dialog = false"
      @created="onCreated"
    />

    <AutomationDeleteDialog
      :open="Boolean(deleting)"
      :automation="deleting"
      :workspace="workspace"
      @close="deleting = null"
      @deleted="onDeleted"
    />
  </div>
</template>
