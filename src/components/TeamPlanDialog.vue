<script setup>
import { computed, reactive, watch } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'

/**
 * The team's plan, before anything is dispatched.
 *
 * A leader's first turn writes a plan and stops, so this dialog is the gate: the
 * person reads the steps, edits a job that is wrong, and runs it. The approval
 * is a stamp on the plan file, so a reload between the two turns shows the same
 * plan and the same decision.
 */
const props = defineProps({
  open: { type: Boolean, default: false },
  plan: { type: Object, default: null },
  team: { type: Object, default: null },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['close', 'run'])

const draft = reactive({ intent: '', steps: [] })

function fill(plan) {
  draft.intent = plan?.intent || ''
  draft.steps = (plan?.steps || []).map((step) => ({
    ...step,
    job: String(step.job || ''),
  }))
}

watch(
  () => [props.open, props.plan],
  () => {
    if (props.open) fill(props.plan)
  },
  { immediate: true, deep: true },
)

/* One line per step, so the rows read like the plan the leader wrote: a round,
   who does it, and the job in the person's own words. */
const steps = computed(() => draft.steps)
const names = (step) => (Array.isArray(step.who) ? step.who.join(' + ') : step.who)
const canRun = computed(() => !props.busy && steps.value.every((step) => step.job.trim()))

useDialogDismiss({
  active: () => props.open,
  close: () => emit('close'),
  guard: () => props.busy,
})

function run() {
  if (!canRun.value) return
  emit('run', {
    ...props.plan,
    intent: draft.intent.trim(),
    steps: draft.steps.map((step) => ({ ...step, job: step.job.trim() })),
  })
}
</script>

<template>
  <div class="scrim" :data-open="open ? '1' : '0'" @click="busy || emit('close')"></div>
  <div
    class="modal modal-plan"
    :data-open="open ? '1' : '0'"
    role="dialog"
    aria-modal="true"
    aria-label="The team's plan"
  >
    <div class="mo-head">
      <h2>The team's plan</h2>
      <p v-if="plan?.draftedBy === 'entity'">
        Entity drafted this from your message — one job per teammate. Edit a job
        if it is wrong, then run it: nothing has been dispatched yet.
      </p>
      <p v-else>
        {{ team?.leader || 'The leader' }} wrote this and stopped. Nothing has been
        dispatched yet — edit a job if it is wrong, then run the plan.
      </p>
      <button class="x mo-x" aria-label="Close" @click="emit('close')">
        <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5">
          <path d="M2 2l8 8M10 2l-8 8" />
        </svg>
      </button>
    </div>

    <form class="mo-body plan-body" @submit.prevent="run">
      <div class="fld">
        <span class="lbl">Intent</span>
        <input
          v-model="draft.intent"
          class="acct-input"
          type="text"
          spellcheck="true"
          aria-label="What the plan is for"
          :disabled="busy"
          @keydown.enter.prevent
        />
      </div>

      <div class="fld">
        <span class="lbl">
          Steps <em class="opt">{{ steps.length }} · one job each</em>
        </span>
        <div class="plan-steps">
          <div v-for="(step, index) in steps" :key="index" class="plan-step">
            <span class="plan-who">
              <span class="plan-round">R{{ step.round }}</span>
              {{ names(step) }}
              <em v-if="step.parallel" class="opt">in parallel</em>
            </span>
            <textarea
              v-model="step.job"
              class="acct-input plan-job"
              rows="2"
              spellcheck="true"
              :aria-label="`Job ${index + 1}`"
              :disabled="busy"
            ></textarea>
          </div>
        </div>
        <p class="mnote">
          <template v-if="plan?.check">
            The verdict quotes <code class="mono">{{ plan.check }}</code>.
          </template>
          <template v-else>
            The leader names the check that decides the verdict.
          </template>
        </p>
      </div>

      <p v-if="error" class="acct-error" role="alert">{{ error }}</p>

      <div class="mo-foot">
        <button class="btn" type="button" :disabled="busy" @click="emit('close')">Cancel</button>
        <button class="btn btn-ink" type="submit" :disabled="!canRun">
          {{ busy ? 'Running…' : 'Run the plan' }}
        </button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.modal-plan {
  width: min(680px, 94vw);
  max-height: min(90vh, 820px);
}
.plan-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
/* A step is a row of the plan, not a second form: the round and the member are
   the reading, the job is the only field. */
.plan-steps {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  overflow: hidden;
}
.plan-step {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
}
.plan-step + .plan-step {
  border-top: 1px solid var(--border);
}
.plan-who {
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--ink-2);
}
.plan-round {
  padding: 0 5px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-2xs);
  color: var(--muted);
}
.plan-job {
  height: auto;
  min-height: 46px;
  padding: 6px 8px;
  font-size: var(--fs-small);
  line-height: 1.5;
  resize: vertical;
}
</style>
