#!/usr/bin/env node
/**
 * Build the marketing site: the client bundle, then one prerendered document per
 * post, the paginated blog index, the feed and the sitemap. `npm run
 * website:build` runs this.
 *
 *   $POSTS_DIR/<slug>.md  →  $SITE_OUT/blog/<slug>.html
 *                         →  $SITE_OUT/blog/index.html (+ /blog/page/<n>/)
 *                         →  $SITE_OUT/rss.xml, $SITE_OUT/sitemap.xml
 *                         →  $SITE_OUT/robots.txt
 *
 * Both paths are environment variables, because content does not live in this
 * repository: `POSTS_DIR` defaults to `website/posts` for local work and points
 * at a host directory in a deploy. `/` is the client build's own page and is left
 * alone — apart from the head block only this script can write, because only it
 * knows `WEBSITE_URL`. Every generated page is the same `SiteLayout` the home page
 * mounts, so a visitor gets a real document with its own head and no client render
 * of content.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { marked } from 'marked'
import {
  analyticsHead,
  DESCRIPTION,
  downloadJsonLd,
  homeJsonLd,
  jsonLd,
  listJsonLd,
  normalizeSite,
  postJsonLd,
  robotsTxt,
  socialHead,
} from './site-head.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SITE = path.join(ROOT, 'website')

/* Content can live outside the checkout (it usually does); so can the output.
   Both are resolved against the repo root so a relative value works anywhere. */
const POSTS = path.resolve(ROOT, process.env.POSTS_DIR || path.join('website', 'posts'))
const DIST = path.resolve(ROOT, process.env.SITE_OUT || path.join('website', 'dist'))
const OUTSIDE_ROOT = DIST !== path.join(SITE, 'dist')

/* One page of the index. The build is cheap (measured ~0.07 ms per post), but a
   single page listing thousands of rows is a megabyte of HTML and a slow paint. */
const PAGE_SIZE = 20

/* The feed is a "what's new" list; the sitemap is the complete one. */
const RSS_LIMIT = 50

/* A hub with one post is a copy of /blog/, not a destination: it is still written
   (post chips and breadcrumbs link to it) but kept out of the sitemap and marked
   `noindex, follow` until a second post makes it useful. */
const MIN_HUB_POSTS = 2

/* A deploy sets WEBSITE_URL; the default is a reserved example domain, because a
   feed that points at a site nobody owns is worse than one that points at nothing.
   The compose site-build requires the real value, so this fallback only serves a
   local build. */
const SITE_URL = normalizeSite(process.env.WEBSITE_URL)
if (!String(process.env.WEBSITE_URL || '').trim()) {
  console.warn(`[website] WEBSITE_URL is unset — absolute URLs will point at ${SITE_URL}`)
}

/* Analytics is opt-in at build time: the real GA4 / Google Tag / GTM id lives in the
   host's untracked .env / deploy environment, never in this public repository. Unset
   or invalid leaves the head byte-for-byte as it was. */
const GA_ID = process.env.WEBSITE_GA_ID || ''
const analytics = analyticsHead(GA_ID)
if (GA_ID.trim() && !analytics) {
  console.warn('[website] WEBSITE_GA_ID is not a valid G-…, GT-… or GTM-… id; building without analytics')
}
const analyticsTag = analytics ? `${analytics}\n` : ''

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/* ── posts ───────────────────────────────────────────────────────────── */

/* ponytail: frontmatter is a `key: value` block, not YAML — swap in a parser
   when a post needs lists, quoted values or a second shape of date. */
function readPost(slug, source, origin) {
  const block = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source)
  if (!block) throw new Error(`${origin}: no frontmatter block`)

  const meta = {}
  for (const line of block[1].split('\n')) {
    const at = line.indexOf(':')
    if (at > 0) meta[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  }
  for (const key of ['title', 'description', 'date']) {
    if (!meta[key]) throw new Error(`${origin}: frontmatter needs "${key}"`)
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date)) {
    throw new Error(`${origin}: date must be YYYY-MM-DD`)
  }
  if (meta.updated && !/^\d{4}-\d{2}-\d{2}$/.test(meta.updated)) {
    throw new Error(`${origin}: updated must be YYYY-MM-DD`)
  }

  /* The page renders the title itself, so drop the one the Markdown repeats. */
  const html = marked
    .parse(source.slice(block[0].length), { async: false })
    .replace(/^\s*<h1[^>]*>[\s\S]*?<\/h1>\s*/, '')

  /* `category` is one label; `tags` is a comma list on one line — the parser has no
     list shape yet (see the ponytail above). Both are optional: a post without
     them is still a post, it is just not filed anywhere. */
  const category = meta.category ? makeTerm(meta.category) : null
  const tags = []
  for (const part of (meta.tags || '').split(',')) {
    const label = part.trim()
    const tag = label ? makeTerm(label) : null
    if (tag && !tags.some((existing) => existing.slug === tag.slug)) tags.push(tag)
  }

  return { slug, ...meta, category, tags, label: formatDate(meta.date), html }
}

/* A term's URL segment. Accents fold, punctuation becomes a dash, and an empty
   result falls back to the label so two odd labels cannot both become "". */
function termSlug(label) {
  const folded = label
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return folded || label.toLowerCase().replace(/\s+/g, '-')
}

const makeTerm = (label) => ({ label, slug: termSlug(label) })

/* Categories and tags are derived from the posts: no config, no index file, and a
   label exists only while some post carries it. Two labels that slug the same way
   merge, which is the honest reading of "MCP servers" and "mcp-servers". */
function buildTaxonomy(posts) {
  const collect = (entries) => {
    const map = new Map()
    for (const { term, post } of entries) {
      const entry = map.get(term.slug) || { ...term, posts: [] }
      entry.posts.push(post)
      map.set(term.slug, entry)
    }
    return [...map.values()].map((entry) => ({ ...entry, count: entry.posts.length }))
  }

  return {
    categories: collect(
      posts.filter((post) => post.category).map((post) => ({ term: post.category, post })),
    ),
    tags: collect(posts.flatMap((post) => post.tags.map((term) => ({ term, post })))),
  }
}

function formatDate(iso) {
  const [year, month, day] = iso.split('-').map(Number)
  return `${day} ${MONTHS[month - 1]} ${year}`
}

/* RFC 822, from the post's own date — never from the clock, so two builds of the
   same tree write the same bytes. */
const rfc822 = (iso) => new Date(`${iso}T00:00:00Z`).toUTCString()

function readPosts() {
  let files
  try {
    files = readdirSync(POSTS)
  } catch {
    /* No content is a real state for a fresh local checkout, but a directory that
       was explicitly configured and is not there is a broken deploy: rendering it
       would publish an empty blog over a live one. */
    if (process.env.POSTS_DIR) throw new Error(`[website] POSTS_DIR does not exist: ${POSTS}`)
    console.warn(`[website] no posts directory at ${POSTS} — building an empty blog`)
    return []
  }

  return files
    .filter((file) => file.endsWith('.md'))
    .map((file) =>
      readPost(file.slice(0, -3), readFileSync(path.join(POSTS, file), 'utf8'), path.join(POSTS, file)),
    )
    /* The slug breaks ties: two posts on one date must not swap places between
       machines, or the build stops being reproducible. */
    .sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug))
}

/* ── documents ───────────────────────────────────────────────────────── */

const esc = (value) =>
  String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])

function document({
  title,
  description,
  url,
  body,
  css,
  script,
  preload = '',
  ogType = 'website',
  published,
  modified,
  section,
  articleTags = [],
  structuredData = [],
  noindex = false,
  noindexFollow = false,
  feed = true,
}) {
  /* The head keeps one blank line where a block may be absent, so every build of
     the same input writes the same bytes. */
  const publishedAt = published
    ? `<meta property="article:published_time" content="${esc(published)}">\n`
    : ''
  const modifiedAt = modified && modified !== published
    ? `<meta property="article:modified_time" content="${esc(modified)}">\n`
    : ''
  const taxonomy = [
    section ? `<meta property="article:section" content="${esc(section)}">` : '',
    ...articleTags.map((tag) => `<meta property="article:tag" content="${esc(tag)}">`),
  ]
    .filter(Boolean)
    .join('\n')
  /* A 404 is not a page to index, link or share: no canonical and no card. A thin
     hub is still a real page with a canonical, it just asks not to be indexed. */
  const robots = noindex
    ? '<meta name="robots" content="noindex">\n'
    : noindexFollow
      ? '<meta name="robots" content="noindex, follow">\n'
      : ''
  const card = noindex
    ? ''
    : `${socialHead({ site: SITE_URL, url, title, description, ogType })}\n`
  const feedLink = feed
    ? '<link rel="alternate" type="application/rss+xml" title="entity — blog" href="/rss.xml">\n'
    : ''
  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#f8b956">
<link rel="icon" href="/assets/mark.svg" type="image/svg+xml">
${feedLink}${preload}${robots}${card}${publishedAt}${modifiedAt}${taxonomy ? `${taxonomy}\n` : ''}${structuredData.map((data) => `${jsonLd(data)}\n`).join('')}${analyticsTag}${css}
</head>
<body>
<div id="app">${body}</div>
${script}
</body>
</html>
`
}

function rss(posts) {
  const items = posts
    .map((post) => {
      const terms = [post.category?.label, ...post.tags.map((tag) => tag.label)].filter(Boolean)
      const categories = terms.map((label) => `      <category>${esc(label)}</category>\n`).join('')
      return `    <item>
      <title>${esc(post.title)}</title>
      <link>${SITE_URL}/blog/${post.slug}.html</link>
      <guid>${SITE_URL}/blog/${post.slug}.html</guid>
      <pubDate>${rfc822(post.date)}</pubDate>
      <description>${esc(post.description)}</description>
${categories}    </item>`
    })
    .join('\n')

  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>entity — blog</title>
    <link>${SITE_URL}/blog/</link>
    <description>Notes from building a local workspace for AI agents.</description>
    <language>en</language>
    <atom:link href="${SITE_URL}/rss.xml" rel="self" type="application/rss+xml"/>
${posts.length ? `    <lastBuildDate>${rfc822(posts[0].date)}</lastBuildDate>\n` : ''}${items}
  </channel>
</rss>
`
}

function sitemap(entries) {
  const lines = entries.map((entry) => {
    const lastmod = entry.lastmod ? `<lastmod>${esc(entry.lastmod)}</lastmod>` : ''
    return `  <url><loc>${esc(SITE_URL + entry.pathname)}</loc>${lastmod}</url>`
  })

  return `<?xml version="1.0" encoding="utf-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${lines.join('\n')}
</urlset>
`
}

/* ── build ───────────────────────────────────────────────────────────── */

const runVite = (...args) =>
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', ...args], {
    cwd: ROOT,
    stdio: 'inherit',
  })

const posts = readPosts()
const taxonomy = buildTaxonomy(posts)

/* `--outDir` only when it is not the config's own: outside the project root Vite
   also has to be told to empty it. */
const outArgs = OUTSIDE_ROOT ? ['--outDir', DIST, '--emptyOutDir'] : []

runVite('website/vite.config.js', ...outArgs)
runVite('website/vite.config.ssr.js')

const { renderHome, renderPostList, renderNotFound, renderPost, renderDownload } = await import(
  pathToFileURL(path.join(SITE, '.ssr', 'ssr.js')).href
)

/* The task-1 client build names the files. The home entry carries the one
   stylesheet both page kinds draw from; the `blog` entry is the behaviour script
   for the prerendered pages. */
const manifest = JSON.parse(readFileSync(path.join(DIST, '.vite', 'manifest.json'), 'utf8'))
const home = manifest['index.html']
const behaviour = Object.values(manifest).find((entry) => String(entry.src).endsWith('src/blog.js'))
if (!home || !behaviour) {
  throw new Error('[website] the client build did not emit the home page and `src/blog.js`')
}

const css = (home.css || [])
  .map((file) => `<link rel="stylesheet" crossorigin href="/${file}">`)
  .join('\n')
const script = `<script type="module" crossorigin src="/${behaviour.file}"></script>`

/* The typeface is the app's Geist, discovered through `site.css` only after that
   sheet parses — on a slow link that is a round trip spent staring at the system
   stack. Vite fingerprints it, so the name comes from the directory it just wrote,
   and the plate is preloaded on every page that draws with it. */
const fontFile = readdirSync(path.join(DIST, 'assets')).find((file) => /^geist.*\.woff2$/.test(file))
const preload = fontFile
  ? `<link rel="preload" href="/assets/${fontFile}" as="font" type="font/woff2" crossorigin>\n`
  : ''

/* `/` is a client entry, so its hashed tags and the stylesheet are the ones Vite
   wrote — the empty `#app` is replaced with the markup the same layout renders here,
   and the head block only this script can write is appended: the canonical URL, the
   social card and the structured data, all of which need `WEBSITE_URL`. The title and
   the description are read back out of the shell, so `index.html` stays the one place
   they are written. `main.js` then hydrates the markup, so the copy, the headings and
   the shots are in the HTML a `curl` gets, not painted after a bundle runs. */
const indexFile = path.join(DIST, 'index.html')
const emptyApp = '<div id="app"></div>'
const indexShell = readFileSync(indexFile, 'utf8')
if (!indexShell.includes(emptyApp)) {
  throw new Error(`[website] ${indexFile} no longer has an empty #app to prerender into`)
}
const meta = (tag) => (new RegExp(tag).exec(indexShell) || [])[1] || ''
const homeTitle = meta('<title>([^<]+)</title>')
const homeDescription = meta('<meta name="description" content="([^"]+)">')
if (!homeTitle || !homeDescription) {
  throw new Error('[website] index.html needs a <title> and a meta description')
}
const homeHead = [
  '<link rel="alternate" type="application/rss+xml" title="entity — blog" href="/rss.xml">',
  preload.trimEnd(),
  analytics,
  socialHead({ site: SITE_URL, url: `${SITE_URL}/`, title: homeTitle, description: homeDescription }),
  jsonLd(homeJsonLd({ site: SITE_URL })),
]
  .filter(Boolean)
  .join('\n')
const homeMarkup = await renderHome()
writeFileSync(
  indexFile,
  indexShell
    .replace('</head>', `${homeHead}\n</head>`)
    .replace(emptyApp, () => `<div id="app">${homeMarkup}</div>`),
)

/* Every page the build writes, in the order a sitemap should list them. */
const entries = [{ pathname: '/' }]

/* The dedicated download page: the same shared download section, as a page of
   its own, so the top-bar Download button never has to scroll a blog post. */
mkdirSync(path.join(DIST, 'download'), { recursive: true })
const downloadTitle = 'Download — entity'
const downloadDescription =
  'Download entity for macOS, Windows or Linux. Free, AGPL-3.0, no account needed — a local workspace for AI agents.'
writeFileSync(
  path.join(DIST, 'download', 'index.html'),
  document({
    title: downloadTitle,
    description: downloadDescription,
    url: `${SITE_URL}/download/`,
    body: await renderDownload(),
    css,
    script,
    preload,
    structuredData: [
      downloadJsonLd({
        site: SITE_URL,
        url: `${SITE_URL}/download/`,
        title: downloadTitle,
        description: downloadDescription,
      }),
    ],
  }),
)
entries.push({ pathname: '/download/' })

/* One list page family: `/blog/` or a hub, then `/…/page/N/`. They all render the
   same component and the same document shape, so an index page, a category hub and
   a tag hub cannot drift apart. */
async function writeList({
  basePath,
  eyebrow,
  title,
  lede,
  posts: items,
  lastmod,
  categories = [],
  tags = [],
  noindex = false,
}) {
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE))
  for (let page = 1; page <= pages; page += 1) {
    const pathname = page === 1 ? basePath : `${basePath}page/${page}/`
    const file = path.join(DIST, pathname, 'index.html')
    mkdirSync(path.dirname(file), { recursive: true })

    writeFileSync(
      file,
      document({
        title: page === 1 ? `${title} — entity` : `${title} — page ${page} — entity`,
        description: lede,
        url: `${SITE_URL}${pathname}`,
        body: await renderPostList({
          posts: items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
          page,
          pages,
          eyebrow,
          title,
          lede,
          basePath,
          categories,
          tags,
        }),
        css,
        script,
        preload,
        noindexFollow: noindex,
        structuredData: [
          listJsonLd({
            site: SITE_URL,
            url: `${SITE_URL}${pathname}`,
            title: page === 1 ? title : `${title} — page ${page}`,
            description: lede,
            posts: items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
          }),
        ],
      }),
    )
    /* A thin hub stays reachable by link, but the sitemap is for pages worth
       crawling: listing a one-post tag hub asks a crawler to index a duplicate. */
    if (!noindex) entries.push({ pathname, lastmod })
  }
}

const terms = (list) => list.map(({ label, slug, count }) => ({ label, slug, count }))

await writeList({
  basePath: '/blog/',
  eyebrow: 'Writing',
  title: 'Blog',
  lede: 'Notes from building a local workspace for AI agents.',
  posts,
  lastmod: posts[0]?.date,
  categories: terms(taxonomy.categories),
  tags: terms(taxonomy.tags),
})

/* A hub per category and per tag: a real page with its own title, description and
   canonical, because a search result should land on "everything about X" and not
   on the whole archive. */
const hubs = [
  ...taxonomy.categories.map((hub) => ({ ...hub, segment: 'category', kind: 'Category' })),
  ...taxonomy.tags.map((hub) => ({ ...hub, segment: 'tag', kind: 'Tag' })),
]
for (const hub of hubs) {
  await writeList({
    basePath: `/blog/${hub.segment}/${hub.slug}/`,
    eyebrow: hub.kind,
    title: hub.kind === 'Tag' ? `#${hub.label}` : hub.label,
    lede:
      hub.kind === 'Tag'
        ? `Every post tagged ${hub.label} in the entity blog — notes on local-first AI agents.`
        : `Every post filed under ${hub.label} in the entity blog — notes on local-first AI agents.`,
    posts: hub.posts,
    lastmod: hub.posts[0]?.date,
    /* the hub keeps the same filter rail as the index, with its own term active */
    categories: terms(taxonomy.categories),
    tags: terms(taxonomy.tags),
    noindex: hub.posts.length < MIN_HUB_POSTS,
  })
}

for (const post of posts) {
  writeFileSync(
    path.join(DIST, 'blog', `${post.slug}.html`),
    document({
      title: `${post.title} — entity`,
      description: post.description,
      url: `${SITE_URL}/blog/${post.slug}.html`,
      ogType: 'article',
      published: post.date,
      modified: post.updated,
      section: post.category?.label,
      articleTags: post.tags.map((tag) => tag.label),
      body: await renderPost(post),
      css,
      script,
      preload,
      structuredData: postJsonLd({ site: SITE_URL, post }),
    }),
  )
  entries.push({ pathname: `/blog/${post.slug}.html`, lastmod: post.date })
}

writeFileSync(path.join(DIST, 'rss.xml'), rss(posts.slice(0, RSS_LIMIT)))
writeFileSync(path.join(DIST, 'sitemap.xml'), sitemap(entries))
writeFileSync(path.join(DIST, 'robots.txt'), robotsTxt({ site: SITE_URL }))

/* A miss is a page too: `/blog/nope` gets this with a 404 status, from the
   static server and from the image's nginx. It is `noindex` and carries no canonical
   or social card: a 404 is not a page anyone should find, link or share. */
writeFileSync(
  path.join(DIST, '404.html'),
  document({
    title: 'Page not found — entity',
    description: 'This page is not here.',
    url: `${SITE_URL}/404.html`,
    noindex: true,
    feed: false,
    body: await renderNotFound(),
    css,
    script,
    preload,
  }),
)

console.log(
  `[website] ${posts.length} post(s), ${taxonomy.categories.length} category hub(s), ${taxonomy.tags.length} tag hub(s), /blog/, /download/, /404.html, /rss.xml and /sitemap.xml written`,
)
