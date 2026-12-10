<script setup>
/**
 * Deleting one run of an automation (ENTITY-106) — asked, in a dialog, because
 * the log is the one record of what that turn did and there is no undo.
 *
 * The dialog names the run by when it started, and says what goes and what
 * stays: the log goes; what the run wrote stays on the shelf unless the person
 * ticks **Also delete what it wrote** (unticked by default, every file listed);
 * anything the run sent elsewhere is not part of the log and stays. The list of
 * files is the run dialog's own derivation (`artifactsInRun`), and the main
 * process deletes only ids it derives the same way — a file listed here is the
 * whole of what the tick can reach.
 *
 * Same frame as `AutomationDeleteDialog`: `.confirm-modal`, one `useDialogDismiss`
 * entry, and a guard while the write is in flight.
 */
import { computed, ref, watch } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { duration, stampOf } from '@/lib/schedule'
import { exitWord } from '@/lib/runlog'
import { deleteAutomationRun } from '@/stores/automations'

const props = defineProps({
  open: { type: Boolean, default: false },
  run: { type: Object, default: null },
  automation: { type: Object, default: null },
  workspace: { type: String, default: '' },
  /** the files on the shelf whose clock falls inside this run */
  wrote: { type: Array, default: () => [] },
})
const emit = defineEmits(['close', 'deleted'])

const busy = ref(false)
const error = ref('')
const alsoFiles = ref(false)

const when = computed(() => (props.run?.startedAt ? stampOf(props.run.startedAt) : 'an unknown time'))
const result = computed(() => {
  const run = props.run
  if (!run) return ''
  const word = exitWord({ ...run, canceled: run.status === 'canceled' })
  return Number.isFinite(run.ms) ? `${word} · ${duration(run.ms)}` : word
})

useDialogDismiss({
  active: () => props.open,
  close: () => {
    if (!busy.value) emit('close')
  },
  guard: () => busy.value,
})

/* every open starts clean and unticked: the files are kept unless asked again */
watch(
  () => props.open,
  (open) => {
    if (!open) return
    error.value = ''
    alsoFiles.value = false
  },
)

async function remove() {
  if (busy.value || !props.run || !props.automation) return
  busy.value = true
  error.value = ''
  try {
    const answer = await deleteAutomationRun(
      props.automation.id,
      props.run.id,
      { artifacts: alsoFiles.value ? props.wrote.map((item) => item.id) : [] },
      props.workspace,
    )
    emit('deleted', { run: props.run, removed: answer?.removed || null })
    emit('close')
  } catch (problem) {
    error.value = problem?.message || 'The run could not be deleted.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="scrim scrim-dialog" data-open="1" @click="busy || emit('close')" />
    <div
      v-if="open"
      class="modal modal-narrow confirm-modal"
      data-open="1"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="run-delete-title"
      aria-describedby="run-delete-body"
      tabindex="-1"
    >
      <header class="mo-head">
        <p class="eyebrow">Delete run · {{ automation?.name || 'automation' }}</p>
        <h2 id="run-delete-title">Delete the run from {{ when }}?</h2>
        <button class="x mo-x" type="button" aria-label="Close" :disabled="busy" @click="emit('close')">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </header>

      <div class="mo-body">
        <p id="run-delete-body" class="confirm-lead">
          This removes the run from the Runs panel and from the entity's history. There is no Trash and no undo.
          <template v-if="automation?.lastRun?.runId === run?.id">
            It is the last run, so Last run moves to the one before it — and the firing it answered is not run again.
          </template>
        </p>

        <ul class="confirm-list">
          <li>
            <b>{{ run?.summary ? 'The run summary' : 'The run log' }}</b>
            <!-- a shared run that ran elsewhere is a summary here; its log stays
                 on the machine that ran it (ENTITY-108) -->
            <span v-if="run?.summary">every member's copy, after a sync · {{ result }}</span>
            <span v-else>runs/{{ run?.id }}.jsonl · {{ result }}</span>
          </li>
          <li>
            <b>{{ wrote.length ? (alsoFiles ? 'What it wrote — goes' : 'What it wrote — stays') : 'What it wrote' }}</b>
            <span>{{ wrote.length ? `${wrote.length} ${wrote.length === 1 ? 'file' : 'files'} on the shelf` : 'nothing on the shelf' }}</span>
          </li>
          <li>
            <b>What it sent elsewhere — stays</b>
            <span>issues, messages: not part of this run</span>
          </li>
          <li>
            <b>The automation — stays</b>
            <span>its trigger and its other runs</span>
          </li>
        </ul>

        <ul v-if="wrote.length" class="confirm-list">
          <li v-for="item in wrote" :key="item.id">
            <b class="mono">{{ item.id }}</b>
            <span>{{ item.kind }}</span>
          </li>
        </ul>

        <label v-if="wrote.length" class="del-check">
          <input id="run-delete-files" v-model="alsoFiles" type="checkbox" :disabled="busy" />
          <span>
            <b>Also delete what it wrote</b>
            <span>The files whose clock falls inside this run. Unticked, they stay on the shelf.</span>
          </span>
        </label>

        <p v-if="error" class="confirm-error">
          <b>That run was not deleted.</b>
          {{ error }}
        </p>
      </div>

      <div class="mo-foot">
        <span class="galfoot-why">{{ alsoFiles ? 'The log and its files go.' : 'Only the log goes.' }}</span>
        <button class="btn" type="button" :disabled="busy" @click="emit('close')">Keep it</button>
        <button class="btn btn-danger" type="button" :disabled="busy" @click="remove">
          {{ busy ? 'Deleting…' : 'Delete run' }}
        </button>
      </div>
    </div>
  </Teleport>
</template>
