<script setup>
/**
 * The shared Ask rail frame used by both a connector page and an automation
 * record. It owns the one right-edge surface: transition, header, resize edge,
 * scrolling body, shortcut toggle, Esc dismissal and focus return.
 *
 * The host supplies the subject mark, the "who answers" band, the transcript and
 * the composer foot; those are the only parts that differ between contexts.
 */
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { matchesShortcut } from '@/lib/shortcuts'
import { useDialogDismiss } from '@/composables/useDialog'
import {
  ASK_WIDTH_DEFAULT,
  ASK_WIDTH_MAX,
  ASK_WIDTH_MIN,
  ask,
  closeAsk,
  setAskWidth,
  toggleAsk,
} from '@/connectors/ask/useAsk'

const props = defineProps({
  title: { type: String, default: 'Ask' },
  scope: { type: String, default: '' },
})

const bodyEl = ref(null)
let follow = true

function onBodyScroll() {
  const el = bodyEl.value
  if (!el) return
  follow = el.scrollHeight - el.scrollTop - el.clientHeight < 48
}

function scrollToEnd({ force = false } = {}) {
  if (force) follow = true
  if (!follow) return
  nextTick(() => {
    const el = bodyEl.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

/* The rail's one free edge: drag left to widen it, or use the focused separator
   with the keyboard; double-click returns it to the default width. */
const resizing = ref(false)
let dragStartX = 0
let dragStartWidth = ASK_WIDTH_DEFAULT

function startResize(event) {
  if (event.button !== 0) return
  event.preventDefault()
  resizing.value = true
  dragStartX = event.clientX
  dragStartWidth = ask.width
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', stopResize)
  window.addEventListener('pointercancel', stopResize)
}

function onResizeMove(event) {
  if (!resizing.value) return
  setAskWidth(dragStartWidth - (event.clientX - dragStartX))
}

function stopResize() {
  if (!resizing.value) return
  resizing.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', stopResize)
  window.removeEventListener('pointercancel', stopResize)
  setAskWidth(ask.width, { remember: true })
}

function nudgeResize(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  setAskWidth(ask.width + (event.key === 'ArrowLeft' ? 16 : -16), { remember: true })
}

function resetWidth() {
  setAskWidth(ASK_WIDTH_DEFAULT, { remember: true })
}

/* One window listener for the page's one rail; `Esc` is the dismiss stack's. */
function onKey(event) {
  if (!matchesShortcut('ask-rail', event)) return
  event.preventDefault()
  toggleAsk()
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  stopResize()
  closeAsk()
})

watch(
  () => ask.open,
  (open) => {
    if (open) {
      follow = true
      return
    }
    nextTick(() => document.querySelector('.askbtn')?.focus())
  },
)

useDialogDismiss({ active: () => ask.open, close: closeAsk })

defineExpose({ bodyEl, scrollToEnd })
</script>

<template>
  <Transition name="ask-slide">
    <aside
      v-if="ask.open"
      id="ask-rail"
      class="ask-rail"
      :data-resizing="resizing ? '1' : '0'"
      aria-labelledby="ask-rail-h"
    >
      <button
        class="ar-resize"
        type="button"
        role="separator"
        aria-orientation="vertical"
        :aria-label="`Resize the ask rail, ${ask.width} pixels`"
        :aria-valuemin="ASK_WIDTH_MIN"
        :aria-valuemax="ASK_WIDTH_MAX"
        :aria-valuenow="ask.width"
        title="Drag to resize · double-click to reset"
        @pointerdown="startResize"
        @keydown="nudgeResize"
        @dblclick="resetWidth"
      ></button>

      <div class="ar-head">
        <span class="ar-mk" aria-hidden="true"><slot name="mark" /></span>
        <div class="ar-title">
          <h2 id="ask-rail-h">{{ props.title }}</h2>
          <span class="ar-scope" :title="props.scope">{{ props.scope }}</span>
        </div>
        <button class="ar-x" type="button" aria-label="Close this rail" @click="closeAsk">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <slot name="who" />

      <div ref="bodyEl" class="ar-body" @scroll.passive="onBodyScroll">
        <slot />
      </div>

      <slot name="foot" />
    </aside>
  </Transition>
</template>
