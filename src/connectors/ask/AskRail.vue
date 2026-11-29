<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { initials } from '@/stores/hub'
import IntegrationMark from '@/components/IntegrationMark.vue'
import { matchesShortcut, shortcutLabel } from '@/lib/shortcuts'
import { useDialogDismiss } from '@/composables/useDialog'
import { ask, closeAsk, toggleAsk } from '@/connectors/ask/useAsk'
import {
  agoText,
  cardsWord,
  clockText,
  connectorFacts,
  connectorState,
  accountsOf,
  countWord,
  dashboardFacts,
  healthTone as toneForHealth,
  healthWord,
  hoursText,
  payloadOf,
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
 * claim with a number ends in a citation naming the card it came from, and every
 * connector question is answered from its own row and state object — nothing
 * here knows one connector's field by name.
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

/* ── the dashboard's payload ─────────────────────────────────────────────
   Read once when the rail opens on this scope, and again when it is opened
   again — the look that notices the tab has read since. Never per question: a
   question is answered from the snapshot below. */
const payload = ref(null)
const payloadFailure = ref(null)
const loading = ref(false)

const turns = ref([])
const note = ref(null)
const pending = ref(false)
let seq = 0

const hhmm = () => new Date().toTimeString().slice(0, 5)

/* The answer a newer read makes stale. */
const lastAnswer = computed(() => [...turns.value].reverse().find((turn) => turn.who === 'agent'))

const dash = computed(() => dashboardFacts(payload.value))
const people = computed(() => (Array.isArray(payload.value?.people) ? payload.value.people : []))
const projects = computed(() => (Array.isArray(payload.value?.projects) ? payload.value.projects : []))
const daily = computed(() => (Array.isArray(payload.value?.daily) ? payload.value.daily : []))
const totalSeconds = computed(() => Number(payload.value?.seconds) || 0)

async function loadPayload() {
  if (loading.value) return
  loading.value = true
  const before = String(payload.value?.readAt || '')
  const answeredAt = String(lastAnswer.value?.at || '')
  try {
    payload.value = await payloadOf(props.row)
    payloadFailure.value = null
  } catch (problem) {
    payloadFailure.value = {
      code: String(problem?.code || 'error'),
      message: String(problem?.message || problem),
      at: new Date().toISOString(),
    }
    payload.value = null
  } finally {
    loading.value = false
  }
  /* The tab may have been read again while this rail was closed. The answer does
     not re-render: the note says which read it belongs to and offers to ask the
     same question against the newer one. */
  const after = String(payload.value?.readAt || '')
  if (before && after && after !== before && answeredAt && answeredAt === before) {
    note.value = {
      tone: 'warn',
      text: `The tab was read again at ${clockText(after)}, after this answer.`,
      action: 'Re-read now',
      run: reRead,
    }
  }
}

watch(
  () => props.scope,
  () => {
    note.value = null
  },
)

watch(
  [() => ask.open, () => props.scope],
  ([open, scope]) => {
    if (open && scope === 'dashboard') loadPayload()
  },
  { immediate: true },
)

/* ── the scope's own words ───────────────────────────────────────────────
   The connector's facts first, then what its state answers. A row nobody has
   probed says its kind and nothing invented. */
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

/* Three facts, each one a thing the connector or the read actually stores. */
const facts = computed(() => {
  if (unreadable.value) {
    return [
      { id: 'answer', tone: 'bad', text: 'cannot read' },
      { id: 'ask', tone: 'bad', text: 'nothing to ask about' },
      { id: 'reads', tone: '', text: '0 reads' },
    ]
  }
  if (props.scope === 'dashboard') {
    const first = dash.value.counts.find((entry) => entry.n > 0) || dash.value.counts[0]
    return [
      { id: 'answer', tone: healthToneValue.value, text: health.value },
      {
        id: 'read',
        tone: '',
        text: dash.value.readAt ? `read ${agoText(dash.value.readAt)}` : 'no read yet',
      },
      { id: 'count', tone: '', text: first ? countWord(first.n, first.label.replace(/s$/, ''), first.label) : 'nothing counted' },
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

/* What the read behind this connector amounts to, in the read's own noun. */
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

/* What the dock says this scope holds: the connector's own count on Overview,
   and the window plus the cards the answers can cite on Dashboard. */
const stats = computed(() => {
  if (props.scope === 'dashboard') {
    if (dash.value.kind !== 'clockify') {
      const first = dash.value.counts.find((entry) => entry.n > 0) || dash.value.counts[0]
      return [
        { n: first?.n || 0, unit: first?.label || 'items' },
        { n: dash.value.cards || 0, unit: 'cards' },
      ]
    }
    const weeks = Number(dash.value.weeks) || 1
    return [
      { n: weeks, unit: weeks === 1 ? 'week' : 'weeks' },
      { n: dash.value.cards || 0, unit: 'cards' },
    ]
  }
  return [
    { n: count.value.n, unit: count.value.unit },
    { n: 1, unit: 'card' },
  ]
})

const placeholder = computed(() => {
  if (unreadable.value) return 'Reading is blocked — the note above says why'
  if (props.scope === 'dashboard') return 'Ask about this week…'
  return 'Ask about this connector…'
})

/* ── citations ───────────────────────────────────────────────────────────
   A citation names a card in the member's words, never a footnote number, and
   the card it names is found by its own heading — so the rail cannot cite a card
   the page does not draw. A dashboard citation carries the landmark id the card
   already owns. */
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

const setupCard = computed(() => {
  if (hasCard('workspace')) return 'workspace'
  if (hasCard('accounts')) return 'accounts'
  if (hasCard('sign-in')) return 'sign-in'
  if (hasCard('feed')) return 'feed'
  if (hasCard('endpoint')) return 'endpoint'
  if (hasCard('api key')) return 'api key'
  return 'in the chat'
})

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
  props.scope === 'dashboard'
    ? dash.value.shapes.map((shape) => ({ label: shape.label, question: shape.label }))
    : CONNECTOR_STARTERS.map((label) => ({ label, question: label })),
)

const showStarters = computed(() => !turns.value.length && !field.value.trim())

/* The turn at rest: one sentence about what the rail is holding. */
const greeting = computed(() => {
  if (props.scope === 'connector') {
    return {
      paras: [
        [
          txt(
            `Ask about ${props.row?.label || 'this connector'}’s setup — what it reads, what it is pointed at, and what its last read said.`,
          ),
        ],
      ],
    }
  }
  if (!payload.value) {
    return {
      paras: [
        [
          txt(
            'No read is in reach from this page yet. The rail can still answer about setup, and it will not invent a number it cannot see.',
          ),
        ],
      ],
    }
  }
  if (dash.value.kind === 'clockify') {
    const tracked = people.value.filter((entry) => entry.seconds > 0).length
    return {
      paras: [
        [
          txt('This tab is holding '),
          txt(dash.value.range || 'this week'),
          txt(': '),
          num(hoursText(totalSeconds.value)),
          txt(' tracked, '),
          num(tracked),
          txt(' of '),
          num(people.value.length),
          txt(' people, '),
          num(projects.value.length),
          txt(' projects '),
          citing('team', 'ck-team-head'),
          txt(' '),
          citing('projects', 'ck-proj-head'),
          txt('. Ask about any of it.'),
        ],
      ],
    }
  }
  const counts = dash.value.counts.filter((entry) => entry.n > 0).slice(0, 3)
  return {
    paras: [
      [
        txt(`This tab is holding ${dash.value.range || 'a read'} `),
        txt(counts.length ? `— ${counts.map((entry) => `${entry.n} ${entry.label}`).join(', ')}.` : 'with nothing counted in it.'),
        txt(' The rail can read what the payload plainly holds, and says so when a question is beyond it.'),
      ],
    ],
  }
})

/* ── one template per connector question shape ─────────────────────────────── */

function readsAnswer() {
  const row = props.row || {}
  const paras = []
  paras.push([txt(`${row.label || 'This connector'} is ${kindPhrase.value}.`)])

  const work = row.work || null
  if (work?.mention) {
    paras.push([
      txt('It answers '),
      txt(work.mention),
      txt(` and resolves ${work.resolves || 'what the entry names'} `),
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
    read: `read the connection card${
      count.value.n && count.value.unit !== 'tools'
        ? ` · ${countWord(count.value.n, count.value.unit.replace(/s$/, ''), count.value.unit)}`
        : ''
    }`,
    foot: `${readsWord(info.value.reads)} · ${cardsWord(1)}`,
    footCite: { text: readsCard.value, cite: true },
  }
}

function setupAnswer() {
  const row = props.row || {}
  const label = row.label || 'This connector'
  const at = info.value.at
  const accounts = accountsOf(props.row, state.value)
  const connected = accounts.filter((entry) => entry.status === 'connected').length

  if (row.kind === 'mcp') {
    return {
      paras: [
        [
          txt(`${label} has no workspace to choose: it is an MCP server bound in ${row.binding || 'this workspace’s pool'}`),
          at && at !== row.binding ? txt(` and pointed at ${at}`) : txt(''),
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
          txt(`${label} reads inside ${at || 'the workspace this page names'}, with the API key on this machine `),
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
  const trouble = info.value.trouble
  const paras = []
  if (trouble.dead) {
    if (trouble.code) {
      paras.push([
        txt(`${label} cannot read right now. It answered `),
        num(trouble.code),
        txt(` at ${clockText(trouble.at) || 'the last attempt'} `),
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
    if (trouble.detail) paras.push([txt(`${trouble.detail}.`)])
  } else if (trouble.shaky) {
    paras.push([
      txt(`${label} did not answer on its last read at ${clockText(trouble.at) || 'its last attempt'} `),
      citing(setupCard.value),
      txt('.'),
    ])
    if (trouble.detail) paras.push([txt(`${trouble.detail}.`)])
  } else {
    const last = info.value.readAt ? agoText(info.value.readAt) : ''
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

const CONNECTOR_SHAPES = [
  { id: 'fail', test: /fail|error|broken|why|verify|401|403|answer/i, build: failAnswer },
  { id: 'setup', test: /workspace|change|account|point|setting|sign|folder|where|connect/i, build: setupAnswer },
  { id: 'reads', test: /read|exactly|what does it|data|endpoint|mention/i, build: readsAnswer },
]

function closedAnswer(scope) {
  const list =
    scope === 'dashboard'
      ? dash.value.shapes.map((shape) => shape.label)
      : CONNECTOR_STARTERS
  if (!list.length) {
    return {
      paras: [
        [
          txt('No read is in reach from this page, so there is nothing to ask about yet. The rail can still answer about the connector itself — open it on Overview.'),
        ],
      ],
      read: 'nothing was invented',
      foot: `0 reads · ${cardsWord(0)}`,
      footCite: null,
    }
  }
  return {
    paras: [
      [
        txt('This rail answers what you can see: '),
        txt(list.join(', ')),
        txt('. It does not guess at a fourth.'),
      ],
    ],
    read: 'nothing was invented',
    foot: `0 reads · ${cardsWord(0)}`,
    footCite: { text: scope === 'dashboard' ? 'projects' : readsCard.value, cite: true, id: scope === 'dashboard' ? 'ck-proj-head' : '' },
  }
}

/* ── one template per dashboard question shape ─────────────────────────────── */

const trackedPeople = computed(() =>
  people.value.filter((entry) => entry.seconds > 0).sort((a, b) => b.seconds - a.seconds),
)
const topProject = computed(() => projects.value[0] || null)
const bestDay = computed(() =>
  daily.value.reduce((best, day) => (day.seconds > (best?.seconds || 0) ? day : best), null),
)
const activeDays = computed(() => daily.value.filter((day) => day.seconds > 0).length)
const averageSeconds = computed(() =>
  trackedPeople.value.length ? totalSeconds.value / trackedPeople.value.length : 0,
)

function signed(seconds) {
  const diff = Math.round(Number(seconds) || 0)
  if (!diff) return ''
  return `${diff > 0 ? '+' : '−'}${hoursText(Math.abs(diff))}`
}

function answer(paras, read, follow = []) {
  const cites = new Set()
  for (const para of paras) for (const part of para) if (part.cite) cites.add(part.text)
  return {
    paras,
    read,
    follow,
    foot: `1 read · ${cardsWord(cites.size)}`,
    footCite: cites.size ? { text: [...cites][0], cite: true } : null,
  }
}

function shortAnswer() {
  const under = [...trackedPeople.value].reverse().filter((entry) => entry.seconds < 20 * 3600)
  const who = under[0] || trackedPeople.value[trackedPeople.value.length - 1] || null
  const paras = []
  if (!who) {
    paras.push([txt('Nobody logged a minute this week, so there is nobody to be short '), citing('team', 'ck-team-head'), txt('.')])
  } else {
    const behind = who.previousSeconds ? signed(who.seconds - who.previousSeconds) : ''
    paras.push([
      txt('“Short” is the fewest hours on the team, and that is '),
      txt(who.name || who.login),
      txt(' at '),
      num(hoursText(who.seconds)),
      txt(' against a team average of '),
      num(hoursText(averageSeconds.value)),
      behind ? txt(`, ${behind} on the week before`) : txt(''),
      txt(' '),
      citing('team', 'ck-team-head'),
      txt('.'),
    ])
  }
  if (topProject.value) {
    paras.push([
      txt('The week is not thin in one place: '),
      txt(topProject.value.label),
      txt(' alone carries '),
      num(hoursText(topProject.value.seconds)),
      txt(' '),
      citing('projects', 'ck-proj-head'),
      txt('.'),
    ])
  }
  return answer(paras, `read this tab · ${countWord(dash.value.weeks, 'week', 'weeks')}`, [
    'What did they log it against?',
    'Compare with last week',
    'Who logged the most?',
  ])
}

function whereAnswer() {
  const top = topProject.value
  if (!top) {
    return answer(
      [[txt('No project carried hours this week, so there is nowhere the week went '), citing('projects', 'ck-proj-head'), txt('.')]],
      `read this tab · ${countWord(dash.value.weeks, 'week', 'weeks')}`,
      ['Who is short this week?', 'Which day was the heaviest?', 'Compare with last week'],
    )
  }
  const paras = [
    [
      txt(top.label),
      txt(' carried '),
      num(hoursText(top.seconds)),
      txt(' — '),
      num(`${Math.round(Number(top.pct) || 0)}%`),
      txt(' of the week '),
      citing('projects', 'ck-proj-head'),
      txt('.'),
    ],
  ]
  const second = projects.value[1]
  if (second) {
    const rest = projects.value.length - 2
    paras.push([
      txt('Then '),
      txt(second.label),
      txt(' at '),
      num(hoursText(second.seconds)),
      rest > 0 ? txt(', and ') : txt(' '),
      ...(rest > 0 ? [num(rest), txt(' more projects with hours ')] : []),
      citing('projects', 'ck-proj-head'),
      txt('.'),
    ])
  }
  return answer(paras, `read this tab · ${countWord(dash.value.weeks, 'week', 'weeks')}`, [
    'Which day was the heaviest?',
    'Who logged the most?',
    'Compare with last week',
  ])
}

function dayAnswer() {
  const best = bestDay.value
  const paras = best
    ? [
        [
          txt(best.label),
          txt(' was the heaviest day at '),
          num(hoursText(best.seconds)),
          txt(', with '),
          num(activeDays.value),
          txt(' of '),
          num(daily.value.length || 7),
          txt(' days holding time '),
          citing('the week', 'ck-week-head'),
          txt('.'),
        ],
      ]
    : [
        [
          txt('No day carried hours — the whole week is empty '),
          citing('the week', 'ck-week-head'),
          txt('.'),
        ],
      ]
  return answer(paras, `read this tab · ${countWord(dash.value.weeks, 'week', 'weeks')}`, [
    'Where did the hours go?',
    'Who logged the most?',
    'Compare with last week',
  ])
}

function mostAnswer() {
  const top = trackedPeople.value[0] || null
  if (!top) {
    return answer([[txt('No one logged time this week '), citing('team', 'ck-team-head'), txt('.')]], `read this tab · ${countWord(dash.value.weeks, 'week', 'weeks')}`, [
      'Who is short this week?',
      'Where did the hours go?',
      'Compare with last week',
    ])
  }
  return answer(
    [
      [
        txt(top.name || top.login),
        txt(' logged the most — '),
        num(hoursText(top.seconds)),
        txt(', '),
        num(`${Math.round(Number(top.pct) || 0)}%`),
        txt(' of the team’s week '),
        citing('team', 'ck-team-head'),
        txt('.'),
      ],
    ],
    `read this tab · ${countWord(dash.value.weeks, 'week', 'weeks')}`,
    ['Who is short this week?', 'Where did the hours go?', 'Compare with last week'],
  )
}

function againstAnswer(question) {
  const text = String(question || '')
  const who =
    trackedPeople.value.find((entry) => entry.name && text.toLowerCase().includes(entry.name.toLowerCase())) ||
    trackedPeople.value[trackedPeople.value.length - 1] ||
    null
  if (!who) {
    return answer([[txt('Nobody logged time this week, so there is nothing to break down '), citing('projects', 'ck-proj-head'), txt('.')]], `read this tab · ${countWord(dash.value.weeks, 'week', 'weeks')}`, ['Where did the hours go?', 'Who is short this week?'])
  }
  const rows = projects.value
    .map((project) => ({
      label: project.label,
      seconds: project.members.find((member) => member.login === who.login)?.seconds || 0,
    }))
    .filter((row) => row.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds)
  if (!rows.length) {
    return answer(
      [[txt(`${who.name || who.login} logged time, but no project row carries it this week `), citing('projects', 'ck-proj-head'), txt('.')]],
      `read this tab · ${countWord(dash.value.weeks, 'week', 'weeks')}`,
      ['Who is short this week?', 'Who logged the most?', 'Where did the hours go?'],
    )
  }
  const paras = [
    [
      txt(`${who.name || who.login} logged `),
      num(hoursText(who.seconds)),
      txt(' against '),
      num(rows.length),
      txt(` ${rows.length === 1 ? 'project' : 'projects'}: `),
      txt(rows.slice(0, 3).map((row) => `${row.label} ${hoursText(row.seconds)}`).join(', ')),
      txt(' '),
      citing('projects', 'ck-proj-head'),
      txt('.'),
    ],
  ]
  return answer(paras, `read this tab · ${countWord(dash.value.weeks, 'week', 'weeks')}`, [
    'Who is short this week?',
    'Who logged the most?',
    'Compare with last week',
  ])
}

function compareAnswer() {
  const previous = Number(payload.value?.previous?.seconds)
  if (!Number.isFinite(previous)) {
    return answer(
      [[txt('The previous week was not read, so there is nothing to compare against '), citing('the week in a sentence', 'ck-sum-head'), txt('.')]],
      `read this tab · ${countWord(dash.value.weeks, 'week', 'weeks')}`,
      ['Where did the hours go?', 'Who logged the most?', 'Which day was the heaviest?'],
    )
  }
  const change = signed(totalSeconds.value - previous)
  return answer(
    [
      [
        txt('This week is '),
        num(hoursText(totalSeconds.value)),
        txt(' against '),
        num(hoursText(previous)),
        txt(' the week before — '),
        change ? num(change) : txt('no change'),
        txt(' '),
        citing('the week in a sentence', 'ck-sum-head'),
        txt('.'),
      ],
    ],
    `read this tab · ${countWord(dash.value.weeks, 'week', 'weeks')}`,
    ['Who is short this week?', 'Where did the hours go?', 'Which day was the heaviest?'],
  )
}

function refusalAnswer() {
  note.value = {
    tone: 'warn',
    text: `A trend needs more weeks than this tab has read. It holds ${dash.value.range || 'this week'} and the week before it — two points, which is not a line.`,
    action: 'Read two more weeks',
    run: readMoreWeeks,
  }
  const paras = [
    [
      txt('“Trending” needs more weeks than this tab has read. It holds '),
      txt(dash.value.range || 'this week'),
      txt(' and the week before it — two points, per person and per project. Two points is not a line, and saying “up” from them would be a claim about a chart nobody drew.'),
    ],
  ]
  if (topProject.value) {
    paras.push([
      txt('What it can say is on the screen: '),
      txt(topProject.value.label),
      txt(' is '),
      num(hoursText(topProject.value.seconds)),
      txt(' this week against '),
      num(hoursText(totalSeconds.value)),
      txt(' across the team '),
      citing('projects', 'ck-proj-head'),
      txt('.'),
    ])
  }
  return {
    paras,
    read: 'nothing was invented',
    foot: `0 reads · ${cardsWord(1)}`,
    footCite: { text: 'projects', cite: true, id: 'ck-proj-head' },
  }
}

function readMoreWeeks() {
  document.getElementById('cxn-pane-dashboard')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  note.value = {
    tone: 'warn',
    text: 'The tab reads one week per step. Step it back on Dashboard and ask again — the rail will use the newer read, and it still will not draw a line through two points.',
  }
}

/* ── the generic dashboard shapes ────────────────────────────────────────── */

const genericFollow = (id) =>
  dash.value.shapes.filter((shape) => shape.id !== id).map((shape) => shape.label)

function holdsAnswer() {
  const counts = dash.value.counts.filter((entry) => entry.n > 0)
  return {
    paras: [
      [
        txt(`This read covers ${dash.value.range || 'one range'} and holds `),
        txt(counts.length ? counts.map((entry) => `${entry.n} ${entry.label}`).join(', ') : 'no countable item'),
        txt('. That is everything this payload plainly says about its own contents.'),
      ],
    ],
    read: `read this tab${dash.value.range ? ` · ${dash.value.range}` : ''}`,
    follow: genericFollow('holds'),
    foot: `1 read · ${cardsWord(0)}`,
    footCite: null,
  }
}

function ageAnswer() {
  return {
    paras: [
      [
        txt('This read landed '),
        txt(dash.value.readAt ? `${agoText(dash.value.readAt)}, at ${clockText(dash.value.readAt)}` : 'at a time the payload did not stamp'),
        txt('. The rail reports the read it holds; it does not go looking for a newer one unless you ask it to.'),
      ],
    ],
    read: `read this tab${dash.value.range ? ` · ${dash.value.range}` : ''}`,
    follow: genericFollow('age'),
    foot: `1 read · ${cardsWord(0)}`,
    footCite: null,
  }
}

function limitsAnswer() {
  return {
    paras: [[txt(dash.value.cannot)]],
    read: 'nothing was invented',
    follow: genericFollow('limits'),
    foot: `0 reads · ${cardsWord(0)}`,
    footCite: null,
  }
}

const DASHBOARD_SHAPES = [
  { id: 'trend', test: /trend|trending|over time|forecast|growth|last month|last quarter|this year|since/i, build: refusalAnswer },
  { id: 'short', test: /short|under|quiet|\blow\b|fewest/i, build: shortAnswer },
  { id: 'where', test: /where|\bgo\b|project|client|spend|carried/i, build: whereAnswer },
  { id: 'day', test: /day|heaviest|busiest|weekend/i, build: dayAnswer },
  { id: 'most', test: /\bmost\b|\btop\b|logged the/i, build: mostAnswer },
  { id: 'against', test: /against|what did .* log|log it/i, build: againstAnswer },
  { id: 'compare', test: /compare|previous|last week|versus|vs/i, build: compareAnswer },
]

const GENERIC_SHAPES = [
  { id: 'holds', test: /hold|tab|contain|what.*here/i, build: holdsAnswer },
  { id: 'age', test: /old|when|read at|age|fresh/i, build: ageAnswer },
  { id: 'limits', test: /cannot|can.t|not answer|limit|refus/i, build: limitsAnswer },
]

/* A trend is the one question the week genuinely cannot answer, so it takes the
   refusal path before any other word can claim it. */
function composeDashboard(question) {
  note.value = null
  const shapes = dash.value.kind === 'clockify' ? DASHBOARD_SHAPES : GENERIC_SHAPES
  const shape = shapes.find((entry) => entry.test.test(question))
  if (!shape) return closedAnswer('dashboard')
  return shape.id === 'against' ? shape.build(question) : shape.build()
}

function compose(question) {
  if (props.scope === 'dashboard') return composeDashboard(question)
  /* A note describes one scope's read: a dashboard warning has nothing to say
     about a connector answer. */
  note.value = null
  const shape = CONNECTOR_SHAPES.find((entry) => entry.test.test(question))
  return shape ? shape.build() : closedAnswer('connector')
}

async function askQuestion(text) {
  const question = String(text ?? '').trim()
  if (!question || pending.value) return
  const when = hhmm()
  turns.value.push({ id: (seq += 1), who: 'me', when, paras: [[txt(question)]] })
  field.value = ''
  if (props.scope === 'dashboard' && !payload.value && !payloadFailure.value) {
    pending.value = true
    await loadPayload()
    pending.value = false
  }
  turns.value.push({
    id: (seq += 1),
    who: 'agent',
    when,
    ...compose(question),
    at: props.scope === 'dashboard' ? String(payload.value?.readAt || '') : '',
  })
}

function reRead() {
  const asked = [...turns.value].reverse().find((turn) => turn.who === 'me')
  if (!asked) return
  const question = asked.paras[0].map((part) => part.text).join('')
  const at = payload.value?.readAt || ''
  const last = [...turns.value].reverse().find((turn) => turn.who === 'agent')
  if (last) {
    const fresh = { ...compose(question), at }
    if (!fresh.follow) fresh.follow = []
    Object.assign(last, fresh)
  }
}

const restNote = computed(() => {
  if (props.scope !== 'dashboard' || !payload.value || note.value) return null
  return {
    tone: '',
    text: `Answers use the read this tab already holds — ${dash.value.range || 'this read'}${dash.value.readAt ? `, read ${agoText(dash.value.readAt)}` : ''}. A citation flashes the card it names, behind this rail.`,
  }
})

/* ── the unreadable scope ────────────────────────────────────────────────
   A key that stopped verifying is the one failure the rail must explain rather
   than work around: there is nothing to answer from, so the facts go red, the
   note names the code and the time, and the field is **inert with its reason in
   text** — a dashed edge and a `disabled` attribute are the shape of the fact,
   never the only place it is said. Ask itself stays enabled: this rail is where
   the failure is read. */
const failureCode = computed(() => {
  const code = String(payloadFailure.value?.code || '')
  const status = code.match(/\b(4\d{2}|5\d{2})\b/)
  if (status) return status[1]
  if (/no-key/i.test(code)) return 'no key on this machine'
  if (/no-workspace/i.test(code)) return 'no workspace chosen'
  if (info.value.trouble.code) return String(info.value.trouble.code)
  return ''
})

const unreadable = computed(() => {
  if (props.scope === 'dashboard' && payloadFailure.value) {
    if (/-(401|403)|no-key|no-workspace|unauthor|refus/i.test(payloadFailure.value.code)) return true
  }
  return info.value.trouble.dead
})

const inertNote = computed(() => {
  if (!unreadable.value) return null
  const label = props.row?.label || 'This connector'
  const at = clockText(payloadFailure.value?.at || info.value.trouble.at)
  const code = failureCode.value
  const said = String(payloadFailure.value?.message || info.value.trouble.detail || '')
    .replace(/\s+/g, ' ')
    .trim()
  /* The connector's own sentence often opens by naming the same code this note
     just named, so that opening is dropped rather than printed twice. */
  const detail = said
    .replace(new RegExp(`^${label} answered ${code || '\\d+'}[.:]?\\s*`, 'i'), '')
    .trim()
  const first = code
    ? `${label} answered ${code}${at ? ` at ${at}` : ''}.`
    : `${label} cannot read${at ? ` — the last attempt was at ${at}` : ''}.`
  return {
    bad: true,
    tone: 'bad',
    text: `${first}${detail ? ` ${detail}` : ''} The field below is inert until that changes; asking is off, and this note is the reason.`,
    action: null,
  }
})

/* A read that failed for a reason that is not a dead credential — a timeout, a
   budget pause — is a warning, not an inert field: the rail can still answer
   about setup, and this note says what the last read said. */
const failureNote = computed(() => {
  if (!payloadFailure.value) return null
  const label = props.row?.label || 'This connector'
  const at = clockText(payloadFailure.value.at)
  const detail = String(payloadFailure.value.message || '').replace(/\s+/g, ' ').trim()
  return {
    tone: 'warn',
    text: `${label} did not answer${at ? ` at ${at}` : ''}${failureCode.value ? ` (${failureCode.value})` : ''}. ${detail}${detail ? ' ' : ''}Nothing was answered from a read that is not there.`,
    action: 'Read again',
    run: () => loadPayload(),
  }
})

const shownNote = computed(
  () => inertNote.value || failureNote.value || note.value || restNote.value,
)

/* A different connector is a different subject: the answers, the payload and the
   typed question all belong to the row they were asked about. */
watch(
  () => props.row?.id,
  () => {
    turns.value = []
    note.value = null
    payload.value = null
    payloadFailure.value = null
    field.value = ''
    if (ask.open) closeAsk()
  },
)

useDialogDismiss({ active: () => ask.open, close: closeAsk })

/* One window listener for the page's one rail: the `ask-rail` combo toggles it,
   and `Esc` is the dismiss stack's own. Focus goes to the field on open — the
   member pressed a key to ask something — and back to the trigger on close. */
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
      fieldEl.value?.focus()
    } else {
      document.querySelector('.askbtn')?.focus()
    }
  },
)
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
          <p v-for="(para, index) in greeting.paras" :key="index">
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
          <button v-if="turn.footCite" class="link" type="button" @click="cite(turn.footCite)">Show the call</button>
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

      <p
        v-if="shownNote"
        id="ask-why"
        class="ar-note"
        :class="{ bad: shownNote.bad }"
        :data-tone="shownNote.tone"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5M12 8h.01" />
        </svg>
        <span>
          {{ shownNote.text }}
          <button v-if="shownNote.action" class="link" type="button" @click="shownNote.run">
            {{ shownNote.action }}
          </button>
        </span>
      </p>

      <div class="ar-dock">
        <div class="cp-dock" :class="{ inert: unreadable }">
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
                :disabled="unreadable"
                :aria-describedby="unreadable ? 'ask-why' : undefined"
                @keydown.enter.exact.prevent="askQuestion(field)"
              ></textarea>
              <div class="slash-actions">
                <span class="slash-hint">
                  <kbd>⏎</kbd> ask
                  <span class="slash-hint-sep">·</span>
                  <span class="slash-hint-term"><kbd>{{ askKey }}</kbd> close</span>
                </span>
                <button class="go" type="submit" :disabled="unreadable || !field.trim()" aria-label="Ask">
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
  </Transition>
</template>
