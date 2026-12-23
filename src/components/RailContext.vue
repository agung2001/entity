<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ArtifactRailPanel from '@/components/ArtifactRailPanel.vue'
import AutomationsCalendarRail from '@/components/automation/AutomationsCalendarRail.vue'
import AutomationsFilterRail from '@/components/automation/AutomationsFilterRail.vue'
import ChatHistoryRail from '@/components/ChatHistoryRail.vue'
import EntityRailPanel from '@/components/EntityRailPanel.vue'
import MachineIcon from '@/components/MachineIcon.vue'
import ProjectRailPanel from '@/components/ProjectRailPanel.vue'
import ProjectThreadRail from '@/components/ProjectThreadRail.vue'
import ProjectCreateDialog from '@/components/ProjectCreateDialog.vue'
import ProjectEmoji from '@/components/ProjectEmoji.vue'
import HarnessIcon from '@/components/HarnessIcon.vue'
import { activeSummaryCount, hub } from '@/stores/hub'
import { automations } from '@/stores/automations'
import { fleet, loadFleet } from '@/stores/fleet'
import { artifacts } from '@/stores/artifacts'
import { shortcutLabel } from '@/lib/shortcuts'
import { useDialogDismiss } from '@/composables/useDialog'
import { call } from '@/composables/localBridge'
import { matchesQuery } from '@/composables/search'
import { commandLine, definitionOf, poolEntries, transportOf } from '@/lib/mcp'
import { workspaces } from '@/stores/workspaces'
import { projects, readProject } from '@/stores/projects'
import { requestNewAutomation } from '@/composables/useAutomationsFilters'

/**
 * The second tier. It belongs to the section in the URL, not to the whole app:
 * Overview lists the machines, Entities lists entity files, Artifacts lists the
 * shelf, Chat brings back the working/done history, and Configurations lists
 * the workspace settings tabs.
 */
const route = useRoute()
const router = useRouter()

/* The same eighth media query every other phone rule lives behind: here it only
   decides whether this column is a column or a modal drawer. */
const compact = ref(false)
let compactQuery = null
function syncCompact(event) {
  compact.value = event.matches
}
onMounted(() => {
  compactQuery = window.matchMedia('(max-width: 820px)')
  compact.value = compactQuery.matches
  compactQuery.addEventListener('change', syncCompact)
})
onBeforeUnmount(() => compactQuery?.removeEventListener('change', syncCompact))

const newThreadKey = shortcutLabel('new-thread')
const history = ref(null)
const entityPanel = ref(null)
const artifactPanel = ref(null)
const threadRail = ref(null)

const routeSlug = computed(() =>
  route.name === 'project' || route.name === 'project-thread' ? String(route.params.slug || '') : '',
)
const openProject = computed(() => {
  const slug = routeSlug.value
  if (!slug) return null
  const detail = projects.detail?.project?.slug === slug ? projects.detail.project : null
  return detail || projects.items.find((item) => item.slug === slug) || null
})
watch(
  routeSlug,
  (slug) => {
    if (slug && projects.detailSlug !== slug) readProject(slug).catch(() => {})
  },
  { immediate: true },
)

const WORKSPACE_TABS = [
  { id: 'general', label: 'General', hint: 'name, id and directory' },
  { id: 'members', label: 'Members', hint: 'who belongs to this scope' },
  { id: 'skills', label: 'Skills', hint: 'attached to the workspace' },
  { id: 'connectors', label: 'Connectors', hint: 'services, with the scope of each' },
  /* The tab that took the feeds out of Connectors: a URL is not a credential, so it
     was never a connector row. */
  { id: 'news', label: 'News', hint: 'sources this workspace reads' },
  { id: 'machines', label: 'Machines', hint: 'this machine and its ssh hosts' },
  { id: 'chats', label: 'Chats', hint: 'silence, archiving and removal' },
  { id: 'artifacts', label: 'Artifacts', hint: 'shelf age, archiving and removal' },
  { id: 'transfer', label: 'Transfer', hint: 'one file out, one file in' },
  { id: 'activity', label: 'Activity', hint: 'recent workspace events' },
]

const ACCOUNT_ROWS = [
  { to: '/account', label: 'Profile', hint: 'identity and password' },
  { to: '/account/sound', label: 'Sound', hint: 'Area 51 feedback' },
  { to: '/account/notifications', label: 'Notifications', hint: 'replies and failures' },
  { to: '/account/harnesses', label: 'Harnesses', hint: 'enable and disable agent CLIs' },
  { to: '/account/backups', label: 'Backups', hint: 'workspace snapshots' },
  { to: '/account/updates', label: 'Updates', hint: 'version and releases' },
]

const railHosts = computed(() => {
  const seen = new Set()
  const local = {
    id: 'local',
    label: String(fleet.hostname || 'local').replace(/\.local$/i, ''),
    desc: `${fleet.platform || 'local'} · this machine`,
    thisMachine: true,
    state: 'online',
  }
  return [local, ...fleet.hosts].filter((host) => {
    const id = host.alias || host.id
    if (!id || seen.has(id)) return false
    seen.add(id)
    return true
  })
})

/* The shelf panel has a page as well as a list, so its title is the way to the
   page: a rail whose heading names something you cannot reach is a dead end. */
const shelfTitle = () => ({
  id: 'artifacts',
  title: 'Artifacts',
  count: artifacts.items.length,
  to: { name: 'artifacts', params: { workspace: hub.workspace } },
})

/* The roster is a page, so the heading above the entity list is the way to it —
   the same rule the shelf's title follows. */
const entitiesTitle = () => ({
  id: 'entities',
  title: 'Entities',
  count: hub.agents.length,
  to: { name: 'entities', params: { workspace: hub.workspace } },
})

const section = computed(() => {
  const name = String(route.name || 'overview')
  if (name === 'projects') {
    return {
      id: 'projects',
      title: 'Projects',
      count: projects.items.length,
      to: { name: 'projects', params: { workspace: hub.workspace } },
    }
  }
  if (name === 'project' || name === 'project-thread') {
    const project = openProject.value
    return {
      id: 'project',
      title: project?.name || routeSlug.value || 'Project',
      emoji: project?.emoji || '🌱',
      count: hub.chat.summaries.filter((row) => row.project === routeSlug.value && !row.spawnedFrom).length,
      to: name === 'project-thread'
        ? { name: 'project', params: { workspace: hub.workspace, slug: routeSlug.value } }
        : null,
    }
  }
  /* Automations list and calendar share the shell's full-height second tier:
     filters beside the list, the calendar key beside the grid. */
  if (name === 'automations' || name === 'automations-calendar') {
    return {
      id: name,
      title: 'Automations',
      count: automations.items.length,
      to: { name: 'automations', params: { workspace: hub.workspace } },
    }
  }
  if (hub.rail.entities) return entitiesTitle()
  if (hub.rail.artifacts) return shelfTitle()
  /* The roster page and one entity's page both keep the entity list beside
     them: the page is the same directory drawn wider, so the rail must not turn
     into some other section — the machines it used to fall through to — just
     because the route is the roster rather than a file. */
  if (name === 'entity' || name === 'entities') return entitiesTitle()
  /* The shelf page keeps the shelf list: it is the same shelf, drawn as works
     instead of rows, and the rail beside it must not turn into some other
     section just because the route is a page rather than a file. */
  if (name === 'artifact' || name === 'artifacts') return shelfTitle()
  /* The working list only: the header must never disagree with the rows above
     the Archived divider. */
  if (name === 'chat') return { id: 'chat', title: 'Chats', count: activeSummaryCount() }
  /* Machines is a sub-page of the workspace, so it carries the same way back
     the settings page does; the host detail goes one step further up, to the
     list it came from. */
  if (name === 'machines') {
    return { id: 'machines', title: 'Machines', count: railHosts.value.length, back: 'workspace' }
  }
  /* A *detail* page is not its list: opening one machine used to turn the
     subrail into all fifteen machines, which is a second list to read past on the
     way to the page you already opened. Detail pages show the workspace settings
     list instead — the place you navigate from — and keep the way back to their
     own list in the header. `connector-page` is both kinds' address now, so an
     MCP server's page keeps the same rail it had under `mcp-server`: the
     workspace list, not the inventory it came from. */
  if (name === 'machine' || name === 'skill' || name === 'connector-page') {
    const back = name === 'machine' ? 'machines' : name === 'skill' ? 'skills' : 'connectors'
    return {
      id: 'workspace',
      title: hub.workspaceLabel || hub.workspace || 'Workspace',
      count: null,
      back,
    }
  }
  /* The skills roster is an inventory, and the panel beside it was the same
     roster drawn narrower: a page that already is the list gets the band, not a
     second copy of itself in 306px. Its *detail* page keeps the workspace
     settings rail above, with the way back to the roster in the header. No
     branch here means no rail at all, and `meta.rail: false` tells the phone the
     same thing. */
  if (name === 'workspace') {
    return {
      id: 'workspace',
      title: hub.workspaceLabel || hub.workspace || 'Workspace',
      count: null,
      back: true,
    }
  }
  if (
    name === 'account' ||
    name === 'account-sound' ||
    name === 'account-notifications' ||
    name === 'account-mcp' ||
    name === 'account-harnesses' ||
    name === 'account-integrations' ||
    name === 'account-backups' ||
    name === 'account-updates'
  ) {
    return { id: 'account', title: 'Account', count: null }
  }
  /* A server's own page is a detail page like a machine's: it shows the
     workspace list, not the inventory it came from. The inventory lives on the
     Connectors roster now, so listing it here was a third copy of the same rows. */
  if (name === 'mcp') {
    /* One section, two scopes: the head counts what the rows count. */
    return {
      id: 'mcp',
      title: 'MCP',
      count: mcpScope.value === 'harness' ? mcpGlobals.count : mcpPool.value.length,
    }
  }
  if (name === 'overview') return { id: 'overview', title: 'Overview', count: hub.machines.length }
  /* A destination that never asked for a second tier gets **nothing**. This used
     to fall through to Overview, so every route the switch had not learned yet —
     `artifacts`, and then `news` — arrived with the machine list beside it: ssh
     hosts on a page about headlines, and no heading that admitted it. A page
     with no rail specification renders no rail, and AppRail is told the same
     thing by `meta.rail` so the phone does not draw an empty drawer either. */
  return null
})

/* The fleet is the *machine list*, and exactly two sections print one. This is
   not `onMounted(loadFleet)`: the rail is drawn on every route, so a `~/.ssh/config`
   read used to be paid for by every page — including the one that has no rail at
   all. Still `fleet.loaded`-guarded, like Overview's own read: this one is for
   display, not for a refresh. */
watch(
  () => section.value?.id,
  (id) => {
    if ((id === 'overview' || id === 'machines') && !fleet.loaded) loadFleet().catch(() => {})
  },
  { immediate: true },
)

/* The workspace pool and the harness configs on this machine are two scopes of
   the same list, sized for this panel. The panel is the list beside one server's
   page (`:workspace/connectors/:id`); the whole inventory is the Connectors
   roster. */
const mcpScope = ref('workspace')
const mcpQuery = ref('')
const mcpHarness = ref('all')
const mcpGlobals = reactive({ loading: false, loaded: false, error: '', groups: [], count: 0 })

/* ponytail: the chips are the groups `mcp.globals` returned, so a harness whose
   config declares nothing (Codex today) has no chip at all. Giving it one means
   the main process returning empty groups too — one change in mcp-store.cjs,
   none here. */

/* Parked servers stay in the list: a disabled definition that vanishes reads as
   a broken sync, and it is exactly the row that needs opening. */
const mcpPool = computed(() =>
  poolEntries(workspaces.mcp).map((entry) => {
    const definition = definitionOf(entry.definition)
    return {
      ...entry,
      definition,
      transport: transportOf(definition),
      command: commandLine(definition),
      /* Which harness configs also declare this name: the drift signal, read
         from the scan below rather than a second call. */
      declaredBy: mcpGlobals.groups
        .filter((group) => (group.servers || []).some((server) => server.name === entry.name))
        .map((group) => group.harness)
        .join(', '),
    }
  }),
)
const currentServer = computed(() =>
  route.name === 'connector-page' ? String(route.params.id || '') : '',
)

const mcpWorkspaceRows = computed(() =>
  mcpPool.value.filter((entry) =>
    matchesQuery(`${entry.name} ${entry.command} ${entry.declaredBy}`, mcpQuery.value),
  ),
)

const mcpHarnessRows = computed(() =>
  mcpGlobals.groups
    .filter((group) => mcpHarness.value === 'all' || group.harness === mcpHarness.value)
    .flatMap((group) =>
      (group.servers || []).map((server) => {
        const definition = definitionOf(server)
        return {
          name: String(server.name || ''),
          harness: group.harness,
          harnessLabel: group.label || group.harness,
          command: commandLine(definition),
          attached: Boolean(
            workspaces.mcp?.servers?.[server.name] || workspaces.mcp?.disabled?.[server.name],
          ),
        }
      }),
    )
    .filter((row) =>
      matchesQuery(`${row.name} ${row.command} ${row.harnessLabel}`, mcpQuery.value),
    ),
)

const mcpRows = computed(() =>
  mcpScope.value === 'workspace' ? mcpWorkspaceRows.value : mcpHarnessRows.value,
)
const mcpTotal = computed(() =>
  mcpScope.value === 'harness' ? mcpGlobals.count : mcpPool.value.length,
)
const mcpEmpty = computed(() => {
  const query = mcpQuery.value.trim()
  if (query) return `No server matches "${query}".`
  if (mcpScope.value === 'harness') {
    return mcpGlobals.loading && !mcpGlobals.groups.length
      ? 'Reading harness configs…'
      : 'No harness declarations here.'
  }
  return 'No MCP servers attached to this workspace.'
})

/* The query survives a scope switch: comparing the same server across both
   lists is the reason the switch exists. The harness chip resets. */
function setMcpScope(next) {
  mcpScope.value = next
  mcpHarness.value = 'all'
}

async function loadMcpGlobals(force = false) {
  if (!force && (mcpGlobals.loading || mcpGlobals.loaded)) return
  mcpGlobals.loading = true
  mcpGlobals.error = ''
  try {
    const data = await call('mcp.globals')
    mcpGlobals.groups = data?.groups || []
    mcpGlobals.count = data?.count || 0
    mcpGlobals.loaded = true
  } catch {
    /* The pool is the page; a machine-wide read that fails must not take it
       down. `Try again` refetches. */
    mcpGlobals.error = 'Could not read harness configs.'
    mcpGlobals.groups = []
    mcpGlobals.count = 0
    mcpGlobals.loaded = false
  } finally {
    mcpGlobals.loading = false
  }
}

/* One scan for the session, paid for only while the MCP section is on screen. */
watch(
  () => section.value?.id,
  (id) => {
    if (id === 'mcp') loadMcpGlobals().catch(() => {})
  },
  { immediate: true },
)

/* Escape empties the filter before it closes the rail: the query is the
   narrowest thing on screen, so it goes first. */
useDialogDismiss({
  active: () => section.value?.id === 'mcp' && Boolean(mcpQuery.value),
  close: () => {
    mcpQuery.value = ''
  },
})

function openWorkspaceTab(tab) {
  router.push({ name: 'workspace', params: { workspace: hub.workspace }, query: tab === 'general' ? {} : { tab } })
}

function newChat() {
  history.value?.newThread()
}

function newProject() {
  projects.ui.createOpen = true
}

function newProjectThread() {
  const project = openProject.value
  if (project && project.status !== 'active') return
  threadRail.value?.newThread()
}

function onProjectCreated(data) {
  projects.ui.createOpen = false
  const slug = data?.project?.slug
  if (slug) router.push({ name: 'project', params: { workspace: hub.workspace, slug } })
}

/* A section whose heading names a page: the heading is the link, and the list
   behind it stays as it is. */
function openSection() {
  const to = section.value?.to
  if (to) router.push(to)
}

function goBack() {
  const to = section.value?.back
  if (to === 'machines') {
    router.push({ name: 'machines', params: { workspace: hub.workspace } })
    return
  }
  if (to === 'skills') {
    router.push({ name: 'skills', params: { workspace: hub.workspace } })
    return
  }
  if (to === 'connectors') {
    router.push({ name: 'workspace', params: { workspace: hub.workspace }, query: { tab: 'connectors' } })
    return
  }
  if (to === 'workspace') {
    router.push({ name: 'workspace', params: { workspace: hub.workspace } })
    return
  }
  /* Leaving the workspace entirely: back to the picker. */
  router.push('/workspaces')
}

const backLabel = computed(() => {
  if (section.value?.back === 'machines') return 'Back to machines'
  if (section.value?.back === 'skills') return 'Back to skills'
  if (section.value?.back === 'connectors') return 'Back to connectors'
  if (section.value?.back === 'workspace') return 'Back to workspace settings'
  return 'Back to workspaces'
})
</script>

<template>
  <!-- No section, no column: a page that declares no rail gets none. -->
  <aside
    v-if="section"
    class="rail-t2"
    aria-label="Context"
    :role="compact ? 'dialog' : undefined"
    :aria-modal="compact ? 'true' : undefined"
  >
    <header class="rail-t2-head" :data-chat="section.id === 'chat' ? '1' : '0'">
      <button
        v-if="section.back"
        class="rail-t2-back"
        type="button"
        :title="backLabel"
        :aria-label="backLabel"
        @click="goBack"
      >
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M10 3L5 8l5 5" />
        </svg>
      </button>
      <h2>
        <ProjectEmoji v-if="section.emoji" :emoji="section.emoji" :size="22" />
        <button
          v-if="section.to"
          class="rail-t2-title"
          type="button"
          :title="`Open the ${section.title.toLowerCase()} page`"
          @click="openSection"
        >
          {{ section.title }}
        </button>
        <template v-else>{{ section.title }}</template>
      </h2>
      <span v-if="section.count !== null" class="rail-t2-count">{{ section.count }}</span>
      <button
        class="rail-t2-x"
        type="button"
        title="Close"
        aria-label="Close panel"
        @click="hub.rail.drawer = false"
      >
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      </button>
      <button
        v-if="section.id === 'chat'"
        class="rail-t2-add"
        type="button"
        :title="`New chat (${newThreadKey})`"
        aria-label="New chat"
        data-sfx="spark"
        @click="newChat"
      >
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M8 3.2v9.6M3.2 8h9.6" />
        </svg>
      </button>
      <button
        v-else-if="section.id === 'entities'"
        class="rail-t2-add"
        type="button"
        title="Add entity"
        aria-label="Add entity"
        data-sfx="spark"
        @click="entityPanel?.openCreate()"
      >
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M8 3.2v9.6M3.2 8h9.6" />
        </svg>
      </button>
      <button
        v-else-if="section.id === 'artifacts'"
        class="rail-t2-add"
        type="button"
        title="Upload artifact"
        aria-label="Upload artifact"
        data-sfx="upload"
        @click="artifactPanel?.pickUpload()"
      >
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
          <path d="M8 10.5V2.6M4.8 5.8L8 2.5l3.2 3.3" />
          <path d="M2.6 10.2v2.4a1 1 0 001 1h8.8a1 1 0 001-1v-2.4" />
        </svg>
      </button>
      <button
        v-else-if="section.id === 'projects'"
        class="rail-t2-add"
        type="button"
        title="New project"
        aria-label="New project"
        data-sfx="spark"
        @click="newProject"
      >
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M8 3.2v9.6M3.2 8h9.6" />
        </svg>
      </button>
      <button
        v-else-if="section.id === 'automations'"
        class="rail-t2-add"
        type="button"
        title="New automation"
        aria-label="New automation"
        data-sfx="spark"
        @click="requestNewAutomation"
      >
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M8 3.2v9.6M3.2 8h9.6" />
        </svg>
      </button>
      <button
        v-else-if="section.id === 'project'"
        class="rail-t2-add"
        type="button"
        :disabled="Boolean(openProject && openProject.status !== 'active')"
        :title="
          openProject && openProject.status !== 'active'
            ? `Resume ${openProject.name} to start a thread`
            : 'New thread in this project'
        "
        aria-label="New thread in this project"
        data-sfx="spark"
        @click="newProjectThread"
      >
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M8 3.2v9.6M3.2 8h9.6" />
        </svg>
      </button>
    </header>

    <div v-if="section.id === 'projects'" class="rail-t2-body">
      <ProjectRailPanel />
    </div>

    <div v-else-if="section.id === 'project'" class="rail-t2-body">
      <ProjectThreadRail ref="threadRail" :slug="routeSlug" />
    </div>

    <div v-else-if="section.id === 'automations'" class="rail-t2-body">
      <AutomationsFilterRail />
    </div>

    <div v-else-if="section.id === 'automations-calendar'" class="rail-t2-body">
      <AutomationsCalendarRail />
    </div>

    <div v-else-if="section.id === 'chat'" class="rail-t2-body rail-t2-body--chat">
      <ChatHistoryRail ref="history" headless />
    </div>

    <div v-else-if="section.id === 'entities'" class="rail-t2-body">
      <EntityRailPanel ref="entityPanel" />
    </div>

    <div v-else-if="section.id === 'artifacts'" class="rail-t2-body">
      <ArtifactRailPanel ref="artifactPanel" />
    </div>

    <div v-else-if="section.id === 'overview' || section.id === 'machines'" class="rail-t2-body">
      <button
        v-for="machine in railHosts"
        :key="machine.alias || machine.id"
        class="rail-t2-row"
        type="button"
        :aria-current="route.name === 'machine' && route.params.id === (machine.alias || machine.id) ? 'page' : undefined"
        @click="router.push({ name: 'machine', params: { workspace: hub.workspace, id: machine.alias || machine.id } })"
      >
        <span class="rail-t2-ic"><MachineIcon :size="14" /></span>
        <span class="t">
          <b>{{ machine.label }}</b>
          <span class="m">{{ machine.desc || machine.id }}</span>
        </span>
        <span class="c" :data-state="machine.state">{{ machine.thisMachine ? 'local' : 'ssh' }}</span>
      </button>
    </div>

    <div v-else-if="section.id === 'workspace'" class="rail-t2-body">
      <button
        v-for="tab in WORKSPACE_TABS"
        :key="tab.id"
        class="rail-t2-row"
        type="button"
        :aria-current="
          route.name === 'workspace' && String(route.query.tab || 'general') === tab.id
            ? 'page'
            : undefined
        "
        @click="openWorkspaceTab(tab.id)"
      >
        <span class="t">
          <b>{{ tab.label }}</b>
          <span class="m">{{ tab.hint }}</span>
        </span>
      </button>
    </div>

    <div v-else-if="section.id === 'account'" class="rail-t2-body">
      <button
        v-for="row in ACCOUNT_ROWS"
        :key="row.to"
        class="rail-t2-row"
        type="button"
        :aria-current="route.path === row.to ? 'page' : undefined"
        @click="router.push(row.to)"
      >
        <span class="t">
          <b>{{ row.label }}</b>
          <span class="m">{{ row.hint }}</span>
        </span>
      </button>
    </div>

    <div v-else-if="section.id === 'mcp'" class="rail-t2-body rail-t2-body--mcp">
      <div class="rail-t2-tools">
        <label class="rail-search">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <circle cx="7" cy="7" r="4.6" />
            <path d="M10.4 10.4L14 14" />
          </svg>
          <input
            v-model="mcpQuery"
            type="search"
            placeholder="Search servers…"
            aria-label="Search MCP servers"
            autocomplete="off"
          />
          <span class="rail-t2-q">{{ mcpRows.length }}/{{ mcpTotal }}</span>
        </label>
        <div class="rail-t2-seg" role="group" aria-label="MCP scope">
          <button
            type="button"
            :aria-pressed="mcpScope === 'workspace' ? 'true' : 'false'"
            @click="setMcpScope('workspace')"
          >Workspace <span>{{ mcpPool.length }}</span></button>
          <button
            type="button"
            :aria-pressed="mcpScope === 'harness' ? 'true' : 'false'"
            @click="setMcpScope('harness')"
          >Harness <span>{{ mcpGlobals.count }}</span></button>
        </div>
        <div
          v-if="mcpScope === 'harness'"
          class="rail-t2-chips"
          role="group"
          aria-label="Harness filter"
        >
          <button
            type="button"
            :aria-pressed="mcpHarness === 'all' ? 'true' : 'false'"
            @click="mcpHarness = 'all'"
          >All <span>{{ mcpGlobals.count }}</span></button>
          <button
            v-for="group in mcpGlobals.groups"
            :key="group.harness"
            type="button"
            :aria-pressed="mcpHarness === group.harness ? 'true' : 'false'"
            @click="mcpHarness = group.harness"
          >
            <HarnessIcon :name="group.harness" :size="11" />
            {{ group.label }} <span>{{ group.servers?.length || 0 }}</span>
          </button>
        </div>
        <p v-if="mcpGlobals.error" class="rail-t2-empty" role="alert">
          {{ mcpGlobals.error }}
          <button class="rail-t2-link" type="button" @click="loadMcpGlobals(true)">Try again</button>
        </p>
      </div>

      <div class="rail-t2-list">
        <p v-if="!mcpRows.length" class="rail-t2-empty">
          {{ mcpEmpty }}
          <button v-if="mcpQuery.trim()" class="rail-t2-link" type="button" @click="mcpQuery = ''">
            Clear search
          </button>
        </p>
        <template v-else-if="mcpScope === 'workspace'">
          <router-link
            v-for="entry in mcpWorkspaceRows"
            :key="entry.name"
            class="rail-t2-row"
            :to="{ name: 'connector-page', params: { workspace: hub.workspace, id: entry.name } }"
            :aria-current="currentServer === entry.name ? 'page' : undefined"
          >
            <span class="rail-t2-ic">
              <svg
                v-if="entry.transport === 'http'"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M3 12h18M12 3c2.6 2.5 4 5.6 4 9s-1.4 6.5-4 9c-2.6-2.5-4-5.6-4-9s1.4-6.5 4-9z" />
              </svg>
              <svg
                v-else
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                aria-hidden="true"
              >
                <rect x="3" y="4" width="18" height="6" rx="1.6" />
                <rect x="3" y="14" width="18" height="6" rx="1.6" />
                <path d="M7 7h.01M7 17h.01" stroke-linecap="round" />
              </svg>
            </span>
            <span class="t">
              <b>{{ entry.name }}</b>
              <span class="m">{{ entry.transport }}</span>
            </span>
            <span v-if="!entry.enabled" class="c">parked</span>
            <span
              v-else-if="entry.declaredBy"
              class="c"
              data-drift="1"
              :title="`Also declared by ${entry.declaredBy}`"
            >{{ entry.declaredBy }}</span>
            <span v-else class="c">—</span>
          </router-link>
        </template>
        <template v-else>
          <router-link
            v-for="row in mcpHarnessRows"
            :key="`${row.harness}:${row.name}`"
            class="rail-t2-row"
            :to="{ name: 'connector-page', params: { workspace: hub.workspace, id: row.name } }"
            :aria-current="currentServer === row.name ? 'page' : undefined"
          >
            <span class="rail-t2-ic"><HarnessIcon :name="row.harness" :size="14" /></span>
            <span class="t">
              <b>{{ row.name }}</b>
              <span class="m">{{ row.command }}</span>
            </span>
            <span class="c">{{ row.attached ? 'in pool' : 'attach' }}</span>
          </router-link>
        </template>
      </div>
    </div>

    <ProjectCreateDialog :open="projects.ui.createOpen" @close="projects.ui.createOpen = false" @created="onProjectCreated" />
  </aside>
</template>
