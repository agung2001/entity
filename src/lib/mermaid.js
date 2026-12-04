/**
 * Mermaid diagrams, drawn on demand.
 *
 * A diagram in a document is rare; the library that draws one is not small —
 * mermaid brings its own layout engines — so `import('mermaid')` happens the
 * first time a fence asks for it, in its own chunk. Same bargain `prose.js`
 * makes with the Markdown parser.
 *
 * The render is cached per source and theme because the same fence is drawn
 * again on every remount: switching Editor → Source → Editor, reopening the
 * artifact, a second document that quotes the same diagram. Drawing is the slow
 * half; the string it produces is the whole of the result.
 */

/** Fence languages that mean Mermaid. `mmd` is the one other spelling in use. */
const LANGUAGES = new Set(['mermaid', 'mmd'])

/**
 * The line a diagram opens with — what makes it a diagram.
 *
 * This is only consulted for a fence that names **no** language, which is the
 * one case where the tag cannot answer: a model writes ```mermaid almost always,
 * but not always, and a fenced block of Mermaid shown as code is the whole
 * complaint. `graph` and `flowchart` must carry a direction, so a plain code
 * fence that opens with the word "graph" stays code.
 */
const HEADS = [
  /* The direction ends the declaration: `graph LR = load()` is a variable named
     `graph`, and keeping the word alone out of this list is the whole point. */
  /^(?:graph|flowchart)(?:-(?:elk|dagre))?\s+(?:TB|TD|BT|RL|LR)\s*(?:;|$)/,
  /^(?:sequenceDiagram|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|quadrantChart|requirementDiagram|gitGraph|mindmap|timeline|sankey-beta|xyChart|xychart-beta|block-beta|packet-beta|architecture-beta|radar-beta|treemap-beta|kanban|C4\w+)\b/,
]

/** The first line that says something — a leading `%%` is a Mermaid comment. */
function firstLine(code) {
  for (const line of String(code || '').split('\n')) {
    const head = line.trim()
    if (!head || head.startsWith('%%')) continue
    return head
  }
  return ''
}

/**
 * Is this fence a diagram? A named language is the answer when there is one —
 * `js` is never a diagram however it opens — and the opening line is the answer
 * when there is not.
 */
export function isMermaid(language, code) {
  const tag = String(language || '').trim().toLowerCase()
  if (tag) return LANGUAGES.has(tag)
  const head = firstLine(code)
  return head !== '' && HEADS.some((re) => re.test(head))
}

let api = null
let loading = null
let themed = ''
let drawn = 0
const cache = new Map()
const MAX_CACHED = 80

function load() {
  if (api) return Promise.resolve(api)
  if (!loading) {
    loading = import('mermaid')
      .then((mod) => {
        api = mod.default || mod
        return api
      })
      .catch((error) => {
        /* A failed chunk is not a permanent verdict: the next diagram retries. */
        loading = null
        throw error
      })
  }
  return loading
}

/**
 * The app's own palette, handed to mermaid's `base` theme.
 *
 * Mermaid ships five fixed themes and none of them is this app's paper: the
 * default is purple, and `dark` draws its edge labels dark-on-dark. The `base`
 * theme takes variables instead, so a diagram is drawn in the same ink, borders
 * and surfaces as the document around it — read from the tokens, per theme, and
 * never a second palette maintained by hand.
 */
function palette(dark) {
  const style = getComputedStyle(document.documentElement)
  const token = (name, fallback) => style.getPropertyValue(name).trim() || fallback
  const paper = token('--bg', '#ffffff')
  return {
    darkMode: dark,
    background: paper,
    primaryColor: token('--surface-2', '#f3f1ec'),
    primaryTextColor: token('--ink', '#0a0a0a'),
    primaryBorderColor: token('--border-strong', '#d3d1c9'),
    secondaryColor: token('--surface', '#f9f8f5'),
    secondaryTextColor: token('--ink-2', '#3d3f42'),
    secondaryBorderColor: token('--border', '#e3e2dd'),
    tertiaryColor: paper,
    tertiaryTextColor: token('--ink-2', '#3d3f42'),
    tertiaryBorderColor: token('--border', '#e3e2dd'),
    lineColor: token('--muted', '#6b6e73'),
    textColor: token('--ink-2', '#3d3f42'),
    edgeLabelBackground: paper,
    clusterBkg: token('--surface', '#f9f8f5'),
    clusterBorder: token('--border', '#e3e2dd'),
    noteBkgColor: token('--accent-soft', '#ffeed1'),
    noteTextColor: token('--ink', '#0a0a0a'),
    noteBorderColor: token('--accent', '#f8b956'),
    fontFamily: token('--font', 'sans-serif'),
    fontSize: token('--fs-body', '14px'),
  }
}

/** The theme is mermaid's own config, so it is applied when it changes, not per
    render. */
function configure(mermaid, dark) {
  const key = dark ? 'dark' : 'light'
  if (themed === key) return
  mermaid.initialize({
    startOnLoad: false,
    /* A document is not a script host, and this one was written by a turn: no
       click handlers, no HTML in a label. Mermaid purifies what it serializes at
       this level too. */
    securityLevel: 'strict',
    theme: 'base',
    themeVariables: palette(dark),
  })
  themed = key
}

/**
 * The SVG for one fence, cached by source and theme.
 *
 * Mermaid measures the diagram while it builds it, so it needs an element that
 * is in the document — but not one anyone can see. A holder of our own, parked
 * off to the side, keeps a half-built diagram out of `body` (where mermaid puts
 * it by default) and leaves the page with nothing to clean up when the parse
 * throws, which is the path mermaid does not tidy after itself.
 */
export async function renderDiagram(code, theme = 'light') {
  const source = String(code || '').trim()
  if (!source) return ''
  const dark = theme === 'dark'
  const key = `${dark ? 'd' : 'l'}${source}`
  const hit = cache.get(key)
  if (hit) return hit

  const mermaid = await load()
  configure(mermaid, dark)

  const holder = document.createElement('div')
  holder.setAttribute('aria-hidden', 'true')
  holder.style.cssText = 'position:absolute;left:-100000px;top:0;visibility:hidden;'
  document.body.appendChild(holder)
  try {
    const { svg } = await mermaid.render(`md-diagram-${++drawn}`, source, holder)
    if (svg) {
      if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value)
      cache.set(key, svg)
    }
    return svg || ''
  } finally {
    holder.remove()
  }
}
