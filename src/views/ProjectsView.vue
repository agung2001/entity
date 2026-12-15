<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import ProjectCreateDialog from '@/components/ProjectCreateDialog.vue'
import UiIcon from '@/components/UiIcon.vue'
import VoxelMark from '@/components/VoxelMark.vue'
import { isEditable } from '@/lib/dom'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { ensureChats, hub } from '@/stores/hub'
import { loadProjects, projects } from '@/stores/projects'
import { automations, loadAutomations } from '@/stores/automations'

/** The projects index — the Entities roster's shape, with an emoji in the mark slot. */
const router = useRouter()
const query = ref('')
const filter = ref('all')
const searchEl = ref(null)
const creating = ref(false)
const searchKey = shortcutLabel('inventory-search')

const SEGMENTS = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'paused', label: 'Paused' },
  { key: 'archived', label: 'Archived' },
]

onMounted(() => {
  ensureChats()
  if (!projects.loaded && !projects.loading) loadProjects().catch(() => {})
  if (!automations.loaded && !automations.loading) loadAutomations().catch(() => {})
  document.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => document.removeEventListener('keydown', onKey))

function reload() {
  loadProjects().catch(() => {})
  loadAutomations().catch(() => {})
}

function focusSearch() {
  const input = searchEl.value
  if (!(input instanceof HTMLInputElement)) return
  input.focus()
  input.select()
}

function onKey(event) {
  if (event.key === 'Escape') {
    if (document.activeElement === searchEl.value) {
      searchEl.value.blur()
      return
    }
    if (isEditable(event.target)) return
    router.push({ name: 'overview', params: { workspace: hub.workspace } })
    return
  }
  if (!matchesShortcut('inventory-search', event)) return
  if (isEditable(event.target)) return
  event.preventDefault()
  focusSearch()
}

const threadsOf = (name) => hub.chat.summaries.filter((thread) => thread.project === name && !thread.spawnedFrom)
const runsOf = (name) => automations.items.filter((record) => record.project === name)

const rows = computed(() =>
  projects.items
    .map((project) => ({
      name: project.name,
      emoji: project.emoji || '📁',
      desc: project.summary || 'No brief yet.',
      bare: !String(project.summary || '').trim(),
      entity: project.entity || '',
      status: project.status,
      threads: threadsOf(project.name).length,
      runs: runsOf(project.name).length,
      hasCurrent: Boolean(project.current?.exists),
      updatedAt: project.updatedAt || '',
      problem: project.problem || '',
    }))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.name.localeCompare(b.name)),
)

const needle = computed(() => query.value.trim().toLowerCase())
const matching = computed(() => {
  const q = needle.value
  if (!q) return rows.value
  return rows.value.filter((row) =>
    [row.name, row.desc, row.entity, row.emoji].some((field) =>
      String(field || '').toLowerCase().includes(q),
    ),
  )
})
const shown = computed(() =>
  filter.value === 'all'
    ? matching.value
    : matching.value.filter((row) => row.status === filter.value),
)
const segCount = (key) => (key === 'all' ? rows.value.length : rows.value.filter((row) => row.status === key).length)
const reading = computed(() => projects.loading && !projects.items.length)
const folder = computed(() => (hub.workspacePath ? `${hub.workspacePath}/projects` : 'projects/'))
const countLine = computed(() => `${shown.value.length} of ${rows.value.length}`)
const filterWord = computed(() => (SEGMENTS.find((entry) => entry.key === filter.value) || SEGMENTS[0]).label.toLowerCase())
const activeCount = computed(() => rows.value.filter((row) => row.status === 'active').length)
const threadCount = computed(() => rows.value.reduce((sum, row) => sum + row.threads, 0))

function clearFilters() {
  query.value = ''
  filter.value = 'all'
}

function created(project) {
  creating.value = false
  if (project?.name) router.push({ name: 'project', params: { workspace: hub.workspace, name: project.name } })
}

function onRowKey(row, event) {
  if (event.key !== 'Enter' && event.key !== ' ') return
  if (event.target instanceof Element && event.target.closest('a, button')) return
  event.preventDefault()
  open(row)
}

function open(row) {
  router.push({ name: 'project', params: { workspace: hub.workspace, name: row.name } })
}
</script>

<template>
  <div class="view detail-view">
    <div class="entp-bar">
      <button class="back" type="button" @click="router.push({ name: 'overview', params: { workspace: hub.workspace } })">
        <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
          <path d="M7.5 2.5L4 6l3.5 3.5" />
        </svg>
        Overview
      </button>
      <span class="entp-crumb">
        Projects<span class="crumb-n">/ {{ hub.workspaceLabel || hub.workspace }}</span>
      </span>
      <span class="spacer"></span>
      <div class="entp-actions">
        <button class="btn btn-sm" type="button" :disabled="projects.loading" :title="`Read ${folder} again`" @click="reload">
          <UiIcon name="refresh" />
          {{ projects.loading ? 'Reading…' : 'Reload' }}
        </button>
        <button class="btn btn-sm btn-primary" type="button" @click="creating = true">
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
          <span class="ent-crest" aria-hidden="true"><VoxelMark shape="station" /></span>
          <div class="ent-hero-main">
            <p class="eyebrow">Workspace · Projects</p>
            <h1 id="projects-title">Projects</h1>
            <p class="ent-lede">
              Recurring work lives in a folder under <code class="mono">{{ folder }}</code> — one brief,
              the context and memory every thread reads, and the current artifact its runs keep up to date.
            </p>
          </div>
        </div>
        <div class="ent-meter" role="group" aria-label="Active projects">
          <div class="ent-meter-lv"><span>ON</span><b>{{ activeCount }}</b></div>
          <div class="ent-meter-main">
            <div class="ent-meter-head">
              <span>Active projects</span>
              <b>{{ activeCount }} / {{ rows.length }}</b>
            </div>
            <div
              class="ent-meter-track"
              role="progressbar"
              :aria-valuemin="0"
              :aria-valuemax="Math.max(rows.length, 1)"
              :aria-valuenow="activeCount"
              :aria-valuetext="`${activeCount} of ${rows.length} projects are active`"
            >
              <i :style="{ width: rows.length ? `${(activeCount / rows.length) * 100}%` : '0%' }"></i>
            </div>
            <div class="ent-meter-foot"><span>{{ activeCount }} active · {{ threadCount }} threads</span></div>
          </div>
        </div>
      </section>

      <section class="ent-strip" aria-label="This folder">
        <dl class="ent-facts">
          <div>
            <dt>Folder</dt>
            <dd class="mono" :title="folder">{{ folder }}</dd>
          </div>
          <div>
            <dt>Projects</dt>
            <dd><b>{{ rows.length }}</b> folders</dd>
          </div>
          <div>
            <dt>Active</dt>
            <dd><b>{{ activeCount }}</b></dd>
          </div>
          <div>
            <dt>Threads</dt>
            <dd><b>{{ threadCount }}</b></dd>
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
            placeholder="Search name, brief, entity…"
            aria-label="Search projects"
            autocomplete="off"
            spellcheck="false"
          />
          <kbd class="search-kbd" aria-hidden="true">{{ searchKey }}</kbd>
        </label>
        <div class="ent-seg" role="group" aria-label="Filter by state">
          <button
            v-for="segment in SEGMENTS"
            :key="segment.key"
            type="button"
            :aria-pressed="filter === segment.key"
            @click="filter = segment.key"
          >
            {{ segment.label }} <b>{{ segCount(segment.key) }}</b>
          </button>
        </div>
        <span class="ent-count">{{ countLine }}</span>
      </div>

      <div v-if="projects.error" class="ent-ribbon" role="status">
        <div class="ent-ribbon-b">
          <b>This workspace's project folder could not be read</b>
          <p class="mono">{{ projects.error }}</p>
        </div>
        <button class="btn btn-sm" type="button" @click="reload">Try again</button>
      </div>

      <div v-else-if="!reading && !rows.length" class="empty-note">
        <b>No projects yet</b>
        A project keeps recurring work in one folder: a brief, context and memory, and one current artifact.
        <div class="empty-actions">
          <button class="btn btn-sm" type="button" @click="creating = true">New project</button>
        </div>
      </div>

      <div v-else-if="!reading && !shown.length" class="empty-note">
        <b v-if="needle">No project matches <q>{{ query.trim() }}</q>.</b>
        <b v-else>No project is {{ filterWord }}.</b>
        <div class="empty-actions">
          <button class="btn btn-sm" type="button" @click="clearFilters">Clear the search</button>
        </div>
      </div>

      <div
        v-else
        class="ent-table"
        role="table"
        aria-label="Projects in this workspace"
        :aria-rowcount="reading ? null : shown.length + 1"
      >
        <div class="row head" role="row">
          <span role="columnheader">Project</span>
          <span role="columnheader">Entity</span>
          <span role="columnheader">Threads</span>
          <span role="columnheader">Runs</span>
          <span role="columnheader">State</span>
          <span role="columnheader" aria-label="Action"></span>
        </div>

        <template v-if="reading">
          <div v-for="n in 2" :key="`skel-${n}`" class="row" aria-hidden="true">
            <span class="cell ent-id">
              <span class="ent-mk"><span class="ent-skel ent-skel--mark"></span></span>
              <span class="ent-idt"><b class="ent-skel ent-skel--nm"></b><span class="ent-skel ent-skel--line"></span></span>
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
          :key="row.name"
          class="row"
          role="row"
          tabindex="0"
          :data-state="row.status === 'active' ? 'live' : row.status === 'paused' ? 'sleep' : 'idle'"
          :aria-label="`${row.name}, ${row.status}, ${row.threads} threads`"
          @keydown="onRowKey(row, $event)"
        >
          <span class="cell ent-id" role="cell">
            <span class="ent-mk proj-emoji-tile" aria-hidden="true">{{ row.emoji }}</span>
            <span class="ent-idt">
              <b><router-link class="ent-nm" :to="{ name: 'project', params: { workspace: hub.workspace, name: row.name } }">{{ row.name }}</router-link></b>
              <span class="ent-desc" :class="{ 'ent-desc--none': row.bare }" :title="row.desc">{{ row.desc }}</span>
              <span v-if="row.problem" class="ent-flag">{{ row.problem }}</span>
            </span>
          </span>
          <span class="cell ent-rt" role="cell">
            <span v-if="row.entity" class="chipm">{{ row.entity }}</span>
            <span v-else class="ent-mdl">no default entity</span>
          </span>
          <span class="cell ent-th" role="cell">
            <span class="ent-thn"><b>{{ row.threads }}</b> {{ row.threads === 1 ? 'thread' : 'threads' }}</span>
          </span>
          <span class="cell ent-th" role="cell">
            <span class="ent-thn"><b>{{ row.runs }}</b> {{ row.runs === 1 ? 'run' : 'runs' }}</span>
          </span>
          <span class="cell ent-st" role="cell">
            <span class="state" :data-s="row.status === 'active' ? 'live' : row.status === 'paused' ? 'sleep' : 'idle'">
              <i></i>{{ row.status }}
            </span>
          </span>
          <span class="cell ent-acts" role="cell">
            <button class="ent-row-act" type="button" :aria-label="`Open ${row.name}`" @click="open(row)">
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </button>
          </span>
        </div>
      </div>
    </div>

    <ProjectCreateDialog :open="creating" @close="creating = false" @created="created" />
  </div>
</template>
