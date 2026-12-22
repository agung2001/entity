/**
 * The Automations list and Calendar share one left sidebar width.
 *
 * It is the same interaction contract as the app rail: pointer drag, arrow keys
 * on the focused separator, double-click reset, clamped bounds, and one
 * localStorage key. Both pages read the one reactive width and put `--auto-rail-w`
 * on their own page root, so the grid, the rail and the skeleton stay in step.
 */
import { computed, onBeforeUnmount, ref } from 'vue'

const WIDTH_KEY = 'entity.automations.rail.width'
export const AUTO_RAIL_MIN = 190
export const AUTO_RAIL_MAX = 360
export const AUTO_RAIL_DEFAULT = 236

function clamp(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return AUTO_RAIL_DEFAULT
  return Math.min(AUTO_RAIL_MAX, Math.max(AUTO_RAIL_MIN, Math.round(n)))
}

function readWidth() {
  if (typeof localStorage === 'undefined') return AUTO_RAIL_DEFAULT
  try {
    const stored = localStorage.getItem(WIDTH_KEY)
    return stored === null ? AUTO_RAIL_DEFAULT : clamp(stored)
  } catch {
    return AUTO_RAIL_DEFAULT
  }
}

function storeWidth(value) {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(WIDTH_KEY, String(value))
  } catch {
    /* private mode: keep the width for this session */
  }
}

const railWidth = ref(readWidth())
const resizing = ref(false)
let dragStartX = 0
let dragStartWidth = AUTO_RAIL_DEFAULT
let dragWidth = AUTO_RAIL_DEFAULT
let dragFrame = 0

const railStyle = computed(() => ({ '--auto-rail-w': `${railWidth.value}px` }))

function applyWidth(value) {
  dragWidth = clamp(value)
  if (dragFrame) return
  dragFrame = requestAnimationFrame(() => {
    dragFrame = 0
    railWidth.value = dragWidth
  })
}

function startResize(event) {
  if (event.button !== 0) return
  event.preventDefault()
  resizing.value = true
  dragStartX = event.clientX
  dragStartWidth = railWidth.value
  dragWidth = railWidth.value
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', stopResize)
  window.addEventListener('pointercancel', stopResize)
}

function onResizeMove(event) {
  if (!resizing.value) return
  applyWidth(dragStartWidth + event.clientX - dragStartX)
}

function stopResize() {
  if (!resizing.value) return
  if (dragFrame) cancelAnimationFrame(dragFrame)
  dragFrame = 0
  resizing.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', stopResize)
  window.removeEventListener('pointercancel', stopResize)
  railWidth.value = dragWidth
  storeWidth(railWidth.value)
}

function nudgeResize(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  railWidth.value = clamp(railWidth.value + (event.key === 'ArrowRight' ? 8 : -8))
  storeWidth(railWidth.value)
}

function resetWidth() {
  railWidth.value = AUTO_RAIL_DEFAULT
  storeWidth(railWidth.value)
}

export function useAutomationsRail() {
  onBeforeUnmount(() => {
    if (resizing.value) stopResize()
  })
  return {
    width: railWidth,
    resizing,
    railStyle,
    startResize,
    nudgeResize,
    resetWidth,
  }
}

export const AUTO_RAIL_STORAGE_KEY = WIDTH_KEY
