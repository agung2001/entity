<script setup>
/**
 * The automation page's Ask rail — the connector page's own `#ask-rail`, with the
 * same toggle, width, resize edge, sheet behaviour, scrim and Escape handling.
 *
 * Ask reads this record only. An answer arrives as a patch; Apply sets the page's
 * prompt draft and never saves it, so the prompt stays dirty until Save prompt.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import { call } from '@/composables/localBridge'
import { useDialogDismiss } from '@/composables/useDialog'
import { outputWord } from '@/lib/schedule'
import { promptDiff } from '@/lib/promptDiff'
import { matchesShortcut } from '@/lib/shortcuts'
import { hub } from '@/stores/hub'
import {
  ASK_WIDTH_DEFAULT,
  ASK_WIDTH_MAX,
  ASK_WIDTH_MIN,
  ask,
  closeAsk,
  setAskWidth,
  toggleAsk,
} from '@/connectors/ask/useAsk'

const props = defineProps({
  automation: { type: Object, required: true },
  workspace: { type: String, default: '' },
  locked: { type: Boolean, default: false },
  promptDraft: { type: String, default: '' },
})
const emit = defineEmits(['update:promptDraft'])

const question = ref('')
const answers = ref([])
const busy = ref(false)
const error = ref('')
const field = ref(null)
let seq = 0
let token = 0

const SUGGESTIONS = [
  'Be more specific about the output',
  'Add an acceptance check',
  'Keep it shorter',
]

const scope = computed(() => {
  const output = outputWord(props.automation?.output, props.automation?.post?.connector || 'threads')
  return `${output} · ${props.automation?.entity || 'no entity'}`
})

const rewriter = computed(() => {
  const name = String(props.automation?.entity || '')
  if (!name) return null
  return hub.agents.find((agent) => (agent.id || agent.name) === name || agent.name === name) || null
})

const canAsk = computed(() => Boolean(String(props.promptDraft || '').trim()) && !props.locked)

function useSuggestion(text) {
  question.value = text
  nextTick(() => field.value?.focus())
}

async function submitAsk() {
  if (busy.value || !canAsk.value) return
  const before = String(props.promptDraft || '')
  const guide = String(question.value || '').trim()
  const mine = ++token
  busy.value = true
  error.value = ''
  try {
    const data = await call('chat.enhance', {
      workspace: props.workspace || hub.workspace,
      threadId: '',
      harness: rewriter.value?.harness || '',
      model: props.automation?.model || rewriter.value?.model || '',
      draft: before.trim(),
      count: 1,
      guide,
    })
    if (mine !== token) return
    const list = Array.isArray(data?.variations) ? data.variations : []
    if (!list.length) throw new Error('The answer came back empty. The prompt was not changed.')
    const proposed = String(list[0]?.text || '')
    answers.value.unshift({
      id: (seq += 1),
      question: guide || 'Improve the prompt',
      proposed,
      diff: promptDiff(before, proposed),
      applied: false,
    })
    question.value = ''
  } catch (problem) {
    if (mine !== token) return
    error.value = problem?.message || 'The answer did not come back. The prompt was not changed.'
  } finally {
    if (mine === token) busy.value = false
  }
}

function applyPatch(answer) {
  if (props.locked || busy.value) return
  emit('update:promptDraft', answer.proposed)
  answer.applied = true
}

function keepAsking() {
  nextTick(() => field.value?.focus())
}

function focusAsk() {
  nextTick(() => {
    field.value?.focus()
    field.value?.scrollIntoView({ block: 'nearest' })
  })
}

defineExpose({ focusAsk })

/* Every answer is a patch for the prompt it was asked about. Switching records
   drops the transcript and closes the rail, like switching connectors. */
watch(
  () => props.automation?.id,
  () => {
    token += 1
    answers.value = []
    question.value = ''
    error.value = ''
    busy.value = false
    if (ask.open) closeAsk()
  },
)

watch(
  () => ask.open,
  (open) => {
    if (open) nextTick(() => field.value?.focus())
    else document.querySelector('.askbtn')?.focus()
  },
)

/* ── the rail's one free edge ───────────────────────────────────────────── */
const resizing = ref(false)
let dragStartX = 0
let dragStartWidth = ASK_WIDTH_DEFAULT

function startResize(event) {
  if (event.button !== 0) return
  event.preventDefault()
  resizing.value = true
  dragStartX = event.clientX
  dragStartWidth = ask.width
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', stopResize)
}
function onResizeMove(event) {
  if (!resizing.value) return
  setAskWidth(dragStartWidth - (event.clientX - dragStartX))
}
function stopResize() {
  if (!resizing.value) return
  resizing.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', stopResize)
  setAskWidth(ask.width, { remember: true })
}
function nudgeResize(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  setAskWidth(ask.width + (event.key === 'ArrowLeft' ? 16 : -16), { remember: true })
}
function resetWidth() {
  setAskWidth(ASK_WIDTH_DEFAULT, { remember: true })
}

/* One window listener for the page's one rail; `Esc` is the dismiss stack's. */
function onKey(event) {
  if (!matchesShortcut('ask-rail', event)) return
  event.preventDefault()
  toggleAsk()
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  token += 1
  window.removeEventListener('keydown', onKey)
  stopResize()
  closeAsk()
})

useDialogDismiss({ active: () => ask.open, close: closeAsk })
</script>

<template>
  <Transition name="ask-slide">
    <aside
      v-if="ask.open"
      id="ask-rail"
      class="ask-rail automation-rail"
      :data-resizing="resizing ? '1' : '0'"
      aria-label="Ask about this automation"
    >
      <button
        class="ar-resize"
        type="button"
        role="separator"
        aria-orientation="vertical"
        :aria-label="`Resize the automation rail, ${ask.width} pixels`"
        :aria-valuenow="ask.width"
        :aria-valuemin="ASK_WIDTH_MIN"
        :aria-valuemax="ASK_WIDTH_MAX"
        title="Drag to resize · double-click to reset"
        @pointerdown="startResize"
        @keydown="nudgeResize"
        @dblclick="resetWidth"
      ></button>

      <div class="ar-head">
        <span class="ar-mk" aria-hidden="true"><AutomationIcon :icon="automation.icon" /></span>
        <div class="ar-title">
          <h2>Ask</h2>
          <span class="ar-scope" :title="scope">{{ scope }}</span>
        </div>
        <button class="ar-x" type="button" aria-label="Close this rail" @click="closeAsk">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <div class="ar-body amr-body">
        <p class="amr-hint">Reads this record, nothing else.</p>
        <p v-if="locked" class="amr-note">
          {{ automation.status === 'archived' ? 'Archived — restore it to edit.' : 'A workspace automation — its owner or an admin edits it.' }}
        </p>
        <p v-if="error" class="amr-error" role="status">{{ error }}</p>

        <div class="amr-pane" role="region" aria-label="Ask">
          <div class="amr-ask">
            <div class="amr-chips" role="group" aria-label="Suggested asks">
              <button
                v-for="text in SUGGESTIONS"
                :key="text"
                class="amr-chip"
                type="button"
                :disabled="busy || locked"
                @click="useSuggestion(text)"
              >
                {{ text }}
              </button>
            </div>
            <label class="amr-lab" for="amr-question">Ask for a change to the prompt</label>
            <textarea
              id="amr-question"
              ref="field"
              v-model="question"
              class="amr-input amr-textarea"
              rows="3"
              :disabled="busy || locked"
              placeholder="What should the prompt do differently? e.g. name the acceptance check"
              @keydown.meta.enter.prevent="submitAsk"
              @keydown.ctrl.enter.prevent="submitAsk"
            ></textarea>
            <div class="amr-actions">
              <button class="btn btn-sm btn-primary" type="button" :disabled="busy || !canAsk" @click="submitAsk">
                {{ busy ? 'Asking…' : 'Ask' }}
              </button>
            </div>
          </div>

          <div v-if="!answers.length && !busy" class="amr-note">
            Ask for a change and read the patch before it touches the prompt. Nothing is applied until you press
            Apply to prompt, and nothing is saved until Save prompt.
          </div>

          <article v-for="answer in answers" :key="answer.id" class="amr-answer">
            <p class="amr-question">{{ answer.question }}</p>
            <div class="amr-patch" aria-label="Proposed patch">
              <div
                v-for="(row, index) in answer.diff.rows.filter((entry) => entry.kind !== 'same').slice(0, 6)"
                :key="`${answer.id}-${index}`"
                class="amr-line"
                :class="row.kind === 'del' ? 'amr-del' : 'amr-add'"
              >
                <span class="amr-sign" aria-hidden="true">{{ row.kind === 'del' ? '−' : '+' }}</span>
                <span>{{ row.text }}</span>
              </div>
              <p
                v-if="answer.diff.rows.filter((entry) => entry.kind !== 'same').length > 6"
                class="amr-more"
              >
                +{{ answer.diff.rows.filter((entry) => entry.kind !== 'same').length - 6 }} more
                {{ answer.diff.rows.filter((entry) => entry.kind !== 'same').length - 6 === 1 ? 'line' : 'lines' }}
              </p>
              <p v-if="!answer.diff.changed" class="amr-more">No change — the answer matched the prompt.</p>
            </div>
            <div class="amr-actions">
              <button
                class="btn btn-sm"
                type="button"
                :disabled="busy || locked || !answer.diff.changed"
                @click="applyPatch(answer)"
              >
                {{ answer.applied ? 'Applied' : 'Apply to prompt' }}
              </button>
              <button class="btn btn-sm btn-ghost" type="button" @click="keepAsking">Keep asking</button>
            </div>
          </article>
        </div>
      </div>

      <div class="ar-foot amr-foot">
        <span>Apply changes the draft; Save prompt keeps it.</span>
      </div>
    </aside>
  </Transition>
</template>
