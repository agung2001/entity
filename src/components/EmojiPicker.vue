<script setup>
/**
 * The emoji drawer behind a face: the hero emoji tile on a project and on an
 * automation both open this, and it is the same `EmojiDrawer` the entity page's
 * mark picker and the automation dialog use.
 *
 * The trigger is the caller's markup through the default slot and its own class
 * (`proj-hero-emoji`, `automation-face`), so each page keeps the face it already
 * drew. The popover is positioned like `MarkPicker`'s `.mkpop`; Escape closes
 * through the shared stack, click outside closes, and a pick closes before the
 * caller saves — one Esc, one pick, one write.
 */
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import EmojiDrawer from '@/components/EmojiDrawer.vue'
import { useDialogDismiss } from '@/composables/useDialog'

const props = defineProps({
  modelValue: { type: String, default: '' },
  label: { type: String, default: 'Emoji' },
  heading: { type: String, default: '' },
  hint: { type: String, default: '' },
  title: { type: String, default: 'Change emoji' },
  ariaLabel: { type: String, default: '' },
  buttonClass: { type: String, default: '' },
  drawerId: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  busy: { type: Boolean, default: false },
})
const emit = defineEmits(['pick'])

const open = ref(false)
const root = ref(null)
const trigger = ref(null)
const drawer = ref(null)

function close(restoreFocus = false) {
  if (!open.value) return
  open.value = false
  if (restoreFocus) nextTick(() => trigger.value?.focus?.())
}

function toggle() {
  if (props.disabled || props.busy) return
  open.value = !open.value
  if (!open.value) return
  nextTick(() => drawer.value?.focus?.())
}

function take(item) {
  const glyph = String(item?.glyph || '')
  if (!glyph) return
  open.value = false
  emit('pick', glyph)
}

function onDocumentClick(event) {
  if (!open.value || root.value?.contains(event.target)) return
  open.value = false
}

watch(
  () => props.disabled || props.busy,
  (blocked) => {
    if (blocked) open.value = false
  },
)

useDialogDismiss({ active: () => open.value, close: () => close(true) })

onMounted(() => document.addEventListener('click', onDocumentClick))
onBeforeUnmount(() => document.removeEventListener('click', onDocumentClick))

defineExpose({ close, toggle })
</script>

<template>
  <div ref="root" class="emo-pick">
    <button
      ref="trigger"
      type="button"
      class="emo-pick-btn"
      :class="buttonClass"
      :disabled="disabled || busy"
      :aria-busy="busy ? 'true' : undefined"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="drawerId || undefined"
      :aria-label="ariaLabel || title"
      :title="title"
      @click="toggle"
    >
      <slot :open="open" />
    </button>

    <div
      v-if="open"
      :id="drawerId || undefined"
      class="emo-pick-pop"
      role="group"
      :aria-label="label"
    >
      <p v-if="heading" class="emo-pick-h">
        {{ heading }} <span v-if="hint">{{ hint }}</span>
      </p>
      <EmojiDrawer
        ref="drawer"
        :label="label"
        :model-value="modelValue"
        @pick="take"
      />
    </div>
  </div>
</template>
