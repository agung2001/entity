<script setup>
/**
 * The archive — where an archived goal goes. Not "deleted": the row, its tasks,
 * its reads and its briefs are all still here, and `Restore` is one click.
 *
 * It is a roster like the index: the same bar, cabinet and facts strip, one
 * search field, and a bounded table whose name is the only link. What changes is
 * the columns — no progress bar, because a goal that has left the index is not
 * being paced any more; the day it was archived takes that cell, and the row's
 * verbs are Restore and Delete.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import NavIcon from '@/components/NavIcon.vue'
import UiIcon from '@/components/UiIcon.vue'
import VoxelMark from '@/components/VoxelMark.vue'
import DeleteGoalDialog from '@/components/goal/DeleteGoalDialog.vue'
import GoalsSubnav from '@/components/goal/GoalsSubnav.vue'
import { countsOf, day } from '@/lib/goals'
import { isEditable } from '@/lib/dom'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import {
  archivedGoals,
  deleteGoal,
  goals,
  loadGoals,
  restoreGoal,
} from '@/stores/goals'
import { hub } from '@/stores/hub'

const route = useRoute()
const router = useRouter()

const query = ref('')
const searchEl = ref(null)
const searchKey = shortcutLabel('inventory-search')

const pageError = ref('')
const restoring = ref('')
const restored = ref('')
const deleted = ref('')
const deleteTarget = ref(null)
const deleting = ref(false)
const deleteError = ref('')

const workspace = computed(() => String(route.params.workspace || hub.workspace || ''))
const folder = computed(() => (hub.workspacePath ? `${hub.workspacePath}/goals.json` : 'goals.json'))

/* ── the rows ───────────────────────────────────────────────────────
   Newest archive first, which is what the store already answers. The count is
   the one it stopped at — never a claim that the work moved after it left. */
const rows = computed(() =>
  archivedGoals().map((goal) => {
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
      deadline: day(goal.deadline),
      archived: day(String(goal.archivedAt).slice(0, 10)),
    }
  }),
)

const needle = computed(() => query.value.trim().toLowerCase())
const shown = computed(() => {
  const q = needle.value
  if (!q) return rows.value
  return rows.value.filter((row) =>
    [row.title, row.sentence].some((field) => String(field || '').toLowerCase().includes(q)),
  )
})

const reading = computed(() => !goals.error && (goals.loading || !goals.loaded))
const dash = (value) => (reading.value || goals.error ? '—' : value)
const total = computed(() => goals.items.length)
const keptTasks = computed(() => rows.value.reduce((sum, row) => sum + row.all, 0))
const shared = computed(() => rows.value.filter((row) => row.goal.privacy === 'workspace').length)
const word = (n, one, many) => (n === 1 ? one : many)
const archivedPct = computed(() => (total.value ? Math.round((rows.value.length / total.value) * 100) : 0))
const newest = computed(() => {
  if (reading.value || goals.error) return '—'
  const stamps = archivedGoals().map((goal) => String(goal.archivedAt || '').slice(0, 10)).filter(Boolean).sort()
  return stamps.length ? day(stamps[stamps.length - 1]) : 'none'
})
const countLine = computed(() => (reading.value ? '— of —' : `${shown.value.length} of ${rows.value.length}`))


/** The briefs that belong only to this goal. One linked by another goal is not
    this delete's to remove, whatever the checkbox says. */
const ownBriefs = (goal) => [...new Set((goal?.tasks || []).map((task) => task.brief?.id).filter(Boolean))]
const targetBriefs = computed(() => {
  if (!deleteTarget.value) return []
  const elsewhere = new Set(
    goals.items.filter((goal) => goal.id !== deleteTarget.value.id).flatMap(ownBriefs),
  )
  return ownBriefs(deleteTarget.value).filter((brief) => !elsewhere.has(brief))
})
const targetKept = computed(() => {
  if (!deleteTarget.value) return 0
  const elsewhere = new Set(
    goals.items.filter((goal) => goal.id !== deleteTarget.value.id).flatMap(ownBriefs),
  )
  return ownBriefs(deleteTarget.value).filter((brief) => elsewhere.has(brief)).length
})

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

/* The same two keys the index keeps: slash is the catalog's search, Escape
   gives the caret back before it gives up the page. */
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

const clearSearch = () => {
  query.value = ''
}

function openDelete(goal) {
  deleteTarget.value = goal
  deleteError.value = ''
}

async function confirmDelete({ purgeArtifacts }) {
  const goal = deleteTarget.value
  if (!goal) return
  deleting.value = true
  deleteError.value = ''
  try {
    await deleteGoal(goal.id, purgeArtifacts, workspace.value)
    deleted.value = goal.title
    restored.value = ''
    deleteTarget.value = null
  } catch (problem) {
    deleteError.value = problem?.message || 'The goal was not deleted.'
  } finally {
    deleting.value = false
  }
}

async function restore(goal) {
  restoring.value = goal.id
  pageError.value = ''
  restored.value = ''
  try {
    await restoreGoal(goal.id, workspace.value)
    restored.value = goal.title
  } catch (problem) {
    pageError.value = problem?.message || 'The goal was not restored.'
  } finally {
    restoring.value = ''
  }
}
</script>

<template>
  <div class="view detail-view goals-archive">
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
      </template>
    </GoalsSubnav>

    <div class="ent-band goals-page">
      <section class="ent-hero" aria-labelledby="archive-title">
        <div class="ent-hero-id">
          <span class="ent-crest" aria-hidden="true"><VoxelMark shape="case" /></span>
          <div class="ent-hero-main">
            <p class="eyebrow">Workspace · Goals · Archive</p>
            <h1 id="archive-title">Archive</h1>
            <p class="ent-lede">
              A goal leaves your list when it is archived. Its tasks, its reads and its briefs stay
              in <code class="mono">{{ folder }}</code> — restoring puts it back exactly as it was.
            </p>
          </div>
        </div>

        <div v-if="!goals.error" class="ent-meter" role="group" aria-label="Archived goals">
          <div class="ent-meter-lv"><span>ARCH</span><b>{{ dash(rows.length) }}</b></div>
          <div class="ent-meter-main">
            <div class="ent-meter-head">
              <span>Goals kept, not deleted</span>
              <b>{{ dash(rows.length) }} / {{ dash(total) }}</b>
            </div>
            <div
              class="ent-meter-track"
              role="progressbar"
              :aria-valuemin="0"
              :aria-valuemax="Math.max(total, 1)"
              :aria-valuenow="rows.length"
              :aria-valuetext="`${rows.length} of ${total} goals are archived`"
            >
              <i :style="{ width: `${archivedPct}%` }"></i>
            </div>
            <div class="ent-meter-foot">
              <span>{{ reading ? '—' : 'restoring puts one back, it is never a delete' }}</span>
            </div>
          </div>
        </div>
      </section>

      <section class="ent-strip" aria-label="This archive">
        <dl class="ent-facts">
          <div>
            <dt>Folder</dt>
            <dd class="mono" :title="folder">{{ folder }}</dd>
          </div>
          <div>
            <dt>Archived</dt>
            <dd><b>{{ dash(rows.length) }}</b> {{ word(rows.length, 'goal', 'goals') }}</dd>
          </div>
          <div>
            <dt>Tasks kept</dt>
            <dd><b>{{ dash(keptTasks) }}</b> {{ word(keptTasks, 'task', 'tasks') }}</dd>
          </div>
          <div>
            <dt>Shared</dt>
            <dd><b>{{ dash(shared) }}</b> of {{ dash(rows.length) }}</dd>
          </div>
          <div>
            <dt>Newest archive</dt>
            <dd>{{ newest }}</dd>
          </div>
          <div>
            <dt>All goals</dt>
            <dd><b>{{ dash(total) }}</b> in this workspace</dd>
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
            aria-label="Search the archive"
            autocomplete="off"
            spellcheck="false"
          />
          <kbd class="search-kbd" aria-hidden="true">{{ searchKey }}</kbd>
        </label>
        <span v-if="!goals.error" class="ent-count">{{ countLine }}</span>
      </div>

      <div v-if="deleted" class="notebar" role="status">
        <NavIcon name="goal" />
        <p><b>Deleted “{{ deleted }}”.</b> Its record and its own data are gone, and this cannot be undone.</p>
      </div>

      <div v-if="restored" class="notebar" role="status">
        <NavIcon name="goal" />
        <p>
          <b>Restored “{{ restored }}”.</b> It is back on your goals, with everything it had.
          <router-link :to="{ name: 'goals', params: { workspace } }">See your goals</router-link>
        </p>
      </div>

      <div v-if="pageError" class="ent-ribbon" role="status">
        <div class="ent-ribbon-b">
          <b>That goal was not restored.</b>
          <p>{{ pageError }}</p>
        </div>
      </div>

      <div v-if="goals.error" class="ent-ribbon" role="status">
        <div class="ent-ribbon-b">
          <b>Could not read the archive</b>
          <p>{{ goals.error }} The file is still on disk and nothing was changed.</p>
        </div>
        <button class="btn btn-sm" type="button" @click="reload">Try again</button>
      </div>

      <div v-else-if="!reading && !rows.length" class="empty-note">
        <span class="goals-blank-mark" aria-hidden="true"><NavIcon name="goal" /></span>
        <b>Nothing archived</b>
        Goals you archive land here instead of disappearing. Nothing on this page has been deleted —
        the file keeps every archived goal until you decide otherwise.
        <div class="empty-actions">
          <router-link class="btn btn-sm" :to="{ name: 'goals', params: { workspace } }">Back to your goals</router-link>
        </div>
      </div>

      <div v-else-if="!reading && !shown.length" class="empty-note">
        <b>No archived goal matches <q>{{ query.trim() }}</q>.</b>
        Titles and sentences are searched — {{ rows.length }} {{ word(rows.length, 'goal', 'goals') }} checked.
        <div class="empty-actions">
          <button class="btn btn-sm" type="button" @click="clearSearch">Clear the search</button>
        </div>
      </div>

      <div
        v-else
        class="ent-table goals-table goals-arch-table"
        role="table"
        aria-label="Archived goals"
        :aria-busy="reading ? 'true' : null"
        :aria-rowcount="reading ? null : shown.length + 1"
      >
        <div class="row head" role="row">
          <span role="columnheader">Goal</span>
          <span role="columnheader">Tasks</span>
          <span role="columnheader">Archived</span>
          <span role="columnheader" aria-label="Actions"></span>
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
            <span class="cell"></span>
          </div>
        </template>

        <div v-for="row in shown" :key="row.goal.id" class="row" role="row">
          <span class="cell ent-id" role="cell">
            <span class="ent-mk ent-mk--goal" aria-hidden="true">
              <i v-if="row.icon" class="gicon">{{ row.icon }}</i>
              <NavIcon v-else name="goal" />
            </span>
            <span class="ent-idt">
              <b><router-link class="ent-nm" :to="row.link">{{ row.title }}</router-link></b>
              <span class="ent-desc" :title="row.sentence">
                {{ row.privacy }} · archived {{ row.archived }}
              </span>
            </span>
          </span>

          <span class="cell ent-th" role="cell">
            <span class="ent-thn"><b>{{ row.done }}</b> of {{ row.dated }} dated</span>
            <span class="ent-thn ent-thn--l">
              {{ row.all }} {{ word(row.all, 'task', 'tasks') }}<template v-if="row.late"> · {{ row.late }} late</template>
            </span>
          </span>

          <span class="cell ent-th" role="cell">
            <span class="ent-thn"><b>{{ row.archived }}</b></span>
            <span class="ent-thn ent-thn--l">deadline {{ row.deadline }}</span>
          </span>

          <span class="cell ent-acts goals-arch-acts" role="cell">
            <button class="btn btn-sm" type="button" :disabled="Boolean(restoring) || deleting" @click="restore(row.goal)">
              {{ restoring === row.goal.id ? 'Restoring…' : 'Restore' }}
            </button>
            <button class="btn btn-sm btn-danger" type="button" :disabled="deleting" @click="openDelete(row.goal)">
              Delete
            </button>
          </span>
        </div>
      </div>

      <DeleteGoalDialog
        :open="Boolean(deleteTarget)"
        :goal="deleteTarget"
        :briefs="targetBriefs"
        :kept-briefs="targetKept"
        :busy="deleting"
        :error="deleteError"
        @close="deleteTarget = null"
        @confirm="confirmDelete"
      />
    </div>
  </div>
</template>
