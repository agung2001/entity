<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { initials } from '@/stores/hub'
import IntegrationMark from '@/components/IntegrationMark.vue'
import { shortcutLabel } from '@/lib/shortcuts'
import { useDialogDismiss } from '@/composables/useDialog'
import { ask, closeAsk } from '@/connectors/ask/useAsk'
import {
  agoText,
  cardsWord,
  clockText,
  connectorFacts,
  connectorState,
  countWord,
  healthTone as toneForHealth,
  healthWord,
  readsWord,
} from '@/connectors/ask/facts'

/**
 * The connector page's right rail — mounted once, as a sibling of the page's
 * content, so it survives a tab switch.
 *
 * It is not a tab body and not a drawer of the dashboard: the same rail answers
 * about the connector on Overview and about the read on Dashboard, and only its
 * scope line, its facts and its questions change. `Esc` closes it through the
 * one dismiss stack, so it never competes with a dialog that opened later.
 *
 * **Answers are composed, not generated.** One template per question shape over
 * the read the page already holds: no model call, no read per question. Each
 * number in an answer is followed by a citation naming the card it came from,
 * and every connector question is answered from its own row and state object —
 * nothing here knows one connector's field by name.
 */
const props = defineProps({
  /** The connector row this page is drawing. */
  row: { type: Object, default: null },
  /** `connector` or `dashboard` — which of the two scopes the open tab asks. */
  scope: { type: String, default: 'connector' },
})

const fieldEl = ref(null)
const field = ref('')
const askKey = shortcutLabel('ask-rail')
const scopeWord = computed(() => (props.scope === 'dashboard' ? 'dashboard' : 'connector'))

const state = computed(() => connectorState(props.row))
const info = computed(() => connectorFacts(props.row, state.value))
const health = computed(() => healthWord(props.row, state.value))
const healthToneValue = computed(() => toneForHealth(props.row, state.value))

/* The connector's own words first, then what its state answers. A row nobody has
   probed says its kind and nothing invented. */
const scopeLine = computed(() => {
  const row = props.row || {}
  const word =
    row.credential === 'token'
      ? state.value?.configured
        ? 'key verified'
        : 'no key on this machine'
      : String(row.status || (state.value?.probeState || ''))
  return [row.kind, word, info.value.at].filter(Boolean).join(' · ')
})

/* Three facts, each one a thing the connector actually stores. */
const facts = computed(() => [
  { id: 'answer', tone: healthToneValue.value, text: health.value },
  { id: 'reads', tone: '', text: readsWord(info.value.reads) },
  {
    id: 'tab',
    tone: '',
    text: props.scope === 'dashboard' ? 'dashboard open' : 'no dashboard open',
  },
])

/* What the read behind this connector amounts to, in the connector's own noun. */
const count = computed(() => {
  const row = props.row || {}
  if (Number.isFinite(state.value?.tools) && state.value.tools) {
    return { n: state.value.tools, unit: 'tools' }
  }
  const total = Number.isFinite(row.total)
    ? Number(row.total)
    : Array.isArray(row.samples)
      ? row.samples.length
      : 0
  return { n: total, unit: row.samplesLabel || 'endpoints' }
})

/* What the dock says this scope holds. The chat's `2 weeks · 4 cards` would
   describe a dashboard that is not open here, so the count follows the scope. */
const stats = computed(() => [
  { n: count.value.n, unit: count.value.unit },
  { n: 1, unit: 'card' },
])

const placeholder = computed(() =>
  props.scope === 'dashboard'
    ? 'Ask about this week…'
    : 'Ask about this connector…',
)

const turns = ref([])
const note = ref(null)
const pending = ref(false)
let seq = 0

const hhmm = () => new Date().toTimeString().slice(0, 5)

/* ── citations ───────────────────────────────────────────────────────────
   A citation names a card in the member's words, never a footnote number, and
   the card it names is found by its own heading — so the rail cannot cite a card
   the page does not draw. */
const cardNodes = () => [...document.querySelectorAll('.cxn-card, .entp-sec')]
const headingOf = (card) => (card.querySelector('h2')?.textContent || '').trim().toLowerCase()
const hasCard = (label) => cardNodes().some((card) => headingOf(card) === label.toLowerCase())

function cardFor(part) {
  if (!part) return null
  if (part.id) {
    const anchor = document.getElementById(part.id)
    return anchor?.closest('.dsh-card, .cxn-card, .entp-sec') || anchor
  }
  const label = String(part.text || '').toLowerCase()
  return cardNodes().find((card) => headingOf(card) === label) || null
}

function cite(part) {
  const card = cardFor(part)
  if (!card) return
  card.scrollIntoView({ behavior: 'smooth', block: 'center' })
  card.classList.add('is-cited')
  window.setTimeout(() => card.classList.remove('is-cited'), 800)
}

/* Which card holds this connector's definition and which holds its setting: read
   off the page, so a `cli` row, an `mcp` row and a token row each name a card that
   is actually there. */
const readsCard = computed(() => {
  const row = props.row || {}
  if (row.kind === 'mcp' && hasCard('tools')) return 'tools'
  if (hasCard('definition')) return 'definition'
  if (hasCard('in the chat')) return 'in the chat'
  return 'definition'
})

const setupCards = computed(() => {
  if (hasCard('workspace')) return ['workspace', 'api key']
  if (hasCard('accounts')) return ['accounts']
  if (hasCard('sign-in')) return ['sign-in']
  if (hasCard('feed')) return ['feed']
  if (hasCard('endpoint')) return ['endpoint']
  if (hasCard('api key')) return ['api key']
  return ['in the chat']
})

const setupCard = computed(() => setupCards.value[0])

/* ── the answer grammar ─────────────────────────────────────────────────
   Segments, not Markdown: the rail is 317 px wide, so an answer is prose, bold
   figures and a citation — never a document. `num` is a figure, `cite` a jump. */
const txt = (text) => ({ text })
const num = (text) => ({ text, num: true })
const citing = (label, id = '') => ({ text: label, cite: true, id })

const kindPhrase = computed(() => {
  const row = props.row || {}
  if (row.kind === 'mcp') return `an MCP server attached through ${row.binding || 'this workspace’s pool'}`
  if (row.kind === 'cli') return 'a command-line tool already on this machine'
  if (row.kind === 'rss') return 'a feed — one URL, read by News'
  if (row.oauth) return 'a REST service you add one account at a time'
  if (row.credential === 'token') return 'a REST service reached with one API key kept on this machine'
  return 'a REST service that answers an address'
})

const CONNECTOR_STARTERS = [
  'What does it read, exactly?',
  'Change the workspace',
  'Why did a read fail?',
]

const starters = computed(() =>
  props.scope === 'connector'
    ? CONNECTOR_STARTERS.map((label) => ({ label, question: label }))
    : [],
)

const showStarters = computed(() => !turns.value.length && !field.value.trim())

/* ── one template per question shape ───────────────────────────────────────── */

function readsAnswer() {
  const row = props.row || {}
  const paras = []
  paras.push([txt(`${row.label || 'This connector'} is ${kindPhrase.value}.`)])

  const work = row.work || null
  if (work?.mention) {
    paras.push([
      txt('It answers '),
      txt(work.mention),
      txt(` and resolves ${work.resolves || 'what the entry names'}`),
      txt(' '),
      citing('in the chat'),
      txt('.'),
    ])
  } else if (work?.resolves) {
    paras.push([txt(`It resolves ${work.resolves} `), citing('in the chat'), txt('.')])
  } else if (row.summary) {
    paras.push([txt(`${row.summary} `), citing(readsCard.value), txt('.')])
  }

  const seen = Array.isArray(row.samples) ? row.samples : []
  if (count.value.n && count.value.unit !== 'tools') {
    const first = seen
      .slice(0, 3)
      .map((sample) => (typeof sample === 'string' ? sample : sample?.label || sample?.code || ''))
      .filter(Boolean)
      .join(' · ')
    paras.push([
      txt('Its last probe saw '),
      num(count.value.n),
      txt(` ${count.value.unit}${first ? ` — ${first}` : ''} `),
      citing(readsCard.value),
      txt('.'),
    ])
  }
  if (count.value.unit === 'tools') {
    paras.push([
      txt('It offers '),
      num(count.value.n),
      txt(' tools to a turn '),
      citing(readsCard.value),
      txt('.'),
    ])
  }
  return {
    paras,
    read: `read the connection card${count.value.n && count.value.unit !== 'tools' ? ` · ${countWord(count.value.n, count.value.unit.replace(/s$/, ''), count.value.unit)}` : ''}`,
    foot: `${readsWord(info.value.reads)} · ${cardsWord(1)}`,
    footCite: { text: readsCard.value, cite: true },
  }
}

function setupAnswer() {
  const row = props.row || {}
  const label = row.label || 'This connector'
  const at = info.value.at
  const accounts = Array.isArray(state.value?.accounts) ? state.value.accounts : []
  const connected = accounts.filter((entry) => entry.status === 'connected').length

  if (row.kind === 'mcp') {
    return {
      paras: [
        [
          txt(`${label} has no workspace to choose: it is an MCP server bound in ${row.binding || 'this workspace’s pool'}`),
          at ? txt(` and pointed at ${at}`) : txt(''),
          txt(' '),
          citing('in the chat'),
          txt('. Changing it means editing that entry, not a field on this page.'),
        ],
      ],
      read: 'read the connection card',
      foot: `${readsWord(info.value.reads)} · ${cardsWord(1)}`,
      footCite: { text: 'in the chat', cite: true },
    }
  }
  if (row.kind === 'cli') {
    return {
      paras: [
        [
          txt(`${label} has no workspace of its own: it reads what the CLI on this machine is signed in to`),
          at ? txt(`, answering as ${at}`) : txt(''),
          txt(' '),
          citing(setupCard.value),
          txt('. Its sign-in is the CLI’s, and this page never copies it.'),
        ],
      ],
      read: 'read the connection card',
      foot: `${readsWord(info.value.reads)} · ${cardsWord(1)}`,
      footCite: { text: setupCard.value, cite: true },
    }
  }
  if (row.kind === 'rss') {
    return {
      paras: [
        [
          txt(`A feed has one setting — its address, ${row.url || row.binding || 'the one in its definition'} `),
          citing('feed'),
          txt('. There is no account and no workspace to choose.'),
        ],
      ],
      read: 'read the connection card',
      foot: `${readsWord(info.value.reads)} · ${cardsWord(1)}`,
      footCite: { text: 'feed', cite: true },
    }
  }
  if (row.oauth) {
    const paras = []
    if (accounts.length) {
      paras.push([
        txt(`${label} reads the accounts granted on this machine: `),
        num(accounts.length),
        txt(` ${accounts.length === 1 ? 'account' : 'accounts'}, `),
        num(connected),
        txt(' connected '),
        citing('accounts'),
        txt('.'),
      ])
      const rows = accounts
        .slice(0, 3)
        .map((entry) => `${entry.email || entry.localpart || entry.name || 'an account'} (${entry.status || 'unknown'})`)
        .join(' · ')
      if (rows) paras.push([txt(`${rows}.`)])
    } else {
      paras.push([
        txt(`${label} reads one account at a time, and none is connected on this machine yet `),
        citing('accounts'),
        txt('.'),
      ])
    }
    paras.push([txt('The accounts card is where one is added or reauthorized.')])
    return {
      paras,
      read: `read the connection card · ${countWord(accounts.length, 'account', 'accounts')}`,
      foot: `${readsWord(info.value.reads)} · ${cardsWord(1)}`,
      footCite: { text: 'accounts', cite: true },
    }
  }
  if (row.credential === 'token') {
    return {
      paras: [
        [
          txt(`${label} reads inside ${at || 'the workspace this page names'}, with the API key on this machine`),
          state.value?.hint ? txt(` (${state.value.hint})`) : txt(''),
          txt(' '),
          citing(setupCard.value),
          txt('. Nothing else is scoped: the key is the whole setting.'),
        ],
      ],
      read: 'read the connection card',
      foot: `${readsWord(info.value.reads)} · ${cardsWord(1)}`,
      footCite: { text: setupCard.value, cite: true },
    }
  }
  return {
    paras: [
      [
        txt(`${label} asks ${at || 'the address its definition names'} `),
        citing(setupCard.value),
        txt('; there is no workspace to choose and no credential to hold.'),
      ],
    ],
    read: 'read the connection card',
    foot: `${readsWord(info.value.reads)} · ${cardsWord(1)}`,
    footCite: { text: setupCard.value, cite: true },
  }
}

function failAnswer() {
  const row = props.row || {}
  const label = row.label || 'This connector'
  const trouble = info.value
  const paras = []
  if (trouble.trouble.dead) {
    if (trouble.trouble.code) {
      paras.push([
        txt(`${label} cannot read right now. It answered `),
        num(trouble.trouble.code),
        txt(` at ${clockText(trouble.trouble.at) || 'the last attempt'} `),
        citing(setupCard.value),
        txt('.'),
      ])
    } else {
      paras.push([
        txt(`${label} cannot read right now — there is no credential it can use `),
        citing(setupCard.value),
        txt('.'),
      ])
    }
    if (trouble.trouble.detail) paras.push([txt(`${trouble.trouble.detail}.`)])
  } else if (trouble.trouble.shaky) {
    paras.push([
      txt(`${label} did not answer on its last read at ${clockText(trouble.trouble.at) || 'its last attempt'} `),
      citing(setupCard.value),
      txt('.'),
    ])
    if (trouble.trouble.detail) paras.push([txt(`${trouble.trouble.detail}.`)])
  } else {
    const last = trouble.readAt ? agoText(trouble.readAt) : ''
    paras.push([
      txt(`${label} is answering${last ? `, last read ${last}` : ''} `),
      citing(setupCard.value),
      txt(
        last
          ? '. Nothing has failed on this visit, and the rail only reports a failure the connector actually had.'
          : '. Nothing has been read on this visit, so there is no failure to explain — the first read is what asks it.',
      ),
    ])
  }
  return {
    paras,
    read: 'read the connection card',
    foot: `${readsWord(info.value.reads)} · ${cardsWord(1)}`,
    footCite: { text: setupCard.value, cite: true },
  }
}

const SHAPES = [
  { id: 'fail', test: /fail|error|broken|why|verify|401|403|answer/i, build: failAnswer },
  { id: 'setup', test: /workspace|change|account|point|setting|sign|folder|where|connect/i, build: setupAnswer },
  { id: 'reads', test: /read|exactly|what does it|data|endpoint|mention/i, build: readsAnswer },
]

function compose(question) {
  const shape = SHAPES.find((entry) => entry.test.test(question))
  if (shape) return shape.build()
  return {
    paras: [
      [
        txt('This rail answers three questions about setup: what it reads, what it is pointed at, and why a read failed. '),
        txt('It does not guess at a fourth.'),
      ],
    ],
    read: 'nothing was invented',
    foot: `0 reads · ${cardsWord(0)}`,
    footCite: { text: readsCard.value, cite: true },
  }
}

function askQuestion(text) {
  const question = String(text ?? '').trim()
  if (!question || pending.value) return
  const when = hhmm()
  turns.value.push({ id: (seq += 1), who: 'me', when, paras: [[txt(question)]] })
  field.value = ''
  const answer = compose(question)
  turns.value.push({ id: (seq += 1), who: 'agent', when, ...answer })
}

useDialogDismiss({ active: () => ask.open, close: closeAsk })
onBeforeUnmount(closeAsk)
</script>

<template>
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

      <div v-if="pending" class="ar-wait" aria-hidden="true">
        <span class="skel"></span>
        <span class="skel"></span>
        <span class="skel"></span>
      </div>

      <article v-if="!turns.length" class="msg" data-who="agent">
        <div class="msg-head">
          <span class="emk" aria-hidden="true">
            <svg viewBox="0 0 30 30" aria-hidden="true">
              <rect class="bd" x="6" y="7" width="18" height="17" rx="3.4" />
              <rect class="eye" x="10.4" y="13" width="3.2" height="4.2" rx="1.1" />
              <rect class="eye" x="16.4" y="13" width="3.2" height="4.2" rx="1.1" />
            </svg>
          </span>
          <span class="who">the rail</span>
        </div>
        <div class="msg-body">
          <p>
            Ask about {{ props.row?.label || 'this connector' }}’s setup — what it reads, what it is
            pointed at, and what its last read said.
          </p>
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
          <span class="who">{{ turn.who === 'me' ? 'you' : 'the rail' }}</span>
          <span v-if="turn.when" class="when">{{ turn.when }}</span>
        </div>
        <div class="msg-body">
          <p v-for="(para, index) in turn.paras" :key="index">
            <template v-for="(part, at) in para" :key="at">
              <b v-if="part.num" class="num">{{ part.text }}</b>
              <button
                v-else-if="part.cite"
                class="cite"
                type="button"
                :title="`Show ${part.text}, behind this rail`"
                @click="cite(part)"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M5 12h13M12 5l7 7-7 7" />
                </svg>
                <span>{{ part.text }}</span>
              </button>
              <template v-else>{{ part.text }}</template>
            </template>
          </p>
        </div>
        <div v-if="turn.follow?.length" class="follow">
          <button
            v-for="next in turn.follow"
            :key="next"
            class="chipq"
            type="button"
            @click="askQuestion(next)"
          >{{ next }}</button>
        </div>
        <span v-if="turn.read" class="msg-read">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M4 5h11a3 3 0 0 1 3 3v11H7a3 3 0 0 1-3-3z" />
            <path d="M18 8h2v11h-2" />
          </svg>
          <b>{{ turn.read }}</b>
        </span>
        <div v-if="turn.foot" class="msg-foot">
          <span>{{ turn.foot }}</span>
          <button class="link" type="button" @click="cite(turn.footCite)">Show the call</button>
        </div>
      </article>
    </div>

    <div class="ar-foot">
      <div v-if="showStarters && starters.length" class="ar-start">
        <button
          v-for="start in starters"
          :key="start.label"
          class="chipq"
          type="button"
          @click="askQuestion(start.question)"
        >{{ start.label }}</button>
      </div>

      <p v-if="note" class="ar-note" :class="{ bad: note.bad }" :data-tone="note.tone">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5M12 8h.01" />
        </svg>
        <span>
          {{ note.text }}
          <button v-if="note.action" class="link" type="button" @click="note.run">{{ note.action }}</button>
        </span>
      </p>

      <div class="ar-dock">
        <div class="cp-dock">
          <div class="cp-picks">
            <span class="cp-stats">
              <b>{{ stats[0].n }}</b> {{ stats[0].unit }} <i></i> <b>{{ stats[1].n }}</b> {{ stats[1].unit }}
            </span>
          </div>
          <div class="cp-compose">
            <form class="slash-form" @submit.prevent="askQuestion(field)">
              <textarea
                ref="fieldEl"
                v-model="field"
                class="slash-input"
                rows="2"
                :placeholder="placeholder"
                :aria-label="`Ask about this ${scopeWord}`"
                @keydown.enter.exact.prevent="askQuestion(field)"
              ></textarea>
              <div class="slash-actions">
                <span class="slash-hint">
                  <kbd>⏎</kbd> ask
                  <span class="slash-hint-sep">·</span>
                  <span class="slash-hint-term"><kbd>{{ askKey }}</kbd> close</span>
                </span>
                <button class="go" type="submit" :disabled="!field.trim()" aria-label="Ask">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 19V5M5 12l7-7 7 7" />
                  </svg>
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  </aside>
</template>
