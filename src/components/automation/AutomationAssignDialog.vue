<script setup>
/**
 * Assign a workspace automation to workspace members (ENTITY-139). The dialog is
 * management metadata only: assigning puts the definition in the member's
 * Workspace tab, and nothing runs until they enable a local runner on their own
 * machine. Prompt/settings stay read from the workspace definition.
 */
import { computed, ref, watch } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { assignAutomation } from '@/stores/automations'
import { activeWorkspace } from '@/stores/workspaces'

const props = defineProps({
  open: { type: Boolean, default: false },
  automation: { type: Object, default: null },
  workspace: { type: String, default: '' },
})
const emit = defineEmits(['close', 'saved'])

const busy = ref(false)
const error = ref('')
const picked = ref([])

const members = computed(() => {
  const rows = Array.isArray(activeWorkspace.value?.members) ? activeWorkspace.value.members : []
  const seen = new Set()
  return rows.filter((row) => {
    const key = String(row.email || row.name || '').toLowerCase()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
})

const keyOf = (member) => String(member.email || member.name || '').toLowerCase()
const name = computed(() => String(props.automation?.name || 'this workspace automation'))

useDialogDismiss({
  active: () => props.open,
  close: () => {
    if (!busy.value) emit('close')
  },
  guard: () => busy.value,
})

watch(
  () => props.open,
  (open) => {
    if (!open) return
    error.value = ''
    picked.value = (props.automation?.assignees || []).map(keyOf).filter(Boolean)
  },
  { immediate: true },
)

function toggle(member) {
  if (busy.value) return
  const key = keyOf(member)
  picked.value = picked.value.includes(key)
    ? picked.value.filter((value) => value !== key)
    : [...picked.value, key]
}

async function save() {
  if (busy.value || !props.automation) return
  busy.value = true
  error.value = ''
  try {
    const chosen = members.value.filter((member) => picked.value.includes(keyOf(member)))
    await assignAutomation(
      props.automation.id,
      chosen.map((member) => ({ name: member.name || '', email: member.email || '' })),
      props.workspace,
    )
    emit('saved', chosen.length)
    emit('close')
  } catch (problem) {
    error.value = problem?.message || 'The assignment was not saved.'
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
      class="modal automation-dialog"
      data-open="1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="assign-title"
      tabindex="-1"
    >
      <header class="mo-head">
        <h2 id="assign-title">Assign {{ name }}</h2>
        <p>Workspace automation · pick who should see it in their Workspace tab.</p>
        <button class="x mo-x" type="button" aria-label="Close" :disabled="busy" @click="emit('close')">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </header>

      <div class="mo-body">
        <p class="confirm-lead">
          Assigning puts this definition in their Workspace tab. Nothing runs on any machine until they enable
          a local runner.
        </p>

        <p v-if="!members.length" class="confirm-note">
          This workspace has no member roster yet — invite members under Workspace → Members first.
        </p>
        <label v-for="member in members" :key="keyOf(member)" class="del-check">
          <input
            type="checkbox"
            :checked="picked.includes(keyOf(member))"
            :disabled="busy"
            @change="toggle(member)"
          />
          <span>
            <b>{{ member.name || member.email }}</b>
            <span>{{ member.role || 'member' }}<template v-if="member.email"> · {{ member.email }}</template></span>
          </span>
        </label>

        <p v-if="error" class="confirm-error">
          <b>That assignment was not saved.</b>
          {{ error }}
        </p>
      </div>

      <div class="mo-foot">
        <span class="why">
          {{ picked.length }} {{ picked.length === 1 ? 'member' : 'members' }} selected · nothing runs until they enable it locally.
        </span>
        <button class="btn" type="button" :disabled="busy" @click="emit('close')">Cancel</button>
        <button class="btn btn-primary" type="button" :disabled="busy || !members.length" @click="save">
          {{ busy ? 'Saving…' : `Assign to ${picked.length} ${picked.length === 1 ? 'member' : 'members'}` }}
        </button>
      </div>
    </div>
  </Teleport>
</template>
