import { reactive } from 'vue'

/**
 * The Ask rail's one piece of page state.
 *
 * It lives beside the rail rather than inside either page because **two pages
 * draw the same rail**: a `cli`/`rest` connector's page and an MCP server's page
 * are one address (`connectors/:id`) with two templates, and Ask belongs on
 * both — it is where a connector with nothing to read explains itself. The
 * trigger, the scrim, the width the page gives up and the rail all read this
 * object, so one press moves all four.
 *
 * The width is here, not in the rail, because the **page** pays for it: the
 * root declares `--ask-w`, its `padding-right` and the rail's own `width` both
 * read it, and a drag on the rail's edge has to move both. It belongs to the
 * window, like the app rail's fold, so it is remembered in `localStorage`.
 *
 * The speaker is here for the same reason. The rail used to answer with the
 * workspace's first entity, which is a default and not a choice: a workspace
 * with a researcher, a designer and a reviewer has three different readings of
 * "what does this connector read?". The choice is a window preference, scoped to
 * the workspace that actually has that entity — two workspaces may both have an
 * `Ada` and they are not the same person.
 *
 * Nothing else is here on purpose: the questions, the answers and the payload
 * they are composed from belong to the rail, and the rail unmounts them when it
 * closes. A question is not a document.
 */
export const ASK_WIDTH_MIN = 320
export const ASK_WIDTH_MAX = 720
export const ASK_WIDTH_DEFAULT = 342

const WIDTH_KEY = 'entity.ask.width'
const SPEAKER_KEY = 'entity.ask.speaker'

function clampWidth(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return ASK_WIDTH_DEFAULT
  return Math.min(ASK_WIDTH_MAX, Math.max(ASK_WIDTH_MIN, Math.round(n)))
}

function storedWidth() {
  try {
    const raw = localStorage.getItem(WIDTH_KEY)
    return raw === null ? ASK_WIDTH_DEFAULT : clampWidth(raw)
  } catch {
    /* private mode: the default is still a working rail */
    return ASK_WIDTH_DEFAULT
  }
}

function storedSpeaker() {
  try {
    const raw = JSON.parse(localStorage.getItem(SPEAKER_KEY) || 'null')
    if (raw && typeof raw.name === 'string') {
      return { name: raw.name, workspace: String(raw.workspace || '') }
    }
  } catch {
    /* private mode, or a value written by an older shape */
  }
  return { name: '', workspace: '' }
}

const preferred = storedSpeaker()

export const ask = reactive({
  open: false,
  width: storedWidth(),
  speaker: preferred.name,
  speakerWorkspace: preferred.workspace,
})

export const openAsk = () => {
  ask.open = true
}

export const closeAsk = () => {
  ask.open = false
}

export const toggleAsk = () => {
  ask.open = !ask.open
}

/** One writer for the width: a drag samples it many times a second, so it stays
    a property write until the pointer is released, which is when it is kept. */
export function setAskWidth(value, { remember = false } = {}) {
  ask.width = clampWidth(value)
  if (!remember) return
  try {
    localStorage.setItem(WIDTH_KEY, String(ask.width))
  } catch {
    /* session-only */
  }
}

export function setAskSpeaker(name, workspace = '') {
  ask.speaker = String(name || '')
  ask.speakerWorkspace = String(workspace || '')
  try {
    localStorage.setItem(
      SPEAKER_KEY,
      JSON.stringify({ name: ask.speaker, workspace: ask.speakerWorkspace }),
    )
  } catch {
    /* session-only */
  }
}
