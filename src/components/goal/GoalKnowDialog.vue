<script setup>
/**
 * Signals and metrics, edited as a pair — Goals · Signals · Metrics, without the
 * Goals half, which is the sentence in step 1.
 *
 * A **signal** is what a person would notice changing *before* any number does,
 * in words ("people stop asking which of the two buttons asks again"), plus how
 * they would notice it. A **metric** is the number that would prove it, where
 * that number comes from, and what good looks like.
 *
 * The dialog edits definitions, never measurements: nothing here can put a figure
 * on the page. That is `Refresh` and `GOAL.js`'s job (`goal-runner.cjs`), and the
 * whole reason this app's numbers can be trusted.
 */
import { computed, ref, watch } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'

const props = defineProps({
  open: { type: Boolean, default: false },
  goal: { type: Object, default: null },
  saving: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['close', 'save'])

const SIGNALS = 3
const METRICS = 2
const blank = () => ({ text: '', notice: '' })
const blankMetric = () => ({ label: '', from: '', baseline: '', target: '', unit: '', note: '' })

const signals = ref(Array.from({ length: SIGNALS }, blank))
const metrics = ref(Array.from({ length: METRICS }, blankMetric))

const filled = computed(() => signals.value.filter((signal) => signal.text.trim()).length)

function load() {
  const goalSignals = Array.isArray(props.goal?.signals) ? props.goal.signals : []
  const goalMetrics = Array.isArray(props.goal?.metrics) ? props.goal.metrics : []
  signals.value = Array.from({ length: SIGNALS }, (_, index) => ({ ...blank(), ...(goalSignals[index] || {}) }))
  metrics.value = Array.from({ length: METRICS }, (_, index) => ({ ...blankMetric(), ...(goalMetrics[index] || {}) }))
}

watch(
  () => props.open,
  (open) => {
    if (open) load()
  },
)

useDialogDismiss({ active: () => props.open, close: () => emit('close') })

function save() {
  emit('save', {
    signals: signals.value
      .filter((signal) => signal.text.trim())
      .map((signal) => ({ text: signal.text.trim(), notice: signal.notice.trim() })),
    metrics: metrics.value
      .filter((metric) => metric.label.trim())
      .map((metric) => ({
        label: metric.label.trim(),
        from: metric.from.trim(),
        /* the two ends of the comparison; empty is `null`, never 0 */
        baseline: metric.baseline === '' ? null : metric.baseline,
        target: metric.target === '' ? null : metric.target,
        unit: metric.unit.trim(),
        note: metric.note.trim(),
      })),
  })
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="scrim scrim-dialog" data-open="1" @click="emit('close')" />
    <div
      v-if="open"
      class="modal goalconfirm goalknow"
      data-open="1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="goalknow-t"
      tabindex="-1"
    >
      <div class="mo-head">
        <h2 id="goalknow-t">How we’ll know</h2>
        <p class="galede">
          The goal is the sentence. A signal is what you would notice before any number moves; a metric
          is the number that would prove it. Nothing here measures anything — <b>Refresh</b> does that,
          from the goal’s own script.
        </p>
        <button class="x mo-x" type="button" aria-label="Close" @click="emit('close')">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </div>

      <div class="mo-body goals-page goalconfirm-body">
        <div v-if="error" class="errbar" role="status">
          <b>That was not saved.</b>
          <p>{{ error }}</p>
        </div>

        <section class="know-block">
          <div class="know-head">
            <b>Signals</b>
            <span>What you would notice, in words. One to three.</span>
          </div>
          <div v-for="(signal, index) in signals" :key="`s${index}`" class="know-row">
            <span class="know-n" aria-hidden="true">{{ index + 1 }}</span>
            <input
              v-model="signal.text"
              type="text"
              :placeholder="index === 0 ? 'People stop asking which of the two buttons asks again' : 'Another thing you would notice'"
              :aria-label="`Signal ${index + 1}`"
            />
            <input
              v-model="signal.notice"
              type="text"
              class="know-notice"
              placeholder="How you would notice — no such question this week"
              :aria-label="`How you would notice signal ${index + 1}`"
            />
          </div>
        </section>

        <section class="know-block">
          <div class="know-head">
            <b>Metrics</b>
            <span>
              A comparison, not a number: what it is <b>today</b>, what it is <b>when the goal is done</b>, and
              where the number comes from. “4 width values → 1” is impact; “better spacing” is not.
            </span>
          </div>
          <div v-for="(metric, index) in metrics" :key="`m${index}`" class="know-metric">
            <input
              v-model="metric.label"
              type="text"
              :placeholder="index === 0 ? 'Contract test failures' : 'Another number worth watching'"
              :aria-label="`Metric ${index + 1}`"
            />
            <div class="know-metric-row">
              <label class="know-end">
                <span>Today</span>
                <input v-model="metric.baseline" type="number" step="any" placeholder="4" aria-label="Today's value" />
              </label>
              <span class="know-arrow" aria-hidden="true">→</span>
              <label class="know-end">
                <span>When done</span>
                <input v-model="metric.target" type="number" step="any" placeholder="1" aria-label="Value when the goal is done" />
              </label>
              <input v-model="metric.unit" type="text" class="know-unit" placeholder="width values" aria-label="Unit" />
            </div>
            <input
              v-model="metric.note"
              type="text"
              class="know-source"
              placeholder="What the change means, in one line — two fewer places where the width can drift"
              aria-label="What the change means"
            />
            <input
              v-model="metric.from"
              type="text"
              class="know-source"
              placeholder="Where the number comes from: a file, a report, a connector, or manual, weekly"
              aria-label="Where the number comes from"
            />
          </div>
          <p class="know-why">
            Both ends are numbers, or empty — empty means “not decided yet”, which is honest. A number with no
            source is one nobody will check, so leave <b>from</b> empty only while it is still a decision.
            <b>Refresh</b> prints the live value once the goal’s script returns it.
          </p>
        </section>
      </div>

      <div class="mo-foot">
        <span class="know-count">{{ filled }} of 3 signals</span>
        <span class="sp"></span>
        <button class="btn" type="button" :disabled="saving" @click="emit('close')">Cancel</button>
        <button class="btn btn-primary" type="button" :disabled="saving" @click="save">
          {{ saving ? 'Saving…' : 'Save' }}
        </button>
      </div>
    </div>
  </Teleport>
</template>
