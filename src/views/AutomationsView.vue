<script setup>
/**
 * Automations — the destination's landing page (§2.1).
 *
 * A list you scan, not a gallery: one row per automation with its entity, its
 * trigger, its status and its last run, sorted blocked first, then paused, then
 * active by the soonest firing, then archived. The question one row answers is
 * "is it still running, and when next?" — opening a page must not be the price of
 * asking it.
 *
 * The dialog is the page's, not the row's: `Run now`, `Pause`, `Delete…` and the
 * created toast all answer here, and the composer is one component with two branches.
 *
 * The page wears the goals roster's band — the entities index's cabinet, facts,
 * search and status segments — because Automations, Tasks and Goals are three
 * inventories in one workspace. No backdrop: an animation behind a table is a
 * second thing to read.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AutomationDialog from '@/components/automation/AutomationDialog.vue'
import AutomationDeleteDialog from '@/components/automation/AutomationDeleteDialog.vue'
import AutomationRow from '@/components/automation/AutomationRow.vue'
import AutomationsSubnav from '@/components/automation/AutomationsSubnav.vue'
import NavIcon from '@/components/NavIcon.vue'
import UiIcon from '@/components/UiIcon.vue'
import VoxelMark from '@/components/VoxelMark.vue'
import { isEditable } from '@/lib/dom'
import { stampOf } from '@/lib/schedule'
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
import { plural } from '@/lib/transfer'

const route = useRoute()
const router = useRouter()
const workspace = computed(() => String(route.params.workspace || ''))

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'paused', label: 'Paused' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'missed', label: 'Missed' },
  /* a once-trigger that ran: finished, so neither active nor paused (ENTITY-106) */
  { id: 'done', label: 'Done' },
]
const filter = ref('all')
/* Who it is for (ENTITY-108): every row, the ones only this machine holds, or the
   workspace's shared ones. A second segment, because it cuts across status. */
const AUDIENCES = [
  { id: 'everyone', label: 'Everyone' },
  { id: 'mine', label: 'Mine' },
  { id: 'workspace', label: 'Workspace' },
]
const audience = ref('everyone')
const audienceCounts = computed(() => {
  const shared = automations.items.filter((row) => row.scope === 'shared').length
  return { everyone: automations.items.length, mine: automations.items.length - shared, workspace: shared }
})
const query = ref('')
const searchEl = ref(null)
const searchKey = shortcutLabel('inventory-search')
const dialog = ref(false)
const template = ref(null)
const fresh = ref('')
/* the row's `Delete…` opens this, not a second confirm inside the menu: the
   dialog names what goes and what stays, and one Esc puts it away */
const deleting = ref(null)

const counts = computed(() => statusCounts())
/* The three ways the promise breaks, counted apart because each has a different
   repair — and none of them gets a button here: the repair is the automation's. */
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
  /* the records that are too old share a window in practice; if they disagree,
     the smallest is the one that is true for all of them. */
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
const rows = computed(() =>
  automations.items.filter((row) => {
    if (audience.value === 'mine' && row.scope === 'shared') return false
    if (audience.value === 'workspace' && row.scope !== 'shared') return false
    if (filter.value === 'all') return true
    if (filter.value === 'blocked') return row.blocked
    if (filter.value === 'missed') return Boolean(owedFiring(row)?.cause)
    if (filter.value === 'done') return statusOf(row) === 'done'
    if (filter.value === 'active') return row.status === 'active' && !row.blocked && statusOf(row) !== 'done'
    return row.status === filter.value
  }),
)
/* the skeleton is the first read, not every re-read: a second read keeps the
   rows it already has, so the table never blinks */
const loading = computed(() => !automations.loaded)
const reading = computed(() => !automations.error && (automations.loading || !automations.loaded))
const total = computed(() => counts.value.all)
const newKey = shortcutLabel('new-automation')

/* ── the page's measures ────────────────────────────────────────────────
   A count that has not answered is a dash, never a zero. The one ratio the
   cabinet states is the page's question: how many rows can actually fire. */
const dash = (value) => (reading.value || automations.error ? '—' : value)
const word = (n, one, many) => (n === 1 ? one : many)
const folder = computed(() =>
  hub.workspacePath ? `${hub.workspacePath}/automations.json` : 'automations.json',
)
const activePct = computed(() =>
  counts.value.all ? Math.round((counts.value.active / counts.value.all) * 100) : 0,
)
const meterFoot = computed(() => {
  if (reading.value) return '—'
  if (!counts.value.all) return 'no automation yet'
  /* done is its own count: a once-trigger that ran is finished, not paused */
  const done = counts.value.done ? ` · ${counts.value.done} done` : ''
  if (!counts.value.blocked && !counts.value.missed) return `${counts.value.paused} paused${done}`
  return `${counts.value.blocked} blocked · ${counts.value.missed} missed${done}`
})
const nextFiring = computed(() => {
  if (reading.value || automations.error) return '—'
  const stamps = automations.items
    .filter((row) => !row.blocked && row.status === 'active')
    .flatMap((row) => firingsOf(row, 1))
    .sort()
  return stamps.length ? stampOf(stamps[0]) : 'none'
})

/* Search is a client pass over what a row prints — the name, the entity, the
   trigger sentence and the status word. */
const needle = computed(() => query.value.trim().toLowerCase())
const shown = computed(() => {
  const q = needle.value
  if (!q) return rows.value
  return rows.value.filter((row) =>
    [row.name, row.entity, triggerLine(row).when, triggerLine(row).time, triggerLine(row).detail, row.status, lastRunText(row).detail].some(
      (field) => String(field || '').toLowerCase().includes(q),
    ),
  )
})

function openDialog(from = null) {
  /* a once-sample names a distance; the dialog needs the day it lands on */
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

/**
 * `Run now` starts a real turn through the one path there is — the same call the
 * entity page and the composer use — so the run lands in `<ws>/runs/<runId>.jsonl`
 * and nowhere else. A blocked automation refuses: the verb on that row is
 * `Bind a machine`, because a queued run is a fifth state the four words cannot
 * express (§10.2).
 */
async function runNow(record) {
  if (!record || record.blocked) return
  try {
    /* the existing turn path, whole: it starts the process, records the live row
       and answers with the run id the log file is named after */
    const answer = await startRun({
      name: record.entity,
      prompt: record.prompt,
      model: record.model || '',
      note: noteFor(record),
      /* the run names the record that started it, so the page can find its own
         history after the prompt is edited */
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

/* The store's answer is the whole list, so the row is gone before the dialog
   closes; the toast is the receipt, not the change. */
function onDeleted(record) {
  toast(`Deleted ${record?.name || 'the automation'}`)
}

/* The page's own key. The same combo opens a new thread everywhere else in the
   shell, so this listens in the
   capture phase and stops the event before the shell's bubble-phase handler sees
   it — one key, one dialog. Same rule as the entity page's chat key. */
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
  <div class="view detail-view">
    <!-- The bar and the band are siblings under `.detail-view`: `directory.css`
         hands every other child the reading measure and a 20px margin, so the bar
         must stay outside the band to run the window's full width. -->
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

    <div class="ent-band automations-page automations-band">
      <!-- The cabinet, in the roster's material: what the workspace has saved, one
           measure for the rows that can actually fire, and the facts as keys. -->
      <section class="ent-hero" aria-labelledby="automations-title">
        <div class="ent-hero-id">
          <span class="ent-crest" aria-hidden="true"><VoxelMark shape="station" /></span>
          <div class="ent-hero-main">
            <p class="eyebrow">Workspace · Automations</p>
            <h1 id="automations-title">Automations</h1>
            <p class="ent-lede">
              A saved turn with a reason to start it — once on a clock or on a webhook, and the run lands
              in <code class="mono">{{ folder }}</code>. <b>Blocked first</b>, then the soonest firing.
              Opening a row is how you read the rest.
            </p>
          </div>
        </div>

        <div v-if="!automations.error" class="ent-meter" role="group" aria-label="Active automations">
          <div class="ent-meter-lv"><span>LIVE</span><b>{{ dash(counts.active) }}</b></div>
          <div class="ent-meter-main">
            <div class="ent-meter-head">
              <span>Rows that can fire</span>
              <b>{{ dash(counts.active) }} / {{ dash(total) }}</b>
            </div>
            <div
              class="ent-meter-track"
              role="progressbar"
              :aria-valuemin="0"
              :aria-valuemax="Math.max(total, 1)"
              :aria-valuenow="counts.active"
              :aria-valuetext="`${counts.active} of ${total} automations can fire`"
            >
              <i :style="{ width: `${activePct}%` }"></i>
            </div>
            <div class="ent-meter-foot"><span>{{ meterFoot }}</span></div>
          </div>
        </div>
      </section>

      <section class="ent-strip" aria-label="These automations">
        <dl class="ent-facts">
          <div>
            <dt>Folder</dt>
            <dd class="mono" :title="folder">{{ folder }}</dd>
          </div>
          <div>
            <dt>Rows</dt>
            <dd><b>{{ dash(total) }}</b> {{ word(total, 'automation', 'automations') }}</dd>
          </div>
          <div>
            <dt>Active</dt>
            <dd>
              <b>{{ dash(counts.active) }}</b> · {{ dash(counts.paused) }} paused<template v-if="!reading && counts.done">
                · {{ counts.done }} done</template>
            </dd>
          </div>
          <div v-if="!reading && counts.missed">
            <dt>Missed</dt>
            <dd><b>{{ counts.missed }}</b> {{ word(counts.missed, 'row', 'rows') }}</dd>
          </div>
          <div v-if="!reading && counts.blocked">
            <dt>Blocked</dt>
            <dd><b>{{ counts.blocked }}</b> {{ word(counts.blocked, 'row needs', 'rows need') }} a machine</dd>
          </div>
          <div>
            <dt>Next firing</dt>
            <dd>{{ nextFiring }}</dd>
          </div>
          <div>
            <dt>Archived</dt>
            <dd><b>{{ dash(counts.archived) }}</b> {{ word(counts.archived, 'row', 'rows') }}</dd>
          </div>
        </dl>
      </section>

      <div class="ent-tool">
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
        <div class="ent-seg" role="group" aria-label="Filter by status">
          <button
            v-for="entry in FILTERS"
            :key="entry.id"
            type="button"
            :aria-pressed="filter === entry.id"
            @click="filter = entry.id"
          >
            {{ entry.label }} <b>{{ reading ? '—' : counts[entry.id] }}</b>
          </button>
        </div>
        <div class="ent-seg" role="group" aria-label="Filter by who it is for">
          <button
            v-for="entry in AUDIENCES"
            :key="entry.id"
            type="button"
            :aria-pressed="audience === entry.id"
            @click="audience = entry.id"
          >
            {{ entry.label }} <b>{{ reading ? '—' : audienceCounts[entry.id] }}</b>
          </button>
        </div>
        <span class="ent-count">{{ shown.length }} of {{ rows.length }}</span>
      </div>

      <div v-if="automations.error" class="ent-ribbon" role="status">
        <div class="ent-ribbon-b">
          <b>Could not read the automation list</b>
          <p class="mono">{{ automations.error }}</p>
        </div>
        <button class="btn btn-sm" type="button" @click="reload">Try again</button>
      </div>
      <!-- A row the file holds and this build cannot draw is named, never dropped:
           it stays on disk exactly as written, and the fix is in the file. -->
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

      <div v-if="loading" class="alist" aria-busy="true" aria-label="Reading the automation list">
        <div class="ahead"><span></span><span>Name</span><span>Entity</span><span>Trigger</span><span>Status</span><span>Last run</span><span></span></div>
        <div class="arows" aria-hidden="true">
          <div v-for="n in 3" :key="n" class="arow">
            <span class="ico"><span class="skel" :style="{ width: '22px', height: '22px', borderRadius: 'var(--r-xs)' }"></span></span>
            <span class="nm">
              <span class="skel" :style="{ width: `${64 - n * 8}%`, height: '12px' }"></span>
              <span class="skel" :style="{ width: `${38 - n * 3}%`, height: '9px', marginTop: '3px' }"></span>
            </span>
            <span class="c-agent"><span class="skel" :style="{ width: '64px', height: '16px' }"></span></span>
            <span class="c-trg"><span class="skel" :style="{ width: '70%', height: '12px' }"></span></span>
            <span class="c-st"><span class="skel" :style="{ width: '48px', height: '14px' }"></span></span>
            <span class="c-last"><span class="skel" :style="{ width: '70%', height: '12px' }"></span></span>
            <span></span>
          </div>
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

          <!-- The starting points belong to the one screen that has nothing on
               it — this one. A workspace that already has rows reads them in the
               dialog (`Load from a sample`), not as a second table under its own. -->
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
          <div class="alist">
            <div class="ahead">
              <span></span><span>Name</span><span>Entity</span><span>Trigger</span><span>Status</span><span>Last run</span><span></span>
            </div>
            <div v-if="shown.length" class="arows">
              <AutomationRow
                v-for="row in shown"
                :key="row.id"
                :automation="row"
                :fresh="fresh === row.id"
                :workspace="workspace"
                @action="onAction"
              />
            </div>
            <p v-else class="pempty">
              <template v-if="query.trim()">No automation matches <b>{{ query.trim() }}</b>.</template>
              <template v-else>
                No automation is <b>{{ filter }}</b>. The filter is still the one you set — <b>All</b> shows
                every row, archived included.
              </template>
            </p>
          </div>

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

          <p class="ctx-note">
            Sorted <b>blocked → paused → active → archived</b>, then by the soonest firing, so the thing that is
            quietly not running is never below the fold. A paused automation keeps its trigger, its next firing
            and its history.
          </p>
        </template>
      </template>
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
