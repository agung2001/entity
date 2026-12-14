<script setup>
/**
 * Dispatch one run's report (ENTITY-105) — a write confirmed by a summary, then the
 * same dialog as its receipt (`DESIGN.md` → *A write is confirmed by a summary*).
 *
 * Step one reads the automation's dispatch settings back as **facts** — kind,
 * tracker, executor, default pick — with *Change in Properties* as the only way to
 * move them, so a dispatch is: pick items, one click. The items are ticked by the
 * default pick (Critical–Medium for code, High–Medium for general); one sentence in
 * the foot says what the click writes.
 *
 * After the click the dialog is the receipt: one line per write (`DEMO-1 ✓`,
 * `ACME-14 ✓`, `run on writer · queued`), a failed line names its cause, and
 * **Retry** redoes only the failed lines — the main process skips everything
 * `dispatches.json` already says was written. A refusal lands here, in the dialog
 * that asked.
 *
 * The frame is the automation dialog's (`.modal.automation-dialog`), with one
 * `useDialogDismiss` entry and a guard while the write is in flight.
 */
import { computed, ref, watch } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import {
  dispatchGaps,
  dispatchSentence,
  executorWord,
  kindWord,
  pickedIn,
  pickWord,
  PRIORITY_WORDS,
  receiptLines,
} from '@/lib/dispatch'
import { stampOf } from '@/lib/schedule'
import { dispatchRun } from '@/stores/automations'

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

const settings = computed(() => props.automation?.dispatch || null)
const gaps = computed(() => dispatchGaps(settings.value))
const items = computed(() => props.read?.items || [])
const lineOf = (id) => (entry.value?.items || []).find((line) => line.id === id) || null
const filed = (id) => {
  const line = lineOf(id)
  return Boolean(line && ((line.key && line.linked) || line.already))
}
const fresh = computed(() => picked.value.filter((id) => !filed(id)))
const sentence = computed(() => dispatchSentence(settings.value, fresh.value.length, { parentExists: Boolean(entry.value?.parent?.key) }))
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

useDialogDismiss({
  active: () => props.open,
  close: () => {
    if (!busy.value) emit('close')
  },
  guard: () => busy.value,
})

/* every open starts from the default pick, or from the receipt the run already has */
watch(
  () => props.open,
  (open) => {
    if (!open) return
    error.value = ''
    entry.value = props.read?.dispatch || null
    const written = (entry.value?.items || []).filter((line) => line.key || line.already).map((line) => line.id)
    picked.value = [...new Set([...pickedIn(items.value, settings.value?.pick), ...written])]
    mode.value = entry.value && (entry.value.parent?.key || entry.value.parent?.error) ? 'receipt' : 'pick'
  },
  { immediate: true },
)

function toggle(id) {
  if (filed(id) || busy.value) return
  picked.value = picked.value.includes(id) ? picked.value.filter((value) => value !== id) : [...picked.value, id]
}

async function send(ids, { through } = {}) {
  if (busy.value || !props.automation || !props.run || !ids.length) return
  busy.value = true
  error.value = ''
  try {
    entry.value = await dispatchRun(props.automation.id, props.run.id, ids, props.workspace, { through })
    mode.value = 'receipt'
    emit('dispatched', entry.value)
  } catch (problem) {
    error.value = problem?.message || 'Nothing was dispatched.'
  } finally {
    busy.value = false
  }
}

const submit = () => send(picked.value)
/* step one on its own: the issues are filed, the executor waits for a second click */
const fileOnly = () => send(picked.value, { through: false })
/* step two: the same verb with the same ids, so nothing is filed twice */
const startExecutor = () => send((entry.value?.items || []).map((line) => line.id), { through: true })
/* the same verb with the same ids: the main process writes only what is missing */
const retry = () => send((entry.value?.items || []).map((line) => line.id))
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
            <li><b>Tracker</b><span>issues in {{ settings.tracker.project }} · one parent, related by key</span></li>
            <li><b>Executor</b><span>{{ executorWord(settings) }}</span></li>
            <li><b>Default pick</b><span>{{ pickWord(settings.pick) }}</span></li>
          </ul>
          <div class="samples-bar">
            <button class="btn btn-sm" type="button" :disabled="busy" @click="emit('settings')">Change in Properties</button>
            <span class="samples-bar-h">The report's items are below — untick any you do not want filed.</span>
          </div>

          <label
            v-for="item in items"
            :key="item.id"
            class="del-check"
            :for="`dispatch-item-${item.id}`"
          >
            <input
              :id="`dispatch-item-${item.id}`"
              type="checkbox"
              :checked="picked.includes(item.id)"
              :disabled="busy || filed(item.id)"
              @change="toggle(item.id)"
            />
            <span>
              <b>{{ PRIORITY_WORDS[item.priority] }} · {{ item.id }} · {{ item.title }}</b>
              <span>
                {{ item.kind }}<template v-if="item.location"> · {{ item.location }}</template>
                <template v-if="filed(item.id)"> · already {{ lineOf(item.id).key || lineOf(item.id).already }}</template>
              </span>
            </span>
          </label>
        </template>

        <template v-else>
          <ul class="confirm-list" aria-live="polite">
            <li v-for="line in receipt.lines" :key="line.id" :data-state="line.state">
              <b>{{ glyph(line.state) }} {{ line.label }}</b>
              <span :title="line.detail">{{ line.detail }}</span>
            </li>
          </ul>
          <p class="confirm-note">
            Every line is in <span class="mono">dispatches.json</span>. Retry writes only the lines marked ✗; nothing is filed twice.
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
          <span class="why">{{ sentence }}</span>
          <button class="btn" type="button" :disabled="busy" @click="emit('close')">Cancel</button>
          <button
            v-if="executor !== 'none'"
            class="btn"
            type="button"
            :disabled="busy || !fresh.length"
            title="Writes the issues and their links; nothing runs until you start the executor from this run"
            @click="fileOnly"
          >
            File issues only
          </button>
          <button class="btn btn-primary" type="button" :disabled="busy || !fresh.length" @click="submit">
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
          <button class="btn" type="button" :disabled="busy" @click="mode = 'pick'">Pick more</button>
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
