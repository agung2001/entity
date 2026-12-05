<script setup>
import { computed, reactive, watch } from 'vue'
import EntityMark from '@/components/EntityMark.vue'
import SlashComposer from '@/components/SlashComposer.vue'
import { useDialogDismiss } from '@/composables/useDialog'

/**
 * The team's plan, before anything is dispatched.
 *
 * This is a document a person signs, so it is laid out like one: a masthead with
 * the intent as its title and the leader as its author, the tasks as an ordered
 * list of jobs, the criterion the turn will be judged against, and — collapsed,
 * because most turns have none — an optional command.
 */
const props = defineProps({
  open: { type: Boolean, default: false },
  plan: { type: Object, default: null },
  team: { type: Object, default: null },
  /* the thread's own context: a job is a message a teammate will read, so the
     box that writes it is the app's composer — `/` for a skill, `@` to mention */
  agent: { type: Object, default: () => ({}) },
  machine: { type: String, default: 'local' },
  dir: { type: String, default: '' },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['close', 'run', 'replan'])

const draft = reactive({ intent: '', done: '', check: '', steps: [] })
const proofOpen = reactive({ value: false })

function fill(plan) {
  draft.intent = plan?.intent || ''
  draft.done = plan?.done || ''
  draft.check = plan?.check ?? props.team?.check ?? ''
  draft.steps = (plan?.steps || []).map((step, index) => ({
    ...step,
    id: index + 1,
    job: String(step.job || ''),
    who: Array.isArray(step.who) ? step.who[0] : String(step.who || ''),
    after: (Array.isArray(step.after) ? step.after : []).map(Number),
  }))
  /* open a proof that exists, and leave a plan without one collapsed */
  proofOpen.value = Boolean(draft.check || plan?.checkIdea)
}

/* Fill on the way in, and only then: the column re-reads the run on a clock, so
   `props.plan` is a new object every couple of seconds and a deep watch would
   overwrite the job someone is typing. */
watch(
  () => props.open,
  (open) => {
    if (open) fill(props.plan)
  },
  { immediate: true },
)

const members = computed(() => props.team?.members || [])
const leader = computed(() => props.team?.leader || 'the leader')
const draftedByEntity = computed(() => props.plan?.draftedBy === 'entity')
const steps = computed(() => draft.steps)
const rounds = computed(() => Math.max(0, ...steps.value.map((step) => Number(step.round) || 0)))
const cap = computed(() => (props.team?.rounds || 3) * 2)
const parallel = computed(() => steps.value.filter((step) => step.after.length === 0).length)

const canRun = computed(
  () =>
    !props.busy &&
    steps.value.length > 0 &&
    String(draft.done || '').trim().length > 0 &&
    steps.value.every((step) => String(step.job || '').trim() && step.who),
)

const memberOf = (name) => members.value.find((member) => member.name === name) || null
const runsOn = (name) => {
  const member = memberOf(name)
  if (!member) return 'inherited'
  return [member.harness || 'inherited', member.model || 'default'].join(' · ')
}

const afterOptions = (index) => steps.value.filter((_, at) => at < index)

function addStep() {
  draft.steps.push({
    id: draft.steps.length + 1,
    round: 1,
    who: members.value[0]?.name || '',
    job: '',
    after: draft.steps.map((_, index) => index + 1),
  })
}

function removeStep(index) {
  draft.steps.splice(index, 1)
  draft.steps.forEach((step) => {
    step.after = step.after
      .filter((value) => value !== index + 1)
      .map((value) => (value > index + 1 ? value - 1 : value))
  })
}

function toggleAfter(step, value) {
  if (step.after.includes(value)) step.after = step.after.filter((entry) => entry !== value)
  else step.after = [...step.after, value].sort((a, b) => a - b)
}

const afterOpen = reactive({ at: -1 })
function toggleAfterMenu(index) {
  afterOpen.at = afterOpen.at === index ? -1 : index
}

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
    done: draft.done.trim(),
    check: draft.check.trim(),
    steps: draft.steps.map((step) => ({
      ...step,
      who: step.who,
      job: String(step.job).trim(),
      round: Math.max(1, Number(step.round) || 1),
      after: step.after,
    })),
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
    <!-- the masthead: what this is, whose plan it is, and how big -->
    <header class="plan-head">
      <div class="plan-head-row">
        <span class="plan-eyebrow">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
            <circle cx="5.4" cy="5.6" r="2.2" />
            <circle cx="11" cy="7" r="1.7" />
            <path d="M1.8 13c.5-2.2 1.9-3.4 3.6-3.4s3.1 1.2 3.6 3.4M9.4 12.4c.3-1.5 1.2-2.3 2.4-2.3s2.1.8 2.4 2.3" />
          </svg>
          The team's plan
        </span>
        <button class="x mo-x" aria-label="Close" @click="emit('close')">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </div>

      <input
        v-model="draft.intent"
        class="plan-intent"
        type="text"
        spellcheck="true"
        aria-label="What this turn is for"
        placeholder="What this turn must land"
        :disabled="busy"
        @keydown.enter.prevent
      />

      <div class="plan-author">
        <EntityMark mini :badge="false" :entity="team?.leader || ''" class="plan-author-mark" />
        <span v-if="draftedByEntity">
          <b>{{ leader }}</b> has not planned this turn<span class="plan-author-dot">·</span>
          Entity drafted it from your message
        </span>
        <span v-else>
          <b>{{ leader }}</b> planned this turn<span class="plan-author-dot">·</span>
          nothing has been dispatched
        </span>
      </div>

      <div class="plan-chips">
        <span class="tag tag--bare">{{ steps.length }} tasks</span>
        <span class="tag tag--bare">{{ rounds }} round{{ rounds === 1 ? '' : 's' }}</span>
        <span class="tag tag--bare">{{ parallel }} in parallel</span>
        <span v-if="draftedByEntity" class="tag">draft</span>
      </div>
    </header>

    <div class="plan-body">
      <!-- the work, as an ordered list of jobs -->
      <section class="plan-sec">
        <header class="plan-sec-h">
          <span>Tasks</span>
          <em>in the order they run</em>
          <span class="plan-sec-count">{{ steps.length }}/{{ cap }}</span>
        </header>

        <ol class="plan-steps">
          <li v-for="(step, index) in steps" :key="index" class="plan-step">
            <span class="plan-n">{{ index + 1 }}</span>
            <div class="plan-step-body">
              <div class="cm cm-composer plan-compose">
                <SlashComposer
                  :agent="agent"
                  :machine="machine"
                  :base-dir="dir"
                  :draft="step.job"
                  :label="`Task ${index + 1}`"
                  :placeholder="`What ${step.who || 'this teammate'} should do — / skills · @ mentions`"
                  :show-send="false"
                  :show-enhance="false"
                  :show-attach="false"
                  :disabled="busy"
                  @update:draft="step.job = $event"
                />
              </div>

              <div class="plan-step-foot">
                <label class="plan-who" :title="runsOn(step.who)">
                  <EntityMark mini :badge="false" :entity="step.who" class="plan-who-mark" />
                  <span>{{ step.who || 'nobody' }}</span>
                  <span class="plan-who-role">{{ memberOf(step.who)?.role || 'worker' }}</span>
                  <select
                    v-model="step.who"
                    class="plan-who-select"
                    :aria-label="`Owner of task ${index + 1}`"
                    :disabled="busy"
                  >
                    <option v-for="member in members" :key="member.name" :value="member.name">
                      {{ member.name }} · {{ member.role }}
                    </option>
                  </select>
                  <span class="caret" aria-hidden="true">▾</span>
                </label>

                <button
                  v-if="index > 0"
                  class="plan-after"
                  type="button"
                  :disabled="busy"
                  :aria-expanded="afterOpen.at === index ? 'true' : 'false'"
                  :title="step.after.length ? `Waits for ${step.after.map((n) => `task ${n}`).join(', ')}` : 'Runs with the round'"
                  @click="toggleAfterMenu(index)"
                >
                  {{ step.after.length ? `waits for ${step.after.join(', ')}` : 'any time' }}
                </button>
                <span v-else class="plan-after plan-after--first">starts first</span>

                <button
                  class="plan-remove"
                  type="button"
                  :disabled="busy || steps.length === 1"
                  :aria-label="`Remove task ${index + 1}`"
                  :title="`Remove task ${index + 1}`"
                  @click="removeStep(index)"
                >
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
                    <path d="M4 5.5h8M6.5 5.5V4h3v1.5M5.5 5.5l.5 7h4l.5-7" />
                  </svg>
                </button>
              </div>

              <div v-if="afterOpen.at === index" class="plan-after-pop">
                <span>waits for</span>
                <button
                  v-for="(other, at) in afterOptions(index)"
                  :key="at"
                  type="button"
                  :data-on="step.after.includes(at + 1) ? '1' : '0'"
                  @click="toggleAfter(step, at + 1)"
                >
                  {{ at + 1 }}
                </button>
                <span class="plan-after-hint">nothing selected = starts with the round</span>
              </div>
            </div>
          </li>
        </ol>

        <button
          class="plan-add"
          type="button"
          :disabled="busy || steps.length >= cap"
          @click="addStep"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M8 3.5v9M3.5 8h9" />
          </svg>
          Add a task
          <span v-if="steps.length >= cap" class="plan-add-note">the cap is two dispatches per round</span>
        </button>
      </section>

      <!-- the criterion, in the person's words -->
      <section class="plan-sec plan-sec--done">
        <header class="plan-sec-h">
          <span>Done when…</span>
          <em>the sentence you would use to call this finished</em>
        </header>
        <div class="cm cm-composer plan-compose plan-compose--done">
          <SlashComposer
            :agent="agent"
            :machine="machine"
            :base-dir="dir"
            :draft="draft.done"
            label="Done when"
            placeholder="Both poems exist, each four to eight lines — / skills · @ mentions"
            :show-send="false"
            :show-enhance="false"
            :show-attach="false"
            :disabled="busy"
            @update:draft="draft.done = $event"
          />
        </div>
        <p class="plan-hint">
          The leader is judged against this sentence. Write it the way you would explain it to
          someone — not the way you would write a test.
        </p>
      </section>

      <!-- a command, when one really decides it: closed by default -->
      <section class="plan-proof" :data-open="proofOpen.value ? '1' : '0'">
        <button
          class="plan-proof-toggle"
          type="button"
          :aria-expanded="proofOpen.value ? 'true' : 'false'"
          @click="proofOpen.value = !proofOpen.value"
        >
          <svg class="plan-chev" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M4.2 2.4L8 6l-3.8 3.6" />
          </svg>
          <span>Proof</span>
          <em>run a command</em>
          <span v-if="draft.check" class="tag tag--quiet">Entity runs it</span>
          <span v-else class="plan-proof-quiet">optional</span>
        </button>

        <div v-if="proofOpen.value" class="plan-proof-body">
          <label class="plan-proof-field">
            <span class="plan-proof-label">Command</span>
            <input
              v-model="draft.check"
              class="plan-check-input"
              type="text"
              spellcheck="false"
              aria-label="A command that decides this turn"
              placeholder="npm run test:gate"
              :disabled="busy"
              @keydown.enter.prevent
            />
          </label>
          <p class="plan-hint">
            Entity runs it in the team's working directory; the exit code is the verdict. A poem, a
            note or a review needs none.
          </p>
          <p v-if="plan?.checkIdea" class="plan-check-idea">
            <span class="plan-check-idea-label">Suggested</span>
            <code class="plan-check-idea-cmd">{{ plan.checkIdea }}</code>
            <button type="button" @click="draft.check = plan.checkIdea">Use</button>
          </p>
        </div>
      </section>

      <p v-if="error" class="acct-error" role="alert">{{ error }}</p>
    </div>

    <footer class="plan-foot">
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
      <span class="plan-foot-grow"></span>
      <span class="plan-foot-note">
        {{ steps.length }} session{{ steps.length === 1 ? '' : 's' }} start
      </span>
      <button class="btn btn-ink" type="button" :disabled="!canRun" @click="run">
        {{ busy ? 'Starting…' : 'Approve and start' }}
      </button>
    </footer>
  </div>
</template>

<style scoped>
.modal-plan {
  width: min(720px, 94vw);
  max-height: min(90vh, 880px);
  display: flex;
  flex-direction: column;
}

/* ── the masthead ───────────────────────────────────────────────────── */
.plan-head {
  flex: none;
  padding: 14px 18px 12px;
  border-bottom: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.plan-head-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.plan-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
}
.plan-eyebrow svg {
  width: 12px;
  height: 12px;
}
.mo-x {
  margin-left: auto;
  position: static;
}
/* the intent is the headline of the document being signed */
.modal-plan .plan-intent {
  width: 100%;
  border: 0;
  padding: 0;
  background: none;
  color: var(--ink);
  font-family: var(--font);
  font-size: var(--fs-h5);
  font-weight: 620;
  letter-spacing: -0.02em;
  line-height: 1.3;
}
.modal-plan .plan-intent::placeholder {
  color: var(--muted);
  font-weight: 500;
}
.modal-plan .plan-intent:focus {
  outline: none;
  box-shadow: 0 1px 0 0 var(--ink);
}
.plan-author {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-secondary);
  color: var(--muted);
}
.plan-author-mark {
  width: 16px;
  height: 16px;
  flex: none;
}
.plan-author b {
  color: var(--ink-2);
  font-weight: 600;
}
.plan-author-dot {
  padding: 0 5px;
}
.plan-chips {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
}

/* ── the body ───────────────────────────────────────────────────────── */
.plan-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 14px 18px 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.plan-sec {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.plan-sec-h {
  display: flex;
  align-items: baseline;
  gap: 7px;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--ink-2);
}
.plan-sec-h em {
  font-style: normal;
  letter-spacing: 0.02em;
  text-transform: none;
  color: var(--muted);
}
.plan-sec-count {
  margin-left: auto;
  color: var(--muted);
}

/* the tasks: a spine, so the order is visible before the words are read */
.plan-steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}
.plan-step {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr);
  gap: 9px;
  position: relative;
}
.plan-step + .plan-step {
  margin-top: 6px;
}
/* the line between the numbers, from the first step to the last */
.plan-step:not(:last-child)::before {
  content: '';
  position: absolute;
  left: 12px;
  top: 22px;
  bottom: -10px;
  width: 1px;
  background: var(--border);
}
.plan-n {
  position: relative;
  z-index: 1;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 1px solid var(--border-strong);
  background: var(--bg);
  color: var(--muted);
  font-family: var(--mono);
  font-size: var(--fs-micro);
}
.plan-step-body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
/* A job is a message a teammate will read, so its box is the app's composer:
   `/` for a skill, `@` to mention, the same keys as everywhere else. */
.plan-compose {
  border: 1px solid var(--border);
  border-radius: var(--r-sm);
  background: var(--bg);
  padding: 7px 9px 5px;
}
.plan-compose:hover {
  border-color: var(--border-strong);
}
.plan-compose:focus-within {
  border-color: var(--ink);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.modal-plan .plan-compose :deep(.slash-compose) {
  width: 100%;
}
.modal-plan .plan-compose :deep(.slash-form) {
  gap: 0;
}
.modal-plan .plan-compose :deep(.slash-input) {
  min-height: 34px;
  padding: 2px 1px 1px;
  font-size: var(--fs-small);
  line-height: 1.5;
}
/* nothing to send, attach or enhance here: the job is saved by the dialog */
.modal-plan .plan-compose :deep(.slash-actions) {
  display: none;
}
.plan-step-foot {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.plan-who {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 6px 0 4px;
  border: 1px solid var(--border);
  border-radius: var(--r-pill);
  background: var(--bg);
  color: var(--ink-2);
  font-size: var(--fs-secondary);
}
.plan-who:hover {
  border-color: var(--border-strong);
}
.plan-who:focus-within {
  outline: 2px solid var(--ink);
  outline-offset: 1px;
}
.plan-who-mark {
  width: 16px;
  height: 16px;
  flex: none;
}
.plan-who-role {
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}
.plan-who-select {
  position: absolute;
  inset: 0;
  width: 100%;
  opacity: 0;
  cursor: pointer;
  border: 0;
  padding: 0;
}
.plan-who .caret {
  font-family: var(--mono);
  font-size: var(--fs-micro);
  color: var(--muted);
}
.plan-after {
  height: 24px;
  padding: 0 7px;
  border: 1px solid var(--border);
  border-radius: var(--r-pill);
  background: var(--surface);
  color: var(--muted);
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.02em;
  cursor: pointer;
}
.plan-after:hover {
  border-color: var(--border-strong);
  color: var(--ink-2);
}
.plan-after--first {
  display: inline-flex;
  align-items: center;
  border-style: dashed;
  cursor: default;
}
.plan-remove {
  margin-left: auto;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--r-xs);
  background: none;
  color: var(--muted);
  cursor: pointer;
  opacity: 0.6;
}
.plan-step:hover .plan-remove {
  opacity: 1;
}
.plan-remove:hover:not(:disabled) {
  border-color: color-mix(in oklab, var(--danger) 35%, var(--border));
  color: var(--danger);
}
.plan-remove svg {
  width: 12px;
  height: 12px;
}
.plan-after-pop {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  margin-top: 1px;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.02em;
  color: var(--muted);
}
.plan-after-pop > span:first-child {
  text-transform: uppercase;
  letter-spacing: 0.08em;
}
.plan-after-pop button {
  display: grid;
  place-items: center;
  width: 21px;
  height: 21px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-xs);
  background: var(--bg);
  color: var(--muted);
  font-family: var(--mono);
  font-size: var(--fs-micro);
  cursor: pointer;
}
.plan-after-pop button[data-on='1'] {
  border-color: var(--ink);
  background: var(--ink);
  color: var(--bg);
}
.plan-after-hint {
  color: var(--muted);
}
.plan-add {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 2px 0 0 35px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--ink-2);
  font-size: var(--fs-secondary);
  cursor: pointer;
}
.plan-add:hover:not(:disabled) {
  color: var(--ink);
  text-decoration: underline;
}
.plan-add svg {
  width: 12px;
  height: 12px;
}
.plan-add-note {
  font-family: var(--mono);
  font-size: var(--fs-micro);
  color: var(--muted);
}

/* ── done when: the sentence the verdict is judged against ──────────── */
.plan-sec--done {
  padding: 10px 12px 11px;
  border: 1px solid var(--border);
  border-left: 2px solid var(--accent);
  border-radius: var(--r-sm);
  background: color-mix(in oklab, var(--accent-soft) 26%, var(--bg));
}
.plan-sec--done .plan-sec-h {
  color: var(--accent-ink);
}
.plan-sec--done .plan-sec-h em {
  color: var(--muted);
}
/* the criterion sits inside the tinted block, so the box itself is chrome-free */
.plan-compose--done {
  border-color: transparent;
  background: transparent;
  padding: 0;
  border-radius: 0;
}
.plan-compose--done:hover {
  border-color: transparent;
}
.plan-compose--done:focus-within {
  box-shadow: none;
}
.modal-plan .plan-compose--done :deep(.slash-input) {
  min-height: 34px;
  font-size: var(--fs-body);
}
.plan-hint {
  margin: 0;
  font-size: var(--fs-secondary);
  color: var(--muted);
  line-height: 1.5;
}

/* ── proof: optional, closed by default ─────────────────────────────── */
.plan-proof {
  border-top: 1px solid var(--border);
  padding-top: 10px;
}
.plan-proof-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 0;
  border: 0;
  background: none;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--ink-2);
  cursor: pointer;
}
.plan-proof-toggle em {
  font-style: normal;
  letter-spacing: 0.02em;
  text-transform: none;
  color: var(--muted);
}
.plan-chev {
  width: 11px;
  height: 11px;
  color: var(--muted);
  transition: transform 0.16s ease;
}
.plan-proof[data-open='1'] .plan-chev {
  transform: rotate(90deg);
}
.plan-proof-quiet {
  margin-left: auto;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.02em;
  text-transform: none;
  color: var(--muted);
}
.plan-proof-toggle .tag {
  margin-left: auto;
}
.plan-proof-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 9px;
}
.plan-proof-field {
  display: flex;
  align-items: center;
  gap: 8px;
}
.plan-proof-label {
  flex: none;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}
.modal-plan .plan-check-input {
  flex: 1;
  min-width: 0;
  width: auto;
  box-sizing: border-box;
  height: 34px;
  padding: 0 9px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-sm);
  background: var(--bg);
  color: var(--ink);
  font-family: var(--mono);
  font-size: var(--fs-meta);
}
.modal-plan .plan-check-input:focus {
  outline: none;
  border-color: var(--ink);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.plan-check-idea {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  min-width: 0;
}
.plan-check-idea-label {
  flex: none;
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}
.plan-check-idea-cmd {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 2px 6px;
  border: 1px solid var(--border);
  border-radius: var(--r-xs);
  background: var(--surface);
  color: var(--ink-2);
  font-family: var(--mono);
  font-size: var(--fs-meta);
}
.plan-check-idea button {
  flex: none;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-xs);
  background: var(--bg);
  color: var(--ink-2);
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  cursor: pointer;
}
.plan-check-idea button:hover {
  border-color: var(--ink);
  color: var(--ink);
}

/* ── the footer: two doors and the one that starts the run ─────────── */
.plan-foot {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 11px 18px;
  border-top: 1px solid var(--border);
  background: var(--surface);
}
.plan-foot-grow {
  flex: 1;
}
.plan-foot-note {
  font-family: var(--mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.02em;
  color: var(--muted);
}
.plan-ask {
  white-space: nowrap;
}
</style>
