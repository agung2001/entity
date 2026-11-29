<script setup>
/**
 * Step 2 — the groundwork and the agent.
 *
 * One component, one probe result, six states:
 *
 *   no Node.js                  → S1  the agent section is locked, primary
 *                                      `Install Node.js`
 *   Node.js, no agent on PATH   → S3  one recommendation + the rest behind it
 *   an agent on PATH, no model  → S4  `Setup` opens the maker's guide
 *   an agent ready              → S5  the radiogroup, `Next: say hello →`
 *
 * and, while an install runs, two more:
 *
 *   installing                  → S2  the row grows into the task: progress,
 *                                      log, Cancel, elapsed. No primary.
 *   exited non-zero             → S6  two causes, each with its own fix.
 *
 * The probe order is the ticket's: a person who arrives already set up never
 * sees S1, S2, S3 or S4. Everything shown comes from `harness.probe` (backed by
 * `META` in electron/harness-store.cjs) — no second list, no synonym for a
 * label, no invented size. Install progress arrives on the run-event stream as
 * `harness.install` frames, and a view that mounts mid-install catches up from
 * the `install` block the same probe answers with.
 *
 * The footer primary belongs to WelcomeView; this component only ever *says*
 * what it should be, and runs the action when WelcomeView presses it.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import HarnessIcon from '@/components/HarnessIcon.vue'
import { call, onRunEvent } from '@/composables/localBridge'
import { copyText } from '@/lib/clipboard'

const emit = defineEmits(['foot', 'pick', 'skip'])

/** What each requirement is *for*, in the screen's own words. The facts beside
    this copy (size, disk, account) come from the probe, not from here. */
const REQUIREMENT_COPY = {
  node: 'The engine three of these agents are written in. Free, 78 MB, one-time — you will not see this step again.',
  git: 'Lets an agent read the history of a project. Skip it; everything in entity works without it.',
}

/** The word for how a requirement arrives, so the OS strip changes something
    visible without inventing a command in the renderer. */
const ROUTE = {
  pkg: '.pkg from nodejs.org',
  deb: '.deb from NodeSource',
  rpm: 'the distro’s own repo',
  winget: 'winget',
  brew: 'Homebrew',
  npm: 'npm',
  manual: 'the maker’s page',
}

const OSES = [
  { id: 'darwin', label: 'macOS' },
  { id: 'win32', label: 'Windows' },
  { id: 'linux', label: 'Linux' },
]

const machine = ref(null)
const loading = ref(true)
const failure = ref('')
const os = ref('')
const explOpen = ref(true)
const shown = ref(false)
const adding = ref(false)
const chosen = ref('')
const job = ref(null)
const showLog = ref(false)
const note = ref('')

const rows = computed(() => machine.value?.harnesses || [])
const requirements = computed(() => machine.value?.requirements || [])
const node = computed(() => requirements.value.find((row) => row.id === 'node') || null)
const nodeReady = computed(() => Boolean(node.value?.installed))
const installed = computed(() => rows.value.filter((row) => row.installed))
const ready = computed(() => rows.value.filter((row) => row.ready))

/** The store's recommendation is advice, not ordering: `recommended: true` on
    one entry decides it, never the first row returned. */
const suggestion = computed(() => rows.value.find((row) => row.recommended) || rows.value[0] || null)
/** The rest of the list, split where the store's own order splits it: the four
    the card offers by name, then the three behind the dashed disclosure. A
    ninth entry lands in the disclosure rather than in a second screen. */
const rest = computed(() => rows.value.filter((row) => row.id !== suggestion.value?.id))
const offered = computed(() => rest.value.slice(0, 4))
const hidden = computed(() => rest.value.slice(4))
/** S4's card: the agent that is present and still needs a sign-in. */
const pick = computed(
  () => installed.value.find((row) => row.id === suggestion.value?.id) || installed.value[0] || null,
)
const others = computed(() => installed.value.filter((row) => row.id !== pick.value?.id))
const chosenLabel = computed(() => rows.value.find((row) => row.id === chosen.value)?.label || '')
/** The pane lives in the section its target belongs to: the groundwork owns
    `node`/`git`, the agent section owns every harness id. */
const requirementJob = computed(
  () => Boolean(job.value) && ['node', 'git'].includes(job.value?.target || ''),
)
const harnessJob = computed(() => Boolean(job.value) && !requirementJob.value)

const state = computed(() => {
  if (loading.value) return 'loading'
  if (failure.value) return 'failed'
  const m = machine.value
  if (!m) return 'loading'
  if (job.value?.phase === 'failed') return 'S6'
  if (job.value) return 'S2'
  if (m.counts.ready > 0) return 'S5'
  if (m.counts.installed > 0) return 'S4'
  return nodeReady.value ? 'S3' : 'S1'
})

const heading = computed(() => {
  if (state.value === 'S4') return 'One last thing: sign in'
  if (state.value === 'S5') {
    return ready.value.length === 1 ? 'One agent is ready 🤖' : `${ready.value.length} agents are ready 🤖`
  }
  return 'Give entity something to think with 🤖'
})

const sub = computed(() => {
  if (state.value === 'S4') {
    return `${pick.value?.label || 'The agent'} is installed. It needs to know who you are before it will answer — one page in your browser, then come back. entity never sees the sign-in.`
  }
  if (state.value === 'S5') {
    /* Counted, not assumed: the mockup drew two, and a machine with three ready
       agents must not read "Both" above a row it calls "the other". */
    const count = ready.value.length
    if (count <= 1) {
      return 'Already on this computer and signed in. It answers your first question, and you can add another one later.'
    }
    return count === 2
      ? 'Both are already on this computer and signed in. Pick the one that answers your first question — the other stays available in every thread.'
      : `${count} agents are already on this computer and signed in. Pick the one that answers your first question — the rest stay available in every thread.`
  }
  if (state.value === 'S3') {
    return 'Node.js is in. Now pick who answers your questions — you can add another one later, and switching costs nothing.'
  }
  return 'entity has no brain of its own. It borrows an agent that runs on this computer — one free download, about two minutes, and we do the installing for you.'
})

/** The groundwork's pill: dot + word, never a bare colour. */
const groundPill = computed(() => {
  if (job.value?.target === 'node' && job.value?.phase !== 'failed') {
    return { s: 'busy', text: 'installing' }
  }
  if (!nodeReady.value) return { s: 'warn', text: '1 to install' }
  const short = String(node.value?.version || '').split('.').slice(0, 2).join('.')
  return { s: 'ok', text: short ? `Node.js ${short} ready` : 'Node.js ready' }
})

const agentPill = computed(() => {
  if (!nodeReady.value) return { s: '', text: 'opens after step 1' }
  if (state.value === 'S2') return { s: 'busy', text: 'installing' }
  if (ready.value.length) return { s: 'ok', text: `${ready.value.length} ready` }
  if (installed.value.length) return { s: 'warn', text: 'setup needed' }
  return { s: 'warn', text: 'pick one' }
})

/** The footer primary's label and state. `label: ''` means absent, not greyed. */
const foot = computed(() => {
  const current = state.value
  if (current === 'loading') return { label: 'Reading this computer…', enabled: false, busy: true }
  if (current === 'failed') return { label: 'Try again', enabled: true, busy: false }
  if (current === 'S2') return { label: '', enabled: false, busy: true }
  if (current === 'S6') {
    return {
      label: job.value?.cause === 'network' ? 'Try again' : installLabel(job.value?.target),
      enabled: true,
      busy: false,
    }
  }
  if (current === 'S1') return { label: 'Install Node.js', enabled: true, busy: false }
  if (current === 'S3') {
    const row = suggestion.value
    if (!row) return { label: '', enabled: false, busy: false }
    return {
      label: row.installable ? `Install ${row.label}` : `Set up ${row.label}`,
      enabled: true,
      busy: false,
    }
  }
  return { label: 'Next: say hello →', enabled: Boolean(chosen.value), busy: false }
})

watch(foot, (value) => emit('foot', value), { immediate: true, deep: true })
watch(chosenLabel, (label) => {
  if (chosen.value) emit('pick', { id: chosen.value, label })
})

/** `free download · 24 MB · sign-in after` — only for the facts we have. */
function metaLine(row) {
  return ['free download', row.size, row.account].filter(Boolean).join(' · ')
}

function shortVersion(row) {
  return String(row?.version || '')
}

/** The version alone, for a pill: `2.39.3 (Apple Git-146)` is a sentence, and a
 *  status pill holds a word. */
function stamp(row) {
  return shortVersion(row).split(/\s+/)[0] || 'installed'
}

/** What a click installs, in words — the failure screen's retry says it again. */
function installLabel(target) {
  if (target === 'node') return 'Install Node.js'
  if (target === 'git') return 'Install Git'
  const row = rows.value.find((entry) => entry.id === target)
  return row ? `Install ${row.label}` : 'Try again'
}

function labelOf(target) {
  if (target === 'node') return 'Node.js'
  if (target === 'git') return 'Git'
  return rows.value.find((entry) => entry.id === target)?.label || 'This agent'
}

/** The four lines the pane shows, oldest first. */
const logLines = computed(() => (job.value?.lines || []).slice(-4))

/** A real percentage only when a tool printed one; else the bar is a bar and
 *  the text says so, because a made-up 62% is a lie a person can watch. */
const percent = computed(() => job.value?.percent ?? null)

/** Every second the pane is open, so the hint is not frozen at 0. */
const elapsed = ref(0)
let ticker = null
function startClock() {
  stopClock()
  elapsed.value = 0
  ticker = setInterval(() => {
    elapsed.value += 1
  }, 1000)
}
function stopClock() {
  if (ticker) clearInterval(ticker)
  ticker = null
}

const timeHint = computed(() => {
  if (!job.value) return ''
  const done = Math.round((percent.value || 0) / 100 * elapsed.value)
  if (percent.value !== null && percent.value > 4 && elapsed.value >= 2) {
    const left = Math.max(1, Math.round(done / (percent.value / 100) - elapsed.value))
    return `about ${left} second${left === 1 ? '' : 's'} left`
  }
  return `${elapsed.value} second${elapsed.value === 1 ? '' : 's'} in`
})

/** The fallback line for the failure screen: a command this machine can run if
 *  the download never worked. Out of the store's own install route. */
const fallback = computed(() => {
  const target = job.value?.target || ''
  if (!target) return ''
  const req = requirements.value.find((row) => row.id === target)
  if (req) return req.install?.fallback || req.install?.command || req.install?.url || ''
  const row = rows.value.find((entry) => entry.id === target)
  if (!row) return ''
  return row.pkg ? `npm i -g ${row.pkg}` : row.docs
})

/** A failure names two causes, each with its own fix. The second one is the one
 *  this install actually hit when it knew, and the download one otherwise. */
const folderCause = computed(() => job.value?.cause === 'permission')

function routeOf(req) {
  return ROUTE[req?.install?.kind] || 'installer'
}

async function load() {
  loading.value = true
  failure.value = ''
  try {
    machine.value = await call('harness.probe', os.value ? { platform: os.value } : {})
    if (!os.value) os.value = machine.value.detected
    /* A re-probe keeps the choice while that agent is still there. */
    const usable = machine.value.harnesses.filter((row) => row.ready)
    if (!usable.some((row) => row.id === chosen.value)) {
      const next = usable.find((row) => row.recommended) || usable[0] || null
      chosen.value = next?.id || ''
    }
    if (chosen.value) emit('pick', { id: chosen.value, label: chosenLabel.value })
    /* An install that started before this view mounted: pick it up here rather
       than reporting a machine with nothing happening on it. */
    const live = machine.value.install
    if (live?.running && job.value?.id !== live.id) {
      job.value = {
        id: live.id,
        target: live.target,
        phase: 'installing',
        percent: live.percent,
        lines: [...(live.lines || [])],
      }
      startClock()
    } else if (!live?.running && job.value && job.value.phase !== 'failed') {
      job.value = null
      stopClock()
    }
    /* "I installed it — check again" after a failure: if the thing is here now,
       the failure block has nothing left to say. */
    if (job.value?.phase === 'failed') {
      const target = job.value.target
      const fixed =
        target === 'node' || target === 'git'
          ? Boolean(machine.value.requirements.find((req) => req.id === target)?.installed)
          : Boolean(machine.value.harnesses.find((row) => row.id === target)?.installed)
      if (fixed) job.value = null
    }
  } catch (error) {
    failure.value = error?.message || 'This computer could not be read.'
    machine.value = null
  } finally {
    loading.value = false
  }
}

/** S4's re-probe. Finding nothing twice is not a failure, it is a
 *  sign-in that has not happened yet — say it once, beside the guide. */
async function checkAgain() {
  const before = state.value
  await load()
  if (before === 'S4' && state.value === 'S4') {
    note.value = 'still not signed in — the guide opens in your browser'
  }
}

/** The OS strip is a convenience: it changes which download the rows describe,
    and the hint beside it always says which one was actually detected. */
async function pickOs(id) {
  if (os.value === id) return
  os.value = id
  await load()
}

function setup(row) {
  if (!row?.docs) return
  window.open(row.docs, '_blank', 'noopener')
}

async function install(target) {
  /* a failed job is a finished one: the failure block's retry starts a new run */
  if (!target || (job.value && job.value.phase !== 'failed')) return
  note.value = ''
  try {
    const started = await call('harness.install', { target })
    if (started?.refused) {
      /* a refusal that carries a command hands it over: the person can copy it */
      note.value = [started.message, started.command].filter(Boolean).join(' ')
      return
    }
    showLog.value = false
    job.value = { id: started.id, target, phase: 'preparing', percent: null, lines: [] }
    startClock()
  } catch (error) {
    note.value = error?.message || 'The install could not be started.'
  }
}

let stopEvents = () => {}

function onFrame(frame) {
  if (frame?.kind !== 'harness.install') return
  const current = job.value
  if (!current || frame.id !== current.id) return
  current.phase = frame.phase
  current.percent = frame.percent
  if (frame.line) current.lines = [...current.lines, frame.line].slice(-200)
  if (frame.message) current.message = frame.message
  if (frame.cause) current.cause = frame.cause
  if (frame.phase === 'done' || frame.phase === 'cancelled' || frame.phase === 'failed') {
    finish(frame)
  }
}

/** One place where a run ends. A failure keeps the job, because the failure
 *  block is built from it; everything else clears it and says one line. */
async function finish(frame) {
  stopClock()
  const current = job.value
  if (!current) return
  if (frame.phase === 'failed') {
    /* S6: the row becomes the two causes, and the footer offers the retry */
    current.phase = 'failed'
    current.cause = frame.cause || 'unknown'
    current.file = frame.file || ''
    note.value = ''
    return
  }
  job.value = null
  note.value = frame.message || (frame.phase === 'cancelled' ? 'cancelled — nothing was changed' : '')
  await load()
}

/** Cancel is the only control the pane offers, and it means it. */
async function cancel() {
  if (!job.value?.id) return
  try {
    await call('harness.install.cancel', { id: job.value.id })
  } catch (error) {
    note.value = error?.message || 'The install could not be cancelled.'
  }
}

function openInstaller() {
  return call('harness.install.open').catch((error) => {
    note.value = error?.message || 'The installer could not be opened.'
  })
}

async function copyLine(text) {
  if (!text) return
  const route = await copyText(text)
  note.value = route ? 'copied' : 'select the line and copy it'
}

/** The footer's primary calls this. `'next'` means "WelcomeView may move on". */
async function action() {
  note.value = ''
  const current = state.value
  if (current === 'failed') return load()
  if (current === 'S1') return install('node')
  if (current === 'S6') return install(job.value?.target)
  if (current === 'S3') {
    const row = suggestion.value
    if (!row) return undefined
    if (!row.installable) return setup(row)
    return install(row.id)
  }
  return 'next'
}

function skip() {
  emit('skip')
}

defineExpose({ action })

onMounted(async () => {
  stopEvents = onRunEvent(onFrame)
  await load()
})

onBeforeUnmount(() => {
  stopEvents()
  stopClock()
})
</script>

<template>
  <div class="hstep">
    <h1>{{ heading }}</h1>
    <p class="sub">{{ sub }}</p>

    <div class="os">
      <span class="os-t">This computer</span>
      <div class="os-seg" role="tablist" aria-label="Operating system">
        <button
          v-for="option in OSES"
          :key="option.id"
          role="tab"
          type="button"
          :aria-selected="os === option.id ? 'true' : 'false'"
          @click="pickOs(option.id)"
        >
          {{ option.label }}
        </button>
      </div>
      <span class="os-hint">detected — change it if this is wrong</span>
    </div>

    <div class="expl">
      <p class="expl-h">
        What you are about to install
        <button
          class="linkish"
          type="button"
          :aria-expanded="explOpen ? 'true' : 'false'"
          @click="explOpen = !explOpen"
        >
          {{ explOpen ? 'Hide' : 'Show' }}
        </button>
      </p>
      <template v-if="explOpen">
        <div class="expl-row">
          <span class="gi" aria-hidden="true"></span>
          <span>
            <b>The agent</b>
            The AI that reads your files and writes things back. It is a normal program, made by
            another company. entity sends it your question and shows you the answer.
          </span>
        </div>
        <div class="expl-row">
          <span class="gi gi--round" aria-hidden="true"></span>
          <span>
            <b>The groundwork</b>
            Node.js, a free engine most agents are built on. You install it once and every agent on
            this page can then use it.
          </span>
        </div>
        <div class="expl-row">
          <span class="gi gi--round" aria-hidden="true"></span>
          <span>
            <b>The account</b>
            The agent needs its own login, kept by the agent's maker — never by entity. entity does
            not charge you and cannot see your key.
          </span>
        </div>
      </template>
    </div>

    <div class="sec" :data-done="nodeReady ? '1' : '0'">
      <div class="sec-h">
        <span class="sec-n">1</span>
        <h2>The groundwork</h2>
        <span class="pill" :data-s="groundPill.s"><i aria-hidden="true"></i>{{ groundPill.text }}</span>
      </div>

      <template v-if="!nodeReady">
        <template v-if="requirementJob">
          <div v-if="state === 'S2'" class="task" role="status" aria-live="polite">
            <div class="task-h">
              <span class="spinner" aria-hidden="true"></span>
              {{ job.phase === 'preparing' ? 'Preparing' : `Installing ${labelOf(job.target)}` }}
              <span class="pct">{{ percent === null ? 'working' : `${percent}%` }}</span>
            </div>
            <div
              class="bar-track"
              role="progressbar"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-valuenow="percent === null ? undefined : percent"
              :aria-label="`${labelOf(job.target)} install`"
            >
              <div
                class="bar-fill"
                :class="{ 'bar-fill--wait': percent === null }"
                :style="percent === null ? undefined : { width: `${percent}%` }"
              ></div>
            </div>
            <div class="logpane">
              <div v-for="(line, index) in logLines" :key="`${index}-${line}`">{{ line }}</div>
            </div>
            <div class="task-foot">
              <span class="note">{{ timeHint }}</span>
              <span class="grow"></span>
              <button class="btn btn-sm btn-ghost" type="button" @click="cancel">Cancel</button>
            </div>
          </div>

          <div v-else class="fail">
            <p class="fail-h"><span aria-hidden="true">!</span> {{ labelOf(job.target) }} did not install</p>
            <p>Nothing was changed on this computer. Two things can stop this — pick the one you saw.</p>
            <div class="fail-why">
              <span class="x" aria-hidden="true">1</span>
              <span>
                <b>It asked for your password.</b> entity runs the installer as you, so it cannot
                type an administrator password. Open the installer yourself — it is already
                downloaded.
                <span v-if="job.file" class="copyline">
                  <code :title="job.file">{{ job.file }}</code>
                  <button type="button" @click="openInstaller">Open</button>
                </span>
                <span v-else>See the full log for what the installer said.</span>
              </span>
            </div>
            <div class="fail-why">
              <span class="x" aria-hidden="true">2</span>
              <span v-if="folderCause">
                <b>The folder is not writable.</b> entity keeps its own files in <code>~/.entity</code>,
                and this account cannot write there. Give it back its own folder, then try again.
                <span class="copyline">
                  <code>~/.entity</code>
                  <button type="button" @click="copyLine('~/.entity')">Copy</button>
                </span>
              </span>
              <span v-else>
                <b>The download was blocked.</b> A proxy, a firewall or no network. Run the same install
                from a terminal, or try again on another network.
                <span class="copyline">
                  <code :title="fallback">{{ fallback }}</code>
                  <button type="button" @click="copyLine(fallback)">Copy</button>
                </span>
              </span>
            </div>
            <div class="task-foot">
              <button class="btn btn-sm" type="button" @click="checkAgain">I installed it — check again</button>
              <span class="grow"></span>
              <button class="btn btn-sm btn-ghost" type="button" @click="showLog = !showLog">
                {{ showLog ? 'Hide the full log' : 'See the full log' }}
              </button>
            </div>
            <div v-if="showLog" class="logpane logpane--full">
              <div v-for="(line, index) in job.lines" :key="`log-${index}`">{{ line }}</div>
              <div v-if="!job.lines.length">the installer printed nothing</div>
            </div>
          </div>
        </template>

        <template v-else>
        <template v-for="req in requirements" :key="req.id">
          <div class="req" :data-s="req.id === 'git' ? 'opt' : '0'">
            <span class="req-ico" aria-hidden="true">{{ req.id === 'node' ? 'Js' : 'git' }}</span>
            <div class="req-body">
              <b>{{ req.id === 'node' ? 'Node.js' : 'Git — optional' }}</b>
              <p>{{ REQUIREMENT_COPY[req.id] }}</p>
              <p class="req-meta">
                <span>{{ req.installed ? 'installed' : 'not installed' }}</span>
                <span v-if="req.installed && shortVersion(req)">{{ req.label }} {{ shortVersion(req) }}</span>
                <span :title="req.install?.command || req.install?.url || ''">{{ routeOf(req) }}</span>
                <span v-if="req.size">{{ req.size }}</span>
                <span v-if="req.disk">needs {{ req.disk }} disk</span>
                <span>{{ req.account }}</span>
              </p>
            </div>
            <div class="req-act">
              <!-- one action per row, and never the one that is already done:
                   an `Install` beside a meta line that says `installed` is the
                   row arguing with itself. -->
              <span v-if="req.installed" class="pill" data-s="ok">
                <i aria-hidden="true"></i>{{ stamp(req) }}
              </span>
              <button
                v-else
                class="btn btn-sm"
                :class="{ 'btn-ghost': req.id === 'git' }"
                type="button"
                @click="install(req.id)"
              >
                {{ req.id === 'node' ? 'Install for me' : 'Install' }}
              </button>
            </div>
          </div>
        </template>
        </template>
      </template>
    </div>

    <div class="sec" :data-locked="nodeReady ? '0' : '1'">
      <div class="sec-h">
        <span class="sec-n">2</span>
        <h2>The agent</h2>
        <span class="pill" :data-s="agentPill.s"><i aria-hidden="true"></i>{{ agentPill.text }}</span>
      </div>

      <template v-if="harnessJob">
        <div v-if="state === 'S2'" class="task" role="status" aria-live="polite">
          <div class="task-h">
            <span class="spinner" aria-hidden="true"></span>
            {{ job.phase === 'preparing' ? 'Preparing' : `Installing ${labelOf(job.target)}` }}
            <span class="pct">{{ percent === null ? 'working' : `${percent}%` }}</span>
          </div>
          <div
            class="bar-track"
            role="progressbar"
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-valuenow="percent === null ? undefined : percent"
            :aria-label="`${labelOf(job.target)} install`"
          >
            <div
              class="bar-fill"
              :class="{ 'bar-fill--wait': percent === null }"
              :style="percent === null ? undefined : { width: `${percent}%` }"
            ></div>
          </div>
          <div class="logpane">
            <div v-for="(line, index) in logLines" :key="`${index}-${line}`">{{ line }}</div>
          </div>
          <div class="task-foot">
            <span class="note">{{ timeHint }}</span>
            <span class="grow"></span>
            <button class="btn btn-sm btn-ghost" type="button" @click="cancel">Cancel</button>
          </div>
        </div>

        <div v-else class="fail">
          <p class="fail-h"><span aria-hidden="true">!</span> {{ labelOf(job.target) }} did not install</p>
          <p>Nothing was changed on this computer. Two things can stop this — pick the one you saw.</p>
          <div class="fail-why">
            <span class="x" aria-hidden="true">1</span>
            <span>
              <b>It asked for your password.</b> entity runs the installer as you, so it cannot
              type an administrator password. Open the installer yourself — it is already
              downloaded.
              <span v-if="job.file" class="copyline">
                <code :title="job.file">{{ job.file }}</code>
                <button type="button" @click="openInstaller">Open</button>
              </span>
              <span v-else>See the full log for what the installer said.</span>
            </span>
          </div>
          <div class="fail-why">
            <span class="x" aria-hidden="true">2</span>
            <span v-if="folderCause">
              <b>The folder is not writable.</b> entity keeps its own files in <code>~/.entity</code>,
              and this account cannot write there. Give it back its own folder, then try again.
              <span class="copyline">
                <code>~/.entity</code>
                <button type="button" @click="copyLine('~/.entity')">Copy</button>
              </span>
            </span>
            <span v-else>
              <b>The download was blocked.</b> A proxy, a firewall or no network. Run the same install
              from a terminal, or try again on another network.
              <span class="copyline">
                <code :title="fallback">{{ fallback }}</code>
                <button type="button" @click="copyLine(fallback)">Copy</button>
              </span>
            </span>
          </div>
          <div class="task-foot">
            <button class="btn btn-sm" type="button" @click="checkAgain">I installed it — check again</button>
            <span class="grow"></span>
            <button class="btn btn-sm btn-ghost" type="button" @click="showLog = !showLog">
              {{ showLog ? 'Hide the full log' : 'See the full log' }}
            </button>
          </div>
          <div v-if="showLog" class="logpane logpane--full">
            <div v-for="(line, index) in job.lines" :key="`log-${index}`">{{ line }}</div>
            <div v-if="!job.lines.length">the installer printed nothing</div>
          </div>
        </div>
      </template>

      <div v-else :data-dim="job ? '1' : '0'">
      <!-- S1/S2: the step is visible before it is usable, and stays in the tree
           for a screen reader while its rows are placeholders -->
      <template v-if="!nodeReady">
        <div class="mrow" aria-hidden="true">
          <span class="sk sk--dot"></span>
          <span class="mrow-copy">
            <span class="sk sk--w40"></span>
            <span class="sk sk--short"></span>
          </span>
        </div>
        <div class="mrow mrow--faint" aria-hidden="true">
          <span class="sk sk--dot"></span>
          <span class="mrow-copy">
            <span class="sk sk--w34"></span>
            <span class="sk sk--short"></span>
          </span>
        </div>
      </template>

      <!-- S3: one recommendation, then the rest behind an "or" -->
      <template v-else-if="!installed.length">
        <div v-if="suggestion" class="pick">
          <div class="pick-h">
            <span class="hmark" aria-hidden="true">
              <HarnessIcon :name="suggestion.id" :size="14" />
            </span>
            <div class="pick-name">
              <b>
                {{ suggestion.label }}
                <span v-if="suggestion.recommended" class="rec">recommended</span>
              </b>
              <p>{{ suggestion.blurb }}</p>
            </div>
            <div class="act">
              <button
                v-if="suggestion.installable"
                class="btn btn-sm"
                type="button"
                @click="install(suggestion.id)"
              >
                Install
              </button>
              <button v-else class="btn btn-sm" type="button" @click="setup(suggestion)">
                Setup
              </button>
            </div>
          </div>
          <div class="pick-foot">
            <span class="note">{{ metaLine(suggestion) }}</span>
          </div>
        </div>

        <p v-if="offered.length" class="or">or one of these</p>
        <div v-for="row in offered" :key="row.id" class="mrow">
          <span class="hmark hmark--sm" aria-hidden="true">
            <HarnessIcon :name="row.id" :size="11" />
          </span>
          <div class="mrow-copy">
            <b>{{ row.label }}</b>
            <span class="d">{{ row.blurb }}</span>
          </div>
          <div class="act">
            <button
              v-if="row.installable"
              class="btn btn-sm"
              type="button"
              @click="install(row.id)"
            >
              Install
            </button>
            <button v-else class="btn btn-sm" type="button" @click="setup(row)">Setup</button>
          </div>
        </div>

        <template v-if="hidden.length">
          <div class="mrow">
            <span class="tick tick--more" aria-hidden="true"></span>
            <div class="mrow-copy">
              <b>Three more</b>
              <span class="d">
                {{ hidden.map((row) => row.label).join(' · ') }}<template v-if="!shown">
                  — all need their own setup</template
                >
              </span>
            </div>
            <div class="act">
              <button class="btn btn-sm btn-ghost" type="button" @click="shown = !shown">
                {{ shown ? 'Show fewer' : 'Show' }}
              </button>
            </div>
          </div>
          <template v-if="shown">
            <div v-for="row in hidden" :key="row.id" class="mrow">
              <span class="hmark hmark--sm" aria-hidden="true">
                <HarnessIcon :name="row.id" :size="11" />
              </span>
              <div class="mrow-copy">
                <b>{{ row.label }}</b>
                <span class="d">{{ row.blurb }}</span>
              </div>
              <div class="act">
                <button
                  v-if="row.installable"
                  class="btn btn-sm"
                  type="button"
                  @click="install(row.id)"
                >
                  Install
                </button>
                <button v-else class="btn btn-sm" type="button" @click="setup(row)">Setup</button>
              </div>
            </div>
          </template>
        </template>
      </template>

      <!-- S4: a bin is here and nothing is configured — the row carries the fix -->
      <template v-else-if="!ready.length">
        <div v-if="pick" class="pick">
          <div class="pick-h">
            <span class="hmark" aria-hidden="true">
              <HarnessIcon :name="pick.id" :size="14" />
            </span>
            <div class="pick-name">
              <b>
                {{ pick.label }}
                <span class="rec rec--bad">installed</span>
              </b>
              <p>
                Installed, but not signed in yet — its first answer would come back as an error.
              </p>
              <p class="req-meta">
                <span>{{ pick.bin }} found ✓</span><span>account ✗</span><span>model ✗</span>
              </p>
            </div>
            <div class="act">
              <button class="btn btn-sm" type="button" @click="setup(pick)">Setup</button>
            </div>
          </div>
          <div class="pick-foot">
            <span class="note">opens the setup guide in your browser ↗</span>
            <span class="grow"></span>
            <button class="btn btn-sm btn-ghost" type="button" @click="checkAgain">
              I've done it — check again
            </button>
          </div>
        </div>

        <p v-if="others.length" class="or">or use something already here</p>
        <div v-if="others.length" role="radiogroup" aria-label="Agent">
          <label
            v-for="row in others"
            :key="row.id"
            class="mrow"
            :data-on="chosen === row.id ? '1' : '0'"
          >
            <input v-model="chosen" type="radio" name="agent" :value="row.id" />
            <span class="tick" aria-hidden="true"></span>
            <div class="mrow-copy">
              <b>{{ row.label }}</b>
              <span class="d">{{ row.ready ? 'already here · ready to answer' : 'already here · needs its own sign-in' }}</span>
            </div>
            <div class="act">
              <span class="pill" :data-s="row.ready ? 'ok' : 'warn'">
                <i aria-hidden="true"></i>{{ row.ready ? 'ready' : 'setup' }}
              </span>
            </div>
          </label>
        </div>
      </template>

      <!-- S5: at least one agent is ready, so the whole section is one choice -->
      <template v-else>
        <div role="radiogroup" aria-label="Agent">
          <label
            v-for="row in ready"
            :key="row.id"
            class="mrow"
            :data-on="chosen === row.id ? '1' : '0'"
          >
            <input v-model="chosen" type="radio" name="agent" :value="row.id" />
            <span class="tick" aria-hidden="true"></span>
            <div class="mrow-copy">
              <b>{{ row.label }}</b>
              <span class="d">already here · {{ row.account }}</span>
            </div>
            <div class="act">
              <span class="pill" data-s="ok"><i aria-hidden="true"></i>ready</span>
            </div>
          </label>
          <div class="mrow">
            <span class="tick tick--more" aria-hidden="true"></span>
            <div class="mrow-copy">
              <b>Add another</b>
              <span class="d">
                {{ rows.filter((row) => !row.ready).map((row) => row.label).join(', ') }}
              </span>
            </div>
            <div class="act">
              <button class="btn btn-sm btn-ghost" type="button" @click="adding = !adding">
                {{ adding ? 'Hide' : 'Show all' }}
              </button>
            </div>
          </div>
          <template v-if="adding">
            <div v-for="row in rows.filter((item) => !item.ready)" :key="row.id" class="mrow">
              <span class="hmark hmark--sm" aria-hidden="true">
                <HarnessIcon :name="row.id" :size="11" />
              </span>
              <div class="mrow-copy">
                <b>{{ row.label }}</b>
                <span class="d">{{ row.blurb }}</span>
              </div>
              <div class="act">
                <button
                  v-if="row.installed"
                  class="btn btn-sm"
                  type="button"
                  @click="setup(row)"
                >
                  Setup
                </button>
                <button
                  v-else-if="row.installable"
                  class="btn btn-sm"
                  type="button"
                  @click="install(row.id)"
                >
                  Install
                </button>
                <button v-else class="btn btn-sm" type="button" @click="setup(row)">Setup</button>
              </div>
            </div>
          </template>
        </div>
        <p class="req-meta count">
          <span>{{ machine.counts.installed }} of {{ machine.counts.total }} CLIs found</span>
          <span v-if="chosenLabel">the first turn runs on {{ chosenLabel }}</span>
        </p>
      </template>
      </div>

    </div>

    <p v-if="note" class="note-line" role="status" aria-live="polite">{{ note }}</p>

    <p v-if="state === 'S1'" class="alt">
      <button type="button" @click="skip">I'll do this later — open my workspace →</button>
    </p>
    <p v-else-if="state === 'S3'" class="alt">
      <button type="button" @click="checkAgain">I already have one — check this computer again</button>
    </p>
    <p v-else-if="state === 'S4'" class="alt">
      <button type="button" @click="skip">Open my workspace and do this later →</button>
    </p>
  </div>
</template>
