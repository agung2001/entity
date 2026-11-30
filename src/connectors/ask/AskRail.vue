<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { hub, initials } from '@/stores/hub'
import IntegrationMark from '@/components/IntegrationMark.vue'
import RailFoot from '@/components/RailFoot.vue'
import { matchesShortcut } from '@/lib/shortcuts'
import { useDialogDismiss } from '@/composables/useDialog'
import { call } from '@/composables/localBridge'
import { ask, closeAsk, toggleAsk } from '@/connectors/ask/useAsk'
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
const turns = ref([])
const pending = ref(false)
const failure = ref('')
let seq = 0

const hhmm = () => new Date().toTimeString().slice(0, 5)

const scopeWord = computed(() => (props.scope === 'dashboard' ? 'dashboard' : 'connector'))
const state = computed(() => connectorState(props.row))
const info = computed(() => connectorFacts(props.row, state.value))
const health = computed(() => healthWord(props.row, state.value))
const healthToneValue = computed(() => toneForHealth(props.row, state.value))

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

/* The entity that answers. The workspace's first entity is the app's default
   speaker; its name is on every answer, so the person can see who replied. */
const entity = computed(() => (hub.agents || [])[0] || null)
const entityName = computed(() => String(entity.value?.name || 'the entity'))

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
   The question is shown at once, the answer is one entity turn. No matching, no
   template, no refusal: if the context cannot answer it, the entity says so. */
async function send(text) {
  const question = String(text ?? '').trim()
  if (!question || pending.value) return
  if (!entity.value?.harness) {
    failure.value = 'No entity in this workspace has a harness to answer with.'
    field.value = question
    return
  }

  const history = historyNow()
  const when = hhmm()
  turns.value.push({ id: (seq += 1), who: 'me', when, text: question, paras: [question] })
  field.value = ''
  failure.value = ''
  pending.value = true
  try {
    if (props.scope === 'dashboard' && !payload.value && !payloadFailure.value) await loadPayload()
    const answer = await call('connector.ask', {
      workspace: hub.workspace,
      entity: entity.value.name,
      harness: entity.value.harness,
      model: entity.value.model || '',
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
      by: entityName.value,
      when: hhmm(),
      text: reply,
      paras: reply.split(/\n{2,}/).map((para) => para.trim()).filter(Boolean),
    })
  } catch (problem) {
    failure.value = String(problem?.message || problem)
    field.value = question
  } finally {
    pending.value = false
  }
}

/* One window listener for the page's one rail; `Esc` is the dismiss stack's. */
function onKey(event) {
  if (!matchesShortcut('ask-rail', event)) return
  event.preventDefault()
  toggleAsk()
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  closeAsk()
})

watch(
  () => ask.open,
  async (open) => {
    if (open) {
      await nextTick()
      footEl.value?.focus()
    } else {
      document.querySelector('.askbtn')?.focus()
    }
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
    if (ask.open) closeAsk()
  },
)

useDialogDismiss({ active: () => ask.open, close: closeAsk })
</script>

<template>
  <Transition name="ask-slide">
    <aside v-if="ask.open" id="ask-rail" class="ask-rail" aria-labelledby="ask-rail-h">
      <div class="ar-head">
        <span class="ar-mk" aria-hidden="true">
          <IntegrationMark v-if="props.row?.builtIn" :name="props.row.builtIn" :size="20" />
          <span v-else class="ar-initial">{{ (props.row?.initial || initials(props.row?.label || '')).toUpperCase() }}</span>
        </span>
        <div class="ar-title">
          <h2 id="ask-rail-h">{{ props.row?.label || 'Connector' }} · {{ scopeWord }}</h2>
          <span class="ar-scope" :title="scopeLine">{{ scopeLine }}</span>
        </div>
        <button class="ar-x" type="button" aria-label="Close this rail" @click="closeAsk">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <div class="ar-body">
        <div class="ar-facts">
          <span v-for="fact in facts" :key="fact.id" class="ar-fact" :data-tone="fact.tone">
            <i aria-hidden="true"></i>{{ fact.text }}
          </span>
        </div>

        <article v-if="!turns.length && !pending" class="msg" data-who="agent">
          <div class="msg-head">
            <span class="emk" aria-hidden="true">
              <svg viewBox="0 0 30 30" aria-hidden="true">
                <rect class="bd" x="6" y="7" width="18" height="17" rx="3.4" />
                <rect class="eye" x="10.4" y="13" width="3.2" height="4.2" rx="1.1" />
                <rect class="eye" x="16.4" y="13" width="3.2" height="4.2" rx="1.1" />
              </svg>
            </span>
            <span class="who">{{ entityName }}</span>
          </div>
          <div class="msg-body">
            <p>{{ greeting }}</p>
          </div>
        </article>

        <article v-for="turn in turns" :key="turn.id" class="msg" :data-who="turn.who">
          <div class="msg-head">
            <span v-if="turn.who === 'agent'" class="emk" aria-hidden="true">
              <svg viewBox="0 0 30 30" aria-hidden="true">
                <rect class="bd" x="6" y="7" width="18" height="17" rx="3.4" />
                <rect class="eye" x="10.4" y="13" width="3.2" height="4.2" rx="1.1" />
                <rect class="eye" x="16.4" y="13" width="3.2" height="4.2" rx="1.1" />
              </svg>
            </span>
            <span class="who">{{ turn.who === 'me' ? 'you' : turn.by || entityName }}</span>
            <span v-if="turn.when" class="when">{{ turn.when }}</span>
          </div>
          <div class="msg-body">
            <p v-for="(para, index) in turn.paras" :key="index">{{ para }}</p>
          </div>
        </article>

        <article v-if="pending" class="msg" data-who="agent" role="status">
          <div class="msg-head">
            <span class="emk" aria-hidden="true">
              <svg viewBox="0 0 30 30" aria-hidden="true">
                <rect class="bd" x="6" y="7" width="18" height="17" rx="3.4" />
                <rect class="eye" x="10.4" y="13" width="3.2" height="4.2" rx="1.1" />
                <rect class="eye" x="16.4" y="13" width="3.2" height="4.2" rx="1.1" />
              </svg>
            </span>
            <span class="who">{{ entityName }}</span>
            <span class="when">answering…</span>
          </div>
          <div class="ar-wait" aria-hidden="true">
            <span class="skel"></span>
            <span class="skel"></span>
            <span class="skel"></span>
          </div>
        </article>
      </div>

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
        <p v-if="failure" class="ar-note bad" role="alert">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5M12 8h.01" />
          </svg>
          <span>{{ failure }}</span>
        </p>
      </RailFoot>
    </aside>
  </Transition>
</template>
