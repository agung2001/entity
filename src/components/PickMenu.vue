<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useDialogDismiss } from '@/composables/useDialog'
import EntityMark from '@/components/EntityMark.vue'
import HarnessIcon from '@/components/HarnessIcon.vue'
import MachineIcon from '@/components/MachineIcon.vue'
import { matchesQuery } from '@/composables/search'

/**
 * A quiet text trigger that opens a small menu — used for the chat's filter
 * axes and for the thread's context (entity / machine / harness).
 */
const props = defineProps({
  head: { type: String, required: true },
  allLabel: { type: String, default: '' },
  options: { type: Array, required: true },
  modelValue: { type: String, default: 'all' },
  includeAll: { type: Boolean, default: false },
  /** shown next to the trigger when the current option carries a count */
  count: { type: Number, default: null },
  /** 'harness' | 'machine' — paints the brand mark beside every row */
  icons: { type: String, default: '' },
  /** locked once a thread has started; the context is history at that point */
  disabled: { type: Boolean, default: false },
  /** the field this picker stands in for was refused: the edge the form uses */
  invalid: { type: Boolean, default: false },
})
const emit = defineEmits(['update:modelValue'])

const open = ref(false)
const root = ref(null)
const menu = ref(null)
const query = ref('')
const searchEl = ref(null)
/* The menu is teleported to <body>: a picker inside a scrolling dialog was cut
   off by the form's overflow. Fixed coordinates also let it flip when the
   trigger sits near the bottom of the window. */
const menuStyle = ref({})

const items = computed(() =>
  props.includeAll ? [{ id: 'all', label: props.allLabel }, ...props.options] : props.options,
)

/* the menu is a list you look things up in, not a list you scroll: typing
   narrows every axis, including entity names and skill counts */
const visibleItems = computed(() =>
  items.value.filter((entry) =>
    matchesQuery(
      `${entry.label} ${entry.meta || ''} ${entry.id || ''} ${entry.glyph || ''}`,
      query.value,
    ),
  ),
)

const current = computed(() => items.value.find((o) => o.id === props.modelValue) || null)

const display = computed(() => {
  if (!current.value) return props.head
  if (props.includeAll && current.value.id === 'all') return props.head
  return current.value.label
})

const countLabel = computed(() =>
  props.count != null && props.modelValue !== 'all' ? `(${props.count} skills)` : '',
)

function placeMenu() {
  const trigger = root.value?.querySelector('.pickbtn')
  const el = menu.value
  if (!trigger || !el) return
  const rect = trigger.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  const width = Math.min(Math.max(200, rect.width), vw - 16)
  const left = Math.min(Math.max(8, rect.left), vw - width - 8)

  /* Measure at a safe height first, then choose the side with room. */
  menuStyle.value = {
    left: `${left}px`,
    top: '0px',
    width: `${width}px`,
    maxWidth: `${width}px`,
    maxHeight: '320px',
  }
  const height = el.offsetHeight
  const below = vh - rect.bottom - 10
  const above = rect.top - 10
  const down = below >= Math.min(height, 260) || below >= above
  const maxHeight = Math.max(160, Math.min(320, down ? below : above))
  const shown = Math.min(height, maxHeight)
  menuStyle.value = {
    left: `${left}px`,
    top: `${down ? Math.min(rect.bottom + 6, vh - shown - 8) : Math.max(8, rect.top - shown - 6)}px`,
    width: `${width}px`,
    maxWidth: `${width}px`,
    maxHeight: `${maxHeight}px`,
  }
}

function afterOpen() {
  nextTick(() => {
    placeMenu()
    searchEl.value?.focus()
  })
}

function onViewportChange() {
  if (open.value) placeMenu()
}

function toggle() {
  if (props.disabled) return
  open.value = !open.value
  if (!open.value) return
  query.value = ''
  afterOpen()
}

/* A dialog can open its pickers by shortcut without reaching into the trigger. */
defineExpose({ toggle })

function pick(id) {
  if (props.disabled) return
  open.value = false
  query.value = ''
  emit('update:modelValue', id)
  root.value?.querySelector('.pickbtn')?.focus()
}

function onTriggerKey(e) {
  if (props.disabled || open.value) return
  if (!['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) return
  e.preventDefault()
  open.value = true
  query.value = ''
  afterOpen()
}

function onMenuKey(e) {
  const opts = [...(menu.value?.querySelectorAll('.pickopt') || [])]
  const i = opts.indexOf(document.activeElement)
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    ;(opts[i + 1] || opts[0])?.focus()
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    ;(opts[i - 1] || opts[opts.length - 1])?.focus()
  } else if (e.key === 'Enter' && i < 0) {
    /* focus is still in the search field — take the first match */
    e.preventDefault()
    if (opts[0]) pick(opts[0].dataset.val)
  } else if (e.key === 'Tab') {
    open.value = false
  }
}

function onDocumentClick(e) {
  if (!open.value || root.value?.contains(e.target) || menu.value?.contains(e.target)) return
  open.value = false
}
useDialogDismiss({
  active: () => open.value,
  close: () => {
    open.value = false
    root.value?.querySelector('.pickbtn')?.focus()
  },
})

onMounted(() => {
  document.addEventListener('click', onDocumentClick)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('scroll', onViewportChange, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onViewportChange, true)
})
</script>

<template>
  <div
    ref="root"
    class="pickwrap"
    :data-open="open ? '1' : '0'"
    :data-locked="disabled ? '1' : '0'"
  >
    <button
      class="pickbtn"
      type="button"
      aria-haspopup="listbox"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-invalid="invalid ? 'true' : undefined"
      :disabled="disabled"
      :title="disabled ? 'This thread has started — its context is locked' : `${head}`"
      :aria-label="`${head}: ${current ? current.label : 'all'}${
        count != null && modelValue !== 'all' ? `, ${count} skills` : ''
      }${disabled ? ', locked' : ''}`"
      @click="toggle"
      @keydown="onTriggerKey"
    >
      <HarnessIcon
        v-if="icons === 'harness'"
        :name="current ? current.id : 'all'"
        :size="12"
      />
      <template v-else-if="icons === 'entity'">
        <EntityMark v-if="current && current.id !== 'all'" mini animate :entity="current.id" />
        <span v-if="current?.glyph" class="pick-glyph" aria-hidden="true">{{ current.glyph }}</span>
      </template>
      <MachineIcon v-else-if="icons === 'machine'" :size="12" />
      <span class="nm">{{ display }}</span>
      <span v-if="countLabel" class="ct">{{ countLabel }}</span>
      <svg v-if="disabled" class="ch ch-lock" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
        <rect x="3.6" y="7" width="8.8" height="6.2" rx="1.4" />
        <path d="M5.6 7V5.3a2.4 2.4 0 014.8 0V7" />
      </svg>
      <svg v-else class="ch" viewBox="0 0 10 10" aria-hidden="true">
        <path d="M2 4l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" />
      </svg>
    </button>
    <Teleport to="body">
    <div
      v-if="open"
      ref="menu"
      class="pickmenu"
      :style="menuStyle"
      role="listbox"
      :aria-label="head"
      @keydown="onMenuKey"
    >
      <div class="ph">{{ head }}</div>
      <label class="psearch">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
          <circle cx="7" cy="7" r="4.4" />
          <path d="M10.3 10.3L13.6 13.6" />
        </svg>
        <input
          ref="searchEl"
          v-model="query"
          type="search"
          autocomplete="off"
          spellcheck="false"
          placeholder="Search…"
          :aria-label="`Search ${head}`"
        />
      </label>
      <button
        v-for="o in visibleItems"
        :key="o.id"
        class="pickopt"
        type="button"
        role="option"
        :aria-selected="o.id === modelValue ? 'true' : 'false'"
        :data-val="o.id"
        @click="pick(o.id)"
      >
        <HarnessIcon v-if="icons === 'harness'" :name="o.id" :size="12" />
        <template v-else-if="icons === 'entity'">
          <EntityMark v-if="o.id !== 'all'" mini animate :entity="o.id" />
          <span v-if="o.glyph" class="pick-glyph" aria-hidden="true">{{ o.glyph }}</span>
        </template>
        <MachineIcon v-else-if="icons === 'machine'" :size="12" />
        <span class="nm">{{ o.label }}</span>
        <span v-if="o.meta" class="mt">{{ o.meta }}</span>
        <svg class="ck" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2 5.4l2 2 4-4.8" fill="none" stroke="currentColor" stroke-width="1.5" />
        </svg>
      </button>
      <p v-if="!visibleItems.length" class="pempty">No matches for “{{ query }}”</p>
    </div>
    </Teleport>
  </div>
</template>
