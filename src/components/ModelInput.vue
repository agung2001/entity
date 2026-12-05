<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import { matchesQuery } from '@/composables/search'

/**
 * A free-text model field with a searchable suggestion list. The harnesses keep
 * changing their models, so the list is a hint, never a whitelist: typing a
 * name that is not detected is still valid.
 */
const props = defineProps({
  modelValue: { type: String, default: '' },
  options: { type: Array, default: () => [] },
  /* `{ 'provider/model': '128K' }` — what each choice holds, when the harness
     can say. A model list that prints only names hides the one fact that decides
     whether a long turn finishes or spends its clock summarizing itself. */
  hints: { type: Object, default: () => ({}) },
  placeholder: { type: String, default: 'harness default' },
  label: { type: String, default: 'Model' },
  disabled: { type: Boolean, default: false },
  loading: { type: Boolean, default: false },
})
const emit = defineEmits(['update:modelValue'])

const root = ref(null)
const input = ref(null)
const menu = ref(null)
const open = ref(false)
const searching = ref(false)
const active = ref(-1)
const draft = ref(props.modelValue)
/* The suggestion list is a teleported, fixed layer. Inside a dialog it used to
   be clipped at the dialog edge and scrolled inside a 280px box; measuring the
   viewport instead lets it grow to the room that actually exists and flip above
   the field when the dialog sits low. */
const MIN_MENU = 200
const MAX_MENU = 420
const menuPos = ref({ top: '0px', left: '0px', width: '0px', maxHeight: `${MAX_MENU}px` })

const matched = computed(() => {
  const needle = searching.value ? draft.value.trim() : ''
  return props.options.filter((item) => matchesQuery(item, needle))
})

const visible = computed(() => matched.value.slice(0, 200))

const remaining = computed(() => Math.max(0, matched.value.length - visible.value.length))

watch(
  () => props.modelValue,
  (value) => {
    if (value !== draft.value) draft.value = value
  },
)

function hint(item) {
  return String(props.hints?.[item] || '')
}

function openList() {
  if (props.disabled) return
  open.value = true
  searching.value = false
  active.value = -1
}

function positionMenu() {
  const el = input.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const gap = 6
  const edge = 8
  const below = window.innerHeight - rect.bottom - gap - edge
  const above = rect.top - gap - edge
  const flip = below < MIN_MENU && above > below
  const room = Math.max(MIN_MENU, Math.min(MAX_MENU, flip ? above : below))
  menuPos.value = {
    left: `${Math.round(rect.left)}px`,
    width: `${Math.round(rect.width)}px`,
    maxHeight: `${Math.floor(room)}px`,
    ...(flip
      ? { bottom: `${Math.round(window.innerHeight - rect.top + gap)}px`, top: 'auto' }
      : { top: `${Math.round(rect.bottom + gap)}px`, bottom: 'auto' }),
  }
}

function listenForLayout(active) {
  const method = active ? 'addEventListener' : 'removeEventListener'
  window[method]('resize', positionMenu)
  window[method]('scroll', positionMenu, true)
}

watch(open, async (value) => {
  if (!value) {
    listenForLayout(false)
    return
  }
  await nextTick()
  positionMenu()
  listenForLayout(true)
})

function onInput() {
  searching.value = true
  open.value = true
  active.value = -1
  emit('update:modelValue', draft.value)
}

function pick(value) {
  draft.value = value
  searching.value = false
  open.value = false
  active.value = -1
  emit('update:modelValue', value)
  nextTick(() => input.value?.focus())
}

function clear() {
  draft.value = ''
  searching.value = false
  open.value = true
  active.value = -1
  emit('update:modelValue', '')
  nextTick(() => input.value?.focus())
}

function toggle() {
  if (props.disabled) return
  if (open.value) {
    open.value = false
    return
  }
  openList()
  nextTick(() => input.value?.focus())
}

/* The catalog's `pick-model` combo reaches this field the same way the pickers'
   own digits do: one door per field in the New thread dialog, and the hint is
   rendered from `shortcutLabel('pick-model')` rather than typed here. */
defineExpose({
  toggle: () => {
    if (props.disabled) return
    if (open.value) {
      open.value = false
      input.value?.focus()
      return
    }
    toggle()
  },
  focus: () => input.value?.focus(),
})

function onKey(event) {
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (!open.value) openList()
    if (visible.value.length) active.value = (active.value + 1) % visible.value.length
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (!open.value) openList()
    if (visible.value.length) active.value = (active.value - 1 + visible.value.length) % visible.value.length
  } else if (event.key === 'Enter' && open.value && active.value >= 0) {
    event.preventDefault()
    pick(visible.value[active.value])
  }
}

function onDocumentClick(event) {
  if (!open.value) return
  const target = event.target
  if (root.value?.contains(target) || menu.value?.contains(target)) return
  open.value = false
}

useDialogDismiss({ active: () => open.value, close: () => (open.value = false) })

onMounted(() => document.addEventListener('click', onDocumentClick))
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick)
  listenForLayout(false)
})
</script>

<template>
  <div ref="root" class="model-input" :data-open="open ? '1' : '0'" :aria-busy="loading ? 'true' : undefined">
    <input
      ref="input"
      v-model="draft"
      type="text"
      autocomplete="off"
      spellcheck="false"
      :placeholder="placeholder"
      :disabled="disabled"
      :aria-label="label"
      aria-haspopup="listbox"
      :aria-expanded="open ? 'true' : 'false'"
      @focus="openList"
      @input="onInput"
      @keydown="onKey"
    />
    <span v-if="loading" class="model-spin model-spin--field" role="status" aria-label="Loading models"></span>
    <button
      v-if="draft"
      class="model-clear"
      type="button"
      aria-label="Clear model"
      :disabled="disabled"
      @click="clear"
    >
      ×
    </button>
    <button
      class="model-chev"
      type="button"
      :disabled="disabled"
      :aria-label="open ? 'Hide model suggestions' : 'Show model suggestions'"
      @click="toggle"
    >
      <svg viewBox="0 0 10 10" aria-hidden="true">
        <path d="M2 4l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" />
      </svg>
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        ref="menu"
        class="model-menu"
        data-layer="fixed"
        role="listbox"
        :style="menuPos"
        :aria-label="`${label} suggestions`"
      >
        <div class="ph">{{ label }} suggestions</div>
        <button
          v-for="(item, index) in visible"
          :key="item"
          class="model-opt"
          type="button"
          role="option"
          :aria-selected="item === modelValue ? 'true' : 'false'"
          :data-on="index === active ? '1' : '0'"
          @click="pick(item)"
        >
          <span class="nm mono">{{ item }}</span>
          <span v-if="hint(item)" class="model-hint">{{ hint(item) }}</span>
          <svg class="ck" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2 5.4l2 2 4-4.8" fill="none" stroke="currentColor" stroke-width="1.5" />
          </svg>
        </button>
        <p v-if="loading && !visible.length" class="pempty pempty-loading"><span class="model-spin" aria-hidden="true"></span> Detecting models…</p>
        <p v-else-if="!visible.length" class="pempty">
          Keep typing a custom model name, or clear the search.
        </p>
        <p v-if="remaining" class="pnote">
          Showing the first {{ visible.length }} of {{ visible.length + remaining }}. Keep typing to narrow.
        </p>
      </div>
    </Teleport>
  </div>
</template>
