<script setup>
/**
 * Step 2 — who answers your questions.
 *
 * One heading, one sentence, one line about Node.js, then one panel: a field on
 * top, a row per agent under it, in `META` order. Everything the rows say comes
 * from `harness.probe` (backed by the `META` table in
 * electron/harness-store.cjs) — no second list, no synonym for a label, no
 * invented size, and the row's blurb is announced rather than painted.
 *
 * The screen never reads Node.js or npm to draw itself. The prerequisite is
 * told once, in one line; if it is missing at install time, the row that failed
 * says so and links the same page.
 *
 * States, all on the row: `install` (not here), `working` (its own install
 * running), `failed` (the install stopped), `signedout` (here, no credentials),
 * `ready` (a radio), `off` (dimmed and disabled while another row installs).
 *
 * The footer primary belongs to WelcomeView; this component only *says* what it
 * should be, and returns `'next'` from `action()` when it is pressed.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import HarnessIcon from '@/components/HarnessIcon.vue'
import { call, onRunEvent } from '@/composables/localBridge'

const emit = defineEmits(['foot', 'pick', 'skip'])

const NODE_DOWNLOAD = 'https://nodejs.org/en/download'
const WORD = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']

/** A failure headline is a thing, never an error code, and never over 40
    characters. `node` marks the one cause whose fix is the line above. */
const FAIL = {
  missing: {
    head: 'npm is not on this computer',
    body: 'It comes with Node.js. Install it, then try again — the other agents do not need it.',
    node: true,
  },
  permission: {
    head: 'Permission denied',
    body: 'entity runs the installer as you, so it cannot type an administrator password.',
  },
  network: {
    head: 'No network',
    body: 'A proxy, a firewall, or no connection at all. Try again on another network.',
  },
  password: {
    head: 'The installer wants a password',
    body: 'entity cannot type an administrator password. Finish the install yourself, then press Check again.',
  },
  stale: {
    head: 'Installed, but not on PATH',
    body: 'The command is not on this window’s PATH yet. Restart entity and it will be here.',
  },
  unknown: {
    head: 'The installer stopped early',
    body: 'Nothing was changed on this computer. What it printed is below.',
  },
}

const machine = ref(null)
const loading = ref(true)
const failure = ref('')
const chosen = ref('')
const query = ref('')
const job = ref(null)
const said = ref(false)
const checked = ref('')

const field = ref(null)

const rows = computed(() => machine.value?.harnesses || [])
const queryText = computed(() => query.value.trim())

/** Label, blurb, account and package: a maker's name is in the package, which
    is why "anthropic" and "openai" find their rows without a second field. */
function searchText(row) {
  return `${row.label} ${row.blurb} ${row.account} ${row.pkg}`.toLowerCase()
}

const found = computed(() => {
  const text = queryText.value.toLowerCase()
  if (!text) return rows.value
  return rows.value.filter((row) => searchText(row).includes(text))
})

/** How many rows install from npm — the prerequisite's number, computed from
    the rows rather than written down, so it cannot drift from the catalogue. */
const npmCount = computed(() => rows.value.filter((row) => row.pkg && row.installable).length)
const npmWord = computed(() => WORD[npmCount.value] || String(npmCount.value))

const ready = computed(() => rows.value.filter((row) => row.ready))
/** A job in flight, as opposed to one that ended badly: a failure leaves the
    other rows live, so only a running install dims them. */
const busy = computed(() => Boolean(job.value) && job.value?.phase !== 'failed')

const countLabel = computed(() =>
  queryText.value ? `${found.value.length}/${rows.value.length}` : String(rows.value.length),
)

const live = computed(() => {
  if (loading.value) return 'reading what is already on this computer'
  if (!queryText.value) return ''
  if (!found.value.length) return `No agents match “${queryText.value}”`
  return `${found.value.length} of ${rows.value.length} agents shown`
})

/** `2 of 8 ready` — the footer counts every agent, not the query's matches. */
const count = computed(() => {
  if (loading.value) return 'reading PATH…'
  return `${ready.value.length} of ${rows.value.length} ready`
})

/** The footer primary's label and state. `label: ''` means absent, not greyed:
    a job in flight hides it rather than greying it. */
const foot = computed(() => {
  if (loading.value) return { label: '', enabled: false, busy: true }
  if (busy.value) return { label: '', enabled: false, busy: true }
  return { label: 'Next: say hello →', enabled: Boolean(chosen.value), busy: false }
})

watch(foot, (value) => emit('foot', value), { immediate: true, deep: true })
watch(chosen, (id) => {
  if (!id) return
  const row = rows.value.find((entry) => entry.id === id)
  if (row) emit('pick', { id, label: row.label })
})

/** The first ready row is the choice, so a machine that already has an agent
    arrives with a primary. */
function pickFirst() {
  if (ready.value.some((row) => row.id === chosen.value)) return
  const next = ready.value.find((row) => row.recommended) || ready.value[0] || null
  chosen.value = next?.id || ''
}

/** The role a row plays, ignoring a job that is someone else's: what it *is.*
    `stateOf` is that plus the job's two states and the dim of `off`. */
function kindOf(row) {
  if (row.ready) return 'ready'
  if (row.installed) return 'signedout'
  return 'install'
}

function stateOf(row) {
  const current = job.value
  if (current && current.target === row.id) {
    return current.phase === 'failed' ? 'failed' : 'working'
  }
  return busy.value ? 'off' : kindOf(row)
}

/** `npm`, `installer` or `download` — the route, from the facts the probe
    already returns. */
function routeOf(row) {
  if (row.pkg) return 'npm'
  return row.installable ? 'installer' : 'download'
}

/** `META.size` verbatim; Ollama publishes no single number but its blurb names
    the disk it needs, and inventing one would be worse than reading it. */
function sizeOf(row) {
  if (row.size) return row.size
  return /(\d+(?:\.\d+)?\s*(?:GB|MB))/.exec(row.blurb || '')?.[1] || ''
}

/** Two or three segments, never a sentence. */
function metaOf(row) {
  const state = stateOf(row)
  if (state === 'working') return 'installing'
  if (state === 'failed') return 'failed'
  const kind = kindOf(row)
  if (kind === 'signedout') return ['installed', row.account].filter(Boolean).join(' · ')
  if (kind === 'ready') return ['signed in', row.account].filter(Boolean).join(' · ')
  return [routeOf(row), sizeOf(row), row.account].filter(Boolean).join(' · ')
}

/** What a click will run, in the tool's own words — never a second command
    table, just the package out of `META`. */
function commandOf(row) {
  return row.pkg ? `npm i -g ${row.pkg}` : row.docs
}

const percent = computed(() => job.value?.percent ?? null)
const failCopy = computed(() => FAIL[job.value?.cause] || FAIL.unknown)
const logText = computed(() => (job.value?.lines || []).join('\n') || 'the installer printed nothing')

async function load() {
  loading.value = true
  failure.value = ''
  try {
    machine.value = await call('harness.probe')
    pickFirst()
    if (chosen.value) emit('pick', { id: chosen.value, label: rows.value.find((row) => row.id === chosen.value)?.label })
    /* an install that started before this view mounted: pick it up here */
    const running = machine.value.install
    if (running?.running && job.value?.id !== running.id) {
      job.value = {
        id: running.id,
        target: running.target,
        phase: 'installing',
        percent: running.percent,
        lines: [...(running.lines || [])],
      }
    } else if (!running?.running && job.value && job.value.phase !== 'failed') {
      job.value = null
    }
  } catch (error) {
    failure.value = error?.message || 'This computer could not be read.'
    machine.value = null
  } finally {
    loading.value = false
  }
}

function clear() {
  query.value = ''
  nextTick(() => field.value?.focus())
}

/** Escape clears the field — this is a query, not a dismissible surface, so it
    is handled here rather than in the app's Escape stack. */
function onKey(event) {
  if (event.key !== 'Escape' || !query.value) return
  event.preventDefault()
  clear()
}

async function install(target) {
  if (!target || busy.value) return
  said.value = false
  const row = rows.value.find((entry) => entry.id === target)
  try {
    const started = await call('harness.install', { target })
    if (started?.refused) {
      /* A refusal is a row state, not a note: a machine with no npm learns it
         where it clicked, with the link the line above already gave it. */
      job.value = {
        id: '',
        target,
        phase: 'failed',
        cause: started.target === 'node' ? 'missing' : 'unknown',
        lines: [started.message],
      }
      return
    }
    job.value = { id: started.id, target, phase: 'preparing', percent: null, lines: [] }
  } catch (error) {
    job.value = {
      id: '',
      target,
      phase: 'failed',
      cause: 'unknown',
      lines: [error?.message || `${row?.label || 'The installer'} could not be started.`],
    }
  }
}

/** A manual route is the maker's own page; the footer then offers `Check again`
    so the row can stop saying `install` once it is really here. */
function download(row) {
  checked.value = row.id
}

async function cancel() {
  if (!job.value?.id) return
  try {
    await call('harness.install.cancel', { id: job.value.id })
  } catch {
    /* the close frame settles it either way */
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

/** One place where a run ends. A failure keeps the job, because the failed row
    is built from it; everything else re-reads the machine. */
async function finish(frame) {
  const current = job.value
  if (!current) return
  if (frame.phase === 'failed') {
    current.phase = 'failed'
    current.cause = frame.cause || 'unknown'
    return
  }
  if (frame.phase === 'cancelled') {
    job.value = null
    return
  }
  job.value = null
  await load()
  /* the tool exited 0 but the command is still not here: say it in the row
     rather than leaving a list that looks untouched */
  if (!failure.value && !rows.value.find((row) => row.id === current.target)?.installed) {
    job.value = { id: current.id, target: current.target, phase: 'failed', cause: 'stale', lines: current.lines }
  }
}

/** The footer's primary only advances: every install is a row's own button, so
    `'next'` is the one answer this step gives the wizard. */
function action() {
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

onBeforeUnmount(() => stopEvents())
</script>

<template>
  <div class="hstep">
    <h1 id="hstep-h1">Who answers your questions?</h1>
    <p class="sub">
      entity has no brain of its own — it borrows an agent on this computer.<span class="sub2">
        Pick one; you can change it any time.</span
      >
    </p>

    <p v-if="loading || npmCount" class="prereq">
      <span class="peek" aria-hidden="true">
        <HarnessIcon name="node" :size="13" />
        <HarnessIcon name="npm" :size="13" />
      </span>
      <span>
        Needs Node.js and npm<template v-if="npmCount"> for {{ npmWord }} of these</template> —
        npm ships with Node.
        <a :href="NODE_DOWNLOAD" target="_blank" rel="noreferrer"
          >nodejs.org <span aria-hidden="true">↗</span></a
        >
      </span>
    </p>

    <div class="panel" role="group" aria-labelledby="hstep-h1">
      <div class="find" :data-off="loading ? '1' : '0'">
        <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
          <circle cx="5" cy="5" r="3" />
          <path d="M7.2 7.2 10.5 10.5" />
        </svg>
        <input
          ref="field"
          v-model="query"
          type="search"
          placeholder="Find an agent…"
          aria-label="Find an agent"
          spellcheck="false"
          autocomplete="off"
          :disabled="loading"
          @keydown="onKey"
        />
        <span class="n" aria-hidden="true">{{ countLabel }}</span>
        <button v-if="query" class="clr" type="button" aria-label="Clear the search" @click="clear">
          ×
        </button>
      </div>

      <p class="sr" role="status" aria-live="polite">{{ live }}</p>

      <ul
        v-if="loading"
        class="rows"
        aria-busy="true"
        aria-label="Reading what is already on this computer"
      >
        <li v-for="n in 3" :key="n" class="row">
          <span class="sk sk--dot" aria-hidden="true"></span>
          <span class="who" aria-hidden="true">
            <span class="sk sk--w34"></span>
            <span class="sk sk--w52 sk--gap"></span>
          </span>
        </li>
      </ul>

      <ul
        v-else-if="found.length"
        class="rows"
        :class="{ 'rows--scroll': rows.length > 8 }"
        :tabindex="rows.length > 8 ? 0 : undefined"
        :aria-label="rows.length > 8 ? 'All agents' : undefined"
      >
        <li
          v-for="row in found"
          :key="row.id"
          class="row"
          :class="{ 'row--wide': stateOf(row) === 'working' || stateOf(row) === 'failed' }"
          :data-state="stateOf(row)"
          :data-on="chosen === row.id ? '1' : '0'"
          :role="stateOf(row) === 'working' ? 'status' : undefined"
          :aria-live="stateOf(row) === 'working' ? 'polite' : undefined"
        >
          <input
            v-if="kindOf(row) === 'ready'"
            v-model="chosen"
            type="radio"
            name="agent"
            :value="row.id"
            :disabled="busy"
            :aria-label="row.label"
          />
          <span class="mark" aria-hidden="true"><HarnessIcon :name="row.id" :size="18" /></span>
          <span class="who">
            <b>
              {{ row.label }}
              <span v-if="row.recommended" class="tag">recommended</span>
            </b>
            <span class="meta">{{ metaOf(row) }}</span>
            <span class="sr">{{ row.blurb }}</span>
          </span>
          <span class="act">
            <span v-if="kindOf(row) === 'ready'" class="ok"><i aria-hidden="true"></i>ready</span>
            <span v-else-if="stateOf(row) === 'working'" class="pct">
              {{ percent === null ? 'working' : `${percent}%` }}
            </span>
            <button
              v-else-if="stateOf(row) === 'failed'"
              class="btn btn-sm btn-ghost"
              type="button"
              :aria-expanded="said ? 'true' : 'false'"
              @click="said = !said"
            >
              What it said
            </button>
            <a
              v-else-if="kindOf(row) === 'signedout'"
              class="btn btn-sm"
              :href="row.docs"
              target="_blank"
              rel="noreferrer"
              :aria-disabled="busy ? 'true' : undefined"
              :tabindex="busy ? -1 : undefined"
              >Sign in ↗</a
            >
            <button
              v-else-if="row.installable"
              class="btn btn-sm"
              type="button"
              :disabled="busy"
              :aria-label="`Install ${row.label}`"
              @click="install(row.id)"
            >
              Install
            </button>
            <a
              v-else
              class="btn btn-sm"
              :href="row.docs"
              target="_blank"
              rel="noreferrer"
              :aria-disabled="busy ? 'true' : undefined"
              :tabindex="busy ? -1 : undefined"
              @click="download(row)"
              >Download ↗</a
            >
          </span>

          <template v-if="stateOf(row) === 'working'">
            <span
              class="bar"
              role="progressbar"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-valuenow="percent === null ? undefined : percent"
              :aria-valuetext="percent === null ? 'installing' : undefined"
              :aria-label="`${row.label} install`"
            >
              <i :class="{ 'bar--wait': percent === null }" :style="percent === null ? undefined : { width: `${percent}%` }"></i>
            </span>
            <span class="expfoot">
              <span class="note">{{ commandOf(row) }}</span>
              <button class="btn btn-sm btn-ghost" type="button" @click="cancel">Cancel</button>
            </span>
          </template>

          <template v-else-if="stateOf(row) === 'failed'">
            <span class="failh"><span aria-hidden="true">✕</span>{{ failCopy.head }}</span>
            <span class="failp">
              {{ failCopy.body }}
              <a v-if="failCopy.node" :href="NODE_DOWNLOAD" target="_blank" rel="noreferrer"
                >nodejs.org/en/download</a
              >
            </span>
            <span class="expfoot">
              <button class="btn btn-sm" type="button" @click="install(row.id)">Try again</button>
            </span>
            <pre v-if="said" class="logpane">{{ logText }}</pre>
          </template>
        </li>
      </ul>

      <!-- No match, no catalogue, or a read that failed: one sentence and the
           way back, no illustration. -->
      <div v-else class="empty">
        <p v-if="failure">
          <b>This computer could not be read.</b> {{ failure }}
        </p>
        <p v-else-if="!rows.length">
          <b>No agents ship with this build.</b> Install one later from Account → Harnesses.
        </p>
        <p v-else>
          <b>No agent matches “{{ queryText }}”.</b> Try a maker’s name — Anthropic, Google,
          OpenAI, Ollama — or a word from a description.
        </p>
        <button v-if="failure" class="btn btn-sm btn-ghost" type="button" @click="load">
          Try again
        </button>
        <button v-else-if="query" class="btn btn-sm btn-ghost" type="button" @click="clear">
          Clear the search
        </button>
      </div>
    </div>

    <div class="foot">
      <span class="count">{{ count }}</span>
      <span class="grow"></span>
      <button v-if="checked" class="btn btn-sm btn-ghost" type="button" @click="load">
        Check again
      </button>
      <button v-else class="btn btn-sm btn-ghost" type="button" @click="skip">
        Do this later →
      </button>
    </div>
  </div>
</template>
