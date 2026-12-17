<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ProjectEmoji from '@/components/ProjectEmoji.vue'
import { agoOf, contextCount, needsYou } from '@/lib/projects'
import { heldRuns, hub } from '@/stores/hub'
import { loadProjects, projects } from '@/stores/projects'

/**
 * The Projects index: one table, modelled on the Entities index.
 *
 * A rail row cannot carry six facts and cannot be filtered, so the page states
 * the count, what is waiting, where each folder lives, how many threads and
 * context items it holds, and whether it is active or paused — with search over
 * name, coordinator and folder. The second tier beside it stays the project list
 * (ProjectRailPanel) and `Projects` is the only current rail destination.
 */
const route = useRoute()
const router = useRouter()
const query = ref('')
const filter = ref('all')

onMounted(() => {
  if (!projects.loaded && !projects.loading) loadProjects().catch(() => {})
})

function reload() {
  loadProjects().catch(() => {})
}

function openCreate() {
  projects.ui.createOpen = true
}


const pluralWord = (n, one, many) => (n === 1 ? one : many)

const threadsOf = (slug) =>
  (hub.chat.summaries || []).filter((thread) => thread.project === slug && !thread.spawnedFrom)

const rows = computed(() =>
  (projects.items || []).map((item) => {
    const threads = threadsOf(item.slug)
    const waiting = threads.filter((thread) => needsYou(thread, heldRuns(thread.id))).length
    const lastAt = [item.updatedAt, ...threads.map((t) => t.updatedAt)]
      .filter(Boolean)
      .sort()
      .pop()
    return {
      ...item,
      link: { name: 'project', params: { workspace: hub.workspace, slug: item.slug } },
      threadCount: threads.length,
      waiting,
      contextLine: contextCount(item.context),
      lastAt,
      seen: agoOf(lastAt),
      bucket: item.status,
      needs: waiting > 0,
    }
  }),
)

const needle = computed(() => query.value.trim().toLowerCase())
const matching = computed(() => {
  const q = needle.value
  if (!q) return rows.value
  return rows.value.filter((row) =>
    [row.name, row.coordinator, row.slug, row.purpose].some((field) =>
      String(field || '').toLowerCase().includes(q),
    ),
  )
})

const SEGMENTS = [
  { key: 'all', label: 'All' },
  { key: 'needs', label: 'Needs you' },
  { key: 'active', label: 'Active' },
  { key: 'paused', label: 'Paused' },
  { key: 'archived', label: 'Archived' },
]

const shown = computed(() => {
  if (reading.value) return []
  if (filter.value === 'all') return matching.value
  if (filter.value === 'needs') return matching.value.filter((row) => row.needs)
  return matching.value.filter((row) => row.bucket === filter.value)
})
const segCount = (key) =>
  key === 'all'
    ? rows.value.length
    : key === 'needs'
      ? rows.value.filter((row) => row.needs).length
      : rows.value.filter((row) => row.bucket === key).length
const filterWord = computed(
  () => (SEGMENTS.find((segment) => segment.key === filter.value) || SEGMENTS[0]).label.toLowerCase(),
)
const reading = computed(() => !projects.error && (projects.loading || !projects.loaded))
const dash = (value) => (reading.value || projects.error ? '—' : value)
const countLine = computed(() => (reading.value ? '— of —' : `${shown.value.length} of ${rows.value.length}`))

const described = computed(() => rows.value.filter((row) => row.hasBrief).length)
const total = computed(() => rows.value.length)
const describedPct = computed(() => (total.value ? Math.round((described.value / total.value) * 100) : 0))
const needCopy = computed(() => {
  const n = Math.max(0, total.value - described.value)
  return `${n} ${n === 1 ? 'project needs' : 'projects need'} a line`
})

const totalThreads = computed(() => rows.value.reduce((sum, row) => sum + row.threadCount, 0))
const totalWaiting = computed(() => rows.value.reduce((sum, row) => sum + row.waiting, 0))
const totalFiles = computed(() => rows.value.reduce((sum, row) => sum + (row.context?.files || 0), 0))
const totalFolders = computed(() => rows.value.reduce((sum, row) => sum + (row.context?.folders || 0), 0))
const activeCount = computed(() => rows.value.filter((row) => row.status === 'active').length)
const pausedCount = computed(() => rows.value.filter((row) => row.status === 'paused').length)
const archivedCount = computed(() => rows.value.filter((row) => row.status === 'archived').length)
const folder = computed(() => (hub.workspacePath ? `${hub.workspacePath}/projects` : 'projects/'))

const clearFilters = () => {
  query.value = ''
  filter.value = 'all'
}

function onRowKey(row, event) {
  if (event.key !== 'Enter' && event.key !== ' ') return
  if (event.target instanceof Element && event.target.closest('a, button')) return
  event.preventDefault()
  router.push(row.link)
}
</script>

<template>
  <div class="view detail-view proj-index">
    <div class="entp-bar">
      <button
        class="back back-icon"
        type="button"
        aria-label="Back to the overview"
        @click="router.push({ name: 'overview', params: { workspace: route.params.workspace } })"
      >
        <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
          <path d="M7.5 2.5L4 6l3.5 3.5" />
        </svg>
      </button>
      <span class="entp-crumb">
        Projects<span class="crumb-n">/ {{ hub.workspaceLabel || hub.workspace }}</span>
      </span>
      <span class="spacer"></span>
      <div class="entp-actions">
        <button
          class="btn btn-sm"
          type="button"
          :disabled="projects.loading"
          :title="`Read ${folder} again`"
          @click="reload"
        >
          {{ projects.loading ? 'Reading…' : 'Reload' }}
        </button>
        <button class="btn btn-sm btn-primary" type="button" @click="openCreate">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
            <path d="M8 3.5v9M3.5 8h9" />
          </svg>
          New project
        </button>
      </div>
    </div>

    <div class="ent-band">
      <section class="ent-hero" aria-labelledby="projects-title">
        <div class="ent-hero-id">
          <span class="ent-crest proj-crest" aria-hidden="true"><ProjectEmoji emoji="🗂️" :size="44" /></span>
          <div class="ent-hero-main">
            <p class="eyebrow">Workspace · Projects</p>
            <h1 id="projects-title">Projects</h1>
            <p class="ent-lede">
              A project is a folder of work in <code class="mono">{{ folder }}</code> — one brief,
              one context, one memory every thread in it reads.
            </p>
          </div>
        </div>

        <div v-if="!projects.error" class="ent-meter" role="group" aria-label="Brief coverage">
          <div class="ent-meter-lv"><span>SAY</span><b>{{ dash(described) }}</b></div>
          <div class="ent-meter-main">
            <div class="ent-meter-head">
              <span>Carry a brief</span>
              <b>{{ dash(described) }} / {{ dash(total) }}</b>
            </div>
            <div
              class="ent-meter-track"
              role="progressbar"
              :aria-valuemin="0"
              :aria-valuemax="Math.max(total, 1)"
              :aria-valuenow="described"
              :aria-valuetext="`${described} of ${total} projects carry a brief`"
            >
              <i :style="{ width: `${describedPct}%` }"></i>
            </div>
            <div class="ent-meter-foot"><span>{{ reading ? '—' : needCopy }}</span></div>
          </div>
        </div>
      </section>

      <section class="ent-strip" aria-label="This plan">
        <dl class="ent-facts">
          <div>
            <dt>Folder</dt>
            <dd class="mono" :title="folder">{{ folder }}</dd>
          </div>
          <div>
            <dt>Projects</dt>
            <dd><b>{{ dash(total) }}</b> {{ pluralWord(total, 'folder', 'folders') }}</dd>
          </div>
          <div>
            <dt>Threads</dt>
            <dd><b>{{ dash(totalThreads) }}</b> · {{ dash(totalWaiting) }} need you</dd>
          </div>
          <div>
            <dt>Context</dt>
            <dd>
              <b>{{ dash(totalFiles) }}</b> {{ pluralWord(totalFiles, 'file', 'files') }} ·
              <b>{{ dash(totalFolders) }}</b> {{ pluralWord(totalFolders, 'folder', 'folders') }}
            </dd>
          </div>
          <div>
            <dt>States</dt>
            <dd><b>{{ dash(activeCount) }}</b> active · <b>{{ dash(pausedCount) }}</b> paused<span v-if="archivedCount"> · <b>{{ archivedCount }}</b> archived</span></dd>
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
            v-model="query"
            type="search"
            placeholder="Search name, coordinator, folder…"
            aria-label="Search projects"
            autocomplete="off"
            spellcheck="false"
          />
        </label>
        <div v-if="!projects.error" class="ent-seg" role="group" aria-label="Filter by state">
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
        <span v-if="!projects.error" class="ent-count">{{ countLine }}</span>
      </div>

      <div v-if="projects.error" class="ent-ribbon" role="status">
        <div class="ent-ribbon-b">
          <b>This workspace's projects folder could not be read</b>
          <p class="mono">{{ projects.error }}</p>
        </div>
        <button class="btn btn-sm" type="button" @click="reload">Try again</button>
      </div>

      <div v-else-if="!reading && !rows.length" class="empty-note">
        <b>No projects yet</b>
        A project is a folder in <code class="mono">{{ folder }}</code> that holds a brief and the
        context every thread in it reads.
        <div class="empty-actions">
          <button class="btn btn-sm" type="button" @click="openCreate">New project</button>
        </div>
      </div>

      <div v-else-if="!reading && !shown.length" class="empty-note">
        <b v-if="needle">No project matches <q>{{ query.trim() }}</q>.</b>
        <b v-else>No project is {{ filterWord }}.</b>
        Names, coordinators and folders are searched — {{ rows.length }}
        {{ pluralWord(rows.length, 'project', 'projects') }} checked.
        <div class="empty-actions">
          <button class="btn btn-sm" type="button" @click="clearFilters">Clear the search</button>
        </div>
      </div>

      <div
        v-else
        class="ent-table proj-table"
        role="table"
        aria-label="Projects in this workspace"
        :aria-rowcount="reading ? null : shown.length + 1"
      >
        <div class="row head" role="row">
          <span role="columnheader">Project</span>
          <span role="columnheader">Coordinator</span>
          <span role="columnheader">Threads</span>
          <span role="columnheader">Context</span>
          <span role="columnheader">State</span>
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
          :key="row.slug"
          class="row"
          role="row"
          tabindex="0"
          :data-state="row.status"
          :aria-label="`${row.name}, ${row.status}, ${row.threadCount} threads`"
          @keydown="onRowKey(row, $event)"
        >
          <span class="cell ent-id proj-id" role="cell">
            <span class="ent-mk proj-mk"><ProjectEmoji :emoji="row.emoji" :size="24" /></span>
            <span class="ent-idt">
              <b><router-link class="ent-nm" :to="row.link">{{ row.name }}</router-link></b>
              <span class="ent-desc" :class="{ 'ent-desc--none': !row.purpose }" :title="row.purpose">
                {{ row.purpose || 'No brief line yet.' }}
              </span>
              <span class="ent-flag proj-folder mono">{{ row.slug }}</span>
            </span>
          </span>

          <span class="cell proj-coord" role="cell">
            <b>{{ row.coordinator || 'No coordinator' }}</b>
            <span class="ent-seen">{{ row.coordinator ? 'runs the room' : 'pick one on the page' }}</span>
          </span>

          <span class="cell ent-th" role="cell">
            <span class="ent-thn"><b>{{ row.threadCount }}</b> {{ pluralWord(row.threadCount, 'thread', 'threads') }}</span>
            <span class="ent-thn ent-thn--l" :class="{ 'proj-needs': row.waiting }">
              {{ row.waiting ? `${row.waiting} need you` : 'nothing waiting' }}
            </span>
          </span>

          <span class="cell proj-context" role="cell">
            <span>{{ row.contextLine }}</span>
            <span class="ent-seen">{{ row.context?.folders ? `${row.context.folders} linked` : 'uploaded copies' }}</span>
          </span>

          <span class="cell ent-st" role="cell">
            <span class="state" :data-s="row.status === 'active' ? 'live' : row.status === 'paused' ? 'sleep' : 'idle'">
              <i></i>{{ row.status }}
            </span>
            <span class="ent-seen" :title="row.lastAt">{{ row.seen }}</span>
          </span>

          <span class="cell ent-acts" role="cell">
            <button class="ent-row-act" type="button" :aria-label="`Open ${row.name}`" @click="router.push(row.link)">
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
    </div>

  </div>
</template>
