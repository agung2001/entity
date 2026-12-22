<script setup>
/**
 * The automation page's Ask rail — the connector page's own rail, rendered
 * through the shared Ask frame/who/facts/message components and the chat's own
 * composer. Ask reads this record only. An answer arrives as a patch; Apply sets
 * the page's prompt draft and never saves it, so the prompt stays dirty until
 * Save prompt.
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import AutomationIcon from '@/components/automation/AutomationIcon.vue'
import RailFoot from '@/components/RailFoot.vue'
import AskRailFrame from '@/components/ask/AskRailFrame.vue'
import AskWho from '@/components/ask/AskWho.vue'
import AskFacts from '@/components/ask/AskFacts.vue'
import AskMessage from '@/components/ask/AskMessage.vue'
import AskNote from '@/components/ask/AskNote.vue'
import { call } from '@/composables/localBridge'
import { outputWord } from '@/lib/schedule'
import { promptDiff } from '@/lib/promptDiff'
import { hub } from '@/stores/hub'
import { ask, closeAsk } from '@/connectors/ask/useAsk'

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
const footEl = ref(null)
const frame = ref(null)
let seq = 0
let token = 0

const SUGGESTIONS = [
  'Be more specific about the output',
  'Add an acceptance check',
  'Keep it shorter',
]

const hhmm = () => new Date().toTimeString().slice(0, 5)

const outputLabel = computed(() =>
  outputWord(props.automation?.output, props.automation?.post?.connector || 'threads'),
)
const autoEntityName = computed(() => String(props.automation?.entity || ''))
const scopeLine = computed(() => `${outputLabel.value} · ${autoEntityName.value || 'no entity'}`)
const rewriter = computed(() => {
  const name = autoEntityName.value
  if (!name) return null
  return hub.agents.find((agent) => (agent.id || agent.name) === name || agent.name === name) || null
})
const speakerHarness = computed(() => {
  const agent = rewriter.value
  return [agent?.harnessLabel || agent?.harness, props.automation?.model || agent?.model].filter(Boolean).join(' · ')
})
const speakerLabel = computed(() => rewriter.value?.name || autoEntityName.value || 'the entity')
const entityNameForMark = computed(() => autoEntityName.value || rewriter.value?.name || '')

const facts = computed(() => [
  { id: 'output', tone: '', text: outputLabel.value },
  { id: 'entity', tone: '', text: autoEntityName.value || 'No entity' },
  { id: 'mode', tone: props.locked ? 'warn' : '', text: props.locked ? 'read only' : 'patch only' },
])

const greeting = computed(
  () =>
    'Reads this record, nothing else. Ask for a change to this automation’s prompt and review the patch before it touches the prompt — Apply to prompt changes the draft, Save prompt keeps it.',
)

const lockedNote = computed(() =>
  props.automation?.status === 'archived'
    ? 'Archived — restore it to edit.'
    : 'A workspace automation — its owner or an admin edits it.',
)

const promptReady = computed(() => Boolean(String(props.promptDraft || '').trim()))
const canAsk = computed(() => promptReady.value && !props.locked)
const composerDisabled = computed(() => busy.value || props.locked || !promptReady.value)
const footNote = computed(() => {
  if (props.locked) return ''
  if (!promptReady.value) return 'Write a prompt first — Ask proposes changes to it.'
  return 'Apply changes the draft; Save prompt keeps it.'
})
const placeholder = computed(() => 'Ask for a change to the prompt…')
const askLabel = computed(() => 'Ask for a change to the prompt')

/* The pending turn gets the same elapsed clock as a connector turn. */
const elapsedMs = ref(0)
let clockTimer = null
const elapsedLabel = computed(() => {
  const seconds = Math.max(0, Math.round(elapsedMs.value / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
})
const liveSteps = computed(() => [{ type: 'status', tool: `Asking ${speakerLabel.value}`, detail: '' }])

function startClock() {
  stopClock()
  elapsedMs.value = 0
  const startedAt = Date.now()
  clockTimer = setInterval(() => {
    elapsedMs.value = Date.now() - startedAt
  }, 250)
}
function stopClock() {
  if (!clockTimer) return
  clearInterval(clockTimer)
  clockTimer = null
}

const patchRows = (answer) => answer.diff.rows.filter((entry) => entry.kind !== 'same')

function useSuggestion(text) {
  question.value = text
  nextTick(() => footEl.value?.focus())
}

async function submitAsk(text) {
  if (busy.value || !canAsk.value) return
  const before = String(props.promptDraft || '')
  const guide = String(text ?? question.value ?? '').trim()
  if (!guide) return
  const mine = ++token
  busy.value = true
  error.value = ''
  question.value = ''
  startClock()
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
    answers.value.push({
      id: (seq += 1),
      question: guide || 'Improve the prompt',
      proposed,
      diff: promptDiff(before, proposed),
      applied: false,
      when: hhmm(),
      by: speakerLabel.value,
    })
    nextTick(() => frame.value?.scrollToEnd({ force: true }))
  } catch (problem) {
    if (mine !== token) return
    error.value = problem?.message || 'The answer did not come back. The prompt was not changed.'
    if (!question.value) question.value = guide
    nextTick(() => footEl.value?.focus())
  } finally {
    if (mine === token) {
      busy.value = false
      stopClock()
    }
  }
}

function applyPatch(answer) {
  if (props.locked || busy.value) return
  emit('update:promptDraft', answer.proposed)
  answer.applied = true
}

function keepAsking() {
  nextTick(() => footEl.value?.focus())
}

function focusAsk() {
  nextTick(() => {
    footEl.value?.focus()
    document.querySelector('#ask-rail')?.scrollIntoView({ block: 'nearest' })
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
    stopClock()
    if (ask.open) closeAsk()
  },
)

watch(
  () => ask.open,
  (open) => {
    if (!open) return
    nextTick(() => footEl.value?.focus())
  },
)

onBeforeUnmount(() => {
  token += 1
  stopClock()
  closeAsk()
})
</script>

<template>
  <AskRailFrame
    ref="frame"
    :title="`${automation.name || 'Automation'} · automation`"
    :scope="scopeLine"
  >
    <template #mark>
      <AutomationIcon :icon="automation.icon" />
    </template>

    <template #who>
      <AskWho
        caption="Asking"
        :name="entityNameForMark"
        :harness-label="speakerHarness"
        :can-pick="false"
      />
    </template>

    <AskFacts :facts="facts" />

    <AskMessage
      v-if="!answers.length && !busy"
      who="agent"
      :name="speakerLabel"
      :entity-name="entityNameForMark"
      :text="greeting"
      :markdown="false"
    />

    <div v-if="!answers.length && !busy && !locked" class="ask-suggestions" role="group" aria-label="Suggested asks">
      <button
        v-for="text in SUGGESTIONS"
        :key="text"
        class="ask-chip"
        type="button"
        @click="useSuggestion(text)"
      >
        {{ text }}
      </button>
    </div>

    <template v-for="answer in answers" :key="answer.id">
      <AskMessage who="me" :when="answer.when" :text="answer.question" />
      <AskMessage
        who="agent"
        :name="answer.by || speakerLabel"
        :entity-name="entityNameForMark"
        :when="answer.when"
      >
        <div class="msg-body">
          <div class="ask-patch" aria-label="Proposed patch">
            <div
              v-for="(row, index) in patchRows(answer).slice(0, 6)"
              :key="`${answer.id}-${index}`"
              class="ask-patch-line"
              :class="row.kind === 'del' ? 'is-del' : 'is-add'"
            >
              <span class="ask-patch-sign" aria-hidden="true">{{ row.kind === 'del' ? '−' : '+' }}</span>
              <span>{{ row.text }}</span>
            </div>
            <p v-if="patchRows(answer).length > 6" class="ask-patch-more">
              +{{ patchRows(answer).length - 6 }} more
              {{ patchRows(answer).length - 6 === 1 ? 'line' : 'lines' }}
            </p>
            <p v-if="!answer.diff.changed" class="ask-patch-more">No change — the answer matched the prompt.</p>
          </div>
          <div class="ask-answer-actions">
            <button
              class="btn btn-sm"
              type="button"
              :disabled="busy || locked || !answer.diff.changed || answer.applied"
              @click="applyPatch(answer)"
            >
              {{ answer.applied ? 'Applied' : 'Apply to prompt' }}
            </button>
            <button class="btn btn-sm btn-ghost" type="button" @click="keepAsking">Keep asking</button>
          </div>
        </div>
      </AskMessage>
    </template>

    <AskMessage
      v-if="busy"
      who="agent"
      :name="speakerLabel"
      :entity-name="entityNameForMark"
      :when="elapsedLabel"
      :pending="true"
      :steps="liveSteps"
      :waiting="false"
    />

    <template #foot>
      <RailFoot
        ref="footEl"
        class="ar-foot"
        :agent="rewriter || {}"
        :disabled="composerDisabled"
        :show-attach="false"
        :references="false"
        :draft="question"
        :placeholder="placeholder"
        :label="askLabel"
        :note="footNote"
        @update:draft="question = $event"
        @send="submitAsk"
      >
        <AskNote v-if="locked" :text="lockedNote" />
        <AskNote v-if="error" tone="bad" :text="error" />
      </RailFoot>
    </template>
  </AskRailFrame>
</template>
