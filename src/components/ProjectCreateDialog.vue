<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue'
import EmojiDrawer from '@/components/EmojiDrawer.vue'
import ProjectEmoji from '@/components/ProjectEmoji.vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { EMOJI_GROUPS } from '@/data/emoji'
import { hub } from '@/stores/hub'
import { machineChoices } from '@/stores/fleet'
import { DEFAULT_PROJECT_GLYPH } from '@/lib/projects'
import { createProject, projects } from '@/stores/projects'

/**
 * New project. The name is required; the brief is the only other thing worth
 * asking for up front — files, folders and the first thread wait for the page.
 * Esc and the X call the same close function, and closing returns focus to the
 * button that opened it.
 */
const props = defineProps({ open: { type: Boolean, default: false } })
const emit = defineEmits(['close', 'created'])

const form = reactive({ name: '', emoji: '', brief: '', coordinator: '', machine: 'local' })
const error = ref('')
const busy = ref(false)
const emojiOpen = ref(false)
const nameEl = ref(null)
const emojiButton = ref(null)
const emojiDrawer = ref(null)
let invoker = null

const machines = machineChoices
const usedEmoji = computed(() => new Set((projects.items || []).map((item) => item.emoji)))
/* The default stays the sprout; the rest of the library comes from the one
   shared emoji data, so a second project shortlist cannot drift from it. */
const firstFree = computed(() => {
  if (!usedEmoji.value.has(DEFAULT_PROJECT_GLYPH)) return DEFAULT_PROJECT_GLYPH
  for (const group of EMOJI_GROUPS) {
    for (const item of group.items) {
      if (!usedEmoji.value.has(item.glyph)) return item.glyph
    }
  }
  return DEFAULT_PROJECT_GLYPH
})

function reset() {
  form.name = ''
  form.emoji = firstFree.value
  form.brief = ''
  form.coordinator = hub.agents[0]?.id || ''
  form.machine = machines.value[0]?.id || 'local'
  error.value = ''
  busy.value = false
  emojiOpen.value = false
  nextTick(() => nameEl.value?.focus())
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    invoker = typeof document !== 'undefined' ? document.activeElement : null
    reset()
  },
)

function close() {
  if (busy.value) return
  emojiOpen.value = false
  emit('close')
  const target = invoker
  invoker = null
  nextTick(() => {
    if (target instanceof HTMLElement && document.contains(target)) target.focus()
  })
}

function closeEmoji() {
  emojiOpen.value = false
  nextTick(() => emojiButton.value?.focus?.())
}

function toggleEmoji() {
  if (busy.value) return
  emojiOpen.value = !emojiOpen.value
  if (emojiOpen.value) nextTick(() => emojiDrawer.value?.focus?.())
}

function chooseEmoji(item) {
  const glyph = item?.glyph || ''
  emojiOpen.value = false
  if (!glyph) return
  form.emoji = glyph
  error.value = usedEmoji.value.has(glyph)
    ? 'Another project already uses that emoji — pick another.'
    : ''
  nextTick(() => emojiButton.value?.focus?.())
}

useDialogDismiss({ active: () => props.open, close, guard: () => busy.value })
useDialogDismiss({ active: () => emojiOpen.value, close: closeEmoji })

async function submit() {
  if (busy.value) return
  error.value = ''
  const name = form.name.trim()
  if (!name) {
    error.value = 'Give the project a name.'
    return
  }
  if (!form.emoji) {
    error.value = 'Pick an emoji for the project.'
    return
  }
  if (usedEmoji.value.has(form.emoji)) {
    error.value = 'Another project already uses that emoji — pick another.'
    return
  }
  busy.value = true
  emojiOpen.value = false
  try {
    const data = await createProject({
      name,
      emoji: form.emoji,
      brief: form.brief,
      coordinator: form.coordinator,
      machine: form.machine,
    })
    emit('created', data)
    emit('close')
  } catch (problem) {
    error.value = problem?.message || 'The project could not be created.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
  <div class="scrim" :data-open="open ? '1' : '0'" @click="close"></div>
  <div
    class="modal modal-narrow proj-create"
    :data-open="open ? '1' : '0'"
    role="dialog"
    aria-modal="true"
    aria-labelledby="proj-create-title"
  >
    <header class="mo-head">
      <div>
        <p class="eyebrow">Projects</p>
        <h2 id="proj-create-title">New project</h2>
      </div>
      <button class="x mo-x" type="button" aria-label="Close" :disabled="busy" @click="close">
        <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5">
          <path d="M2 2l8 8M10 2l-8 8" />
        </svg>
      </button>
    </header>
    <form id="proj-create-form" class="mo-body proj-create-body" @submit.prevent="submit">
      <p class="proj-create-lede">
        A project is a folder of work: one brief, the context and memory every thread in it reads.
        Everything except the name can wait.
      </p>
      <label class="fld">
        <span class="lbl">Name</span>
        <input
          ref="nameEl"
          v-model="form.name"
          class="acct-input"
          type="text"
          maxlength="80"
          placeholder="Spring launch"
          autocomplete="off"
          :disabled="busy"
        />
      </label>
      <fieldset class="fld proj-emoji-pick">
        <legend class="lbl">Emoji</legend>
        <button
          ref="emojiButton"
          class="proj-emoji-choose"
          type="button"
          :aria-expanded="emojiOpen ? 'true' : 'false'"
          aria-controls="proj-create-emoji"
          :aria-label="`Choose project emoji — currently ${form.emoji}`"
          :disabled="busy"
          @click="toggleEmoji"
        >
          <ProjectEmoji :emoji="form.emoji" :size="26" />
          <span>{{ emojiOpen ? 'Hide emoji drawer' : 'Choose emoji' }}</span>
        </button>
        <div v-if="emojiOpen" id="proj-create-emoji" class="proj-emoji-drawer">
          <EmojiDrawer
            ref="emojiDrawer"
            label="Project emoji"
            :model-value="form.emoji"
            @pick="chooseEmoji"
          />
        </div>
      </fieldset>
      <label class="fld">
        <span class="lbl">Brief <span class="proj-opt">optional</span></span>
        <textarea
          v-model="form.brief"
          class="acct-input proj-create-brief"
          rows="4"
          placeholder="What is this piece of work? One or two lines is enough."
          :disabled="busy"
        ></textarea>
      </label>
      <div class="proj-create-row">
        <label class="fld">
          <span class="lbl">Coordinator <span class="proj-opt">optional</span></span>
          <select v-model="form.coordinator" class="acct-input" :disabled="busy">
            <option value="">No coordinator yet</option>
            <option v-for="agent in hub.agents" :key="agent.id" :value="agent.id">{{ agent.name }}</option>
          </select>
        </label>
        <label class="fld">
          <span class="lbl">Machine</span>
          <select v-model="form.machine" class="acct-input" :disabled="busy">
            <option v-for="item in machines" :key="item.id" :value="item.id">{{ item.label }}</option>
          </select>
        </label>
      </div>
      <p v-if="error" class="confirm-error" role="alert">{{ error }}</p>
      </form>
      <footer class="mo-foot proj-create-foot">
        <button class="btn" type="button" :disabled="busy" @click="close">Cancel</button>
        <button class="btn btn-primary" type="submit" form="proj-create-form" :disabled="busy">
          {{ busy ? 'Creating…' : 'Create project' }}
        </button>
      </footer>
  </div>
  </Teleport>
</template>
