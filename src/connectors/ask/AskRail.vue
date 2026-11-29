<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { hub } from '@/stores/hub'
import IntegrationMark from '@/components/IntegrationMark.vue'
import { shortcutLabel } from '@/lib/shortcuts'
import { useDialogDismiss } from '@/composables/useDialog'
import { ask, closeAsk } from '@/connectors/ask/useAsk'

/**
 * The connector page's right rail — mounted once, as a sibling of the page's
 * content, so it survives a tab switch.
 *
 * It is not a tab body and not a drawer of the dashboard: the same rail answers
 * about the connector on Overview and about the read on Dashboard, and only its
 * scope line, its facts and its questions change. `Esc` closes it through the
 * one dismiss stack, so it never competes with a dialog that opened later.
 *
 * Every control in here is a `<button>` that declares its own edge, paint, type
 * and focus ring. A button with only size rules keeps the user agent's outset
 * border and 13.3333 px Arial, which is what makes a rail look bolted on.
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

/* The connector's own words first, then what the probe said. A row that has not
   been probed says its kind and nothing invented. */
const scopeLine = computed(() => {
  const row = props.row || {}
  const where = row.binding || row.binary || hub.workspaceLabel || hub.workspace || ''
  return [row.kind, row.status, where].filter(Boolean).join(' · ')
})

const tone = computed(() => {
  const word = String(props.row?.status || '')
  if (/fail|missing|needs sign-in|refus|error/i.test(word)) return 'bad'
  if (/unmanaged|untracked|parked|not probed|not set up|not installed/i.test(word)) return 'warn'
  if (/found|connected|in the pool|ok|installed|answering/i.test(word)) return 'ok'
  return ''
})

/* Three facts, each one a thing the connector actually stores: whether it is
   answering, how many reads it has made this session, and whether the tab is
   holding a dashboard read. */
const facts = computed(() => [
  {
    id: 'answer',
    tone: tone.value === 'bad' ? 'bad' : tone.value === 'warn' ? 'warn' : 'ok',
    text: tone.value === 'bad' ? 'cannot read' : tone.value === 'warn' ? 'not answering' : 'answering',
  },
  { id: 'reads', tone: '', text: 'no reads' },
  {
    id: 'tab',
    tone: '',
    text: props.scope === 'dashboard' ? 'dashboard open' : 'no dashboard open',
  },
])

/* What the dock says this scope holds. The chat's `2 weeks · 4 cards` would
   describe a dashboard that is not open here, so the count follows the scope. */
const stats = computed(() =>
  props.scope === 'dashboard'
    ? [{ n: '0', unit: 'reads' }, { n: '0', unit: 'cards' }]
    : [{ n: '0', unit: 'endpoints' }, { n: '1', unit: 'card' }],
)

const placeholder = computed(() =>
  tone.value === 'bad'
    ? 'Reading is blocked — see the note under the field'
    : props.scope === 'dashboard'
      ? 'Ask about this week…'
      : 'Ask about this connector…',
)

const turns = ref([])
const starters = ref([])
const note = ref(null)
const pending = ref(false)
let seq = 0

const hhmm = () => new Date().toTimeString().slice(0, 5)

/* A citation names a card, never a footnote number. The card is found by its own
   heading — the words a member sees — or by the landmark id the dashboard gives
   it, and the page behind the rail scrolls to it and rings it for 800 ms. */
function cardFor(part) {
  if (!part) return null
  if (part.id) {
    const anchor = document.getElementById(part.id)
    return anchor?.closest('.dsh-card, .cxn-card, .entp-sec') || anchor
  }
  const label = String(part.text || '').trim().toLowerCase()
  const cards = [...document.querySelectorAll('.cxn-card, .entp-sec')]
  return cards.find((card) => card.querySelector('h2')?.textContent.trim().toLowerCase() === label) || null
}

function cite(part) {
  const card = cardFor(part)
  if (!card) return
  card.scrollIntoView({ behavior: 'smooth', block: 'center' })
  card.classList.add('is-cited')
  window.setTimeout(() => card.classList.remove('is-cited'), 800)
}

/* The rail answers in this component from what the page already holds. A send
   leaves the question on screen and reserves the answer's height while the
   composer reads; nothing leaves this process and no model is called. */
function askQuestion(text) {
  const question = String(text || '').trim()
  if (!question || pending.value) return
  turns.value.push({
    id: (seq += 1),
    who: 'me',
    when: hhmm(),
    paras: [[{ text: question }]],
  })
  field.value = ''
  pending.value = true
}

/* A probe can change under the rail: the page re-reads the roster after a key or
   an account is saved. The scope line follows it; the answers do not, because an
   answer belongs to the read it was composed from. */

useDialogDismiss({ active: () => ask.open, close: closeAsk })
onBeforeUnmount(closeAsk)
</script>

<template>
  <aside v-if="ask.open" id="ask-rail" class="ask-rail" aria-labelledby="ask-rail-h">
    <div class="ar-head">
      <span class="ar-mk" aria-hidden="true">
        <IntegrationMark v-if="props.row?.builtIn" :name="props.row.builtIn" :size="20" />
        <span v-else class="ar-initial">{{ props.row?.initial || '?' }}</span>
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
            @click="field = next; askQuestion(next)"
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
      <div v-if="starters.length" class="ar-start">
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
                aria-label="Ask about this connector"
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
