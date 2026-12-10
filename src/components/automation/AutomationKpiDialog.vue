<script setup>
/**
 * One KPI target, added or edited (ENTITY-108): its name, the number it aims at,
 * the unit, and which way is better. The key is the target's identity across
 * runs — the history the trend draws is keyed by it — so it is set once, from the
 * name, and an edit keeps it.
 *
 * It writes nothing itself: `Save` hands the target to the page, which saves the
 * whole table through `automations.update`, where the main process checks every
 * row again and stamps who set it.
 */
import { computed, reactive, ref, watch } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { keyOf } from '@/lib/kpi'

const props = defineProps({
  open: { type: Boolean, default: false },
  /** the target being edited; `null` adds one */
  kpi: { type: Object, default: null },
  /** keys already in the table: a new target cannot take one */
  taken: { type: Array, default: () => [] },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['close', 'save'])

const form = reactive({ label: '', key: '', target: '', unit: '', direction: 'up' })
const touchedKey = ref(false)

watch(
  () => props.open,
  (open) => {
    if (!open) return
    form.label = props.kpi?.label || ''
    form.key = props.kpi?.key || ''
    form.target = props.kpi ? String(props.kpi.target) : ''
    form.unit = props.kpi?.unit || ''
    form.direction = props.kpi?.direction === 'down' ? 'down' : 'up'
    touchedKey.value = false
  },
  { immediate: true },
)

/* a new target's key follows its name until somebody types one */
watch(
  () => form.label,
  (label) => {
    if (!props.kpi && !touchedKey.value) form.key = keyOf(label)
  },
)

const target = computed(() => (String(form.target).trim() === '' ? NaN : Number(form.target)))
const problem = computed(() => {
  if (!form.label.trim()) return 'Name the KPI.'
  if (!/^[a-z][a-z0-9_-]{0,39}$/.test(form.key)) return 'The key is letters, digits, - or _, starting with a letter.'
  if (!props.kpi && props.taken.includes(form.key)) return `A KPI with the key “${form.key}” is already in the table.`
  if (!Number.isFinite(target.value)) return 'The target is a number — no unit sign, no thousands separators.'
  return ''
})

const close = () => {
  if (!props.busy) emit('close')
}
useDialogDismiss({ active: () => props.open, close, guard: () => props.busy })

function save() {
  if (problem.value || props.busy) return
  emit('save', {
    key: form.key,
    label: form.label.trim(),
    unit: form.unit.trim(),
    target: target.value,
    direction: form.direction,
  })
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="scrim scrim-dialog" data-open="1" @click="close" />
    <div
      v-if="open"
      class="modal automation-dialog"
      data-open="1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kpi-edit-title"
      tabindex="-1"
    >
      <header class="mo-head">
        <p class="eyebrow">KPI targets</p>
        <h2 id="kpi-edit-title">{{ kpi ? `Edit ${kpi.label}` : 'Add a KPI' }}</h2>
        <button class="x mo-x" type="button" aria-label="Close" :disabled="busy" @click="close">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </header>

      <div class="mo-body">
        <div class="field">
          <label for="kpi-label">Name</label>
          <input id="kpi-label" v-model="form.label" class="input" type="text" maxlength="80" :disabled="busy" placeholder="MRR" />
        </div>
        <div class="field">
          <label for="kpi-key">Key</label>
          <input
            id="kpi-key"
            v-model="form.key"
            class="input mono"
            type="text"
            maxlength="40"
            :disabled="busy || Boolean(kpi)"
            @input="touchedKey = true"
          />
          <p class="hint">
            {{ kpi ? 'The key is how every run names this KPI, so the trend keeps it.' : 'How every run names this KPI in its metrics block.' }}
          </p>
        </div>
        <div class="field">
          <label for="kpi-target">Target</label>
          <input id="kpi-target" v-model="form.target" class="input mono" type="text" inputmode="decimal" :disabled="busy" placeholder="25000" />
        </div>
        <div class="field">
          <label for="kpi-unit">Unit</label>
          <input id="kpi-unit" v-model="form.unit" class="input" type="text" maxlength="16" :disabled="busy" placeholder="USD · % · signups" />
        </div>
        <div class="field">
          <label>Which way is better</label>
          <div class="radios" role="radiogroup" aria-label="Which way is better">
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.direction === 'up' ? 'true' : 'false'"
              :disabled="busy"
              @click="form.direction = 'up'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx"><b>Higher</b><span>On track at or above the target.</span></span>
            </button>
            <button
              class="radio"
              type="button"
              role="radio"
              :aria-checked="form.direction === 'down' ? 'true' : 'false'"
              :disabled="busy"
              @click="form.direction = 'down'"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="tx"><b>Lower</b><span>On track at or below the target.</span></span>
            </button>
          </div>
        </div>
        <p v-if="error" class="confirm-error" role="alert">{{ error }}</p>
      </div>

      <footer class="mo-foot">
        <span class="why">{{ problem || 'Esc closes · Save writes the table' }}</span>
        <button class="btn" type="button" :disabled="busy" @click="close">Cancel</button>
        <button class="btn btn-primary" type="button" :disabled="busy || Boolean(problem)" @click="save">
          {{ busy ? 'Saving…' : 'Save' }}
        </button>
      </footer>
    </div>
  </Teleport>
</template>
