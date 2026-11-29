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
 * Nothing else is here on purpose: the questions, the answers and the payload
 * they are composed from belong to the rail, and the rail unmounts them when it
 * closes. A question is not a document.
 */
export const ask = reactive({ open: false })

export const openAsk = () => {
  ask.open = true
}

export const closeAsk = () => {
  ask.open = false
}

export const toggleAsk = () => {
  ask.open = !ask.open
}
