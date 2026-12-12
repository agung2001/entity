/**
 * `@inspo:[search:]<brief>` · `@inspo:color:<hex>` — real pages, with what was
 * measured on them.
 *
 * **Read-only and credentialless.** The archive answers any caller, so there is no
 * account to scope and no token to hold; this file reads through the workspace pool
 * and returns rows. Every call is checked against the catalog entry's
 * `readOnlyTools` before it leaves, so a branch added here cannot reach the tools that
 * fetch a component or a screenshot.
 *
 * **The server answers JSON text, and not under our names.** The pool hands back the
 * parsed object; one `search_screens` result is exactly:
 *
 *     { slug: 'brex-com--pricing', title: 'Brex · Pricing', macro: 'feature-stack',
 *       mode: 'light', axes: 'light / grotesk-sans / warm / inter',
 *       palette: ['#fc5c04', …], fonts: ['inter'], … }
 *
 * — there is no `site`, no `url` and no palette object. `find_by_color` adds
 * `whyThisMatches: 'Δ 0.011 from #f8b956'`, and `recommend` answers a **pick** and a
 * shortlist, not pages: so a bare brief asks for the pick and then for the pages.
 *
 * A bare brief is the orchestrator and the two readers are the shortcuts: `search:`
 * skips the pick, and `color:` answers whichever pages sit nearest a hex in OKLAB. A
 * first word that is not a reader is part of the brief, so a typo searches rather than
 * refusing.
 *
 * Zero rows is `[]`, not a refusal. Only a missing brief throws.
 */
const ROW_CEILING = 6

/* The heads the pool answers for this server — the row id here and on the page. */
const SERVER = 'inspo'
const READ_TOOLS = [
  'search_screens',
  'recommend',
  'find_by_color',
  'find_reference_components',
  'get_reference_jsx',
  'get_collection',
]

const READERS = [
  { word: 'search', detail: 'pages only — no pick, one row per reference' },
  { word: 'color', detail: 'the pages whose palette sits nearest a hex' },
]

const text = (value, max = 200) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/* A list of values, however this release wrapped them: hexes join tight, the rest
   with a comma. */
const listOf = (value, sep = ', ', max = 80) => {
  const items = Array.isArray(value) ? value : value == null ? [] : [value]
  return items
    .map((item) => text(item && typeof item === 'object' ? item.hex || item.name || item.value : item, 40))
    .filter(Boolean)
    .join(sep)
    .slice(0, max)
}

/** `feature-stack` → `Feature Stack`: the archive's slugs are its public labels. */
const prettify = (slug) =>
  String(slug || '')
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')

/** The first sentence of a paragraph — a rationale is evidence, not a block. */
function firstSentence(value) {
  const said = text(value, 400)
  const cut = said.search(/[.!?](\s|$)/)
  return cut < 0 ? said : said.slice(0, cut + 1)
}

/** The tools this resolver is allowed to call — the catalog's list, or the fallback. */
function readOnlyTools() {
  try {
    const entry = require('../../connector-catalog.cjs').entryOf(SERVER)
    const declared = Array.isArray(entry?.readOnlyTools) ? entry.readOnlyTools : []
    return declared.length ? declared : READ_TOOLS
  } catch {
    return READ_TOOLS
  }
}

/** One call through the workspace pool, refusing anything that is not a read. */
async function callTool(ctx, tool, args) {
  if (!readOnlyTools().includes(tool)) {
    throw new Error(`@inspo: ${tool} is not a read this connector offers.`)
  }
  const result = await ctx.deps.mcpCall({
    workspace: ctx.record.id,
    server: SERVER,
    tool,
    arguments: args,
  })
  return result?.data ?? null
}

/** The pages an answer carries: `results` under the envelope this server sends. */
function rowsOf(data) {
  if (!data) return []
  if (Array.isArray(data)) return data.filter((row) => row && typeof row === 'object')
  for (const key of ['results', 'screens', 'pages', 'exemplars', 'examples', 'items', 'data']) {
    const value = data[key]
    if (Array.isArray(value)) return value.filter((row) => row && typeof row === 'object')
  }
  return typeof data === 'object' ? [data] : []
}

/**
 * One page. The label is the page's own title and the macrostructure it demonstrates,
 * because those are the two things a person compares between references; the detail is
 * what the archive measured, in the order it reports it.
 */
function screenRow(row, band = '') {
  /* `macro` is a slug here and an object in a pick: both are read, and neither
     invents a label the archive did not send. */
  const macro =
    row.macro && typeof row.macro === 'object'
      ? text(row.macro.label || prettify(row.macro.slug), 80)
      : row.macro
        ? prettify(row.macro)
        : ''
  const title = text(row.title || row.name || row.slug, 120)
  const label = [title, macro].filter(Boolean).join(' · ')
  const detail = [band, text(row.mode, 20), text(row.axes, 80), listOf(row.palette, ' ')]
    .filter(Boolean)
    .join(' · ')
  return {
    id: text(row.slug || title, 80),
    label: label || macro || title || 'a page',
    detail,
  }
}

/**
 * One answer: the brief's pick and the pages behind it, a plain search, or a colour's
 * nearest neighbours.
 */
async function resolve(ctx, segment, { limit = ROW_CEILING } = {}) {
  const reader = text(segment?.target, 20).toLowerCase()
  const said = text(segment?.query, 200)
  if (!said) {
    throw new Error(
      '@inspo: needs something to search for, e.g. @inspo:warm editorial commerce homepage or @inspo:color:#f8b956',
    )
  }

  if (reader === 'color') {
    const data = await callTool(ctx, 'find_by_color', { hex: said })
    return rowsOf(data)
      .slice(0, limit)
      .map((row) => screenRow(row, text(row.whyThisMatches, 60)))
  }

  if (reader === 'search') {
    const data = await callTool(ctx, 'search_screens', { query: said })
    return rowsOf(data)
      .slice(0, limit)
      .map((row) => screenRow(row))
  }

  /* `recommend` answers a macrostructure and why, and names the runners-up — no pages.
     The pages are the other half of the mention, so they are asked for by the same
     brief: one extra read, and the pick leads the list. */
  const answer = await callTool(ctx, 'recommend', { brief: said })
  const pages = await callTool(ctx, 'search_screens', { query: said })
  const pick = answer?.pick || {}
  const macro = pick.macrostructure || null
  const macroLabel = macro ? text(macro.label || prettify(macro.slug), 80) : ''
  const picked = macroLabel
    ? [
        {
          id: text(macro.slug || prettify(macroLabel), 80),
          label: `${macroLabel} · the pick`,
          detail: firstSentence(pick.rationale),
        },
      ]
    : []
  return [...picked, ...rowsOf(pages).map((row) => screenRow(row))].slice(0, limit)
}

/**
 * The composer's suggestions: the two reader words, filtered by what has been typed.
 * Never throws and never calls the server — the menu is asked on nearly every
 * keystroke, and a search per keystroke is a request per keystroke.
 */
async function preview(fields = [], { limit = 8 } = {}) {
  try {
    const said = String(fields?.[0] || '').trim().toLowerCase()
    return READERS.filter((reader) => !said || reader.word.startsWith(said))
      .slice(0, limit)
      .map((reader) => ({
        id: reader.word,
        label: `${reader.word}:`,
        detail: reader.detail,
        mention: `@inspo:${reader.word}:`,
      }))
  } catch {
    return []
  }
}

module.exports = { ROW_CEILING, READ_TOOLS, readOnlyTools, resolve, preview }
