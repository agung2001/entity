<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { hub, initials } from '@/stores/hub'
import IntegrationMark from '@/components/IntegrationMark.vue'
import RailFoot from '@/components/RailFoot.vue'
import AskRailFrame from '@/components/ask/AskRailFrame.vue'
import AskWho from '@/components/ask/AskWho.vue'
import AskFacts from '@/components/ask/AskFacts.vue'
import AskMessage from '@/components/ask/AskMessage.vue'
import AskNote from '@/components/ask/AskNote.vue'
import { markFor, moodGlyph } from '@/composables/entityMark'
import { call, onRunEvent } from '@/composables/localBridge'
import {
  ask,
  closeAsk,
  setAskSpeaker,
} from '@/connectors/ask/useAsk'
import {
  agoText,
  connectorFacts,
  connectorState,
  countWord,
  dashboardFacts,
  healthTone as toneForHealth,
  healthWord,
  payloadOf,
  readsWord,
} from '@/connectors/ask/facts'

/**
 * The connector page's right rail — mounted once, as a sibling of the page's
 * content, so it survives a tab switch.
 *
 * There is no question set here. Whatever a person asks is answered by the
 * workspace's entity, with the connector row and the read the open tab is
 * holding as the context (`connector.ask`). The rail keeps the turns and shows
 * them; it does not decide which questions exist.
 *
 * A turn **streams**: the main process emits `connector.ask` phases for the
 * reasoning, the tool calls and the answer as they arrive, so the rail shows
 * what is happening and for how long. It used to show three skeleton bars for
 * the whole turn, which reads as a hung rail rather than a slow model.
 *
 * The answer is rendered by `MessageBody`, the chat's own markdown reader, so
 * **bold**, lists and code land as themselves instead of as asterisks and
 * backticks in a paragraph.
 *
 * The rail is resizable from its left edge (drag, arrow keys, double-click to
 * reset); the width is `useAsk`'s, because the page pays for it too.
 *
 * Who answers is a choice, not the roster's first row: the row under the head
 * names the speaking entity and opens the app's own entity picker. The speaker
 * is read once per question, so switching it mid-answer attributes the answer
 * that is landing to the entity that actually wrote it.
 *
 * `Esc` closes it through the one dismiss stack, and the composer is the app's
 * own — the same one the goal drawer mounts — so `/` skills and `@` mentions
 * work here for the same reason they work there.
 */
const props = defineProps({
  /** The connector row this page is drawing. */
  row: { type: Object, default: null },
  /** `connector` or `dashboard` — which of the two scopes the open tab asks. */
  scope: { type: String, default: 'connector' },
})

const field = ref('')
const footEl = ref(null)
const frame = ref(null)
const turns = ref([])
/* The turn in flight: its id (every streamed frame carries it), when it
   started, the rows it has shown and the answer as it is being written. */
const live = ref(null)
const failure = ref('')
let seq = 0

const pending = computed(() => Boolean(live.value))

const hhmm = () => new Date().toTimeString().slice(0, 5)

const scopeWord = computed(() => (props.scope === 'dashboard' ? 'dashboard' : 'connector'))
const state = computed(() => connectorState(props.row))
const info = computed(() => connectorFacts(props.row, state.value))
const health = computed(() => healthWord(props.row, state.value))
const healthToneValue = computed(() => toneForHealth(props.row, state.value))

/* ── the clock ───────────────────────────────────────────────────────────
   A question that takes forty seconds is fine; a rail that says nothing for
   forty seconds is not. The answer's head carries the elapsed time, so "slow"
   never looks like "stuck". */
const elapsedMs = ref(0)
let clockTimer = null

function startClock() {
  stopClock()
  const startedAt = live.value?.startedAt || Date.now()
  elapsedMs.value = 0
  clockTimer = setInterval(() => {
    elapsedMs.value = Date.now() - startedAt
  }, 250)
}

function stopClock() {
  if (!clockTimer) return
  clearInterval(clockTimer)
  clockTimer = null
}

const elapsedLabel = computed(() => {
  const seconds = Math.max(0, Math.round(elapsedMs.value / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
})

/* ── the answer as it is written ─────────────────────────────────────────
   Streamed text replaces itself, so the rail follows the newest line — unless
   the person scrolled up to reread something, in which case it stays put. */
watch(() => live.value?.text, () => frame.value?.scrollToEnd())
watch(() => turns.value.length, () => frame.value?.scrollToEnd({ force: true }))

/* One subscription for the window's one rail. Frames from another rail, or from
   a turn this rail has already replaced, are not this rail's business. */
function mergeStep(step) {
  const turn = live.value
  if (!turn || !step) return
  const rows = turn.steps
  const last = rows[rows.length - 1]
  /* Reasoning and the writing row grow; refresh that row instead of stacking a
     new one per chunk. Four rows is the whole point: what, now, not a log. */
  if (step.type === 'thinking' && last && last.type === 'thinking') {
    live.value = { ...turn, steps: [...rows.slice(0, -1), step] }
    return
  }
  live.value = { ...turn, steps: [...rows.slice(-3), step] }
}

function onAskEvent(event) {
  if (!event || event.kind !== 'connector.ask') return
  const turn = live.value
  if (!turn || !event.askId || event.askId !== turn.id) return
  if (event.phase === 'text') {
    const text = String(event.data?.text || '')
    if (text) live.value = { ...turn, text, steps: turn.steps }
    return
  }
  /* The harness is spawned and has the prompt: this is the turn's first honest
     stage row, and it stays until the model's own steps arrive. */
  if (event.phase === 'start') {
    mergeStep({ type: 'status', tool: `Asking ${turn.speaker || entityName.value}`, detail: '' })
    return
  }
  if (event.phase === 'step') mergeStep(event.data)
}

/* ── the dashboard's payload ─────────────────────────────────────────────
   Read once when the rail opens on this scope. It is the context a question is
   answered with, not an answer itself: the entity sees the same payload the tab
   is drawing. */
const payload = ref(null)
const payloadFailure = ref(null)
const dash = computed(() => dashboardFacts(payload.value))

/* One read at a time: a send that arrives while the open is still loading waits
   for that same read instead of answering without the context. */
let loadingPromise = null
function loadPayload() {
  if (loadingPromise) return loadingPromise
  loadingPromise = payloadOf(props.row)
    .then((answer) => {
      payload.value = answer
      payloadFailure.value = null
    })
    .catch((problem) => {
      payloadFailure.value = {
        code: String(problem?.code || 'error'),
        message: String(problem?.message || problem),
        at: new Date().toISOString(),
      }
      payload.value = null
    })
    .finally(() => {
      loadingPromise = null
    })
  return loadingPromise
}

watch(
  () => props.scope,
  () => {
    failure.value = ''
  },
)

watch(
  [() => ask.open, () => props.scope],
  ([open, scope]) => {
    if (open && scope === 'dashboard') loadPayload()
  },
  { immediate: true },
)

/* ── who answers ──────────────────────────────────────────────────
   Every entity in this workspace that has a harness can speak; one without a
   harness has nothing to run, so it is not an option rather than a row that
   fails on send. The remembered name wins only in the workspace that stored
   it — an `Ada` in another workspace is a different person. */
const answerers = computed(() => (hub.agents || []).filter((agent) => agent.harness))

const entity = computed(() => {
  const list = answerers.value
  if (!list.length) return null
  const wanted = ask.speakerWorkspace === hub.workspace ? ask.speaker : ''
  return list.find((agent) => agent.name === wanted) || list[0]
})
const entityName = computed(() => String(entity.value?.name || 'the entity'))

const entityOptions = computed(() =>
  answerers.value.map((agent) => ({
    id: agent.name,
    label: agent.name,
    meta: [agent.harnessLabel || agent.harness, agent.model].filter(Boolean).join(' · '),
    /* the goal drawer's picker wears the entity's mood beside its mark, and this
       is the same choice of who answers: the two read as one control */
    glyph: moodGlyph(markFor(hub.workspace, agent.name, agent.mark).mood),
  })),
)

function chooseSpeaker(name) {
  setAskSpeaker(String(name || ''), hub.workspace)
}

/* ── the scope's own words ───────────────────────────────────────────────
   What the rail is looking at, and the three facts it holds. These describe the
   context the entity is given; they do not decide an answer. */
const scopeLine = computed(() => {
  if (props.scope === 'dashboard') {
    return [info.value.at, dash.value.range].filter(Boolean).join(' · ')
  }
  const row = props.row || {}
  const word =
    row.credential === 'token'
      ? state.value?.configured
        ? 'key verified'
        : 'no key on this machine'
      : String(row.status || (state.value?.probeState || ''))
  return [row.kind, word, info.value.at].filter(Boolean).join(' · ')
})

const facts = computed(() => {
  if (props.scope === 'dashboard') {
    const first = dash.value.counts.find((entry) => entry.n > 0) || dash.value.counts[0]
    return [
      { id: 'answer', tone: healthToneValue.value, text: health.value },
      {
        id: 'read',
        tone: payloadFailure.value ? 'bad' : '',
        text: dash.value.readAt ? `read ${agoText(dash.value.readAt)}` : 'no read yet',
      },
      {
        id: 'count',
        tone: '',
        text: first ? countWord(first.n, first.label.replace(/s$/, ''), first.label) : 'nothing counted',
      },
    ]
  }
  return [
    { id: 'answer', tone: healthToneValue.value, text: health.value },
    { id: 'reads', tone: '', text: readsWord(info.value.reads) },
    {
      id: 'tab',
      tone: '',
      text: props.scope === 'dashboard' ? 'dashboard open' : 'no dashboard open',
    },
  ]
})

const askLabel = computed(() =>
  props.scope === 'dashboard'
    ? dash.value.kind === 'clockify'
      ? 'Ask about this week'
      : 'Ask about this tab'
    : 'Ask about this connector',
)

const placeholder = computed(() => {
  if (props.scope !== 'dashboard') return 'Ask about this connector — / skills · @ mentions'
  /* Only Clockify's read is a week; a 28-day report is a tab, not a week. */
  return dash.value.kind === 'clockify'
    ? 'Ask about this week — / skills · @ mentions'
    : 'Ask about this tab — / skills · @ mentions'
})

const greeting = computed(() => {
  const label = props.row?.label || 'this connector'
  return props.scope === 'dashboard'
    ? `Ask about ${label} — its setup, or the read this tab is holding. Answers are generated from this page’s context.`
    : `Ask about ${label} — how it is set up, what it reads, and what its last read said. Answers are generated from this page.`
})

/* The quiet line under the composer: which context the answers come from. */
const contextNote = computed(() => {
  if (props.scope !== 'dashboard') return 'Answers use this connector’s own setup, on this machine.'
  if (!payload.value) return 'No dashboard read is in reach yet; answers use the setup on this page.'
  const when = dash.value.readAt ? `, read ${agoText(dash.value.readAt)}` : ''
  return `Answers use the read this tab already holds${dash.value.range ? ` — ${dash.value.range}` : ''}${when}.`
})

/* ── what the entity is given ────────────────────────────────────────────
   The row and the read, bounded. The backend clips them again and redacts any
   key that names a credential, so this list is the shape, not the safety. */
const connectorContext = computed(() => {
  const row = props.row || {}
  return {
    id: row.id,
    label: row.label,
    kind: row.kind,
    scope: row.scope,
    status: row.status,
    statusDetail: row.statusDetail,
    binding: row.binding,
    binary: row.binary,
    oauth: row.oauth,
    credential: row.credential,
    summary: row.summary,
    website: row.website,
    mention: row.work?.mention || '',
    resolves: row.work?.resolves || '',
    needs: row.work?.needs || '',
    accounts: (Array.isArray(row.accounts) ? row.accounts : [])
      .slice(0, 12)
      .map((entry) => ({
        email: entry.email,
        localpart: entry.localpart,
        status: entry.status,
        scopes: entry.scopes,
      })),
    samples: (Array.isArray(row.samples) ? row.samples : []).slice(0, 8),
    total: row.total,
    samplesLabel: row.samplesLabel,
  }
})

const factsContext = computed(() => ({
  health: health.value,
  reads: info.value.reads,
  at: info.value.at,
  lastRead: info.value.readAt,
  trouble: info.value.trouble,
  dashboard:
    props.scope === 'dashboard'
      ? { range: dash.value.range, readAt: dash.value.readAt, counts: dash.value.counts }
      : null,
  readError: payloadFailure.value
    ? {
        code: payloadFailure.value.code,
        message: payloadFailure.value.message,
        at: payloadFailure.value.at,
      }
    : null,
}))

const historyNow = () =>
  turns.value.slice(-10).map((turn) => ({
    role: turn.who === 'agent' ? 'agent' : 'me',
    text: turn.text,
  }))

/* ── one turn ────────────────────────────────────────────────────────────
   The question is shown at once, then the turn streams, then the answer is one
   entity turn. No matching, no template, no refusal: if the context cannot
   answer it, the entity says so. */
async function send(text) {
  const question = String(text ?? '').trim()
  if (!question || pending.value) return
  /* The speaker is read once, here: a person who switches entity while an
     answer streams gets the new one for the *next* question, and this answer
     keeps the name of the entity that wrote it. */
  const speakerEntity = entity.value
  if (!speakerEntity?.harness) {
    failure.value = 'No entity in this workspace has a harness to answer with.'
    field.value = question
    return
  }
  const speaker = String(speakerEntity.name || 'the entity')

  const history = historyNow()
  const when = hhmm()
  /* The id is this turn's thread: every streamed frame carries it, so a turn
     that lands after a newer question is ignored instead of painted into it. */
  const askId = `a_${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  turns.value.push({ id: (seq += 1), who: 'me', when, text: question })
  field.value = ''
  failure.value = ''
  live.value = {
    id: askId,
    speaker,
    startedAt: Date.now(),
    /* A dashboard question waits for a payload read before the harness is even
       spawned; saying so is the difference between "working" and "nothing". */
    steps:
      props.scope === 'dashboard' && !payload.value && !payloadFailure.value
        ? [{ type: 'status', tool: 'Reading this tab', detail: '' }]
        : [],
    text: '',
  }
  startClock()
  try {
    if (props.scope === 'dashboard' && !payload.value && !payloadFailure.value) await loadPayload()
    const answer = await call('connector.ask', {
      workspace: hub.workspace,
      entity: speaker,
      harness: speakerEntity.harness,
      model: speakerEntity.model || '',
      askId,
      scope: props.scope,
      connector: connectorContext.value,
      facts: factsContext.value,
      payload: payload.value || null,
      message: question,
      history,
    })
    const reply = String(answer?.reply || '').trim()
    turns.value.push({
      id: (seq += 1),
      who: 'agent',
      by: speaker,
      when: hhmm(),
      text: reply,
    })
  } catch (problem) {
    failure.value = String(problem?.message || problem)
    field.value = question
  } finally {
    stopClock()
    live.value = null
  }
}

let stopEvents = null

onMounted(() => {
  stopEvents = onRunEvent(onAskEvent)
})
onBeforeUnmount(() => {
  stopEvents?.()
  stopEvents = null
  stopClock()
  closeAsk()
})

watch(
  () => ask.open,
  async (open) => {
    if (!open) return
    await nextTick()
    footEl.value?.focus()
  },
)

/* A different connector is a different subject. */
watch(
  () => props.row?.id,
  () => {
    turns.value = []
    failure.value = ''
    payload.value = null
    payloadFailure.value = null
    field.value = ''
    live.value = null
    stopClock()
    if (ask.open) closeAsk()
  },
)
</script>


<template>
  <AskRailFrame
    ref="frame"
    :title="`${row?.label || 'Connector'} · ${scopeWord}`"
    :scope="scopeLine"
  >
    <template #mark>
      <IntegrationMark v-if="row?.builtIn" :name="row.builtIn" :size="20" />
      <span v-else class="ar-initial">{{ (row?.initial || initials(row?.label || '')).toUpperCase() }}</span>
    </template>

    <template #who>
      <AskWho
        caption="Asking"
        :name="entityName"
        :harness-label="entity?.harnessLabel || ''"
        :options="entityOptions"
        :model-value="entity?.name || ''"
        :can-pick="answerers.length > 1"
        @update:model-value="chooseSpeaker"
      />
    </template>

    <AskFacts :facts="facts" />

    <AskMessage
      v-if="!turns.length && !pending"
      who="agent"
      :name="entityName"
      :entity-name="entityName"
      :text="greeting"
      :markdown="false"
    />

    <AskMessage
      v-for="turn in turns"
      :key="turn.id"
      :who="turn.who"
      :name="turn.who === 'agent' ? turn.by || entityName : ''"
      :entity-name="turn.who === 'agent' ? turn.by || entityName : ''"
      :when="turn.when"
      :text="turn.text"
    />

    <AskMessage
      v-if="pending && live"
      who="agent"
      :name="entityName"
      :entity-name="entityName"
      :when="elapsedLabel"
      :text="live.text"
      :pending="true"
      :steps="live.steps"
      :waiting="!live.text && !live.steps.length"
    />

    <template #foot>
      <RailFoot
        ref="footEl"
        class="ar-foot"
        :disabled="pending"
        :show-attach="false"
        :draft="field"
        :placeholder="placeholder"
        :label="askLabel"
        :note="contextNote"
        @update:draft="field = $event"
        @send="send"
      >
        <AskNote v-if="failure" tone="bad" :text="failure" />
      </RailFoot>
    </template>
  </AskRailFrame>
</template>
