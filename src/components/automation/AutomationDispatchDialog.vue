<script setup>
/**
 * Dispatch one run's report (ENTITY-105) — a write confirmed by a summary, then the
 * same dialog as its receipt (`DESIGN.md` → *A write is confirmed by a summary*).
 *
 * Step one reads the automation's dispatch settings back as **facts** — kind,
 * tracker, existing-issue rule, executor, default pick — with *Change in Properties*
 * as the only way to move them. The items are ticked by the default pick; before a
 * click a read-only preview searches YouTrack for existing open issues, labels each
 * item Existing / New / Needs a match choice, and lets a person pick an existing
 * issue or force Create new. The sentence in the foot says what the click actually
 * writes: reused existing issues, new parent only when something is created.
 *
 * The click writes the **issues** and nothing else — the executor is a second,
 * explicit verb on the receipt (*Start the agents* / *Start the runs*), because a
 * click that started agents on a server was a surprise with a bill. The receipt is
 * one line per write (`DEMO-1 ✓`, `existing ACME-14 ✓`), a failed line names its
 * cause, and **Retry** redoes only the failed lines — the main process skips
 * everything `dispatches.json` already says was written. A refusal lands here, in
 * the dialog that asked.
 *
 * The frame is the automation dialog's (`.modal.automation-dialog`), with one
 * `useDialogDismiss` entry and a guard while the write is in flight.
 */
import { computed, ref, watch } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import {
  dispatchGaps,
  dispatchSentence,
  existingWord,
  executorWord,
  kindWord,
  pickedIn,
  pickWord,
  PRIORITY_WORDS,
  receiptLines,
} from '@/lib/dispatch'
import { stampOf } from '@/lib/schedule'
import { dispatchRun, previewDispatch } from '@/stores/automations'

const props = defineProps({
  open: { type: Boolean, default: false },
  automation: { type: Object, default: null },
  workspace: { type: String, default: '' },
  /** the run summary the row belongs to */
  run: { type: Object, default: null },
  /** `automations.items`' answer for that run: `{ state, items, dispatch }` */
  read: { type: Object, default: null },
})
const emit = defineEmits(['close', 'settings', 'dispatched'])

const busy = ref(false)
const error = ref('')
const picked = ref([])
/* the receipt: the entry the last write answered, or the one already on file */
const entry = ref(null)
const mode = ref('pick')
/* the read-only match preview and the person's per-item choice */
const preview = ref(null)
const previewBusy = ref(false)
const previewError = ref('')
const choices = ref({})
/* Every preview ask carries a number: a slow answer for an older run never
   overwrites the dialog that is open now. */
let previewSeq = 0

const settings = computed(() => props.automation?.dispatch || null)
const gaps = computed(() => dispatchGaps(settings.value))
const items = computed(() => props.read?.items || [])
const plans = computed(() => Object.fromEntries((preview.value?.items || []).map((plan) => [plan.id, plan])))
const planOf = (id) => plans.value[id] || null

const lineOf = (id) => (entry.value?.items || []).find((line) => line.id === id) || null
const filed = (id) => {
  const line = lineOf(id)
  if (!line) return false
  if (line.already) return true
  if (!line.key) return false
  if (line.match === 'existing') return !line.error
  return Boolean(line.linked)
}
const fresh = computed(() => picked.value.filter((id) => !filed(id)))

function stateOf(item) {
  if (previewBusy.value) return { kind: 'checking', label: 'Checking existing issues…', detail: '' }
  if (previewError.value) return { kind: 'error', label: 'Lookup failed', detail: previewError.value }
  const plan = planOf(item.id)
  if (!plan) return { kind: 'error', label: 'Lookup failed', detail: 'No lookup answer for this item.' }
  const value = choices.value[item.id]
  if (plan.state === 'error' && !value) return { kind: 'error', label: 'Lookup failed', detail: plan.error || '' }
  if (value === 'create') return { kind: 'new', label: 'New · will create', detail: plan.matchWhy || '' }
  if (value) {
    const candidate = (plan.candidates || []).find((entry) => entry.key === value)
    return { kind: 'existing', label: `Existing · ${value}`, detail: candidate?.summary || plan.matchWhy || '' }
  }
  if (plan.state === 'needs-choice') return { kind: 'needs-choice', label: 'Needs a match choice', detail: plan.error || '' }
  if (plan.state === 'existing') return { kind: 'existing', label: `Existing · ${plan.key}`, detail: plan.matchWhy || '' }
  if (plan.state === 'new') return { kind: 'new', label: 'New · will create', detail: plan.matchWhy || '' }
  return { kind: 'error', label: 'Lookup failed', detail: plan.error || '' }
}

const counts = computed(() => {
  const out = { create: 0, reuse: 0, needs: 0, failed: 0 }
  for (const id of fresh.value) {
    if (previewBusy.value) continue
    if (previewError.value) {
      out.failed += 1
      continue
    }
    const plan = planOf(id)
    if (!plan || plan.state === 'error') {
      out.failed += 1
      continue
    }
    const value = choices.value[id]
    if (value === 'create') out.create += 1
    else if (value) out.reuse += 1
    else if (plan.state === 'needs-choice') out.needs += 1
    else if (plan.state === 'existing') out.reuse += 1
    else if (plan.state === 'new') out.create += 1
    else out.failed += 1
  }
  return out
})

const sentence = computed(() =>
  dispatchSentence(settings.value, counts.value.create, {
    parentExists: Boolean(entry.value?.parent?.key),
    parentReused: Boolean(entry.value?.parent?.reused),
    parentKey: entry.value?.parent?.key || '',
    existing: counts.value.reuse,
    needsChoice: counts.value.needs,
    failed: counts.value.failed,
  }),
)
const receipt = computed(() => receiptLines(entry.value))
const when = computed(() => (props.run?.startedAt ? stampOf(props.run.startedAt) : 'this run'))
/* A manual dispatch is two verbs when somebody else runs the work: file the issues,
   read them in YouTrack, then start. "through" is the switch, and it is the same one
   auto dispatch's *Go through to the executor* writes. */
const executor = computed(() => settings.value?.executor?.type || 'none')
/* An executor record of any state means the start was already asked for: a failed
   spawn is the receipt's *Retry failed lines*, not a second Start button. */
const executorStarted = computed(
  () => Boolean(entry.value?.executor) || (entry.value?.items || []).some((line) => line?.executor),
)
const waitingToStart = computed(
  () => executor.value !== 'none' && Boolean(entry.value?.parent?.key) && !executorStarted.value,
)
const startLabel = computed(() =>
  executor.value === 'orca' ? 'Start the agents' : executor.value === 'entity' ? 'Start the runs' : 'Start the executor',
)
const canSubmit = computed(
  () =>
    !busy.value &&
    !previewBusy.value &&
    !previewError.value &&
    fresh.value.length > 0 &&
    counts.value.needs === 0,
)

useDialogDismiss({
  active: () => props.open,
  close: () => {
    if (!busy.value) emit('close')
  },
  guard: () => busy.value,
})

async function loadPreview() {
  if (!props.open || !props.automation || !props.run) return
  const seq = (previewSeq += 1)
  const runId = props.run.id
  previewBusy.value = true
  previewError.value = ''
  preview.value = null
  choices.value = {}
  try {
    const answer = await previewDispatch(props.automation.id, runId, props.workspace)
    if (seq !== previewSeq || !props.open || props.run?.id !== runId) return
    preview.value = answer
    const next = {}
    for (const item of items.value) {
      if (filed(item.id)) continue
      const plan = (answer?.items || []).find((row) => row.id === item.id)
      if (!plan) continue
      if (plan.state === 'existing' && plan.key) next[item.id] = plan.key
      else if (plan.state === 'new') next[item.id] = 'create'
      else next[item.id] = ''
    }
    choices.value = next
  } catch (problem) {
    if (seq !== previewSeq || !props.open || props.run?.id !== runId) return
    previewError.value = problem?.message || 'The existing issues could not be read.'
  } finally {
    if (seq === previewSeq) previewBusy.value = false
  }
}

/* every open starts from the default pick, or from the receipt the run already has */
watch(
  () => props.open,
  (open) => {
    if (!open) {
      previewSeq += 1
      return
    }
    error.value = ''
    entry.value = props.read?.dispatch || null
    const written = (entry.value?.items || []).filter((line) => line.key || line.already).map((line) => line.id)
    picked.value = [...new Set([...pickedIn(items.value, settings.value?.pick), ...written])]
    const hasLines = (entry.value?.items || []).some(
      (line) => line.key || line.already || line.match === 'needs-match' || line.match === 'error',
    )
    const hasReceipt = Boolean(
      entry.value && (entry.value.parent?.key || entry.value.parent?.error || entry.value.parent?.skipped || hasLines),
    )
    mode.value = hasReceipt ? 'receipt' : 'pick'
    loadPreview()
  },
  { immediate: true },
)

function toggle(id) {
  if (filed(id) || busy.value) return
  picked.value = picked.value.includes(id) ? picked.value.filter((value) => value !== id) : [...picked.value, id]
}

function setChoice(id, value) {
  choices.value = { ...choices.value, [id]: value }
}

function choicesFor(ids) {
  const out = {}
  for (const id of ids) {
    const plan = planOf(id)
    const value = choices.value[id]
    if (!value) continue
    if (plan?.state === 'existing' && value === plan.key) continue
    if (plan?.state === 'new' && value === 'create') continue
    out[id] = value === 'create' ? { action: 'create' } : { action: 'reuse', key: value }
  }
  return out
}

async function send(ids, { through } = {}) {
  if (busy.value || !props.automation || !props.run || !ids.length) return
  busy.value = true
  error.value = ''
  try {
    const mapped = choicesFor(ids)
    entry.value = await dispatchRun(props.automation.id, props.run.id, ids, props.workspace, {
      through,
      choices: Object.keys(mapped).length ? mapped : undefined,
    })
    mode.value = 'receipt'
    emit('dispatched', entry.value)
  } catch (problem) {
    error.value = problem?.message || 'Nothing was dispatched.'
  } finally {
    busy.value = false
  }
}

/* The click writes the issues and stops: starting the executor is the receipt's
   own verb, so a manual dispatch can never start agents by surprise. */
const submit = () => send(picked.value, { through: false })
const startExecutor = () => send((entry.value?.items || []).map((line) => line.id), { through: true })
/* retrying a failed line files it; it does not start anything either */
const retry = () => send((entry.value?.items || []).map((line) => line.id), { through: false })
const pickMore = () => {
  mode.value = 'pick'
  loadPreview()
}
const glyph = (state) => (state === 'ok' ? '✓' : state === 'failed' ? '✗' : '…')
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="scrim scrim-dialog" data-open="1" @click="busy || emit('close')" />
    <div
      v-if="open"
      class="modal automation-dialog"
      data-open="1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dispatch-title"
      tabindex="-1"
    >
      <header class="mo-head">
        <p class="eyebrow">Dispatch · {{ automation?.name }} · {{ when }}</p>
        <h2 id="dispatch-title">
          <template v-if="mode === 'receipt'">What was written</template>
          <template v-else>Dispatch {{ fresh.length }} {{ fresh.length === 1 ? 'item' : 'items' }} to {{ settings?.tracker?.project || 'YouTrack' }}</template>
        </h2>
        <button class="x mo-x" type="button" aria-label="Close" :disabled="busy" @click="emit('close')">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </header>

      <div class="mo-body">
        <!-- The settings are facts here, never fields: a gap is named and the one
             place that fills it is Properties. -->
        <template v-if="gaps.length">
          <p class="confirm-lead">
            Dispatch is not set up for this automation yet — {{ gaps.join(', ') }}.
            It is set once, in Properties → Dispatch, and every run after that is one click.
          </p>
        </template>

        <template v-else-if="mode === 'pick'">
          <ul class="confirm-list">
            <li><b>Kind</b><span>{{ kindWord(settings) }}</span></li>
            <li><b>Tracker</b><span>issues in {{ settings.tracker.project }} · one parent only when new issues are created</span></li>
            <li><b>Existing issues</b><span>{{ existingWord(settings) }}</span></li>
            <li><b>Executor</b><span>{{ executorWord(settings) }}</span></li>
            <li><b>Default pick</b><span>{{ pickWord(settings.pick) }}</span></li>
          </ul>
          <div class="samples-bar">
            <button class="btn btn-sm" type="button" :disabled="busy" @click="emit('settings')">Change in Properties</button>
            <span class="samples-bar-h">The report's items are below — untick any you do not want filed.</span>
          </div>

          <div
            v-for="item in items"
            :key="item.id"
            class="del-check"
            :data-match="stateOf(item).kind"
          >
            <input
              :id="`dispatch-item-${item.id}`"
              type="checkbox"
              :checked="picked.includes(item.id)"
              :disabled="busy || filed(item.id)"
              @change="toggle(item.id)"
            />
            <span>
              <label :for="`dispatch-item-${item.id}`"><b>{{ PRIORITY_WORDS[item.priority] }} · {{ item.id }} · {{ item.title }}</b></label>
              <span>
                {{ item.kind }}<template v-if="item.location"> · {{ item.location }}</template>
                <template v-if="filed(item.id)"> · already {{ lineOf(item.id).key || lineOf(item.id).already || lineOf(item.id).existingKey }}</template>
              </span>
              <span class="hint" :title="stateOf(item).detail">
                {{ stateOf(item).label }}<template v-if="stateOf(item).detail"> · {{ stateOf(item).detail }}</template>
              </span>
              <select
                v-if="!filed(item.id) && !lineOf(item.id)?.key && !previewBusy && planOf(item.id) && planOf(item.id).state !== 'error'"
                class="win-sel"
                :value="choices[item.id] || ''"
                :disabled="busy"
                :aria-label="`Existing issue for ${item.id}`"
                @click.stop
                @change="setChoice(item.id, $event.target.value)"
              >
                <option v-if="!choices[item.id]" value="" disabled>Choose an existing issue or Create new</option>
                <option
                  v-for="candidate in planOf(item.id).candidates"
                  :key="candidate.key"
                  :value="candidate.key"
                >
                  Existing · {{ candidate.key }} · {{ candidate.summary }}{{ candidate.resolved ? ' · resolved' : '' }}
                </option>
                <option value="create">Create new</option>
              </select>
            </span>
          </div>
          <p v-if="previewError" class="confirm-error">
            <b>Existing issues could not be read.</b>
            {{ previewError }}
          </p>
        </template>

        <template v-else>
          <ul class="confirm-list" aria-live="polite">
            <li v-for="line in receipt.lines" :key="line.id" :data-state="line.state">
              <b>{{ glyph(line.state) }} {{ line.label }}</b>
              <span :title="line.detail">{{ line.detail }}</span>
            </li>
          </ul>
          <p class="confirm-note">
            Every line is in <span class="mono">dispatches.json</span>. Retry writes only the lines marked ✗; nothing is filed twice, and existing issues are reused, never duplicated.
          </p>
        </template>

        <p v-if="error" class="confirm-error">
          <b>Nothing was dispatched.</b>
          {{ error }}
        </p>
      </div>

      <footer class="mo-foot">
        <template v-if="gaps.length">
          <span class="why">Nothing is written until Dispatch is set up.</span>
          <button class="btn" type="button" @click="emit('close')">Close</button>
          <button class="btn btn-primary" type="button" @click="emit('settings')">Set up Dispatch</button>
        </template>
        <template v-else-if="mode === 'pick'">
          <span class="why">{{ previewBusy ? 'Checking existing issues in YouTrack…' : previewError ? previewError : sentence }}</span>
          <button class="btn" type="button" :disabled="busy" @click="emit('close')">Cancel</button>
          <button class="btn btn-primary" type="button" :disabled="!canSubmit" @click="submit">
            {{ busy ? 'Dispatching…' : 'Dispatch' }}
          </button>
        </template>
        <template v-else>
          <span class="why">{{
            receipt.retry
              ? 'A failed line names its cause.'
              : waitingToStart
                ? 'The issues are filed. Nothing runs until you say so.'
                : 'Every line was written.'
          }}</span>
          <button class="btn" type="button" :disabled="busy" @click="pickMore">Pick more</button>
          <button v-if="receipt.retry" class="btn" type="button" :disabled="busy" @click="retry">
            {{ busy ? 'Retrying…' : 'Retry failed lines' }}
          </button>
          <button v-if="waitingToStart" class="btn" type="button" :disabled="busy" @click="emit('close')">Done</button>
          <button v-if="waitingToStart" class="btn btn-primary" type="button" :disabled="busy" @click="startExecutor">
            {{ busy ? 'Starting…' : startLabel }}
          </button>
          <button v-else class="btn btn-primary" type="button" :disabled="busy" @click="emit('close')">Done</button>
        </template>
      </footer>
    </div>
  </Teleport>
</template>
