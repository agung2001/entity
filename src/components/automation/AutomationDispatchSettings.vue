<script setup>
/**
 * Properties → Dispatch (ENTITY-105): the settings a dispatch reads back as facts,
 * set once per automation.
 *
 * **Code or General is a person's answer, shown with its evidence.** On open the
 * main process reads the five signals (`automations.detect`) — the report's `repo`,
 * an `@orca:` mention, a path in the prompt, the entity's own directory, `path:line`
 * locations — and this sheet prints them as facts beside the suggestion. The switch
 * starts on what is stored; a suggestion that differs is said, never applied.
 * The server executor is offered only for Code.
 *
 * **Auto dispatch is drawn disabled until a click would have nothing to ask**, and
 * the missing fact is named under it. Through-to-the-executor is a second, separate
 * opt-in: code going to a server without a click is spend on that server.
 *
 * **The code executor is the server's orca-board plus Entity's own review**
 * (ENTITY-111): the server clusters, implements and revises; the reviewer entity
 * reviews each pull request here. Entity reaches the server through its own ssh
 * tunnel, so nothing else has to run on this machine — and *Check* says whether
 * the host and its board answer before anything is filed.
 *
 * One save writes the whole `dispatch` field through `automations.update`; the
 * store re-validates it (a key is upper-cased, an auto with a gap is refused).
 */
import { computed, reactive, ref, watch } from 'vue'
import PickMenu from '@/components/PickMenu.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { defaultPick, dispatchGaps, PRIORITIES, PRIORITY_WORDS } from '@/lib/dispatch'
import { detectDispatch, dispatchReadiness, entityChoices, orcaRepos, serverRepos, trackerProjects, updateAutomation } from '@/stores/automations'
import { fleet, loadFleet } from '@/stores/fleet'
import { hub } from '@/stores/hub'
import { github, readLogins, useForEntity } from '@/connectors/github/useGithub'

const props = defineProps({
  open: { type: Boolean, default: false },
  automation: { type: Object, default: null },
  workspace: { type: String, default: '' },
})
const emit = defineEmits(['close', 'saved'])

const busy = ref(false)
const failure = ref('')
const detection = ref(null)
/*
 * Local repository (ENTITY-112): a repository registered in Orca whose origin is the
 * GitHub repository above. Review worktrees are Orca worktrees of it, made and removed
 * through the Orca app, so the list is Orca's own and a stopped Orca is said here.
 */
const orca = ref(null)
const orcaReading = ref(false)
async function readOrca() {
  if (orcaReading.value) return
  orcaReading.value = true
  try {
    orca.value = await orcaRepos()
  } catch (problem) {
    orca.value = { running: false, detail: problem?.message || 'Orca could not be asked.', repos: [] }
  } finally {
    orcaReading.value = false
  }
  pickOrcaRepo()
}
const sameRepo = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase()
/* The list is Orca's, not the automation's: every git repository registered there
   is offered, with the GitHub `owner/name` its origin names as the row's note. The
   one matching the picked GitHub repository is suggested, never used to hide the
   rest — an automation that names no repository still has checkouts to pick from. */
const orcaMatches = computed(() => (orca.value?.repos || []).filter((row) => sameRepo(row.slug, form.repo.trim())))
const orcaOptions = computed(() => [
  { id: '', label: 'None — Entity clones it, no Orca' },
  ...(orca.value?.repos || [])
    .slice()
    .sort((a, b) => String(a.slug || a.name).localeCompare(String(b.slug || b.name)))
    .map((row) => ({ id: row.path, label: row.name, meta: row.slug ? `${row.slug} · ${row.path}` : row.path })),
  /* a stored path Orca no longer lists stays visible, so it can be seen and changed */
  ...(form.checkout && !(orca.value?.repos || []).some((row) => row.path === form.checkout)
    ? [{ id: form.checkout, label: form.checkout, meta: 'not in Orca' }]
    : []),
])
/** The one Orca repository of this GitHub repository, picked when nothing is yet. */
function pickOrcaRepo() {
  if (!form.checkout && form.executor === 'orca' && orcaMatches.value.length === 1) form.checkout = orcaMatches.value[0].path
}

/* ── the tracker's projects ─────────────────────────────────────────
   *Issues go to project* is a picker over the workspace's YouTrack connector, not a
   typed key: a typo used to surface as a refusal at dispatch, hours after the sheet
   was saved. The parent issue needs no second project — it is filed in this one and
   the items are related to it on the first click. */
const projects = ref({ reading: false, rows: [], error: '' })
const projectOptions = computed(() => {
  const rows = projects.value.rows.map((row) => ({ id: row.key, label: row.key, meta: row.name }))
  const chosen = form.project.trim().toUpperCase()
  if (chosen && !rows.some((row) => row.id === chosen)) {
    rows.unshift({ id: chosen, label: chosen, meta: projects.value.error ? 'not read yet' : 'not in this tracker' })
  }
  return rows
})
async function readProjects() {
  if (projects.value.reading) return
  projects.value = { ...projects.value, reading: true, error: '' }
  try {
    const rows = await trackerProjects(props.workspace)
    projects.value = { reading: false, rows: Array.isArray(rows) ? rows : [], error: '' }
  } catch (problem) {
    projects.value = { reading: false, rows: [], error: problem?.message || 'YouTrack could not be read.' }
  }
}

/* ── the server agent's two pickers (ENTITY-112) ─────────────────────
   Neither field is typed. **Server** is one of the ssh hosts Entity already
   reads for the Machines page. **GitHub repository** is `orca repo list` on that
   host, so the person picks from the repositories the server's board really
   knows instead of typing `owner/name` that fails hours later. A stopped Orca or
   an ssh host that does not answer is said with Orca's (or ssh's) own sentence
   and an *Ask again* — never an empty list that reads as "there are none". */
const sshHosts = ref(null)
const serverRead = ref({ reading: false, repos: [], running: false, detail: '', skipped: 0, error: '' })

async function readHosts() {
  try {
    await loadFleet()
    sshHosts.value = [...(fleet.hosts || [])]
  } catch {
    sshHosts.value = []
  }
}

async function readServerRepos({ ask = false } = {}) {
  const host = form.server.trim()
  if (!host) {
    serverRead.value = { reading: false, repos: [], running: false, detail: '', skipped: 0, error: '' }
    return
  }
  /* the open handler and the server watcher both ask on open; one read answers */
  if (serverRead.value.reading) return
  serverRead.value = { ...serverRead.value, reading: true, error: '' }
  try {
    const answer = await serverRepos(host, { ask })
    serverRead.value = {
      reading: false,
      repos: answer?.repos || [],
      running: answer?.running === true,
      detail: answer?.detail || '',
      skipped: Number(answer?.skipped) || 0,
      error: '',
    }
  } catch (problem) {
    serverRead.value = {
      reading: false,
      repos: [],
      running: false,
      detail: '',
      skipped: 0,
      error: problem?.message || 'The server could not be asked.',
    }
  }
  settleRepo()
}

/**
 * What the field shows after a read: a repository the picked server does not
 * have is cleared rather than left in place, and the server's only repository is
 * picked for itself. A read that failed (`Orca is not running`) never clears a
 * stored answer: the person's choice survives a host that happens to be asleep.
 */
function settleRepo() {
  const read = serverRead.value
  if (read.reading || !read.running || !read.repos.length) return
  if (form.repo.trim() && !read.repos.some((row) => sameRepo(row.slug, form.repo.trim()))) form.repo = ''
  if (!form.repo.trim() && read.repos.length === 1) form.repo = read.repos[0].slug
}

const hostOptions = computed(() => {
  const rows = (sshHosts.value || []).map((host) => ({ id: host.alias, label: host.alias, meta: host.spec }))
  /* a stored alias no longer in ~/.ssh/config stays visible, so it can be seen */
  if (form.server.trim() && !rows.some((row) => row.id === form.server.trim())) {
    rows.push({ id: form.server.trim(), label: form.server.trim(), meta: 'not in ~/.ssh/config' })
  }
  return rows
})

const repoOnServer = computed(() =>
  serverRead.value.repos.some((row) => sameRepo(row.slug, form.repo.trim())),
)
const repoOptions = computed(() => {
  const rows = serverRead.value.repos.map((row) => ({ id: row.slug, label: row.slug, meta: row.path }))
  if (form.repo.trim() && !repoOnServer.value) {
    rows.unshift({ id: form.repo.trim(), label: form.repo.trim(), meta: 'not in Orca on this server' })
  }
  return rows
})
/* the signals that answered, then the ones that did not, folded into one line —
   five rows of dashes read as five failures when one ✓ is the whole answer */
const signalsHit = computed(() => (detection.value?.signals || []).filter((signal) => signal.ok))
const detecting = ref(false)

const form = reactive({
  kind: '',
  project: '',
  executor: 'none',
  entity: '',
  server: '',
  repo: '',
  reviewer: '',
  /* the person's checkout, and how a review worktree is made runnable (ENTITY-112) */
  checkout: '',
  copy: '.env*',
  setup: '',
  pick: [],
  existing: 'reuse',
  auto: false,
  through: false,
  cap: 10,
})

const entities = computed(() => entityChoices.value)

function seed() {
  const stored = props.automation?.dispatch || null
  form.kind = stored?.kind || ''
  form.project = stored?.tracker?.project || ''
  form.executor = stored?.executor?.type || 'none'
  form.entity = stored?.executor?.entity || ''
  form.server = stored?.executor?.server || ''
  form.repo = stored?.executor?.repo || ''
  form.reviewer = stored?.executor?.reviewer || ''
  form.checkout = stored?.executor?.checkout || ''
  form.copy = stored?.executor?.copy ?? '.env*'
  form.setup = stored?.executor?.setup || ''
  form.pick = [...(stored?.pick || [])]
  form.existing = stored?.existing || 'reuse'
  form.auto = stored?.auto?.enabled === true
  form.through = stored?.auto?.through === true
  form.cap = stored?.auto?.cap || 10
}

async function detect() {
  if (!props.automation) return
  detecting.value = true
  try {
    detection.value = await detectDispatch(props.automation.id, props.workspace)
    if (!form.repo && detection.value?.repo) form.repo = detection.value.repo
    pickOrcaRepo()
  } catch (problem) {
    detection.value = { signals: [], suggest: '', error: problem?.message || 'The signals could not be read.' }
  } finally {
    detecting.value = false
  }
}

/*
 * The GitHub login Entity's work runs as (ENTITY-112). Not this record's field: it
 * is the machine's one choice, shared with Connectors → GitHub CLI, and it applies
 * the moment it is picked — the review loop reads it on its next call. The
 * machine's own `gh` default never moves.
 */
const ghBusy = ref(false)
const ghFailure = ref('')
const ghMachine = computed(() => github.logins.find((entry) => entry.active)?.login || '')
const ghOptions = computed(() => [
  { id: '', label: ghMachine.value ? `This machine's login (@${ghMachine.value})` : "This machine's login" },
  ...github.logins
    .filter((entry) => entry.login && !entry.refused && !entry.active)
    .map((entry) => ({ id: entry.login, label: `@${entry.login}` })),
])
async function pickGithub(login) {
  if (ghBusy.value || login === github.entity) return
  ghBusy.value = true
  ghFailure.value = ''
  try {
    await useForEntity(login)
    if (form.server.trim()) check()
  } catch (problem) {
    ghFailure.value = problem?.message || 'That login could not be used.'
  } finally {
    ghBusy.value = false
  }
}

/* Can the server be reached from here — read on open and on Check, never on each keystroke */
const ready = ref(null)
const checking = ref(false)
async function check() {
  if (!props.automation || checking.value) return
  checking.value = true
  try {
    ready.value = await dispatchReadiness(
      props.automation.id,
      { server: form.server.trim(), repo: form.repo.trim(), checkout: form.checkout.trim() },
      props.workspace,
    )
  } catch (problem) {
    ready.value = { rows: [{ id: 'error', ok: false, label: 'Not checked', detail: problem?.message || 'The check could not run.' }] }
  } finally {
    checking.value = false
  }
}
/* a repository typed or changed picks its one Orca checkout, as opening the dialog does */
watch(
  () => form.repo,
  () => pickOrcaRepo(),
)
watch(
  () => [form.server, form.repo, form.checkout],
  () => {
    ready.value = null
  },
)

/* another server is another registry: its repositories are read again, and a
   repository the new host does not have is cleared by `settleRepo` */
watch(
  () => [form.executor, form.server],
  ([executor, server], [prevExecutor, prevServer] = []) => {
    if (!props.open || executor !== 'orca') return
    if (executor === prevExecutor && String(server || '') === String(prevServer || '')) return
    readServerRepos()
  },
)

watch(
  () => props.open,
  (open) => {
    if (!open) return
    failure.value = ''
    detection.value = null
    ready.value = null
    seed()
    detect()
    readLogins().catch(() => {})
    readHosts()
    readOrca()
    readProjects()
    if (form.executor === 'orca' && form.server) {
      readServerRepos()
      check()
    }
  },
  { immediate: true },
)

useDialogDismiss({
  active: () => props.open,
  close: () => {
    if (!busy.value) emit('close')
  },
  guard: () => busy.value,
})

/** A kind confirmed for the first time brings its default pick; orca leaves with Code. */
function setKind(kind) {
  if (form.kind !== kind && !form.pick.length) form.pick = defaultPick(kind)
  form.kind = kind
  if (kind !== 'code' && form.executor === 'orca') form.executor = 'none'
}

const togglePick = (priority) => {
  form.pick = form.pick.includes(priority) ? form.pick.filter((p) => p !== priority) : [...form.pick, priority]
}

const draft = computed(() => ({
  kind: form.kind,
  tracker: { project: form.project.trim().toUpperCase() },
  executor: {
      type: form.executor,
      entity: form.entity,
      server: form.server.trim(),
      repo: form.repo.trim(),
      reviewer: form.reviewer,
      checkout: form.checkout.trim(),
      copy: form.copy.trim(),
      setup: form.setup.trim(),
    },
  pick: PRIORITIES.filter((p) => form.pick.includes(p)),
  existing: form.existing,
  auto: { enabled: form.auto, cap: Number(form.cap) || 10, through: form.through },
}))
const gaps = computed(() => dispatchGaps(draft.value))
const autoBlocked = computed(() => gaps.value.length > 0)
const differs = computed(() => detection.value?.suggest && form.kind && detection.value.suggest !== form.kind)

watch(autoBlocked, (blocked) => {
  if (blocked) form.auto = false
})

async function save() {
  if (busy.value || !props.automation) return
  busy.value = true
  failure.value = ''
  try {
    const answer = await updateAutomation(
      props.automation.id,
      {
        dispatch: {
          ...draft.value,
          confirmedBy: form.kind ? hub.session?.name || '' : '',
          confirmedAt: form.kind ? new Date().toISOString() : '',
        },
      },
      props.workspace,
    )
    emit('saved', (answer?.automations || []).find((row) => row.id === props.automation.id) || null)
  } catch (problem) {
    failure.value = problem?.message || 'Dispatch was not saved.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="scrim scrim-dialog" data-open="1" @click="busy || emit('close')" />
    <div
      v-if="open"
      class="modal automation-dialog"
      data-open="1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dispatch-settings-t"
      tabindex="-1"
    >
      <header class="mo-head">
        <h2 id="dispatch-settings-t">Dispatch · {{ automation?.name }}</h2>
        <p>Set once. Every run's report is then one click — or none — from YouTrack.</p>
        <button class="x mo-x" type="button" aria-label="Close" :disabled="busy" @click="emit('close')">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </header>

      <div class="mo-body">
        <div v-if="failure" class="errbar" role="status">
          <div>
            <b>Dispatch was not saved</b>
            <p>{{ failure }}</p>
          </div>
        </div>

        <div class="fld">
          <label>Is this code work?</label>
          <!-- The facts first, then the person's answer: a bare label would be a guess. -->
          <ul class="confirm-list">
            <li v-if="detecting"><b>Reading the signals…</b><span>git, Orca, the last report</span></li>
            <li v-else-if="detection?.error"><b>The signals could not be read</b><span>{{ detection.error }}</span></li>
            <template v-else-if="detection">
              <li v-for="signal in signalsHit" :key="`${signal.n}-${signal.label}`">
                <b>✓ {{ signal.label }}</b>
                <span :title="signal.detail">{{ signal.detail }}</span>
              </li>
              <li v-if="!signalsHit.length"><b>– No signal points to a repository</b><span>nothing below named one</span></li>
            </template>
          </ul>
          <span v-if="detection?.suggest" class="hint">
            The signals suggest <b>{{ detection.suggest === 'code' ? 'Code' : 'General' }}</b>{{
              detection.repo ? ` — github.com/${detection.repo}` : ' — no GitHub repository found, so server agents are not offered'
            }}.<template v-if="differs"> Your stored answer differs; it stays until you change it.</template>
          </span>
          <div class="radios" role="radiogroup" aria-label="Kind of work">
            <button class="radio" type="button" role="radio" :aria-checked="form.kind === 'code' ? 'true' : 'false'" @click="setKind('code')">
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Code</b>
                <span>Items are pull requests' worth of work in one repository. Server agents can take them.</span>
              </span>
            </button>
            <button class="radio" type="button" role="radio" :aria-checked="form.kind === 'general' ? 'true' : 'false'" @click="setKind('general')">
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>General</b>
                <span>Content, ops, research — an entity or a person picks each item up.</span>
              </span>
            </button>
          </div>
        </div>

        <div class="fld">
          <label>Issues go to project</label>
          <PickMenu
            v-model="form.project"
            class="field-select"
            head="Issues go to project"
            :options="projectOptions"
            :disabled="projects.reading"
            data-project-pick
          />
          <span v-if="projects.reading" class="hint">Reading projects from YouTrack…</span>
          <span v-else-if="projects.error" class="hint" role="alert">
            YouTrack could not be read: {{ projects.error }}
            <button class="btn btn-sm btn-ghost" type="button" @click="readProjects">Ask again</button>
          </span>
          <span v-else class="hint">
            One YouTrack issue per item, in this project. A parent issue is created only when at least one new issue is
            created, and every new or reused sub-issue may be related to it — there is nothing else to pick.
          </span>
        </div>

        <div class="fld">
          <label>Existing issues</label>
          <div class="radios" role="radiogroup" aria-label="Existing issues rule">
            <button class="radio" type="button" role="radio" :aria-checked="form.existing === 'reuse' ? 'true' : 'false'" @click="form.existing = 'reuse'">
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Reuse open matches</b>
                <span>Search {{ form.project || 'the project' }} for an unresolved issue with the same repository, location and title. One match is reused; several matches ask for a choice.</span>
              </span>
            </button>
            <button class="radio" type="button" role="radio" :aria-checked="form.existing === 'ask' ? 'true' : 'false'" @click="form.existing = 'ask'">
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Ask before reusing</b>
                <span>Show any open match in Dispatch and make a person pick the existing issue or choose Create new.</span>
              </span>
            </button>
            <button class="radio" type="button" role="radio" :aria-checked="form.existing === 'create' ? 'true' : 'false'" @click="form.existing = 'create'">
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Always create new</b>
                <span>Skip the search and file every picked item as a new issue. A report item with an explicit issueKey still reuses that issue.</span>
              </span>
            </button>
          </div>
          <span class="hint">Resolved issues are never reused automatically. An explicit <span class="mono">issueKey</span> on a report item forces reuse after validating the key belongs to the project and is readable.</span>
        </div>

        <div class="fld">
          <label>After YouTrack</label>
          <div class="radios" role="radiogroup" aria-label="Executor">
            <button class="radio" type="button" role="radio" :aria-checked="form.executor === 'none' ? 'true' : 'false'" @click="form.executor = 'none'">
              <span class="dot" aria-hidden="true"></span>
              <span class="tx"><b>Nobody</b><span>The issues wait for a person.</span></span>
            </button>
            <button class="radio" type="button" role="radio" :aria-checked="form.executor === 'entity' ? 'true' : 'false'" @click="form.executor = 'entity'">
              <span class="dot" aria-hidden="true"></span>
              <span class="tx"><b>An entity</b><span>One run per item on the entity below, one at a time.</span></span>
            </button>
            <button
              v-if="form.kind === 'code'"
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.executor === 'orca' ? 'true' : 'false'"
              @click="form.executor = 'orca'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx">
                <b>Server agents · Entity review</b>
                <span>orca-board on the server clusters, implements and revises; the reviewer below reviews each pull request here until it is merge-ready.</span>
              </span>
            </button>
          </div>
        </div>

        <div v-if="form.executor === 'entity'" class="fld">
          <label>Entity</label>
          <PickMenu v-model="form.entity" class="field-select" head="Entity" icons="entity" :options="entities" />
        </div>
        <template v-if="form.executor === 'orca'">
          <div class="fld">
            <label>Server</label>
            <PickMenu
              v-model="form.server"
              class="field-select"
              head="Server"
              icons="machine"
              :options="hostOptions"
              :disabled="sshHosts !== null && !hostOptions.length"
              data-server-pick
            />
            <span v-if="sshHosts && !hostOptions.length" class="hint" role="alert">
              No ssh host in {{ fleet.displayPath || '~/.ssh/config' }} — add a Host block there, as the Machines page reads the same file.
            </span>
            <span v-else class="hint">
              An ssh host from {{ fleet.displayPath || '~/.ssh/config' }}, as on the Machines page. Entity opens its own tunnel to the board there for each call.
            </span>
          </div>
          <div class="fld">
            <label>GitHub repository</label>
            <PickMenu
              v-model="form.repo"
              class="field-select"
              head="GitHub repository"
              :options="repoOptions"
              :disabled="!form.server.trim() || serverRead.reading"
              data-repo-pick
            />
            <span v-if="!form.server.trim()" class="hint">
              Pick a server first — the list is the repositories Orca has on that host, read with orca repo list.
            </span>
            <span v-else-if="serverRead.reading" class="hint">Reading orca repo list on {{ form.server.trim() }}…</span>
            <span v-else-if="serverRead.error" class="hint" role="alert">
              {{ form.server.trim() }} could not be asked: {{ serverRead.error }}
              <button class="btn btn-sm btn-ghost" type="button" @click="readServerRepos({ ask: true })">Ask again</button>
            </span>
            <span v-else-if="!serverRead.running" class="hint" role="alert">
              Orca on {{ form.server.trim() }} is not running — start it there, then
              <button class="btn btn-sm btn-ghost" type="button" @click="readServerRepos({ ask: true })">Ask again</button>.
              {{ serverRead.detail }}
            </span>
            <span v-else-if="!serverRead.repos.length" class="hint" role="alert">
              Orca on {{ form.server.trim() }} has no GitHub repository — add one there, then
              <button class="btn btn-sm btn-ghost" type="button" @click="readServerRepos({ ask: true })">Ask again</button>.
            </span>
            <span v-else class="hint">
              A repository registered in Orca on {{ form.server.trim() }}; its origin is the owner/name GitHub is asked for.
              <template v-if="serverRead.skipped">
                {{ serverRead.skipped }} more there {{ serverRead.skipped === 1 ? 'has' : 'have' }} no GitHub origin and
                {{ serverRead.skipped === 1 ? 'is' : 'are' }} not offered.
              </template>
              <button class="btn btn-sm btn-ghost" type="button" @click="readServerRepos({ ask: true })">Ask again</button>
            </span>
          </div>
          <div class="fld">
            <label>Local repository <span v-if="orca && !orca.running" class="tag" data-st="paused">Orca not running</span></label>
            <PickMenu
              v-model="form.checkout"
              class="field-select"
              head="Local repository"
              :options="orcaOptions"
              :disabled="orcaReading"
              data-local-repo
            />
            <span v-if="orca && !orca.running" class="hint" role="alert" data-orca-down>
              Orca is not running — start the Orca app, then
              <button class="btn btn-sm btn-ghost" type="button" :disabled="orcaReading" @click="readOrca">{{ orcaReading ? 'Asking…' : 'Ask again' }}</button>.
              The review loop waits for it.
            </span>
            <span v-else-if="orca && form.repo.trim() && !orcaMatches.length" class="hint">
              No checkout in Orca has {{ form.repo.trim() }} as its origin — the list is every repository Orca has, so pick the one
              you mean, or add your checkout in Orca and
              <button class="btn btn-sm btn-ghost" type="button" :disabled="orcaReading" @click="readOrca">{{ orcaReading ? 'Asking…' : 'Ask again' }}</button>.
            </span>
            <span class="hint">
              Every git repository registered in Orca on this machine, with the GitHub name its origin answers to beside it. Each pull
              request is reviewed in an Orca worktree of the one picked (#N key in the app), with the files below copied in, so you can
              open it and test by hand; Orca removes it an hour after the pull request is merged or closed. Your branch and uncommitted
              work are never touched.
            </span>
          </div>
          <div class="fld">
            <label for="dispatch-copy">Copy into each review</label>
            <input id="dispatch-copy" v-model="form.copy" class="acct-input" type="text" autocomplete="off" maxlength="400" placeholder=".env*, app/.env" />
            <span class="hint">Untracked files from the local repository, comma-separated; * only in the file name. A tracked file is never overwritten.</span>
          </div>
          <div class="fld">
            <label for="dispatch-setup">Setup command</label>
            <input id="dispatch-setup" v-model="form.setup" class="acct-input" type="text" autocomplete="off" maxlength="400" placeholder="npm ci" />
            <span class="hint">Run in the worktree before each review round, as on your machine; the output goes to .entity-review/setup.log. A failure is reported, not hidden.</span>
          </div>
          <div class="fld">
            <label>GitHub account</label>
            <PickMenu
              :model-value="github.entity"
              class="field-select"
              head="GitHub account"
              :options="ghOptions"
              :disabled="ghBusy"
              data-github-account
              @update:model-value="pickGithub"
            />
            <span class="hint">
              The gh login Entity's review and runs use, on this machine — for every automation, saved as soon as it is picked.
              {{ ghMachine ? `gh in your terminal stays @${ghMachine}.` : '' }}
              Logins come from gh auth status; add one with gh auth login in a terminal.
            </span>
            <span v-if="ghFailure" class="hint" role="alert">{{ ghFailure }}</span>
          </div>
          <div class="fld">
            <label>Reviewer</label>
            <PickMenu v-model="form.reviewer" class="field-select" head="Reviewer" icons="entity" :options="entities" />
            <span class="hint">Any entity. Each review round is one of its runs; the verdict is Entity's, from the result the run writes.</span>
          </div>
          <div class="fld">
            <label>Ready</label>
            <ul class="confirm-list" data-readiness="1">
              <li v-if="checking"><b>Checking…</b><span>opening a tunnel to {{ form.server || 'the server' }}, asking GitHub</span></li>
              <li v-else-if="!ready"><b>Not checked yet</b><span>Check opens a tunnel, asks the board and GitHub, and closes it</span></li>
              <li v-for="row in ready?.rows || []" v-else :key="row.id">
                <b>{{ row.ok ? '✓' : '–' }} {{ row.label }}</b>
                <span :title="row.detail">{{ row.detail }}</span>
              </li>
            </ul>
            <span class="hint">
              <button class="btn btn-sm" type="button" :disabled="checking || !form.server.trim()" @click="check">{{ checking ? 'Checking…' : 'Check' }}</button>
            </span>
          </div>
        </template>

        <div class="fld">
          <label>Default pick</label>
          <div class="kinds" role="group" aria-label="Default pick">
            <button
              v-for="priority in PRIORITIES"
              :key="priority"
              class="kind"
              type="button"
              :aria-pressed="form.pick.includes(priority) ? 'true' : 'false'"
              @click="togglePick(priority)"
            >
              {{ PRIORITY_WORDS[priority] }}
            </button>
          </div>
          <span class="hint">The items ticked when the Dispatch dialog opens — and the ones auto dispatch files.</span>
        </div>

        <label class="del-check" for="dispatch-auto">
          <input id="dispatch-auto" v-model="form.auto" type="checkbox" :disabled="busy || autoBlocked" />
          <span>
            <b>Dispatch automatically after each run</b>
            <span v-if="autoBlocked">Needs every fact a click would ask first — {{ gaps.join(', ') }}.</span>
            <span v-else>
              The default pick is filed without a click. More than
              <input v-model.number="form.cap" class="win-sel" type="number" min="1" max="50" aria-label="Auto limit" :disabled="!form.auto" />
              new items in one run waits for a person; an unreadable block never dispatches; open matches, already filed
              items and existing issues from elsewhere are reused instead of duplicated and do not count toward the limit.
            </span>
          </span>
        </label>
        <label v-if="form.executor !== 'none'" class="del-check" for="dispatch-through">
          <input id="dispatch-through" v-model="form.through" type="checkbox" :disabled="busy || !form.auto" />
          <span>
            <b>Go through to the executor</b>
            <span>Off: auto dispatch stops at YouTrack and the executor waits for a click. On: {{ form.executor === 'orca' ? 'agents spawn on the server' : 'the entity runs the items' }} without one.</span>
          </span>
        </label>
      </div>

      <footer class="mo-foot">
        <span class="why">{{ gaps.length ? `Missing: ${gaps.join(', ')}` : 'Save writes these settings to the automation.' }}</span>
        <button class="btn" type="button" :disabled="busy" @click="emit('close')">Cancel</button>
        <button class="btn btn-primary" type="button" :disabled="busy" @click="save">{{ busy ? 'Saving…' : 'Save' }}</button>
      </footer>
    </div>
  </Teleport>
</template>
