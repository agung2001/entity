<script setup>
/**
 * The plan's own conversation, on the right of the plan.
 *
 * Not a thread: a goal draft is not in the rail, and a conversation about a plan
 * belongs to that plan. The drawer talks to any entity (each one keeps its own
 * conversation), the turn returns prose plus a proposal, and **the proposal is a
 * card until somebody applies it** — the same rule the rest of the plan follows.
 * A proposal names rows by the number the plan prints, so "move #3" means the row
 * the person is looking at.
 *
 * The drawer owns the conversation; the page owns the plan. `apply` hands the
 * proposal to the host, which is the only thing that can write.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import EntityMark from '@/components/EntityMark.vue'
import PickMenu from '@/components/PickMenu.vue'
import SlashComposer from '@/components/SlashComposer.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { call, onRunEvent } from '@/composables/localBridge'
import { markFor, moodGlyph } from '@/composables/entityMark'
import { day, numberOf, priorityWord } from '@/lib/goals'
import { hub } from '@/stores/hub'

const props = defineProps({
  open: { type: Boolean, default: false },
  workspace: { type: String, default: '' },
  /** '' while the goal is still a draft */
  goalId: { type: String, default: '' },
  /** the plan as it stands: the entity reads it, the card edits it */
  plan: { type: Object, default: () => ({ sentence: '', deadline: '', tasks: [] }) },
  /* whose conversation opens first: the plan's planner */
  defaultEntity: { type: String, default: '' },
  chats: { type: Object, default: () => ({}) },
})
const emit = defineEmits(['close', 'apply', 'update:chats'])

const CHAT_TTL_NOTE = 'Proposals only change the plan when you apply them.'

const agents = computed(() => hub.agents || [])
const entityOptions = computed(() =>
  agents.value.map((entry) => ({
    id: entry.id || entry.name,
    label: entry.name,
    meta: entry.harnessLabel,
    glyph: moodGlyph(markFor(hub.workspace, entry.id || entry.name, entry.mark).mood),
  })),
)
const entity = ref('')
const current = computed(
  () => agents.value.find((entry) => (entry.id || entry.name) === entity.value) || agents.value[0] || null,
)
const currentName = computed(() => String(current.value?.name || ''))
const harness = computed(() => String(current.value?.harness || ''))

const chats = computed(() => props.chats || {})
const messages = computed(() => chats.value[currentName.value] || [])

const draft = ref('')
const attachments = ref([])
const sending = ref(false)
const startedAt = ref(0)
const seconds = ref(0)
const error = ref('')
const step = ref('')
const chatId = ref(`chat-${Math.random().toString(36).slice(2, 10)}`)
const scroller = ref(null)
let clock = null
let stopEvents = null

const taskByNo = computed(() => {
  const map = new Map()
  for (const task of props.plan?.tasks || []) {
    const n = numberOf(task)
    if (n) map.set(n, task)
  }
  return map
})

const canSend = computed(() => Boolean(draft.value.trim()) && !sending.value && Boolean(props.plan))
const applying = computed(() => Boolean(props.plan))

useDialogDismiss({
  active: () => props.open,
  close: () => emit('close'),
})

/** One conversation per entity, and switching does not carry words across. */
function pick(next) {
  entity.value = next
  draft.value = ''
  attachments.value = []
  error.value = ''
  scrollToEnd()
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    if (!entity.value || !agents.value.some((entry) => (entry.id || entry.name) === entity.value)) {
      entity.value = props.defaultEntity || agents.value[0]?.id || agents.value[0]?.name || ''
    }
    scrollToEnd()
  },
)

watch(
  () => messages.value.length,
  () => scrollToEnd(),
)

onMounted(() => {
  stopEvents = onRunEvent((event) => {
    if (!event || event.kind !== 'goal.chat' || event.draftId !== chatId.value) return
    if (event.phase === 'step' && event.data?.type !== 'status') {
      step.value = String(event.data?.detail || event.data?.tool || '')
    }
  })
})

onBeforeUnmount(() => {
  stopEvents?.()
  stopClock()
})

function startClock() {
  stopClock()
  startedAt.value = Date.now()
  seconds.value = 0
  clock = setInterval(() => {
    seconds.value = Math.round((Date.now() - startedAt.value) / 1000)
  }, 1000)
}

function stopClock() {
  if (clock) clearInterval(clock)
  clock = null
}

function scrollToEnd() {
  nextTick(() => {
    const el = scroller.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

/** Mutating the transcript goes through one writer so the page's cache and the
    goal's file never see two different conversations. The name is passed in:
    a reply that lands after somebody switched entity still belongs to the
    conversation it was asked in. */
function writeFor(name, next) {
  if (!name) return
  /* a draft is kept in the tab's session storage, so the transcript is bounded
     here too — the last forty turns are the conversation that produced the plan */
  emit('update:chats', { ...chats.value, [name]: (Array.isArray(next) ? next : []).slice(-40) })
}

/** The applied/discarded flag belongs to the message, wherever it lives. */
function patchMessage(id, patch) {
  const next = { ...chats.value }
  for (const [name, list] of Object.entries(next)) {
    if (!list.some((entry) => entry.id === id)) continue
    next[name] = list.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry))
  }
  emit('update:chats', next)
}

const at = () => new Date().toISOString()
const message = (role, patch) => ({
  id: `${role}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
  role,
  text: '',
  at: at(),
  applied: false,
  discarded: false,
  ...patch,
})

async function send() {
  const text = draft.value.trim()
  if (!text || sending.value || !current.value) return
  error.value = ''
  step.value = ''
  draft.value = ''
  const name = currentName.value
  const history = messages.value.slice(-12).map((entry) => ({ role: entry.role, text: entry.text }))
  writeFor(name, [...messages.value, message('user', { text, entity: name })])
  sending.value = true
  startClock()
  try {
    const answer = await call('goals.chat', {
      workspace: props.workspace,
      entity: name,
      harness: harness.value,
      message: text,
      history,
      sentence: String(props.plan?.sentence || ''),
      deadline: String(props.plan?.deadline || ''),
      tasks: props.plan?.tasks || [],
      entities: (props.plan?.entities || []).length
        ? props.plan.entities
        : entityOptions.value.map((option) => option.label),
      scope: String(props.plan?.scope || 'auto'),
      context: attachments.value.map(({ data, ...rest }) => rest),
      chatId: chatId.value,
    })
    const proposal = answer?.proposal || {}
    const ops = Array.isArray(proposal.ops) ? proposal.ops : []
    const sentence = String(proposal.sentence || '')
    writeFor(name, [
      ...(chats.value[name] || []),
      message('goal', {
        text: String(answer?.reply || ''),
        entity: name,
        ...(ops.length || sentence
          ? { proposal: { summary: String(proposal.summary || ''), sentence, ops } }
          : {}),
      }),
    ])
    attachments.value = []
  } catch (problem) {
    error.value = problem?.message || 'The message did not reach the entity.'
    draft.value = text
  } finally {
    sending.value = false
    stopClock()
    step.value = ''
  }
}

function apply(entry) {
  if (!entry?.proposal || entry.applied) return
  emit('apply', entry.proposal)
  patchMessage(entry.id, { applied: true })
}

function discard(entry) {
  patchMessage(entry.id, { discarded: true })
}

const canApply = (entry) =>
  Boolean(entry?.proposal) &&
  (Boolean(entry.proposal.sentence) || (Array.isArray(entry.proposal.ops) && entry.proposal.ops.length > 0))

/** The card's lines: what each operation does, in the plan's own words. */
function opLines(proposal) {
  const lines = []
  if (proposal.sentence) {
    lines.push({ kind: 'sentence', text: proposal.sentence })
  }
  for (const op of proposal.ops || []) {
    if (op.op === 'add') {
      lines.push({
        kind: 'add',
        label: 'Add',
        text: `“${op.task?.title || ''}”`,
        meta: [op.task?.entity, op.task?.date ? day(op.task.date) : '', priorityWord(op.task?.priority)]
          .filter(Boolean)
          .join(' · '),
      })
      continue
    }
    const task = taskByNo.value.get(Number(op.n))
    const title = task?.title || `#${op.n}`
    if (op.op === 'remove') {
      lines.push({ kind: 'remove', label: 'Remove', text: `#${op.n} “${title}”` })
      continue
    }
    if (op.op === 'edit') {
      const fields = Object.keys(op.task || {})
        .map((field) => (field === 'date' ? 'date' : field))
        .join(', ')
      lines.push({ kind: 'edit', label: 'Edit', text: `#${op.n} “${title}”`, meta: fields })
    }
  }
  return lines
}

const timeOf = (value) => {
  const when = new Date(value)
  if (Number.isNaN(when.getTime())) return ''
  return when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}
</script>

<template>
  <Teleport to="body">
    <aside
      v-if="open"
      class="goalchat"
      role="complementary"
      aria-label="Talk about the plan"
    >
      <header class="gc-head">
        <div class="gc-title">
          <b>Talk about the plan</b>
          <span>{{ entityOptions.length }} {{ entityOptions.length === 1 ? 'entity' : 'entities' }} to ask</span>
        </div>
        <PickMenu
          class="gc-pick"
          head="Talk with"
          icons="entity"
          :options="entityOptions"
          :model-value="entity"
          @update:model-value="pick"
        />
        <button class="x mo-x gc-x" type="button" aria-label="Close" @click="emit('close')">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </header>

      <div ref="scroller" class="gc-body" aria-live="polite">
        <p v-if="!messages.length" class="gc-empty">
          <b>Ask {{ currentName || 'an entity' }} about this plan.</b>
          It can add, edit or remove tasks, or rewrite the sentence — and nothing moves until you apply the card.
          Numbers, <code>#3</code>, are how you and it point at the same row.
        </p>

        <article v-for="entry in messages" :key="entry.id" class="gc-msg" :data-role="entry.role">
          <div class="gc-who">
            <EntityMark v-if="entry.role === 'goal'" mini :entity="entry.entity || currentName" />
            <b>{{ entry.role === 'goal' ? entry.entity || currentName : 'You' }}</b>
            <span>{{ timeOf(entry.at) }}</span>
          </div>
          <p class="gc-text" v-text="entry.text" />

          <div v-if="entry.proposal" class="gc-card" :data-applied="entry.applied ? '1' : undefined">
            <p class="gc-card-sum">{{ entry.proposal.summary || 'Proposed change' }}</p>
            <ul>
              <li v-for="(line, index) in opLines(entry.proposal)" :key="index" :data-kind="line.kind">
                <template v-if="line.kind === 'sentence'">
                  <span class="l">Sentence</span>
                  <q>{{ line.text }}</q>
                </template>
                <template v-else>
                  <span class="l">{{ line.label }}</span>
                  <span class="t">{{ line.text }}</span>
                  <span v-if="line.meta" class="m">{{ line.meta }}</span>
                </template>
              </li>
            </ul>
            <p v-if="entry.applied" class="gc-card-done">Applied to the plan.</p>
            <p v-else-if="entry.discarded" class="gc-card-done">Discarded — the plan is unchanged.</p>
            <div v-else-if="canApply(entry)" class="gc-card-foot">
              <span class="sp"></span>
              <button class="btn" type="button" @click="discard(entry)">Discard</button>
              <button class="btn btn-primary" type="button" :disabled="!applying" @click="apply(entry)">
                Apply to the plan
              </button>
            </div>
            <p v-else class="gc-card-done">Nothing to apply — it answered in words.</p>
          </div>
        </article>

        <div v-if="sending" class="gc-wait" role="status">
          <span class="gc-wait-head">
            <span class="model-spin" aria-hidden="true"></span>
            <b>{{ currentName }} is thinking… {{ seconds }}s</b>
          </span>
          <span v-if="step" class="d">{{ step }}</span>
        </div>
      </div>

      <div class="gc-foot">
        <div v-if="error" class="gc-err" role="status">
          <b>{{ error }}</b>
        </div>
        <SlashComposer
          :agent="current || {}"
          :harness="harness"
          :show-enhance="false"
          :disabled="sending"
          :draft="draft"
          v-model:attachments="attachments"
          placeholder="Ask about the plan — / skills · @ mentions"
          label="Message this entity about the plan"
          @update:draft="draft = $event"
          @send="send"
        />
        <p class="gc-note">{{ CHAT_TTL_NOTE }}</p>
      </div>
    </aside>
  </Teleport>
</template>
