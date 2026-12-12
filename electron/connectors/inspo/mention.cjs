/**
 * `@inspo:[search:]<brief>` · `@inspo:color:<hex>` — real pages, with what was
 * measured on them.
 *
 * **Read-only and credentialless.** The archive answers any caller, so there is no
 * account to scope and no token to hold; this file reads through the workspace pool
 * and returns rows. Every call is checked against the catalog entry's
 * `readOnlyTools` before it leaves, so a branch added here cannot reach the tools
 * that fetch a component or a screenshot.
 *
 * A bare brief is the orchestrator and the two readers are the shortcuts:
 * `recommend` answers the macrostructure *and* the exemplars behind it, `search:`
 * skips the pick, and `color:` answers whichever pages sit nearest a hex in OKLAB.
 * A first word that is not a reader is part of the brief, so a typo searches rather
 * than refusing.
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

/* A list of names, however this release wrapped them: hexes join tight, the rest
   with a comma. */
const listOf = (value, sep = ', ', max = 80) => {
  const items = Array.isArray(value) ? value : value == null ? [] : [value]
  return items
    .map((item) => text(item && typeof item === 'object' ? item.hex || item.name || item.value : item, 40))
    .filter(Boolean)
    .join(sep)
    .slice(0, max)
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

/**
 * The pages a server answer becomes, whatever envelope it wrapped them in.
 *
 * The live server was not probed from this machine, so this reads the shapes the
 * archive publishes (`results`, `screens`, `pages`, `exemplars`) and treats one bare
 * object as one row.
 */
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
 * One page. The label is the site and the macrostructure it demonstrates, because
 * those are the two things a person compares between references; the detail is the
 * measurements the archive took, in the order it reports them.
 */
function screenRow(row, band = '') {
  const site = text(row.site || row.name || row.domain || row.title, 80)
  const macro = text(row.macrostructure || row.structure || row.archetype, 80)
  const mode = text(row.mode || row.colorMode, 20)
  const axes = listOf(row.axes, ', ')
  const palette = listOf(row.palette, ' ')
  const label = [site, macro].filter(Boolean).join(' · ')
  const detail = [band, mode, axes, palette].filter(Boolean).join(' · ')
  return {
    id: text(row.slug || row.id || site, 80) || macro || label,
    label: label || macro || site || 'a page',
    detail,
    url: text(row.sourceUrl || row.url || row.source || row.link, 400),
  }
}

/**
 * One answer: the brief's pick and its exemplars, a plain search, or a colour's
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
      .map((row) => screenRow(row, text(row.band || row.distance || row.delta, 40)))
  }

  if (reader === 'search') {
    const data = await callTool(ctx, 'search_screens', { query: said })
    return rowsOf(data)
      .slice(0, limit)
      .map((row) => screenRow(row))
  }

  const data = await callTool(ctx, 'recommend', { brief: said })
  /* The pick is a row in its own right: it is what the brief resolves to, and the
     exemplars underneath are the evidence for it. A pick that is only a name still
     names itself, because the macrostructure is the answer. */
  const pick = data?.pick || data?.recommended || data?.macrostructure || null
  const rows = rowsOf(data)
  const picked = pick
    ? screenRow(typeof pick === 'string' ? { macrostructure: pick } : pick)
    : null
  return [...(picked ? [picked] : []), ...rows.map((row) => screenRow(row))].slice(0, limit)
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
