<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import EmojiDrawer from '@/components/EmojiDrawer.vue'
import PickMenu from '@/components/PickMenu.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { createProject, projects } from '@/stores/projects'
import { hub } from '@/stores/hub'

const props = defineProps({
  open: { type: Boolean, default: false },
})
const emit = defineEmits(['close', 'created'])

const form = ref({ name: '', emoji: '📁', entity: '', brief: '', context: '' })
const drawerOpen = ref(false)
const busy = ref(false)
const error = ref('')
const nameEl = ref(null)

const entityOptions = computed(() => [
  { id: '', label: 'No default entity', meta: 'pick one per thread' },
  ...(hub.agents || []).map((agent) => ({
    id: agent.id,
    label: agent.name,
    meta: agent.harnessLabel,
  })),
])

const slug = computed(() =>
  String(form.value.name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48),
)
const duplicate = computed(() => projects.items.some((item) => item.name === slug.value))
const nameOk = computed(() => Boolean(slug.value) && !duplicate.value)
const complete = computed(() => nameOk.value && Boolean(form.value.emoji.trim()))

useDialogDismiss({ active: () => props.open, close: () => emit('close'), guard: () => busy.value })

watch(
  () => props.open,
  (open) => {
    if (!open) return
    form.value = { name: '', emoji: '📁', entity: '', brief: '', context: '' }
    drawerOpen.value = false
    error.value = ''
    busy.value = false
    nextTick(() => nameEl.value?.focus())
  },
)

function pickEmoji(item) {
  form.value.emoji = item.glyph
  drawerOpen.value = false
}

async function submit() {
  if (busy.value || !complete.value) return
  busy.value = true
  error.value = ''
  try {
    const project = await createProject({
      name: slug.value,
      emoji: form.value.emoji.trim(),
      entity: form.value.entity,
      brief: form.value.brief,
      context: form.value.context,
    })
    emit('created', project)
    emit('close')
  } catch (problem) {
    error.value = problem?.message || 'The project could not be created.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="scrim" :data-open="open ? '1' : '0'" @click="busy || emit('close')"></div>
  <div
    class="modal modal-narrow project-dialog"
    :data-open="open ? '1' : '0'"
    role="dialog"
    aria-modal="true"
    aria-label="New project"
  >
    <header class="mo-head">
      <div>
        <p class="eyebrow">Projects</p>
        <h2>New project</h2>
      </div>
      <button class="x mo-x" type="button" aria-label="Close" :disabled="busy" @click="emit('close')">
        <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5">
          <path d="M2 2l8 8M10 2l-8 8" />
        </svg>
      </button>
    </header>
    <form class="mo-body project-form" @submit.prevent="submit">
      <div class="fld">
        <label for="project-name">Name</label>
        <input
          id="project-name"
          ref="nameEl"
          v-model="form.name"
          class="acct-input"
          type="text"
          autocomplete="off"
          spellcheck="false"
          placeholder="morning-brief"
          :disabled="busy"
        />
        <span v-if="form.name && duplicate" class="err">A project called “{{ slug }}” already exists.</span>
        <span v-else class="hint-line">Lowercase letters, digits and dashes. Its folder is <code class="mono">projects/{{ slug || 'name' }}/</code>.</span>
      </div>

      <div class="fld">
        <label>Emoji identity</label>
        <div class="project-emoji-row">
          <button
            class="project-emoji-btn"
            type="button"
            :aria-expanded="drawerOpen ? 'true' : 'false'"
            aria-controls="project-emoji-drawer"
            @click="drawerOpen = !drawerOpen"
          >
            <span class="project-emoji-glyph" aria-hidden="true">{{ form.emoji }}</span>
            <span>{{ drawerOpen ? 'Hide emoji' : 'Choose emoji' }}</span>
          </button>
        </div>
        <EmojiDrawer
          v-if="drawerOpen"
          id="project-emoji-drawer"
          label="Project"
          :model-value="form.emoji"
          @pick="pickEmoji"
        />
      </div>

      <div class="fld">
        <label>Default entity</label>
        <PickMenu
          v-model="form.entity"
          class="field-select"
          head="Entity"
          icons="entity"
          :options="entityOptions"
          :disabled="busy"
        />
        <span class="hint-line">Optional. New threads under this project can still pick their entity.</span>
      </div>

      <div class="fld">
        <label for="project-brief">Brief</label>
        <textarea
          id="project-brief"
          v-model="form.brief"
          class="acct-input project-brief"
          rows="5"
          placeholder="What recurring work this project keeps up to date…"
          :disabled="busy"
        ></textarea>
      </div>

      <p v-if="error" class="acct-error" role="alert">{{ error }}</p>
    </form>
    <footer class="mo-foot">
      <button class="btn" type="button" :disabled="busy" @click="emit('close')">Cancel</button>
      <button class="btn btn-primary" type="button" :disabled="busy || !complete" @click="submit">
        {{ busy ? 'Creating…' : 'Create project' }}
      </button>
    </footer>
  </div>
</template>
