<script setup>
/**
 * KPI targets, set together (ENTITY-108): the table a team edits on the record —
 * KPI · target (with its unit and which way is better) · who set it — with Add,
 * Edit and Remove. Every change saves the whole list through `automations.update`;
 * the main process checks every row and stamps who set a new or changed one.
 *
 * A member who may not edit the record reads the table and sees no verb: the
 * main process would refuse the write, so the page does not offer it.
 */
import { computed, ref } from 'vue'
import AutomationKpiDialog from '@/components/automation/AutomationKpiDialog.vue'
import { targetWord } from '@/lib/kpi'
import { monthDayOf } from '@/lib/schedule'
import { updateAutomation } from '@/stores/automations'
import { toast } from '@/stores/hub'

const props = defineProps({
  automation: { type: Object, required: true },
  workspace: { type: String, default: '' },
  /** the account may change this record */
  editable: { type: Boolean, default: true },
})

const kpis = computed(() => props.automation.kpis || [])
const editing = ref(null)
const adding = ref(false)
const busy = ref(false)
const error = ref('')

const open = computed(() => adding.value || Boolean(editing.value))

function close() {
  adding.value = false
  editing.value = null
  error.value = ''
}

async function write(next, done) {
  busy.value = true
  error.value = ''
  try {
    await updateAutomation(props.automation.id, { kpis: next }, props.workspace)
    toast(done)
    close()
  } catch (problem) {
    error.value = problem?.message || 'The targets were not saved.'
  } finally {
    busy.value = false
  }
}

function save(kpi) {
  const next = editing.value
    ? kpis.value.map((entry) => (entry.key === editing.value.key ? { ...entry, ...kpi } : entry))
    : [...kpis.value, kpi]
  return write(next, editing.value ? `${kpi.label} saved` : `${kpi.label} added`)
}

async function remove(kpi) {
  if (busy.value) return
  busy.value = true
  try {
    await updateAutomation(
      props.automation.id,
      { kpis: kpis.value.filter((entry) => entry.key !== kpi.key) },
      props.workspace,
    )
    toast(`${kpi.label} removed — the values the runs measured stay in their reports`)
  } catch (problem) {
    toast(problem?.message || 'The target was not removed.')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="panel">
    <div class="panel-h">
      <span class="t">KPI targets</span>
      <span class="pact">
        <span class="sm">{{ kpis.length }} {{ kpis.length === 1 ? 'target' : 'targets' }}</span>
        <button v-if="editable" class="btn btn-sm" type="button" :disabled="busy" @click="adding = true">Add a KPI</button>
      </span>
    </div>
    <div class="panel-b">
      <div class="runs" data-targets="1">
        <div class="run-h"><span>KPI</span><span>Target</span><span>Set by</span><span></span></div>
        <div v-if="!kpis.length" class="runs-empty">
          {{ editable ? 'No target yet — Add a KPI names what every run measures.' : 'No target yet.' }}
        </div>
        <div v-for="kpi in kpis" :key="kpi.key" class="run-r">
          <span :title="kpi.key">{{ kpi.label }}</span>
          <span :title="kpi.direction === 'down' ? 'lower is better' : 'higher is better'">{{ targetWord(kpi) }}</span>
          <span :title="kpi.setAt ? monthDayOf(kpi.setAt) : ''">{{ kpi.setBy || '—' }}</span>
          <span>
            <template v-if="editable">
              <button class="btn btn-sm btn-ghost" type="button" :disabled="busy" @click="editing = kpi">Edit</button>
              <button class="btn btn-sm btn-ghost" type="button" :disabled="busy" @click="remove(kpi)">Remove</button>
            </template>
          </span>
        </div>
      </div>
    </div>

    <AutomationKpiDialog
      :open="open"
      :kpi="editing"
      :taken="kpis.map((entry) => entry.key)"
      :busy="busy"
      :error="error"
      @close="close"
      @save="save"
    />
  </section>
</template>
