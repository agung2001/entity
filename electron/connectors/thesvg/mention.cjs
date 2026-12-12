/**
 * `@thesvg:[ui[:<look>:]|url:]<query>` — a mark, as an SVG file the turn can read.
 *
 * **Read-only and credentialless.** The library answers any caller, so there is no
 * account to scope and no token to hold; this file reads through the workspace pool
 * and returns rows. Every call is checked against the catalog entry's
 * `readOnlyTools` before it leaves, so a branch added here cannot reach a tool the
 * page does not also declare.
 *
 * The grammar is Open Design's with Pexels' tolerance: no reader word is a brand
 * search, `ui:` asks the interface set instead, and a first word that is not a reader
 * is part of the query — a typo searches rather than refusing. `url:` takes one slug
 * and answers the file on jsDelivr, because an agent handed a page link guesses at the
 * markup while one handed the `.svg` reads it.
 *
 * Zero rows is `[]`, not a refusal: the library answered and has nothing. Only a
 * missing query throws, because that request was never worth spending.
 */
const ROW_CEILING = 5

/* The heads the pool answers for this server — the row id here and on the page. */
const SERVER = 'thesvg'
const READ_TOOLS = ['search_icons', 'get_icon', 'get_icon_url', 'list_variants', 'list_categories']

/* The six looks a `ui:` query may narrow by. A word outside this set is query text,
   which is what keeps `@thesvg:ui:neon:search` a search for "neon:search". */
const LOOKS = new Set(['outline', 'glass', 'duotone', 'offset', 'fill', 'depth'])

const READERS = [
  { word: 'ui', detail: 'the interface set — a look word in front of the query narrows it' },
  { word: 'url', detail: 'one slug, answered as the .svg file on jsDelivr' },
]

const text = (value, max = 200) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/* A list of names, whatever the server called it in this release. */
const listOf = (value, sep = ', ', max = 120) => {
  const items = Array.isArray(value) ? value : value == null ? [] : [value]
  return items
    .map((item) => text(item && typeof item === 'object' ? item.name || item.hex || item.look : item, 40))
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
    throw new Error(`@thesvg: ${tool} is not a read this connector offers.`)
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
 * The rows a server answer becomes, whatever envelope it wrapped them in.
 *
 * The live server was not probed from this machine, so this reads the shapes it
 * publishes (`results`, `icons`, `matches`) and treats one bare object as one row.
 */
function rowsOf(data) {
  if (!data) return []
  if (Array.isArray(data)) return data.filter((row) => row && typeof row === 'object')
  for (const key of ['results', 'icons', 'matches', 'items', 'data']) {
    const value = data[key]
    if (Array.isArray(value)) return value.filter((row) => row && typeof row === 'object')
  }
  return typeof data === 'object' ? [data] : []
}

const slugOf = (row, fallback = '') =>
  text(row.slug || row.id || row.key || fallback || row.name, 80)
const nameOf = (row, fallback = '') => text(row.name || row.title || row.label || fallback, 80)

function iconRow(row, kind) {
  const slug = slugOf(row)
  const name = nameOf(row, slug)
  const variants = listOf(row.variants || row.variantParams || row.variant)
  /* A `ui:` row names the look rather than a category: the look is what the
     person asked for, and the set it came from is already on the token. */
  const from = kind === 'ui' ? `ui${row.look ? ` · ${row.look}` : ''}` : 'brand'
  const categories = kind === 'ui' ? '' : listOf(row.categories || row.category)
  return {
    id: slug,
    label: variants ? `${name} · ${variants}` : name,
    detail: categories ? `${from} · ${categories}` : from,
  }
}

/** `duotone:search` → `{ look: 'duotone', query: 'search' }`, and anything else untouched. */
function splitLook(query) {
  const cut = query.indexOf(':')
  if (cut < 0) return { look: '', query }
  const head = query.slice(0, cut).trim().toLowerCase()
  if (!LOOKS.has(head)) return { look: '', query }
  return { look: head, query: query.slice(cut + 1).trim() }
}

/** The jsDelivr address, however the answer wrapped it. */
function urlOf(data) {
  if (!data) return ''
  if (typeof data === 'string') return text(data, 400)
  const direct = data.url || data.href || data.jsdelivr || data.svg
  if (typeof direct === 'string' && direct) return text(direct, 400)
  for (const key of ['results', 'data', 'icon', 'files']) {
    const nested = urlOf(data[key])
    if (nested) return nested
  }
  return ''
}

/**
 * One answer: a brand search, an interface search, or one slug's file.
 *
 * The query is required — a bare `@thesvg:` would search for nothing and spend a
 * call to be told so.
 */
async function resolve(ctx, segment, { limit = ROW_CEILING } = {}) {
  const reader = text(segment?.target, 20).toLowerCase()
  const said = text(segment?.query, 200)
  if (!said) {
    throw new Error('@thesvg: needs something to search for, e.g. @thesvg:git or @thesvg:url:github')
  }

  if (reader === 'url') {
    /* Two calls, because the file's address and the mark's own name come from
       different tools. Either one may be the only thing the server answers. */
    const icon = rowsOf(await callTool(ctx, 'get_icon', { slug: said }))[0] || null
    const url = urlOf(await callTool(ctx, 'get_icon_url', { slug: said }))
    if (!icon && !url) return []
    const row = iconRow({ ...(icon || {}), slug: said }, 'brand')
    return [{ ...row, label: nameOf(icon || {}, said), url }].slice(0, limit)
  }

  if (reader === 'ui') {
    const { look, query } = splitLook(said)
    const data = await callTool(ctx, 'search_icons', {
      query,
      kind: 'ui',
      ...(look ? { look } : {}),
      limit,
    })
    return rowsOf(data)
      .slice(0, limit)
      .map((row) => iconRow({ ...row, look }, 'ui'))
  }

  const data = await callTool(ctx, 'search_icons', { query: said, kind: 'brand', limit })
  return rowsOf(data)
    .slice(0, limit)
    .map((row) => iconRow(row, 'brand'))
}

/**
 * The composer's suggestions: the two reader words, filtered by what has been typed.
 * Never throws and never calls the server — the menu is asked on nearly every
 * keystroke, and a search per keystroke is a download per keystroke.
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
        mention: `@thesvg:${reader.word}:`,
      }))
  } catch {
    return []
  }
}

module.exports = { ROW_CEILING, READ_TOOLS, readOnlyTools, resolve, preview }
