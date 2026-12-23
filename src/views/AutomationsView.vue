<script setup>
/**
 * Automations — the destination's landing page (ENTITY-120).
 *
 * The filters are the shell's second-tier rail (AutomationsFilterRail):
 * saved views and four multi-select facet groups with live counts, full height
 * like Chat, Entities and Artifacts. The list is full width and exactly two
 * components — the search filter bar and the grouped table. Grouping is by
 * when it next fires; status is never a column, it is the word in the Next or
 * Last cell.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AutomationDialog from '@/components/automation/AutomationDialog.vue'
import AutomationDeleteDialog from '@/components/automation/AutomationDeleteDialog.vue'
import AutomationRow from '@/components/automation/AutomationRow.vue'
import AutomationsSubnav from '@/components/automation/AutomationsSubnav.vue'
import NavIcon from '@/components/NavIcon.vue'
import UiIcon from '@/components/UiIcon.vue'
import { isEditable } from '@/lib/dom'
import { anchorOf, nextRuns, statusOf } from '@/lib/schedule'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { SAMPLES, samplePrefill } from '@/lib/automationSamples'
import { noteFor } from '@/lib/runlog'
import { assigneeKeys, assigneeNames, isAssignedTo } from '@/lib/assignees'
import {
  automate,
  automations,
  enableAutomationLocal,
  isShared,
  loadAutomations,
  setAutomationStatus,
  stampRun,
} from '@/stores/automations'
import { loadEntities } from '@/stores/entities'
import { startRun } from '@/stores/runs'
import { loadFleet } from '@/stores/fleet'
import { hub, toast } from '@/stores/hub'
import {
  chips,
  localCount,
  newAutomationTick,
  query,
  reading,
  rowsFiltered,
  scopeTab,
  setScopeTab,
  shownCount,
  sortLabel,
  total,
  workspaceCount,
} from '@/composables/useAutomationsFilters'

const route = useRoute()
const router = useRouter()
const workspace = computed(() => String(route.params.workspace || ''))

const searchEl = ref(null)
const searchKey = shortcutLabel('inventory-search')
const newKey = shortcutLabel('new-automation')
const dialog = ref(false)
const template = ref(null)
const fresh = ref('')
const deleting = ref(null)

const loading = computed(() => !automations.loaded)
const word = (n, one, many) => (n === 1 ? one : many)
const dash = (value) => (reading.value || automations.error ? '—' : value)
const folder = computed(() =>
  hub.workspacePath ? `${hub.workspacePath}/automations.json` : 'automations.json',
)

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
const dayKey = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

function nextMoment(row, now) {
  if (row.blocked) return null
  if (row.status === 'paused' || row.status === 'archived') return null
  if (row.trigger?.kind === 'webhook') return null
  const runs = nextRuns(row.trigger, { from: now, anchor: anchorOf(row) })
  return runs.length ? new Date(runs[0]) : null
}

function groupOf(row, now) {
  if (row.scope === 'shared') {
    const names = assigneeNames(row)
    if (!names.length) return { id: 'workspace', label: 'Workspace library', rank: -1 }
    const keys = assigneeKeys(row).sort().join('|')
    return {
      id: `workspace:${keys}`,
      label: `Assigned to ${names.join(' · ')}`,
      rank: isAssignedTo(row, automations.actor) ? -2 : -1.5,
    }
  }
  if (row.sourceMissing) return { id: 'orphan', label: 'Workspace definition removed', rank: 0.5 }
  if (row.blocked) return { id: 'blocked', label: 'Waiting for a machine', rank: 0 }
  if (row.status === 'paused') return { id: 'paused', label: 'Paused', rank: 3e13 }
  if (row.status === 'archived') return { id: 'archived', label: 'Archived', rank: 4e13 }
  if (statusOf(row, now) === 'done') return { id: 'done', label: 'Done', rank: 2.5e13 }
  if (row.trigger?.kind === 'webhook') return { id: 'event', label: 'On an event', rank: 2e13 }
  const next = nextMoment(row, now)
  if (!next) return { id: 'none', label: 'No next firing', rank: 2.2e13 }
  const key = dayKey(next)
  return {
    id: `date:${key}`,
    label: DAY.format(next),
    rank: 100 + new Date(next.getFullYear(), next.getMonth(), next.getDate()).getTime(),
  }
}

const groups = computed(() => {
  const now = new Date()
  const buckets = new Map()
  for (const row of rowsFiltered.value) {
    const info = groupOf(row, now)
    if (!buckets.has(info.id)) buckets.set(info.id, { ...info, rows: [] })
    buckets.get(info.id).rows.push({ row, at: nextMoment(row, now) })
  }
  return [...buckets.values()]
    .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label))
    .map((group) => ({
      ...group,
      rows: group.rows
        .sort((a, b) => {
          if (a.at && b.at) return a.at - b.at || a.row.name.localeCompare(b.row.name)
          if (a.at) return -1
          if (b.at) return 1
          return a.row.name.localeCompare(b.row.name)
        })
        .map((entry) => entry.row),
    }))
})

function openDialog(from = null) {
  template.value = from ? samplePrefill(from) : null
  dialog.value = true
}

watch(newAutomationTick, () => {
  if (!dialog.value) openDialog()
})

async function create(form) {
  return await automate(form, workspace.value)
}

function onCreated(record) {
  dialog.value = false
  template.value = null
  if (record) scopeTab.value = isShared(record) ? 'workspace' : 'local'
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

async function enableLocal(record) {
  if (!record) return
  try {
    await enableAutomationLocal(record.id, workspace.value)
    scopeTab.value = 'local'
    toast(`Enabled locally — ${record.name}`)
  } catch (problem) {
    toast(problem?.message || 'That automation could not be enabled locally.')
  }
}

function onAction(action, record) {
  if (action === 'run') return runNow(record)
  if (action === 'enableLocal') return enableLocal(record)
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
  <div class="view detail-view automations-index-view">
    <h1 id="automations-title" class="sr-only">Automations</h1>
    <AutomationsSubnav>
      <template #actions>
        <button
          class="btn btn-sm"
          type="button"
          :disabled="automations.loading"
          :title="`Read ${folder} again`"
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

    <div class="ent-band automations-page automations-band automations-index-band">
      <div v-if="automations.error" class="ent-ribbon" role="status">
        <div class="ent-ribbon-b">
          <b>Could not read the automation list</b>
          <p class="mono">{{ automations.error }}</p>
        </div>
        <button class="btn btn-sm" type="button" @click="reload">Try again</button>
      </div>
      <template v-else>
      <div v-if="automations.unreadable.length" class="ent-ribbon" role="status">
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

      <div class="automations-index-grid">
        <div class="amain">
          <div class="sk-tabs" role="tablist" aria-label="Automation scope">
            <button
              type="button"
              role="tab"
              :aria-selected="scopeTab === 'local' ? 'true' : 'false'"
              @click="setScopeTab('local')"
            >
              Local <span class="n">{{ reading ? '—' : localCount }}</span>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="scopeTab === 'workspace' ? 'true' : 'false'"
              @click="setScopeTab('workspace')"
            >
              Workspace <span class="n">{{ reading ? '—' : workspaceCount }}</span>
            </button>
          </div>
          <section class="afilter" aria-label="Search and filter automations">
            <div class="afilter-top">
              <label class="ent-search afilter-search">
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
                  <circle cx="7" cy="7" r="4.2" />
                  <path d="M10.2 10.2L14 14" />
                </svg>
                <input
                  id="inventory-search"
                  ref="searchEl"
                  v-model="query"
                  type="search"
                  placeholder="Search name, entity, rule…"
                  aria-label="Search automations"
                  autocomplete="off"
                  spellcheck="false"
                />
                <kbd class="search-kbd" aria-hidden="true">{{ searchKey }}</kbd>
              </label>
              <span class="asort">Sort · <b>{{ sortLabel }}</b></span>
              <span class="acount">{{ reading ? '—' : `${shownCount} ${word(shownCount, 'automation', 'automations')}` }}</span>
            </div>
            <div v-if="chips.length" class="afilter-chips">
              <button
                v-for="chip in chips"
                :key="chip.id"
                type="button"
                class="achip"
                :aria-label="`Remove ${chip.label}`"
                @click="chip.remove()"
              >
                {{ chip.label }} <span aria-hidden="true">×</span>
              </button>
            </div>
          </section>

          <div class="alist">
            <template v-if="loading">
              <div class="ahead" aria-hidden="true">
                <span></span><span>Name</span><span>Entity</span><span>Next</span><span>Last</span><span></span>
              </div>
              <div class="arows" aria-busy="true" aria-label="Reading the automation list">
                <div v-for="n in 4" :key="n" class="arow" aria-hidden="true">
                  <span class="ico"><span class="skel" style="width: 22px; height: 22px; border-radius: var(--r-xs)"></span></span>
                  <span class="nm">
                    <span class="skel" :style="{ width: `${64 - n * 7}%`, height: '12px' }"></span>
                    <span class="skel" :style="{ width: `${38 - n * 3}%`, height: '9px', marginTop: '4px' }"></span>
                  </span>
                  <span class="c-agent"><span class="skel" style="width: 64px; height: 16px"></span></span>
                  <span class="c-next"><span class="skel" style="width: 70%; height: 12px"></span></span>
                  <span class="c-last"><span class="skel" style="width: 70%; height: 12px"></span></span>
                  <span></span>
                </div>
              </div>
            </template>

            <template v-else-if="!total">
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
              <div class="ahead" aria-hidden="true">
                <span></span><span>Name</span><span>Entity</span><span>Next</span><span>Last</span><span></span>
              </div>
              <div v-if="shownCount" class="arows">
                <template v-for="group in groups" :key="group.id">
                  <div class="agroup-h">{{ group.label }}</div>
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
                <template v-else>No automation matches these filters.</template>
              </p>
            </template>
          </div>
        </div>
      </div>
      </template>
    </div>

    <AutomationDialog
      v-if="dialog"
      :workspace="workspace"
      :template="template"
      :taken="automations.items.filter((row) => !row.sourceId).map((row) => row.name)"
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
