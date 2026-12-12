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
import { detectDispatch, dispatchReadiness, entityChoices, orcaRepos, updateAutomation } from '@/stores/automations'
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
const orcaMatches = computed(() => (orca.value?.repos || []).filter((row) => sameRepo(row.slug, form.repo.trim())))
const orcaOptions = computed(() => [
  { id: '', label: 'None — Entity clones it, no Orca' },
  ...orcaMatches.value.map((row) => ({ id: row.path, label: row.name, meta: row.path })),
  /* a stored path Orca no longer lists stays visible, so it can be seen and changed */
  ...(form.checkout && !orcaMatches.value.some((row) => row.path === form.checkout) ? [{ id: form.checkout, label: form.checkout, meta: 'not in Orca' }] : []),
])
/** The one Orca repository of this GitHub repository, picked when nothing is yet. */
function pickOrcaRepo() {
  if (!form.checkout && form.executor === 'orca' && orcaMatches.value.length === 1) form.checkout = orcaMatches.value[0].path
}
/* the signals that answered, then the ones that did not, folded into one line —
   five rows of dashes read as five failures when one ✓ is the whole answer */
const signalsHit = computed(() => (detection.value?.signals || []).filter((signal) => signal.ok))
const signalsMissed = computed(() => (detection.value?.signals || []).filter((signal) => !signal.ok))
const detecting = ref(false)

const form = reactive({
  kind: '',
  project: '',
  parentProject: '',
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
  auto: false,
  through: false,
  cap: 10,
})

const entities = computed(() => entityChoices.value)

function seed() {
  const stored = props.automation?.dispatch || null
  form.kind = stored?.kind || ''
  form.project = stored?.tracker?.project || ''
  form.parentProject = stored?.tracker?.parentProject || ''
  form.executor = stored?.executor?.type || 'none'
  form.entity = stored?.executor?.entity || ''
  form.server = stored?.executor?.server || ''
  form.repo = stored?.executor?.repo || ''
  form.reviewer = stored?.executor?.reviewer || ''
  form.checkout = stored?.executor?.checkout || ''
  form.copy = stored?.executor?.copy ?? '.env*'
  form.setup = stored?.executor?.setup || ''
  form.pick = [...(stored?.pick || [])]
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
    readOrca()
    if (form.executor === 'orca' && form.server) check()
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
  tracker: { project: form.project.trim().toUpperCase(), parentProject: form.parentProject.trim().toUpperCase() },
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
              <li v-if="signalsMissed.length" data-signals-missed>
                <b>{{ signalsHit.length ? 'Not needed' : 'Looked at' }}</b>
                <span :title="signalsMissed.map((signal) => `${signal.label}: ${signal.detail}`).join('\n')">
                  {{ signalsMissed.map((signal) => `${signal.label} — ${signal.detail}`).join(' · ') }}
                </span>
              </li>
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
          <label for="dispatch-project">Issues go to project</label>
          <input id="dispatch-project" v-model="form.project" class="acct-input" type="text" autocomplete="off" maxlength="20" placeholder="ACME" />
          <span class="hint">One YouTrack issue per item, in this project's key.</span>
        </div>
        <div class="fld">
          <label for="dispatch-parent">Parent goes to project</label>
          <input id="dispatch-parent" v-model="form.parentProject" class="acct-input" type="text" autocomplete="off" maxlength="20" placeholder="DEMO" />
          <span class="hint">A new parent per report; every item relates to it. The tracker is this workspace's YouTrack connector.</span>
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
            <label for="dispatch-server">Server</label>
            <input id="dispatch-server" v-model="form.server" class="acct-input" type="text" autocomplete="off" maxlength="80" placeholder="build-1" />
            <span class="hint">An ssh host from ~/.ssh/config, as on the Machines page. Entity opens its own tunnel to the board there for each call.</span>
          </div>
          <div class="fld">
            <label for="dispatch-repo">GitHub repository</label>
            <input id="dispatch-repo" v-model="form.repo" class="acct-input" type="text" autocomplete="off" placeholder="owner/name" />
          </div>
          <div class="fld">
            <label>Local repository</label>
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
            <span v-else-if="orca && !orcaMatches.length" class="hint" role="alert">
              No repository in Orca has {{ form.repo.trim() || 'this repository' }} as its origin. Add your checkout in Orca, then
              <button class="btn btn-sm btn-ghost" type="button" :disabled="orcaReading" @click="readOrca">{{ orcaReading ? 'Asking…' : 'Ask again' }}</button>.
            </span>
            <span class="hint">
              A repository registered in Orca. Each pull request is reviewed in an Orca worktree of it (#N key in the app), with the files
              below copied in, so you can open it and test by hand; Orca removes it an hour after the pull request is merged or closed.
              Your branch and uncommitted work are never touched.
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
              new items in one run waits for a person; an unreadable block never dispatches; an item already filed and
              unresolved is linked, not filed again.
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
