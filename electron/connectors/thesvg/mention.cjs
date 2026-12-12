/**
 * `@thesvg:[ui[:<look>:]|url:]<query>` — a mark, as an SVG file the turn can read.
 *
 * **Read-only and credentialless.** The library answers any caller, so there is no
 * account to scope and no token to hold; this file reads through the workspace pool
 * and returns rows. Every call is checked against the catalog entry's
 * `readOnlyTools` before it leaves, so a branch added here cannot reach a tool the
 * page does not also declare.
 *
 * **The server answers in markdown, not JSON.** `search_icons` and `get_icon` send no
 * `structuredContent`, so the pool hands back the text as a string. A real
 * `search_icons({ query: 'git', kind: 'brand' })` answer is:
 *
 *     Found 2 icons for "git":
 *
 *     - **Git** (slug: `git`) | variants: default, mono | categories: DevTool, Software
 *     - **Githubcodespaces** (slug: `githubcodespaces`) | variants: default, mono | …
 *
 * and `get_icon` is a `# Name` heading followed by `**CDN URL**: https://….svg`. Both
 * are read below. The JSON path stays for a release that ships one.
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
    .map((item) => text(item && typeof item === 'object' ? item.name || item.hex || item.look : item, 60))
    .filter(Boolean)
    .join(sep)
    .slice(0, max)
}

/* `- **Git** (slug: `git`) | variants: default, mono | categories: DevTool, Software` */
const BULLET = /^\s*-\s+\*\*(.+?)\*\*\s*\(\s*slug:\s*`?([^`)\s]+)`?\s*\)\s*\|\s*(.+)$/

/* The first file address in a markdown answer. `xmlns="…/2000/svg"` is not one: the
   dot before `svg` is what makes it a file. */
const SVG_URL = /https?:\/\/[^\s)<>"'`]+\.svg/i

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

/** The rows a JSON answer becomes, whatever envelope it wrapped them in. */
function jsonRows(data) {
  if (!data) return []
  if (Array.isArray(data)) return data.filter((row) => row && typeof row === 'object')
  for (const key of ['results', 'icons', 'matches', 'items', 'data']) {
    const value = data[key]
    if (Array.isArray(value)) return value.filter((row) => row && typeof row === 'object')
  }
  return typeof data === 'object' ? [data] : []
}

/**
 * One search answer as `{ name, slug, fields }`, from markdown or from JSON.
 *
 * `fields` holds the tail of the bullet — `variants` for the brand set,
 * `category`/`tags` for the interface set — because that is the whole difference
 * between the two readers' rows.
 */
function iconsOf(data) {
  if (typeof data === 'string') {
    return data
      .split('\n')
      .map((line) => BULLET.exec(line))
      .filter(Boolean)
      .map((match) => {
        const fields = {}
        for (const part of match[3].split('|')) {
          const at = part.indexOf(':')
          if (at < 0) continue
          fields[part.slice(0, at).trim().toLowerCase()] = text(part.slice(at + 1), 120)
        }
        return { name: text(match[1], 80), slug: text(match[2], 80), fields }
      })
  }
  return jsonRows(data).map((row) => ({
    name: text(row.name || row.title || row.slug, 80),
    slug: text(row.slug || row.id, 80),
    fields: {
      variants: listOf(row.variants || row.variant),
      categories: listOf(row.categories || row.category),
      category: listOf(row.category),
      tags: listOf(row.tags),
    },
  }))
}

/** One `**Name**: value` line out of a markdown answer. */
function fieldOf(data, name) {
  const said = typeof data === 'string' ? data : ''
  const found = new RegExp(`^\\*\\*${name}\\*\\*:\\s*(.+)$`, 'im').exec(said)
  return found ? text(found[1], 200) : ''
}

/** The `# GitHub` heading of a `get_icon` answer, or ''. */
function headingOf(data) {
  if (typeof data !== 'string') return ''
  const found = /^#\s+(.+)$/m.exec(data)
  return found ? text(found[1], 80) : ''
}

/** The jsDelivr address, from markdown text or from a JSON envelope. */
function urlOf(data) {
  if (!data) return ''
  if (typeof data === 'string') return SVG_URL.exec(data)?.[0] || ''
  const direct = data.url || data.href || data.jsdelivr || data.svg
  if (typeof direct === 'string' && direct) return text(direct, 400)
  for (const key of ['results', 'data', 'icon', 'files']) {
    const nested = urlOf(data[key])
    if (nested) return nested
  }
  return ''
}

/** `duotone:search` → `{ look: 'duotone', query: 'search' }`, and anything else untouched. */
function splitLook(query) {
  const cut = query.indexOf(':')
  if (cut < 0) return { look: '', query }
  const head = query.slice(0, cut).trim().toLowerCase()
  if (!LOOKS.has(head)) return { look: '', query }
  return { look: head, query: query.slice(cut + 1).trim() }
}

function iconRow(icon, { kind, look }) {
  const name = icon.name || icon.slug
  const variants = icon.fields.variants
  /* A `ui:` row names the look rather than a category: the look is what the person
     asked for, and the set it came from is already on the token. */
  const detail =
    kind === 'ui'
      ? `ui${look ? ` · ${look}` : ''}`
      : `brand${icon.fields.categories ? ` · ${icon.fields.categories}` : ''}`
  return {
    id: icon.slug,
    label: variants ? `${name} · ${variants}` : name,
    detail,
  }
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
    const icon = await callTool(ctx, 'get_icon', { slug: said })
    const meta = await callTool(ctx, 'get_icon_url', { slug: said })
    const url = urlOf(meta) || urlOf(icon)
    const name = headingOf(icon) || text(jsonRows(icon)[0]?.name, 80) || said
    if (!url && !name) return []
    const categories = fieldOf(icon, 'Categories')
    return [{ id: said, label: name, detail: `brand${categories ? ` · ${categories}` : ''}`, url }]
  }

  const kind = reader === 'ui' ? 'ui' : 'brand'
  const { look, query } = kind === 'ui' ? splitLook(said) : { look: '', query: said }
  const data = await callTool(ctx, 'search_icons', {
    query,
    kind,
    ...(look ? { look } : {}),
    limit,
  })
  return iconsOf(data)
    .slice(0, limit)
    .map((icon) => iconRow(icon, { kind, look }))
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
