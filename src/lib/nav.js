import { artifacts } from '@/stores/artifacts'
import { automationCount } from '@/stores/automations'
import { openGoalCount, openTaskCount } from '@/stores/goals'
import { hub, liveSummaries } from '@/stores/hub'
import { projects } from '@/stores/projects'

/**
 * Three groups, in the order a day runs: the room you are in, the work with a
 * date on it, then the shelves and the settings. The rail draws a hairline between
 * them; the phone's tab bar carries the same three groups into one horizontal
 * scroller, so a destination is reached by a swipe instead of being squeezed into
 * a cell too narrow to read. Grouping is part of `NAV` rather than a second list,
 * because a row's group and its label must not be able to disagree.
 */
export const NAV_GROUPS = [
  { id: 'work', label: 'Work' },
  { id: 'plan', label: 'Plan' },
  { id: 'more', label: 'More' },
]

/**
 * The nine destinations, in order, for both the rail and the phone tab bar.
 *
 * One of them is a panel rather than a route: Artifacts opens the second tier
 * where it was opened from, so it carries `panel` instead of `name`. Entities
 * was one too until the index got a page of its own; its `panel` survives only
 * as the create dialog's owner and the rail's shelf. The rest are ordinary
 * links.
 */
export const NAV = [
  { name: 'overview', view: 'overview', label: 'Overview', icon: 'grid', group: 'work' },
  { name: 'chat', view: 'chat', label: 'Chat', icon: 'chat', group: 'work', count: () => liveSummaries().length },
  {
    name: 'projects',
    view: 'projects',
    label: 'Projects',
    icon: 'folder',
    group: 'work',
    count: () => projects.items.length,
  },
  { name: 'entities', view: 'entities', label: 'Entities', icon: 'agent', group: 'work', count: () => hub.agents.length },
  {
    panel: 'artifacts',
    view: 'artifacts',
    label: 'Artifacts',
    icon: 'artifact',
    group: 'work',
    count: () => artifacts.items.length,
  },
  {
    name: 'goals',
    view: 'goals',
    label: 'Goals',
    icon: 'goal',
    group: 'plan',
    /* The only count in the rail that counts *goals*: a met one keeps its row
       until it is archived, and 0 until the store has read (§2.7). */
    count: () => openGoalCount(),
  },
  {
    name: 'tasks',
    view: 'tasks',
    label: 'Tasks',
    icon: 'task',
    group: 'plan',
    /* The workspace's open tasks — a goal's rows and the ones that stand alone.
       0 until the store has read. */
    count: () => openTaskCount(),
  },
  /* Automations is a destination and not a settings tab: a thing that fires at
     07:00 has a state, a history and a failure the member has to see, and a state
     you have to go into settings to see is a state nobody sees. The count is every
     automation in the workspace — Goals already counts its open rows, so the two
     numbers are the same kind of number. */
  {
    name: 'automations',
    view: 'automations',
    label: 'Automations',
    /* The phone's cell is 62 px and the track scrolls; `Automations` there is
       still an ellipsis, so the short word is the tab bar's alone. */
    short: 'Auto',
    icon: 'clock',
    group: 'plan',
    count: () => automationCount(),
  },
  /* News is a destination, not a setting: a member reads it and never adds a
     source here — a source is set in Configurations → News, and a feed is not a
     connector at all. So it carries no count and no route in CONFIG_ROUTES. */
  { name: 'news', view: 'news', label: 'News', icon: 'news', group: 'more' },
  {
    name: 'workspace',
    view: 'configurations',
    label: 'Configurations',
    /* `Configurations` still spends its 62 px cell on the ellipsis, so the thumb
       bar says `Config`. */
    short: 'Config',
    icon: 'sliders',
    group: 'more',
  },
]

/** `NAV` cut into its groups, in the order `NAV_GROUPS` declares. */
export const navGroups = () =>
  NAV_GROUPS.map((group) => ({ ...group, items: NAV.filter((item) => item.group === group.id) }))

/** Projects is one destination with three addresses: the index, one project's
    page and one of its threads. All three keep the Projects cell pressed and
    never leave Chat or Entities current. */
export const PROJECT_ROUTES = new Set(['projects', 'project', 'project-thread'])

/** Tasks is its own destination with two child routes. */
const TASK_ROUTES = new Set(['tasks', 'tasks-calendar'])

/** Goals keeps the plan and the archive; the backlog and the calendar moved. */
const GOAL_ROUTES = new Set(['goals', 'goal', 'goal-new', 'goals-archive'])

/** Automations is one destination with three addresses: the list, one automation
    and the month. All three keep the rail cell pressed — the month is the list
    transposed, not a different section. */
export const AUTOMATION_ROUTES = new Set(['automations', 'automation', 'automations-calendar'])

/** Everything that belongs to the workspace settings drawer, not to a destination. */
export const CONFIG_ROUTES = new Set([
  'workspace',
  'skills',
  'skill',
  'mcp',
  'connector-page',
  'machines',
  'machine',
  'activity',
])

/** The chat icon is "the conversation", so it carries the one to open. Without
    the id the address landed on /chat and only sometimes gained ?thread.
    Project threads belong to the project's own address; the Chat destination
    must never carry one into /chat. */
function newestThreadId() {
  const rows = [...(hub.chat.summaries || [])]
    .filter((thread) => !thread?.spawnedFrom && !thread?.project)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
  return rows[0]?.id || ''
}

export function linkFor(item) {
  const base = { name: item.name, params: { workspace: hub.workspace } }
  if (item.name !== 'chat') return base
  const activeRow = (hub.chat.summaries || []).find((thread) => thread.id === hub.chat.active)
  const activeIsProject = Boolean(
    activeRow?.project || hub.chat.threads?.[hub.chat.active]?.project,
  )
  const thread = hub.chat.active && !activeIsProject ? hub.chat.active : newestThreadId()
  return thread ? { ...base, query: { thread } } : base
}

/** The active destination, which is also which tab carries `aria-current`. */
export function isActive(item, route) {
  const panelOpen = hub.rail.entities || hub.rail.artifacts
  /* Entities is a page now, and its shelf is a panel that is opened *over* a
     page. An open shelf wins, so the rail's own row keeps its pressed state;
     closed, the entry is current on the index and on one entity's page. */
  if (panelOpen) return item.panel ? hub.rail[item.panel] : false
  if (item.name === 'projects') return PROJECT_ROUTES.has(String(route.name || ''))
  if (item.name === 'entities') return route.name === 'entities' || route.name === 'entity'
  /* A trend's own page is still News: the row it was opened from stays current,
     so leaving the child does not look like leaving the destination. */
  if (item.name === 'news') return route.name === 'news' || route.name === 'news-item'
  if (item.panel === 'artifacts') return route.name === 'artifact' || route.name === 'artifacts'
  if (item.name === 'goals') return GOAL_ROUTES.has(String(route.name || ''))
  if (item.name === 'automations') return AUTOMATION_ROUTES.has(String(route.name || ''))
  if (item.name === 'tasks') return TASK_ROUTES.has(String(route.name || ''))
  if (item.view === 'configurations') return CONFIG_ROUTES.has(String(route.name || ''))
  return route.name === item.name
}
