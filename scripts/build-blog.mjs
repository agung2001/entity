#!/usr/bin/env node
/**
 * Build the marketing site: the client bundle, then one prerendered document per
 * post, the blog index, and the feed. `npm run website:build` runs this.
 *
 *   website/posts/<slug>.md  →  website/dist/blog/<slug>.html
 *                            →  website/dist/blog/index.html
 *                            →  website/dist/rss.xml
 *
 * `/` is the client build's own page and is left alone. Every generated page is
 * the same `SiteLayout` the home page mounts, rendered once at build time, so a
 * visitor gets a real document with its own head and no client render of content.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { marked } from 'marked'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SITE = path.join(ROOT, 'website')
const DIST = path.join(SITE, 'dist')
const POSTS = path.join(SITE, 'posts')

/* A deploy sets WEBSITE_URL; the default is a reserved example domain, because a
   feed that points at a site nobody owns is worse than one that points at nothing. */
const SITE_URL = process.env.WEBSITE_URL || 'https://entity.example.com'

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/* ── posts ───────────────────────────────────────────────────────────── */

/* ponytail: frontmatter is a `key: value` block, not YAML — swap in a parser
   when a post needs lists, quoted values or a second shape of date. */
function readPost(slug, source) {
  const block = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source)
  if (!block) throw new Error(`website/posts/${slug}.md: no frontmatter block`)

  const meta = {}
  for (const line of block[1].split('\n')) {
    const at = line.indexOf(':')
    if (at > 0) meta[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  }
  for (const key of ['title', 'description', 'date']) {
    if (!meta[key]) throw new Error(`website/posts/${slug}.md: frontmatter needs "${key}"`)
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date)) {
    throw new Error(`website/posts/${slug}.md: date must be YYYY-MM-DD`)
  }

  /* The page renders the title itself, so drop the one the Markdown repeats. */
  const html = marked
    .parse(source.slice(block[0].length), { async: false })
    .replace(/^\s*<h1[^>]*>[\s\S]*?<\/h1>\s*/, '')

  return { slug, ...meta, label: formatDate(meta.date), html }
}

function formatDate(iso) {
  const [year, month, day] = iso.split('-').map(Number)
  return `${day} ${MONTHS[month - 1]} ${year}`
}

/* RFC 822, from the post's own date — never from the clock, so two builds of the
   same tree write the same bytes. */
const rfc822 = (iso) => new Date(`${iso}T00:00:00Z`).toUTCString()

function readPosts() {
  return readdirSync(POSTS)
    .filter((file) => file.endsWith('.md'))
    .map((file) => readPost(file.slice(0, -3), readFileSync(path.join(POSTS, file), 'utf8')))
    .sort((a, b) => b.date.localeCompare(a.date))
}

/* ── documents ───────────────────────────────────────────────────────── */

const esc = (value) =>
  String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])

function document({ title, description, url, body, css, script, ogType = 'website', published }) {
  const publishedAt = published
    ? `<meta property="article:published_time" content="${esc(published)}">\n`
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
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="${ogType}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
${publishedAt}<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
${css}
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
    .map(
      (post) => `    <item>
      <title>${esc(post.title)}</title>
      <link>${SITE_URL}/blog/${post.slug}.html</link>
      <guid>${SITE_URL}/blog/${post.slug}.html</guid>
      <pubDate>${rfc822(post.date)}</pubDate>
      <description>${esc(post.description)}</description>
    </item>`,
    )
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

/* ── build ───────────────────────────────────────────────────────────── */

const runVite = (...args) =>
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', ...args], {
    cwd: ROOT,
    stdio: 'inherit',
  })

const posts = readPosts()

runVite('website/vite.config.js')
runVite('website/vite.config.ssr.js')

const { renderHome, renderBlogIndex, renderNotFound, renderPost } = await import(
  pathToFileURL(path.join(SITE, '.ssr', 'ssr.js')).href
)

/* `/` is a client entry, so its head, its hashed tags and its og tags are the ones
   Vite wrote — only the empty `#app` is replaced, with the markup the same layout
   renders here. `main.js` then hydrates it, so the copy, the headings and the
   screenshots are in the HTML a `curl` gets, not painted after a bundle runs. */
const indexFile = path.join(DIST, 'index.html')
const emptyApp = '<div id="app"></div>'
const indexShell = readFileSync(indexFile, 'utf8')
if (!indexShell.includes(emptyApp)) {
  throw new Error(`[website] ${indexFile} no longer has an empty #app to prerender into`)
}
const homeMarkup = await renderHome()
writeFileSync(
  indexFile,
  indexShell.replace(emptyApp, () => `<div id="app">${homeMarkup}</div>`),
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

mkdirSync(path.join(DIST, 'blog'), { recursive: true })

writeFileSync(
  path.join(DIST, 'blog', 'index.html'),
  document({
    title: 'Blog — entity',
    description: 'Notes from building a local workspace for AI agents.',
    url: `${SITE_URL}/blog/`,
    body: await renderBlogIndex(posts),
    css,
    script,
  }),
)

for (const post of posts) {
  writeFileSync(
    path.join(DIST, 'blog', `${post.slug}.html`),
    document({
      title: `${post.title} — entity`,
      description: post.description,
      url: `${SITE_URL}/blog/${post.slug}.html`,
      ogType: 'article',
      published: post.date,
      body: await renderPost(post),
      css,
      script,
    }),
  )
}

writeFileSync(path.join(DIST, 'rss.xml'), rss(posts))

/* A miss is a page too: `/blog/nope` gets this with a 404 status, from the
   static server and from the image's nginx. */
writeFileSync(
  path.join(DIST, '404.html'),
  document({
    title: 'Page not found — entity',
    description: 'This page is not here.',
    url: `${SITE_URL}/404.html`,
    body: await renderNotFound(),
    css,
    script,
  }),
)

console.log(`[website] ${posts.length} post(s), /blog/index.html, /404.html and /rss.xml written`)
