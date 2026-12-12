<script setup>
import { computed, defineAsyncComponent, ref } from 'vue'

/**
 * The Markdown surface: `Editor` is a rich-text editor over the same Markdown the
 * file holds, `Source` is that file's own text in CodeMirror. Both read one
 * string, so the two cannot disagree.
 *
 * Source is not a second editor for its own sake — it is the escape hatch for a
 * roundtrip that re-spells. `@tiptap/markdown` writes the document back in its
 * own dialect (`*` bullets become `-`, setext headings become ATX), and a
 * hand-written serialiser would be worse. `Source` is where that is visible and
 * fixable, so a normalisation is recoverable instead of silent. It is also the
 * one surface that can edit a construct the schema has no node for.
 *
 * Both halves are lazy chunks: a document opened to be read downloads only the
 * editor, and a document opened only to fix a line downloads only CodeMirror.
 *
 * This surface has no find of its own. What you type in `Editor` is on the page
 * as text, so `PageFind` — the app's one find, the counterpart of the browser's —
 * searches it along with the rest of the screen, and highlighting never has to
 * rewrite a node the editor owns. `Source` is the one exception and it is
 * CodeMirror's: only its rendered lines are in the DOM.
 */
const props = defineProps({
  modelValue: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  rows: { type: Number, default: 18 },
  placeholder: { type: String, default: 'Write Markdown…' },
  /* A host that has a toolbar of its own puts the switch there and asks for no
     second row: the artifact page draws Editor / Source in its glass bar. */
  bar: { type: Boolean, default: true },
  /* Empty means the component keeps its own mode, which is what the two hosts
     that render this editor inside a page of their own expect. */
  mode: { type: String, default: '' },
})
const emit = defineEmits(['update:modelValue', 'update:mode'])

const RichText = defineAsyncComponent(() => import('@/components/MarkdownRichText.vue'))
const SourceText = defineAsyncComponent(() => import('@/components/CodeEditor.vue'))

/* One mode per document: an artifact is opened to be read, so `Editor` is the one
   that opens. `Source` is a deliberate second click. */
const innerMode = ref('editor')
const mode = computed(() => props.mode || innerMode.value)

function setMode(next) {
  innerMode.value = next
  emit('update:mode', next)
}

const words = computed(() => {
  const text = String(props.modelValue || '').trim()
  return text ? text.split(/\s+/).length : 0
})

/* `rows` is a floor rather than a frame: the document flows with the page. */
const floor = computed(() => `${Math.round(props.rows * 22)}px`)

/* Switching unmounts one surface, so the document is written before the other is
   built: a tab switch must not lose what the editor has not published yet. */
function update(value) {
  emit('update:modelValue', value)
}
</script>

<template>
  <div
    class="md-editor"
    :data-disabled="disabled ? '1' : '0'"
    :data-mode="mode"
    :style="{ '--md-floor': floor }"
  >
    <div v-if="bar" class="md-bar">
      <div class="md-tabs" role="tablist" aria-label="How to open this document">
        <button
          type="button"
          role="tab"
          :aria-selected="mode === 'editor' ? 'true' : 'false'"
          @click="setMode('editor')"
        >
          Editor
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="mode === 'source' ? 'true' : 'false'"
          @click="setMode('source')"
        >
          Source
        </button>
      </div>
      <span class="md-words">{{ words }} words</span>
    </div>

    <div v-if="mode === 'editor'" class="md-input">
      <RichText
        :model-value="modelValue"
        :disabled="disabled"
        :placeholder="placeholder"
        :floor="floor"
        @update:model-value="update"
      />
    </div>
    <div v-else class="md-source">
      <SourceText
        :model-value="modelValue"
        :disabled="disabled"
        language="markdown"
        @update:model-value="update"
      />
    </div>
  </div>
</template>
