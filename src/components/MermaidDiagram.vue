<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { NodeViewWrapper } from '@tiptap/vue-3'
import { renderDiagram } from '@/lib/mermaid'
import { themeMode } from '@/lib/theme'

/**
 * One Mermaid fence, drawn as the figure it describes.
 *
 * This is a node view, not a node: the document still holds a `codeBlock` with a
 * `language`, which is why `getMarkdown()` writes the same fence back and why
 * the source is never a copy that can drift. What changes is only what that
 * block looks like on the page — a diagram where the code block would be.
 *
 * A fence that does not parse keeps its code on screen and says why in one line
 * above it. A document is read before it is edited, and the editor's Source tab
 * is a deliberate second click — so the failure path cannot be the one place the
 * source is visible.
 */
const props = defineProps({
  /* The Tiptap node the view was built for. Reactive: editing the document
     updates it, and the diagram follows the code. */
  node: { type: Object, required: true },
})

const svg = ref('')
const error = ref('')
const slow = ref(false)

/* A draw is async and the fence can change while the chunk loads, so the newest
   draw owns the page: a late answer for the previous source is dropped instead
   of painted over the current one. */
let run = 0
let timer = 0
/* The source the figure on screen was drawn from. A theme change redraws the
   same fence, and the old drawing stays until the new one lands — a diagram
   that blanks out for 200ms on every theme toggle is worse than one that is
   briefly in the wrong ink. */
let shown = ''

const code = computed(() => String(props.node?.textContent || ''))

async function draw() {
  const mine = ++run
  const source = code.value
  const keep = !!svg.value && source === shown
  error.value = ''
  slow.value = false
  clearTimeout(timer)
  if (!keep) {
    svg.value = ''
    shown = ''
  }
  if (!source.trim()) return
  /* Mermaid arrives in its own chunk the first time a document has a diagram.
     A skeleton that flashes for 80ms is worse than a blank one for 200ms, so it
     is only claimed once the wait is real. */
  timer = setTimeout(() => {
    if (mine === run) slow.value = true
  }, 200)
  try {
    const markup = await renderDiagram(source, themeMode.value)
    if (mine !== run) return
    svg.value = markup
    shown = markup ? source : ''
  } catch (e) {
    if (mine !== run) return
    svg.value = ''
    shown = ''
    error.value = String(e?.message || e || 'Mermaid could not draw this fence.')
  } finally {
    if (mine === run) {
      clearTimeout(timer)
      slow.value = false
    }
  }
}

watch([code, themeMode], draw, { immediate: true })

onBeforeUnmount(() => {
  run += 1
  clearTimeout(timer)
})
</script>

<template>
  <NodeViewWrapper as="figure" class="md-diagram">
    <div v-if="svg" class="md-diagram-canvas" v-html="svg"></div>
    <template v-else>
      <div v-if="slow && !error" class="skel md-diagram-skel" aria-hidden="true"></div>
      <p v-if="error" class="md-diagram-stop">
        <b>This diagram did not parse.</b>
        <span>{{ error }}</span>
      </p>
      <pre v-if="error || !code.trim()"><code>{{ code }}</code></pre>
    </template>
  </NodeViewWrapper>
</template>
