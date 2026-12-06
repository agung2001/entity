<script setup>
/**
 * Goals — the index, in the roster's grammar.
 *
 * The page is the entities index's cabinet, one destination over: a bar with the
 * page's verbs, a hero that says what the file holds, the facts as a row of keys,
 * one search field with the state segments beside it, and a bounded table. A goal
 * is a line — its mark and sentence, the tasks it closed, where the work sits
 * against the clock, its state and its deadline — because a roster of six goals
 * drawn as cards was mostly empty paper.
 *
 * The order is the feature's own: late first, then the nearest deadline, and a met
 * goal sinks and keeps its row until it is archived. The empty state teaches the
 * feature with three sentences that are already complete goals; each starts the
 * same create flow.
 *
 * There is no backdrop: the cabinet is the page's material, and an animation
 * behind a table is a second thing to read.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import NavIcon from '@/components/NavIcon.vue'
import UiIcon from '@/components/UiIcon.vue'
import VoxelMark from '@/components/VoxelMark.vue'
import GoalsSubnav from '@/components/goal/GoalsSubnav.vue'
import { barOf, countsOf, day, indexOrder, lateBy, paceOf } from '@/lib/goals'
import { isEditable } from '@/lib/dom'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { archivedGoalCount, goals, loadGoals, openGoals } from '@/stores/goals'
import { hub } from '@/stores/hub'

const route = useRoute()
const router = useRouter()

const query = ref('')
const filter = ref('all')
const searchEl = ref(null)
const searchKey = shortcutLabel('inventory-search')

const workspace = computed(() => String(route.params.workspace || hub.workspace || ''))
const folder = computed(() => (hub.workspacePath ? `${hub.workspacePath}/goals.json` : 'goals.json'))

const EXAMPLES = [
  {
    title: 'Ship v0.9 to the pilot group',
    sentence: 'Take the pilot’s open Major and Critical tickets to zero by the deadline, with the checks holding on every push.',
    chips: 'YouTrack · GitHub · 12 tasks',
  },
  {
    title: 'Close the Q4 eval gap',
    sentence: 'Get the retrieval eval above 0.82 on the 40-case set by the deadline.',
    chips: 'GitHub · Maka · 18 tasks',
  },
  {
    title: 'Move 8 000 steps a day',
    sentence: 'Average 8 000 steps a day through the deadline, with a walk every working day.',
    chips: 'Fitbit · 30 tasks',
  },
]

/* ── the page's clock ───────────────────────────────────────────────
   `reading` is the one flag the whole page keys on: everything is a dash while
   the file is on its way, and the error state owns the page once the read
   refuses. */
const reading = computed(() => !goals.error && (goals.loading || !goals.loaded))
const dash = (value) => (reading.value || goals.error ? '—' : value)

/* ── the rows ───────────────────────────────────────────────────────
   Read, never fetched: `goals.read` answered the file. The state is the bar's
   own (`GOAL.js`), so the chip and the progress column can never say different
   things about the same goal. */
const stateWord = (state) =>
  ({ missed: 'late', behind: 'behind', ahead: 'on pace', met: 'met', stale: 'stale', unread: 'unread' })[state] ||
  'unread'
/* `late` and `behind` are the two that want a person, and they keep different
   dots: a missed deadline is red, a pace that slipped is the accent. */
const stateDot = (state) =>
  ({ missed: 'fail', behind: 'behind', ahead: 'live', met: 'ok', stale: 'sleep', unread: 'sleep' })[state] || 'sleep'
const bucketOf = (state) =>
  state === 'missed'
    ? 'late'
    : state === 'behind' || state === 'stale' || state === 'unread'
      ? 'risk'
      : state

const rows = computed(() =>
  indexOrder(openGoals()).map((goal) => {
    const bar = barOf(goal)
    const counts = countsOf(goal)
    return {
      goal,
      title: goal.title,
      sentence: goal.summary || goal.sentence || '',
      icon: goal.appearance?.icon || '',
      link: { name: 'goal', params: { workspace: workspace.value, id: goal.id } },
      done: counts.done,
      dated: counts.total,
      all: counts.all,
      late: counts.late,
      privacy: goal.privacy === 'workspace' ? 'shared with the workspace' : 'private',
      percent: bar.percent,
      pace: paceOf(goal),
      state: bar.state,
      word: stateWord(bar.state),
      dot: stateDot(bar.state),
      bucket: bucketOf(bar.state),
      paceWord: bar.pace,
      deadline: day(goal.deadline),
      lateBy: lateBy(goal.deadline),
    }
  }),
)

/* Search is a client pass over what a row prints: the title and the sentence the
   goal was created with. */
const needle = computed(() => query.value.trim().toLowerCase())
const matching = computed(() => {
  const q = needle.value
  if (!q) return rows.value
  return rows.value.filter((row) =>
    [row.title, row.sentence].some((field) => String(field || '').toLowerCase().includes(q)),
  )
})

const SEGMENTS = [
  { key: 'all', label: 'All' },
  { key: 'late', label: 'Late' },
  { key: 'risk', label: 'At risk' },
  { key: 'ahead', label: 'On pace' },
  { key: 'met', label: 'Met' },
]
const shown = computed(() => {
  if (reading.value) return []
  return filter.value === 'all'
    ? matching.value
    : matching.value.filter((row) => row.bucket === filter.value)
})
const segCount = (key) =>
  key === 'all' ? rows.value.length : rows.value.filter((row) => row.bucket === key).length
const filterWord = computed(
  () => (SEGMENTS.find((segment) => segment.key === filter.value) || SEGMENTS[0]).label.toLowerCase(),
)
const clearFilters = () => {
  query.value = ''
  filter.value = 'all'
}

const total = computed(() => rows.value.length)
const closed = computed(() => rows.value.reduce((sum, row) => sum + row.done, 0))
const dated = computed(() => rows.value.reduce((sum, row) => sum + row.dated, 0))
const closedPct = computed(() => (dated.value ? Math.round((closed.value / dated.value) * 100) : 0))
const lateTasks = computed(() => rows.value.reduce((sum, row) => sum + row.late, 0))
const lateGoals = computed(() => rows.value.filter((row) => row.bucket === 'late').length)
const shared = computed(() => rows.value.filter((row) => row.goal.privacy === 'workspace').length)
const word = (n, one, many) => (n === 1 ? one : many)
const meterFoot = computed(() => {
  if (reading.value) return '—'
  if (!dated.value) return `No dated tasks · ${rows.value.length} ${word(rows.value.length, 'goal', 'goals')}`
  if (!lateTasks.value) return 'nothing late'
  return `${lateTasks.value} ${word(lateTasks.value, 'task', 'tasks')} late`
})
const nextDeadline = computed(() => {
  if (reading.value || goals.error) return '—'
  const dates = rows.value.map((row) => row.goal.deadline).filter(Boolean).sort()
  return dates.length ? day(dates[0]) : 'none'
})
const countLine = computed(() => (reading.value ? '— of —' : `${shown.value.length} of ${rows.value.length}`))

onMounted(() => {
  if (!goals.loaded || goals.workspace !== workspace.value) loadGoals(workspace.value).catch(() => {})
  document.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => document.removeEventListener('keydown', onKey))

function reload() {
  loadGoals(workspace.value).catch(() => {})
}

function focusSearch() {
  const input = searchEl.value
  if (!(input instanceof HTMLInputElement)) return
  input.focus()
  input.select()
}

/* Slash is the catalog's, and Escape gives the caret back before it gives up the
   page — the same bargain every roster keeps (see EntitiesView). */
function onKey(event) {
  if (event.key === 'Escape') {
    if (document.activeElement === searchEl.value) {
      event.preventDefault()
      searchEl.value.blur()
      return
    }
    if (isEditable(event.target)) return
    router.push({ name: 'overview', params: { workspace: workspace.value } })
    return
  }
  if (!matchesShortcut('inventory-search', event)) return
  if (isEditable(event.target)) return
  event.preventDefault()
  focusSearch()
}

const exampleLink = (example) => ({
  name: 'goal-new',
  params: { workspace: workspace.value },
  query: { title: example.title, sentence: example.sentence },
})

/* One tab stop per row, and Enter or Space opens it. The name is a link and the
   chevron is a button, so the row stands down when either owns the key. */
function onRowKey(row, event) {
  if (event.key !== 'Enter' && event.key !== ' ') return
  if (event.target instanceof Element && event.target.closest('a, button')) return
  event.preventDefault()
  router.push(row.link)
}
</script>

<template>
  <div class="view detail-view">
    <!-- The bar and the band are siblings under `.detail-view`: `directory.css`
         hands every other child the reading measure and a 20px margin, so the bar
         must stay outside the band to run the window's full width. -->
    <GoalsSubnav>
      <template #actions>
        <button
          class="btn btn-sm"
          type="button"
          :disabled="goals.loading"
          :title="`Read ${folder} again`"
          @click="reload"
        >
          <UiIcon name="refresh" />
          {{ goals.loading ? 'Reading…' : 'Reload' }}
        </button>
        <router-link class="btn btn-sm btn-primary" :to="{ name: 'goal-new', params: { workspace } }">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
            <path d="M8 3.5v9M3.5 8h9" />
          </svg>
          New goal
        </router-link>
      </template>
    </GoalsSubnav>

    <div class="ent-band goals-page">
      <!-- The cabinet: the workspace accent's paper, the 30px grid, and one
           measure on the right that states the work the roster shows below. -->
      <section class="ent-hero" aria-labelledby="goals-title">
        <div class="ent-hero-id">
          <span class="ent-crest" aria-hidden="true"><VoxelMark shape="case" /></span>
          <div class="ent-hero-main">
            <p class="eyebrow">Workspace · Goals</p>
            <h1 id="goals-title">Goals</h1>
            <p class="ent-lede">
              Each goal in <code class="mono">{{ folder }}</code> is one sentence and one date. The
              agent drafts the tasks from the sentence; they live in Tasks, and this page keeps the
              count.
            </p>
          </div>
        </div>

        <div v-if="!goals.error" class="ent-meter" role="group" aria-label="Task coverage">
          <div class="ent-meter-lv"><span>OPEN</span><b>{{ dash(total) }}</b></div>
          <div class="ent-meter-main">
            <div class="ent-meter-head">
              <span>Close the dated tasks</span>
              <b>{{ dash(closed) }} / {{ dash(dated) }}</b>
            </div>
            <div
              class="ent-meter-track"
              role="progressbar"
              :aria-valuemin="0"
              :aria-valuemax="Math.max(dated, 1)"
              :aria-valuenow="closed"
              :aria-valuetext="`${closed} of ${dated} dated tasks closed`"
            >
              <i :style="{ width: `${closedPct}%` }"></i>
            </div>
            <div class="ent-meter-foot"><span>{{ meterFoot }}</span></div>
          </div>
        </div>
      </section>

      <!-- Facts, in the machines page's grammar: a key, a value, never a sentence. -->
      <section class="ent-strip" aria-label="These goals">
        <dl class="ent-facts">
          <div>
            <dt>Folder</dt>
            <dd class="mono" :title="folder">{{ folder }}</dd>
          </div>
          <div>
            <dt>Open</dt>
            <dd><b>{{ dash(total) }}</b> {{ word(total, 'goal', 'goals') }}</dd>
          </div>
          <div>
            <dt>Tasks</dt>
            <dd><b>{{ dash(closed) }}</b> of {{ dash(dated) }} dated</dd>
          </div>
          <div v-if="!reading && lateTasks">
            <dt>Late</dt>
            <dd>
              <b>{{ lateTasks }}</b> {{ word(lateTasks, 'task', 'tasks') }} ·
              <b>{{ lateGoals }}</b> missed
            </dd>
          </div>
          <div>
            <dt>Shared</dt>
            <dd><b>{{ dash(shared) }}</b> of {{ dash(total) }}</dd>
          </div>
          <div>
            <dt>Archived</dt>
            <dd><b>{{ dash(archivedGoalCount()) }}</b> {{ word(archivedGoalCount(), 'goal', 'goals') }}</dd>
          </div>
          <div>
            <dt>Next deadline</dt>
            <dd>{{ nextDeadline }}</dd>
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
            placeholder="Search title, sentence…"
            aria-label="Search goals"
            autocomplete="off"
            spellcheck="false"
          />
          <kbd class="search-kbd" aria-hidden="true">{{ searchKey }}</kbd>
        </label>
        <div v-if="!goals.error" class="ent-seg" role="group" aria-label="Filter by state">
          <button
            v-for="segment in SEGMENTS"
            :key="segment.key"
            type="button"
            :aria-pressed="filter === segment.key"
            @click="filter = segment.key"
          >
            {{ segment.label }} <b>{{ reading ? '—' : segCount(segment.key) }}</b>
          </button>
        </div>
        <span v-if="!goals.error" class="ent-count">{{ countLine }}</span>
      </div>

      <!-- Precedence is explicit and stated once: error > nothing yet > no
           results > the rows. The skeleton is the real grid, so the table does
           not jump when the file lands. -->
      <div v-if="goals.error" class="ent-ribbon" role="status">
        <div class="ent-ribbon-b">
          <b>Your goals file could not be read</b>
          <p class="mono">{{ goals.error }} The file is still on disk and nothing was changed.</p>
        </div>
        <button class="btn btn-sm" type="button" @click="reload">Try again</button>
      </div>

      <div v-else-if="!reading && !rows.length" class="empty-note">
        <span class="goals-blank-mark" aria-hidden="true"><NavIcon name="goal" /></span>
        <b>No goals yet</b>
        One sentence and one date each. The agent drafts the tasks from the sentence; nothing
        appears in Wake Space.
        <div class="empty-actions">
          <router-link class="btn btn-sm" :to="{ name: 'goal-new', params: { workspace } }">New goal</router-link>
        </div>
      </div>

      <div v-else-if="!reading && !shown.length" class="empty-note">
        <b v-if="needle">No goal matches <q>{{ query.trim() }}</q>.</b>
        <b v-else>No goal is {{ filterWord }}.</b>
        Titles and sentences are searched — {{ rows.length }} {{ word(rows.length, 'goal', 'goals') }} checked.
        <div class="empty-actions">
          <button class="btn btn-sm" type="button" @click="clearFilters">Clear the search</button>
        </div>
      </div>

      <div
        v-else
        class="ent-table goals-table"
        role="table"
        aria-label="Goals in this workspace"
        :aria-busy="reading ? 'true' : null"
        :aria-rowcount="reading ? null : shown.length + 1"
      >
        <div class="row head" role="row">
          <span role="columnheader">Goal</span>
          <span role="columnheader">Tasks</span>
          <span role="columnheader">Progress</span>
          <span role="columnheader">State</span>
          <span role="columnheader">Deadline</span>
          <span role="columnheader" aria-label="Action"></span>
        </div>

        <template v-if="reading">
          <div v-for="n in 3" :key="`skel-${n}`" class="row" aria-hidden="true">
            <span class="cell ent-id">
              <span class="ent-mk"><span class="ent-skel ent-skel--mark"></span></span>
              <span class="ent-idt">
                <b class="ent-skel ent-skel--nm"></b>
                <span class="ent-skel ent-skel--line"></span>
              </span>
            </span>
            <span class="cell"><span class="ent-skel ent-skel--chip"></span></span>
            <span class="cell"><span class="ent-skel ent-skel--chip"></span></span>
            <span class="cell"><span class="ent-skel ent-skel--chip"></span></span>
            <span class="cell"><span class="ent-skel ent-skel--chip"></span></span>
            <span class="cell"></span>
          </div>
        </template>

        <div
          v-for="row in shown"
          :key="row.goal.id"
          class="row"
          role="row"
          tabindex="0"
          :data-state="row.dot"
          :aria-label="`${row.title}, ${row.done} of ${row.dated} dated tasks closed, ${row.word}, due ${row.deadline}`"
          @keydown="onRowKey(row, $event)"
        >
          <span class="cell ent-id" role="cell">
            <span class="ent-mk ent-mk--goal" aria-hidden="true">
              <i v-if="row.icon" class="gicon">{{ row.icon }}</i>
              <NavIcon v-else name="goal" />
            </span>
            <span class="ent-idt">
              <b><router-link class="ent-nm" :to="row.link">{{ row.title }}</router-link></b>
              <span class="ent-desc" :title="row.sentence">
                {{ row.sentence || 'No sentence in the file yet.' }}
              </span>
            </span>
          </span>

          <span class="cell ent-th" role="cell">
            <span class="ent-thn"><b>{{ row.done }}</b> of {{ row.dated }} dated</span>
            <span class="ent-thn ent-thn--l">
              {{ row.all }} {{ word(row.all, 'task', 'tasks') }}<template v-if="row.late"> · {{ row.late }} late</template>
            </span>
          </span>

          <span class="cell ent-xp" role="cell">
            <span class="ent-lvl"><b>{{ row.percent === null ? '—' : `${row.percent}%` }}</b></span>
            <span
              class="ent-track"
              :data-state="row.state"
              role="progressbar"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-valuenow="row.percent ?? 0"
              :aria-valuetext="`${row.done} of ${row.dated} dated tasks closed; today is ${row.pace}% of the way to the deadline`"
            >
              <i :style="{ width: `${row.percent ?? 0}%` }"></i>
              <span class="gtick" :style="{ left: `${row.pace}%` }"></span>
            </span>
          </span>

          <span class="cell ent-st" role="cell">
            <span class="state" :data-s="row.dot"><i></i>{{ row.word }}</span>
            <span class="ent-seen">{{ row.paceWord }}</span>
          </span>

          <span class="cell ent-th" role="cell">
            <span class="ent-thn" :data-late="row.lateBy ? '1' : undefined"><b>{{ row.deadline }}</b></span>
            <span class="ent-thn ent-thn--l">{{ row.lateBy || row.privacy }}</span>
          </span>

          <span class="cell ent-acts" role="cell">
            <button class="ent-row-act" type="button" :aria-label="`Open ${row.title}`" @click="router.push(row.link)">
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="M6 3l5 5-5 5"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </button>
          </span>
        </div>
      </div>

      <!-- The teaching block belongs to the empty state only: a workspace with
           goals already has three examples of its own above. -->
      <div v-if="!reading && !rows.length" class="cxns examples">
        <router-link v-for="(example, index) in EXAMPLES" :key="example.title" class="cxn" :to="exampleLink(example)">
          <span class="cxn-mk">{{ index + 1 }}</span>
          <span class="cxn-b">
            <b>{{ example.title }}</b>
            <span>“{{ example.sentence }}”</span>
            <span class="uses">{{ example.chips }} · a goal like this starts the same three steps</span>
          </span>
        </router-link>
      </div>
    </div>
  </div>
</template>
