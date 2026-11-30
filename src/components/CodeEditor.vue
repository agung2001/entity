<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

/**
 * The source surface: CodeMirror over a file's own bytes.
 *
 * It is what an HTML artifact shows behind `Source`, and what a Markdown document
 * shows behind its own `Source` tab, so the two formats name their escape hatch
 * the same way. A Markdown document is *also* edited as prose, in `MarkdownEditor`
 * — this is the one surface that writes the text as text, which is the only way
 * to fix something the rich-text roundtrip has re-spelled.
 *
 * The library is imported only when this surface mounts, so a workspace that
 * never opens one never downloads the editor, and neither does a person who only
 * ever reads a document in `Editor`.
 *
 * The component owns one EditorView. Keeping the value in sync is a two-way
 * edge: a document change emits `update:modelValue`, and a parent change (a
 * reload, a saved file) replaces the doc without echoing back.
 */
const props = defineProps({
  modelValue: { type: String, default: '' },
  language: { type: String, default: 'plain' },
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['update:modelValue'])

const host = ref(null)
const ready = ref(false)
const failed = ref('')
let view = null
let destroyed = false
let applying = false

/* One loader per language this app opens. A file that is not one of them gets
   plain text rather than a guess, and the pack is imported with the editor, so
   a document read in the prose editor downloads no language mode at all. */
const LANGUAGES = {
  python: async () => (await import('@codemirror/lang-python')).python(),
  markdown: async () => {
    const { markdown, markdownLanguage } = await import('@codemirror/lang-markdown')
    /* GFM, not the CommonMark default: tables and task lists are exactly what a
       brief is written with, and `commonmarkLanguage` highlights neither. */
    return markdown({ base: markdownLanguage })
  },
}

const THEME = {
  '&': {
    height: '100%',
    backgroundColor: 'var(--bg)',
    color: 'var(--ink-2)',
    fontSize: '12.5px',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--mono)',
    fontSize: '12px',
    lineHeight: '1.62',
    overflow: 'auto',
  },
  '.cm-content': { padding: '14px 0', caretColor: 'var(--ink)' },
  '.cm-line': { padding: '0 18px' },
  '.cm-gutters': {
    border: '0',
    borderRight: '1px solid var(--border)',
    backgroundColor: 'var(--surface)',
    color: 'var(--muted)',
  },
  '.cm-activeLine': {
    backgroundColor: 'color-mix(in oklab, var(--surface) 62%, transparent)',
  },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--ink-2)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
    backgroundColor: 'color-mix(in oklab, var(--accent) 28%, transparent)',
  },
  '.cm-cursor': { borderLeftColor: 'var(--ink)' },
}

watch(
  () => props.modelValue,
  (value) => {
    if (!view) return
    const current = view.state.doc.toString()
    if (value === current) return
    applying = true
    view.dispatch({ changes: { from: 0, to: current.length, insert: value } })
    applying = false
  },
)

onMounted(async () => {
  try {
    const load = LANGUAGES[props.language]
    const [cm, stateMod, language] = await Promise.all([
      import('codemirror'),
      import('@codemirror/state'),
      load ? load() : Promise.resolve(null),
    ])
    if (destroyed || !host.value) return
    const { basicSetup, EditorView } = cm
    const { EditorState } = stateMod
    const extensions = [
      basicSetup,
      EditorView.lineWrapping,
      EditorState.readOnly.of(props.disabled),
      EditorView.editable.of(!props.disabled),
      EditorView.theme(THEME),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || applying) return
        emit('update:modelValue', update.state.doc.toString())
      }),
    ]
    if (language) extensions.push(language)
    view = new EditorView({
      parent: host.value,
      state: EditorState.create({ doc: props.modelValue, extensions }),
    })
    ready.value = true
  } catch (error) {
    failed.value =
      error?.message || 'The code editor could not load. The file is still readable as text.'
  }
})

onBeforeUnmount(() => {
  destroyed = true
  view?.destroy()
  view = null
})
</script>

<template>
  <div class="code-editor" :data-ready="ready ? '1' : '0'" :data-language="language">
    <div ref="host" class="code-editor-host"></div>
    <p v-if="failed" class="mnote code-editor-error" role="status">{{ failed }}</p>
  </div>
</template>
