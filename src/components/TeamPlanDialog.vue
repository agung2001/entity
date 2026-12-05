<script setup>
import { computed, reactive, watch } from 'vue'
import EntityMark from '@/components/EntityMark.vue'
import { useDialogDismiss } from '@/composables/useDialog'

/**
 * The team's plan, before anything is dispatched.
 *
 * The leader plans and stops; this is the gate. A step reads as a teammate and a
 * job — the mark and the name say who, the tag says what they are for, and the
 * job is the one field: it is the sentence that teammate will be given.
 */
const props = defineProps({
  open: { type: Boolean, default: false },
  plan: { type: Object, default: null },
  team: { type: Object, default: null },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['close', 'run', 'replan'])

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

const members = computed(
  () => new Map((props.team?.members || []).map((member) => [member.name, member])),
)
const leader = computed(() => props.team?.leader || 'the leader')
const draftedByEntity = computed(() => props.plan?.draftedBy === 'entity')
const steps = computed(() => draft.steps)
const rounds = computed(() => Math.max(0, ...steps.value.map((step) => Number(step.round) || 0)))

const whoOf = (step) => (Array.isArray(step.who) ? step.who : [step.who])
const memberOf = (step) => members.value.get(whoOf(step)[0]) || null
const roleOf = (step) => memberOf(step)?.role || step.role || 'worker'
const runsOn = (step) => {
  const member = memberOf(step)
  if (!member) return 'inherited'
  return [member.harness || 'inherited', member.model || 'default'].join(' · ')
}

const canRun = computed(
  () => !props.busy && steps.value.length > 0 && steps.value.every((step) => step.job.trim()),
)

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
      <p v-if="draftedByEntity">
        Entity drafted this from your message. Nothing has been dispatched — edit a
        job, or ask {{ leader }} to plan the turn.
      </p>
      <p v-else>
        {{ leader }} planned this turn and stopped. Nothing has been dispatched.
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
          Steps
          <em class="opt">
            {{ steps.length }} · {{ rounds }} round{{ rounds === 1 ? '' : 's' }}
          </em>
        </span>

        <ol class="plan-steps">
          <li v-for="(step, index) in steps" :key="index" class="plan-step">
            <div class="plan-who">
              <EntityMark :entity="whoOf(step)[0]" mini />
              <b class="plan-name">{{ whoOf(step).join(' + ') }}</b>
              <span class="tag">{{ roleOf(step) }}</span>
              <span class="plan-runs">{{ runsOn(step) }}</span>
              <span class="plan-round">R{{ step.round }}</span>
              <span v-if="step.parallel" class="plan-par">parallel</span>
            </div>
            <textarea
              v-model="step.job"
              class="plan-job"
              rows="2"
              spellcheck="true"
              :aria-label="`Job for ${whoOf(step).join(' and ')}`"
              :disabled="busy"
            ></textarea>
          </li>
        </ol>

        <p class="mnote plan-check">
          <template v-if="plan?.check">
            The verdict quotes <code class="mono">{{ plan.check }}</code>.
          </template>
          <template v-else>
            {{ leader }} names the check that decides the verdict.
          </template>
        </p>
      </div>

      <p v-if="error" class="acct-error" role="alert">{{ error }}</p>

      <div class="mo-foot plan-foot">
        <button class="btn" type="button" :disabled="busy" @click="emit('close')">Cancel</button>
        <button
          v-if="draftedByEntity"
          class="btn plan-ask"
          type="button"
          :disabled="busy"
          @click="emit('replan')"
        >
          Ask {{ leader }} to plan
        </button>
        <button class="btn btn-ink" type="submit" :disabled="!canRun">
          {{ busy ? 'Running…' : 'Run the plan' }}
        </button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.modal-plan {
  width: min(700px, 94vw);
  max-height: min(90vh, 840px);
}
.plan-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* A step is a row of the plan, read top to bottom: who runs it, then the one
   sentence they will be given. One border system, first row exempt. */
.plan-steps {
  list-style: none;
  margin: 0;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  overflow: hidden;
}
.plan-step {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 11px 11px;
}
.plan-step + .plan-step {
  border-top: 1px solid var(--border);
}
.plan-who {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex-wrap: wrap;
}
.plan-name {
  font-size: var(--fs-small);
  font-weight: 550;
  color: var(--ink);
}
.plan-runs {
  font-family: var(--mono);
  font-size: var(--fs-micro);
  color: var(--muted);
}
.plan-round,
.plan-par {
  margin-left: auto;
  padding: 0 6px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-2xs);
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.04em;
  color: var(--muted);
}
.plan-par {
  margin-left: 0;
  border-color: var(--border);
}
/* The job is the only thing anybody edits here, so it is the one field that
   looks like a field. */
.plan-job {
  width: 100%;
  min-height: 46px;
  padding: 7px 9px;
  border: 1px solid var(--border);
  border-radius: var(--r-sm);
  background: var(--bg);
  color: var(--ink);
  font: inherit;
  font-size: var(--fs-small);
  line-height: 1.5;
  resize: vertical;
}
.plan-job:hover:not(:disabled) {
  border-color: var(--field-edge);
}
.plan-job:focus {
  outline: none;
  border-color: var(--ink);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.plan-check {
  margin-top: 8px;
}
.plan-foot {
  display: flex;
  gap: 8px;
}
.plan-foot .btn:first-child {
  margin-right: auto;
}
.plan-ask {
  white-space: nowrap;
}
</style>
