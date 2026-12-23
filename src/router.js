import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router'
import { hub, loadServerMode, restoreSession, serverNeedsSignIn, toast } from '@/stores/hub'
import { loadWorkspaceList, loadWorkspaces, openWorkspace, workspaces } from '@/stores/workspaces'

/* Every screen is its own chunk: the sign-in page does not download the chat,
   the chat does not download the MCP inventory, and a workspace that is never
   opened costs nothing. The guard below awaits the session and workspace calls,
   so these fetches overlap with that work instead of blocking it. */
const LoginView = () => import('@/views/LoginView.vue')
const WelcomeView = () => import('@/views/WelcomeView.vue')
const HubLayout = () => import('@/layouts/HubLayout.vue')
const OverviewView = () => import('@/views/OverviewView.vue')
const ChatView = () => import('@/views/ChatView.vue')
const EntitiesView = () => import('@/views/EntitiesView.vue')
const ProjectsView = () => import('@/views/ProjectsView.vue')
const ProjectDetailView = () => import('@/views/ProjectDetailView.vue')
const EntityDetailView = () => import('@/views/EntityDetailView.vue')
const SkillsView = () => import('@/views/SkillsView.vue')
const SkillDetailView = () => import('@/views/SkillDetailView.vue')
const ConnectorPageView = () => import('@/views/ConnectorPageView.vue')
const ArtifactsIndexView = () => import('@/views/ArtifactsIndexView.vue')
const ArtifactDetailView = () => import('@/views/ArtifactDetailView.vue')
const MachinesView = () => import('@/views/MachinesView.vue')
const NewsView = () => import('@/views/NewsView.vue')
const GoalsView = () => import('@/views/GoalsView.vue')
const GoalView = () => import('@/views/GoalView.vue')
const GoalCreateView = () => import('@/views/GoalCreateView.vue')
const GoalsArchiveView = () => import('@/views/GoalsArchiveView.vue')
const AutomationsView = () => import('@/views/AutomationsView.vue')
const AutomationView = () => import('@/views/AutomationView.vue')
const AutomationsCalendarView = () => import('@/views/AutomationsCalendarView.vue')
const TasksBacklogView = () => import('@/views/TasksBacklogView.vue')
const TasksCalendarView = () => import('@/views/TasksCalendarView.vue')
const NewsItemView = () => import('@/views/NewsItemView.vue')
const MachineDetailView = () => import('@/views/MachineDetailView.vue')
const AccountView = () => import('@/views/AccountView.vue')
const AccountProfileView = () => import('@/views/account/AccountProfileView.vue')
const AccountSoundView = () => import('@/views/account/AccountSoundView.vue')
const AccountNotificationsView = () => import('@/views/account/AccountNotificationsView.vue')
const AccountHarnessView = () => import('@/views/account/AccountHarnessView.vue')
const AccountBackupView = () => import('@/views/account/AccountBackupView.vue')
const AccountUpdateView = () => import('@/views/account/AccountUpdateView.vue')
const WorkspaceView = () => import('@/views/WorkspaceView.vue')
const ManageWorkspacesView = () => import('@/views/ManageWorkspacesView.vue')

/* Clean URLs wherever an HTTP server can resolve a path. The packaged app
   loads `dist/index.html` over `file://`, where there is no server to answer a
   reload on `/skills/x`, so that mode keeps the hash.

   The official deploy mounts this app at `/app` and lets the proxy strip the
   prefix, so the router has to prefix what it pushes — otherwise the first
   catch-all redirect leaves the mount. A self-hosted install at the root and
   `npm run dev` both stay at `/`; nothing here is baked at build time.
   ponytail: one known prefix. A second mount point means a shared constant. */
const mount =
  typeof window !== 'undefined' && /^\/app(\/|$)/.test(window.location.pathname) ? '/app/' : '/'
const history =
  typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)
    ? createWebHistory(mount)
    : createWebHashHistory()

function rememberedWorkspace() {
  if (workspaces.active) return workspaces.active
  try {
    return localStorage.getItem('entity.workspace') || ''
  } catch {
    return ''
  }
}

/* Old flat links keep working by resolving to the active workspace's prefixed
   route. New links pass the workspace id explicitly. */
function legacy(name, extra = {}) {
  return (to) => {
    const workspace = rememberedWorkspace()
    if (!workspace) return { name: 'workspaces' }
    return {
      name,
      params: { workspace, ...(extra.params?.(to) || {}) },
      query: { ...to.query, ...(extra.query || {}) },
      hash: to.hash,
    }
  }
}

const router = createRouter({
  history,
  routes: [
    {
      path: '/login',
      name: 'login',
      component: LoginView,
      meta: { public: true, title: 'Sign in · entity' },
    },
    {
      /* the first run: three steps, no account, no folder yet. Public because
         there is nothing to sign in to — the wizard creates the account. It is
         also the only surface that creates a workspace, so a session with no
         room on disk is sent back here rather than to a second setup page. */
      path: '/welcome',
      name: 'welcome',
      component: WelcomeView,
      meta: { public: true, title: 'Welcome · entity' },
    },
    {
      path: '/',
      component: HubLayout,
      children: [
        {
          path: '',
          redirect: { name: 'workspaces' },
        },
        {
          path: 'overview',
          name: 'legacy-overview',
          redirect: legacy('overview'),
        },
        {
          path: 'chat',
          name: 'legacy-chat',
          redirect: legacy('chat'),
        },
        {
          path: 'entities/:name',
          name: 'legacy-entity',
          redirect: legacy('entity', { params: (to) => ({ name: to.params.name }) }),
        },
        {
          path: 'skills',
          name: 'legacy-skills',
          redirect: legacy('skills'),
        },
        {
          path: 'skills/:name',
          name: 'legacy-skill',
          redirect: legacy('skill', { params: (to) => ({ name: to.params.name }) }),
        },
        {
          path: 'mcp',
          name: 'legacy-mcp',
          redirect: legacy('mcp'),
        },
        {
          path: 'artifacts/:id(.*)',
          name: 'legacy-artifact',
          redirect: legacy('artifact', { params: (to) => ({ id: to.params.id }) }),
        },
        {
          path: 'machines',
          name: 'legacy-machines',
          redirect: legacy('machines'),
        },
        {
          path: 'machines/:id',
          name: 'legacy-machine',
          redirect: legacy('machine', { params: (to) => ({ id: to.params.id }) }),
        },
        {
          path: 'activity',
          name: 'legacy-activity',
          redirect: legacy('workspace', { query: { tab: 'activity' } }),
        },
        {
          path: 'workspace',
          name: 'legacy-workspace',
          redirect: legacy('workspace'),
        },
        {
          path: 'workspaces',
          name: 'workspaces',
          component: ManageWorkspacesView,
          meta: { crumb: 'workspaces', title: 'Workspaces · entity' },
        },
        {
          path: ':workspace',
          redirect: (to) => ({ name: 'overview', params: { workspace: to.params.workspace } }),
        },
        {
          path: ':workspace/overview',
          name: 'overview',
          component: OverviewView,
          meta: { crumb: 'overview', title: 'Overview · entity' },
        },
        {
          path: ':workspace/chat',
          name: 'chat',
          component: ChatView,
          meta: { crumb: 'chat', title: 'Chat · entity' },
        },
        {
          path: ':workspace/news',
          name: 'news',
          component: NewsView,
          /* `rail: false` is the page saying it has no second tier. Without it the
             shell draws one and the rail falls back to a section — which is how
             the machine list ended up beside a list of headlines. */
          meta: { crumb: 'news', title: 'News · entity', rail: false },
        },
        {
          /* Goals is one destination with four addresses: the index, one goal,
             the create step and the archive. All four carry `rail: false` for
             the same reason News does — the `.subnav` inside the page is the
             second tier, and the shell must not draw another. The backlog and
             the calendar moved to Tasks. */
          path: ':workspace/goals',
          name: 'goals',
          component: GoalsView,
          meta: { crumb: 'goals', title: 'Goals · entity', rail: false },
        },
        {
          /* Backlog and Calendar left Goals: they are Tasks now. The old paths
             stay as redirects so a saved link lands, and the route names stay
             so a `{ name: 'goals-backlog' }` in older code still resolves. */
          path: ':workspace/goals/backlog',
          name: 'goals-backlog',
          redirect: (to) => ({
            name: 'tasks',
            params: { workspace: to.params.workspace },
            query: to.query,
          }),
        },
        {
          path: ':workspace/goals/calendar',
          name: 'goals-calendar',
          redirect: (to) => ({
            name: 'tasks-calendar',
            params: { workspace: to.params.workspace },
            query: to.query,
          }),
        },
        {
          /* Tasks is a destination of its own: the backlog and the calendar are
             its two pages, and the goal pages keep only the plan. `rail: false`
             for the same reason Goals carries it — the page draws its own
             sub-nav, and the shell must not draw a second tier. */
          path: ':workspace/tasks',
          name: 'tasks',
          component: TasksBacklogView,
          meta: { crumb: 'tasks', title: 'Tasks · entity', rail: false },
        },
        {
          path: ':workspace/tasks/calendar',
          name: 'tasks-calendar',
          component: TasksCalendarView,
          meta: { crumb: 'tasks', title: 'Tasks · entity', rail: false },
        },
        {
          /* The archive is a page, not a hidden state: an archived goal has to be
             findable, or "archive" reads as "delete". */
          path: ':workspace/goals/archive',
          name: 'goals-archive',
          component: GoalsArchiveView,
          meta: { crumb: 'goals', title: 'Archive · entity', rail: false },
        },
        {
          /* The create step is a static segment, so it is declared before the
             goal detail route: `new` must never be read as a goal id. */
          path: ':workspace/goals/new',
          name: 'goal-new',
          component: GoalCreateView,
          meta: { crumb: 'goals', title: 'New goal · entity', rail: false },
        },
        {
          path: ':workspace/goals/go/:id',
          name: 'goal',
          component: GoalView,
          meta: { crumb: 'goals', title: 'Goal · entity', rail: false },
        },
        {
          /* Automations list and calendar use the shell's second-tier rail —
             filters beside the list, the calendar key beside the grid — the
             same full-height column Chat, Entities and Artifacts use. The
             record page keeps `rail: false` because it owns the reading width
             and its Ask rail. The static `calendar` segment is declared before
             `:id`, so it can never be read as an automation id. */
          path: ':workspace/automations',
          name: 'automations',
          component: AutomationsView,
          meta: { crumb: 'automations', title: 'Automations · entity' },
        },
        {
          path: ':workspace/automations/calendar',
          name: 'automations-calendar',
          component: AutomationsCalendarView,
          meta: { crumb: 'automations', title: 'Calendar · entity' },
        },
        {
          path: ':workspace/automations/:id',
          name: 'automation',
          component: AutomationView,
          meta: { crumb: 'automations', title: 'Automation · entity', rail: false },
        },
        {
          /* A trend's RSS `<link>` is the feed's own XML, so a Google Trends row
             opens here instead of out there. `crumb: 'news'` keeps the rail's
             News row current on the child, the way `entity` does under
             `entities`. */
          path: ':workspace/news/:feedId/:rank',
          name: 'news-item',
          component: NewsItemView,
          meta: { crumb: 'news', title: 'News · entity', rail: false },
        },
        {
          /* Projects: the index, one project's page and one of its threads.
             The index is declared before `:slug` so `/projects` is not read as
             a project id. */
          path: ':workspace/projects',
          name: 'projects',
          component: ProjectsView,
          meta: { crumb: 'projects', title: 'Projects · entity' },
        },
        {
          path: ':workspace/projects/:slug/threads/:threadId',
          name: 'project-thread',
          component: ChatView,
          meta: { crumb: 'projects', title: 'Thread · entity' },
        },
        {
          path: ':workspace/projects/:slug',
          name: 'project',
          component: ProjectDetailView,
          meta: { crumb: 'projects', title: 'Project · entity' },
        },
        {
          /* The index is a sibling **above** the detail route: `:name` would
             otherwise swallow the bare path and send `entities` to a page
             looking for an entity called nothing. */
          path: ':workspace/entities',
          name: 'entities',
          component: EntitiesView,
          meta: { crumb: 'entities', title: 'Entities · entity' },
        },
        {
          path: ':workspace/entities/:name',
          name: 'entity',
          component: EntityDetailView,
          meta: { crumb: 'entities', title: 'Entity · entity' },
        },
        {
          /* The roster is an inventory: the band is the list, so there is no
             second tier to draw. `rail: false` is the same sentence as an empty
             `section` — without it the phone offers a drawer that opens
             nothing. */
          path: ':workspace/skills',
          name: 'skills',
          component: SkillsView,
          meta: { crumb: 'skills', title: 'Skills · entity', rail: false },
        },
        {
          path: ':workspace/skills/:name',
          name: 'skill',
          component: SkillDetailView,
          meta: { crumb: 'skills', title: 'Skill · entity' },
        },
        {
          /* Connectors is a page of its own and a tab of Workspace settings: the
             named route lands on the settings page's tab, so a deep link, a rail
             row and the redirect from Account all arrive at one address. */
          path: ':workspace/connectors',
          name: 'connectors',
          redirect: (to) => ({
            name: 'workspace',
            params: { workspace: to.params.workspace },
            query: { ...to.query, tab: 'connectors' },
          }),
          meta: { crumb: 'connectors', title: 'Connectors · entity' },
        },
        {
          /* The bulk MCP list is the Connectors roster now. This address keeps
             working as a redirect — the rail's MCP tab, old links and the
             `:workspace/mcp/:name` page it used to lead to all still resolve. */
          path: ':workspace/mcp',
          name: 'mcp',
          redirect: (to) => ({
            name: 'workspace',
            params: { workspace: to.params.workspace },
            query: { ...to.query, tab: 'connectors' },
          }),
          meta: { crumb: 'connectors', title: 'Connectors · entity' },
        },
        {
          /* One connector's own page, whatever its kind. An MCP server and a cli
             row are two rows of one roster, so they are two kinds of one address
             — `connectors/:id` was already the detail route and `mcp/:name` was
             the odd one out. The view is chosen by `kind`, not by route order:
             a name both kinds could hold must not depend on which object the
             router matched first. `:workspace/mcp/:name` survives as a redirect
             below so old links keep landing. */
          path: ':workspace/connectors/:id',
          name: 'connector-page',
          component: ConnectorPageView,
          meta: { crumb: 'connectors', title: 'Connector · entity' },
        },
        {
          /* The MCP server page's old address. A server is a connector row like
             any other now; this is a permanent redirect, not a second route. */
          path: ':workspace/mcp/:name',
          name: 'mcp-server',
          redirect: (to) => ({
            name: 'connector-page',
            params: { workspace: to.params.workspace, id: to.params.name },
            query: to.query,
          }),
          meta: { crumb: 'connectors', title: 'Connector · entity' },
        },
        {
          /* The shelf itself, above the file page: `artifact` owns
             `:workspace/artifacts/:id(.*)`, which also swallows `/artifacts`, so
             the index has to be declared first and win on its own address. */
          path: ':workspace/artifacts',
          name: 'artifacts',
          component: ArtifactsIndexView,
          meta: { crumb: 'artifacts', title: 'Artifacts · entity' },
        },
        {
          path: ':workspace/artifacts/:id(.*)',
          name: 'artifact',
          component: ArtifactDetailView,
          meta: { crumb: 'artifact', title: 'Artifact · entity' },
        },
        {
          path: ':workspace/machines',
          name: 'machines',
          component: MachinesView,
          meta: { crumb: 'machines', title: 'Machines · entity' },
        },
        {
          path: ':workspace/machines/:id',
          name: 'machine',
          component: MachineDetailView,
          meta: { crumb: 'machines', title: 'Machine · entity' },
        },
        {
          path: ':workspace/activity',
          redirect: (to) => ({
            name: 'workspace',
            params: { workspace: to.params.workspace },
            query: { ...to.query, tab: 'activity' },
          }),
        },
        {
          path: ':workspace/settings',
          name: 'workspace',
          component: WorkspaceView,
          meta: { crumb: 'workspace', title: 'Workspace · entity' },
        },
        {
          path: 'account',
          component: AccountView,
          meta: { crumb: 'account' },
          children: [
            {
              path: '',
              name: 'account',
              component: AccountProfileView,
              meta: { crumb: 'account', title: 'Account · entity' },
            },
            {
              path: 'sound',
              name: 'account-sound',
              component: AccountSoundView,
              meta: { crumb: 'account', title: 'Sound · entity' },
            },
            {
              path: 'notifications',
              name: 'account-notifications',
              component: AccountNotificationsView,
              meta: { crumb: 'account', title: 'Notifications · entity' },
            },
            {
              /* The merged page lives in the workspace, because a connector's
                 definition does: deep links and old habits keep working through a
                 redirect, and nothing 404s. */
              path: 'mcp',
              name: 'account-mcp',
              redirect: (to) => ({
                name: 'connectors',
                params: { workspace: rememberedWorkspace() },
                query: to.query,
              }),
              meta: { crumb: 'account', title: 'MCP server · entity' },
            },
            {
              path: 'harnesses',
              name: 'account-harnesses',
              component: AccountHarnessView,
              meta: { crumb: 'account', title: 'Harnesses · entity' },
            },
            {
              path: 'integrations',
              name: 'account-integrations',
              redirect: (to) => ({
                name: 'connectors',
                params: { workspace: rememberedWorkspace() },
                query: to.query,
              }),
              meta: { crumb: 'account', title: 'Integrations · entity' },
            },
            {
              path: 'backups',
              name: 'account-backups',
              component: AccountBackupView,
              meta: { crumb: 'account', title: 'Backups · entity' },
            },
            {
              path: 'updates',
              name: 'account-updates',
              component: AccountUpdateView,
              meta: { crumb: 'account', title: 'Updates · entity' },
            },
          ],
        },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/workspaces' },
  ],
})

/**
 * Guard order: session → workspace → route.
 *
 * The workspace trigger is the directory on disk (`workspace.needsSetup()`), not
 * a flag someone has to remember to set, so a fresh profile — or a workspace
 * deleted outside the app — lands on /welcome every time. The deep link the user
 * was trying to reach travels in `?redirect` and is honoured after sign-in.
 */
router.beforeEach(async (to) => {
  /* A remembered session is only trusted after auth.json agrees with it. */
  await restoreSession()

  if (to.meta.public) {
    /* Session first, even here: a live session never sees either public door. */
    if (hub.session) {
      /* The wizard stays reachable for a session with no room on disk — it is
         the only surface that creates one. Anything else has a hub to open, so
         the answer has to come from disk, not from an unloaded store. */
      if (!workspaces.loaded && !workspaces.items.length) {
        await loadWorkspaceList().catch(() => {})
      }
      if (to.name === 'welcome' && !workspaces.items.length) return true
      if (to.name !== 'login' && to.name !== 'welcome') return true
      /* a live session does not need the sign-in screen again */
      if (!workspaces.loaded) await loadWorkspaces()
      return { name: 'workspaces' }
    }
    /* A shared server answers its workspace list with 401 until there is a
       session, so "no workspace on disk" there means "not signed in", not
       "first run". Send it to /login, never to the wizard that would try to
       register a second account. */
    await loadServerMode()
    if (serverNeedsSignIn()) return to.name === 'login' ? true : { name: 'login' }
    /* No session: the disk decides. A workspace on disk is a sign-in (/login),
       no workspace at all is the first run (/welcome). */
    if (!workspaces.loaded && !workspaces.items.length) {
      await loadWorkspaceList().catch(() => {})
    }
    if (!workspaces.items.length) return to.name === 'welcome' ? true : { name: 'welcome' }
    return to.name === 'welcome' ? { name: 'login' } : true
  }

  if (!hub.session) {
    /* Same rule on a private route: a configured server has a sign-in door, and
       the workspace list proves nothing while it is unauthenticated. */
    await loadServerMode()
    if (serverNeedsSignIn()) return { name: 'login', query: { redirect: to.fullPath } }
    if (!workspaces.loaded && !workspaces.items.length) {
      await loadWorkspaceList().catch(() => {})
    }
    return workspaces.items.length
      ? { name: 'login', query: { redirect: to.fullPath } }
      : { name: 'welcome' }
  }

  if (!workspaces.loaded) await loadWorkspaces()

  if (!workspaces.items.length) return { name: 'welcome' }

  const wanted = String(to.params.workspace || '')
  if (wanted) {
    if (!workspaces.items.some((item) => item.id === wanted)) {
      return { name: 'workspaces' }
    }
    if (workspaces.active !== wanted) {
      try {
        await openWorkspace(wanted)
      } catch {
        return { name: 'workspaces' }
      }
    }
  }

  return true
})

router.afterEach((to) => {
  document.title = to.meta.title || 'entity — local agent workspace'
})

/* A lazy screen that fails to fetch leaves the bar on the old page with the new
   URL, which reads as "the page is broken" and clicks that do nothing — a dev
   server that rewrote the file under the tab, or a chunk left over from an older
   build. Say it, and make the fix one keystroke. */
router.onError((error) => {
  const message = String(error?.message || '')
  if (/dynamically imported module|Importing a module script failed|Loading chunk/i.test(message)) {
    toast('That screen did not load. Reload the window and it will arrive.', {
      actionLabel: 'Reload',
      onAction: () => window.location.reload(),
    })
    return
  }
  toast(message || 'Could not open that screen.')
})

export default router
