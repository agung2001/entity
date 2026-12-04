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
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AutomationDialog from '@/components/automation/AutomationDialog.vue'
import AutomationDeleteDialog from '@/components/automation/AutomationDeleteDialog.vue'
import AutomationRow from '@/components/automation/AutomationRow.vue'
import GoalBackdrop from '@/components/goal/GoalBackdrop.vue'
import NavIcon from '@/components/NavIcon.vue'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { SAMPLES } from '@/lib/automationSamples'
import { ARTIFACT_RULE } from '@/lib/runlog'
import {
  automate,
  automations,
  loadAutomations,
  setAutomationStatus,
  stampRun,
  statusCounts,
} from '@/stores/automations'
import { loadEntities } from '@/stores/entities'
import { startRun } from '@/stores/runs'
import { loadFleet } from '@/stores/fleet'
import { toast } from '@/stores/hub'
import { plural } from '@/lib/transfer'

const route = useRoute()
const router = useRouter()
const workspace = computed(() => String(route.params.workspace || ''))

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'paused', label: 'Paused' },
  { id: 'blocked', label: 'Blocked' },
]
const filter = ref('all')
const dialog = ref(false)
const template = ref(null)
const fresh = ref('')
/* the row's `Delete…` opens this, not a second confirm inside the menu: the
   dialog names what goes and what stays, and one Esc puts it away */
const deleting = ref(null)

const counts = computed(() => statusCounts())
const rows = computed(() =>
  automations.items.filter((row) => {
    if (filter.value === 'all') return true
    if (filter.value === 'blocked') return row.blocked
    if (filter.value === 'active') return row.status === 'active' && !row.blocked
    return row.status === filter.value
  }),
)
/* the skeleton is the first read, not every re-read: a second read keeps the
   rows it already has, so the table never blinks */
const loading = computed(() => !automations.loaded)
const total = computed(() => counts.value.all)
const newKey = shortcutLabel('new-automation')

function openDialog(from = null) {
  template.value = from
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
      note: record.output === 'artifact' ? ARTIFACT_RULE : '',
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
  if (!matchesShortcut('new-automation', event)) return
  if (dialog.value) return
  event.preventDefault()
  event.stopPropagation()
  openDialog()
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
  <div class="view detail-view automations-stage">
    <!-- The same stage Goals stands on — one sky in the app, not a second one. It is
         decoration: `aria-hidden`, no pointer events, every loop stops under
         `prefers-reduced-motion`. -->
    <GoalBackdrop variant="sky" />
    <div class="automations-page">
      <header class="page-head">
        <div>
          <div class="board-eyebrow">Automations</div>
          <h1>Automations</h1>
          <p class="page-sub">
            {{ automations.loaded ? `${total} on this workspace` : 'Reading the list' }}. A saved turn with a
            reason to start it — once on a clock or on a webhook, and the run lands in the entity's own history.
            <b>Blocked first</b>, then the soonest firing.
          </p>
        </div>
        <div class="head-actions">
          <!-- The two views of these records, in the same corner on both pages: the
               month is the list transposed, so getting from one to the other must not
               need the address bar. Links, not buttons — they change the route, so
               the pressed one is `aria-current`, not `aria-pressed`. -->
          <nav class="seg automations-seg" aria-label="View">
            <router-link :to="{ name: 'automations', params: { workspace } }" aria-current="page">
              List <span class="n">{{ total }}</span>
            </router-link>
            <router-link :to="{ name: 'automations-calendar', params: { workspace } }">Month</router-link>
          </nav>
          <div class="seg automations-seg" role="group" aria-label="Filter by status">
            <button
              v-for="entry in FILTERS"
              :key="entry.id"
              type="button"
              :aria-pressed="filter === entry.id ? 'true' : 'false'"
              @click="filter = entry.id"
            >
              {{ entry.label }} <span class="n">{{ counts[entry.id] }}</span>
            </button>
          </div>
          <button class="btn btn-primary" type="button" @click="openDialog()">
            New automation <span class="btn-kbd">{{ newKey }}</span>
          </button>
        </div>
      </header>

      <div v-if="automations.error" class="errbar" role="status">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
          <path d="M8 2.6l5.8 10.8H2.2z" />
          <path d="M8 6.4v3.1M8 11.4v.1" />
        </svg>
        <div>
          <b>Could not read the automation list</b>
          <p>{{ automations.error }}</p>
          <div class="err-actions">
            <button class="btn btn-sm" type="button" @click="loadAutomations(workspace)">Retry</button>
          </div>
        </div>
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
              <button class="btn btn-primary" type="button" @click="openDialog()">New automation</button>
            </div>
          </div>

          <!-- The six starting points belong to the one screen that has nothing on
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
            <div v-if="rows.length" class="arows">
              <AutomationRow
                v-for="row in rows"
                :key="row.id"
                :automation="row"
                :fresh="fresh === row.id"
                :workspace="workspace"
                @action="onAction"
              />
            </div>
            <p v-else class="pempty">
              No automation is <b>{{ filter }}</b>. The filter is still the one you set — <b>All</b> shows every
              row, archived included.
            </p>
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
