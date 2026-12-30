/**
 * Static contract for the site's page weight and its head.
 *
 * Two things this suite has already paid for, in one deploy each:
 *
 *  - The front page shipped 5.4 MB of imagery before the first section was read:
 *    ten animated WebP captures, every one fetched eagerly, the heaviest 937 kB.
 *    They are stills-first now (`components/Shot.vue`) with the loop fetched when
 *    the figure is near, and the posters are the pair `docs/assets/README.md`
 *    already asked for.
 *  - The head had a `<title>` and a description and nothing else — no canonical, no
 *    image on the social card, no `robots.txt`, no structured data — so a search
 *    result and a shared link both had to guess.
 *
 * Neither is a browser test: read the source, read the assets, fail `npm test`.
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const ROOT = path.join(__dirname, '..', '..')
const siteHead = pathToFileURL(path.join(ROOT, 'scripts', 'site-head.mjs')).href
const SITE = path.join(ROOT, 'website')
const SHOTS = path.join(SITE, 'public', 'assets', 'shots')

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.ssr') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(vue|js|mjs)$/.test(entry.name)) out.push(full)
  }
  return out
}

/* Everything the site renders through, followed transitively: a page imports a
   component, the component imports an app module, that module imports an icon. A
   `COPY` has to name every one of them that lives outside `website/`, and the only
   honest way to know which those are is to walk the imports. */
function closure() {
  const outside = new Map() /* repo-relative path → the file that first asked for it */
  const seen = new Set()
  const queue = [...walk(SITE), ...['scripts/build-blog.mjs'].map((file) => path.join(ROOT, file))]

  const at = (file, spec) => {
    if (spec.startsWith('@/')) return path.join(ROOT, 'src', spec.slice(2))
    if (spec.startsWith('.')) return path.resolve(path.dirname(file), spec)
    return null
  }

  while (queue.length) {
    const file = queue.shift()
    if (seen.has(file) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) continue
    seen.add(file)

    const text = fs.readFileSync(file, 'utf8')
    const specs = [
      ...text.matchAll(/(?:\bfrom\s*|\bimport\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g),
      ...text.matchAll(/@import\s+['"]([^'"]+)['"]/g),
      ...text.matchAll(/url\(\s*['"]?([^'")\s]+)['"]?\s*\)/g),
    ].map((match) => match[1])

    for (const spec of specs) {
      const target = at(file, spec)
      if (!target) continue
      const insideSite = target === SITE || target.startsWith(SITE + path.sep)
      if (!insideSite) {
        const rel = path.relative(ROOT, target).split(path.sep).join('/')
        if (!outside.has(rel)) outside.set(rel, path.relative(ROOT, file).split(path.sep).join('/'))
      }
      queue.push(target)
    }
  }
  return outside
}

/* What `website/Dockerfile`'s `COPY` lines bring into the image. The last word on a
   line is the destination; `--` words are flags, not sources. */
function copiedSources() {
  return [...read('website/Dockerfile').matchAll(/^\s*COPY\s+(.+)$/gm)]
    .map((match) => match[1].trim().split(/\s+/).filter((part) => !part.startsWith('--')))
    .flatMap((parts) => parts.slice(0, -1).map((part) => part.replace(/^\.\//, '').replace(/\/$/, '')))
}

const covered = (rel, sources) =>
  sources.some((source) => rel === source || rel.startsWith(`${source}/`))

/* ── page weight ─────────────────────────────────────────────────────────── */

test('the site image copies everything the site renders through', () => {
  /* `website/Dockerfile` copies named paths rather than the repo, so a module the
     build imports lives in the image only if a `COPY` names it. Paid for twice: the
     page imported `src/components/IntegrationMark.vue` with no `COPY` (deploy build
     239), and a connector icon arrived inside a copied component the same way. Both
     failed only where the image builds, which is the whole point of this test. */
  const sources = copiedSources()
  const missing = []
  for (const [rel, importer] of closure()) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `${importer} imports ${rel}, which is not in the repo`)
    if (!covered(rel, sources)) {
      missing.push(`${importer} imports ${rel} — add \`COPY ${rel} ./${rel}\` to website/Dockerfile`)
    }
  }
  assert.deepEqual(missing, [], `the site image would build without these:\n${missing.join('\n')}`)
})

const kb = (file) => Math.round(fs.statSync(file).size / 1024)

/* An animated WebP says so in its RIFF header (`VP8X` with the animation flag and an
   `ANIM` chunk); a still has neither. Reading the bytes is the only way to know that
   a poster is a poster and a recording is a recording. */
const animated = (file) => fs.readFileSync(file).subarray(0, 64).includes('ANIM')

test('every shot is a recording with its poster, and nothing is dead weight', () => {
  const files = fs.readdirSync(SHOTS).filter((file) => file.endsWith('.webp')).sort()
  const recordings = files.filter((file) => !file.endsWith('.poster.webp'))
  const posters = files.filter((file) => file.endsWith('.poster.webp'))

  assert.ok(recordings.length >= 10, `the shots are missing (found ${recordings.length})`)

  const referenced = new Set()
  for (const file of walk(SITE)) {
    for (const match of fs.readFileSync(file, 'utf8').matchAll(/<Shot\s+name="([a-z0-9-]+)"/g)) {
      referenced.add(match[1])
    }
  }

  for (const file of recordings) {
    const name = file.replace(/\.webp$/, '')
    const full = path.join(SHOTS, file)
    assert.ok(animated(full), '`' + file + '` is a still — a still shot ships as `<name>.poster.webp` alone')
    assert.ok(
      fs.existsSync(path.join(SHOTS, `${name}.poster.webp`)),
      `${file} has no \`${name}.poster.webp\` — a loop with no still is a hole for a client that cannot play it`,
    )
    assert.ok(referenced.has(name), '`' + file + '` is not referenced by any `<Shot name="' + name + '">` — drop it or draw it')
    assert.ok(kb(full) <= 1024, `${file} is ${kb(full)} kB; a front page carries ten of these (budget 1024 kB)`)
  }

  for (const file of posters) {
    const name = file.replace(/\.poster\.webp$/, '')
    const full = path.join(SHOTS, file)
    assert.ok(!animated(full), `${file} is an animation; the poster is the settled still`)
    assert.ok(
      fs.existsSync(path.join(SHOTS, `${name}.webp`)),
      `${file} has no recording beside it — the still would never play`,
    )
    assert.ok(kb(full) <= 128, `${file} is ${kb(full)} kB; the still is what the first paint pays for (budget 128 kB)`)
  }
})

test('every image on the site is sized, described and deferred', () => {
  const files = walk(SITE).filter((file) => file.endsWith('.vue'))
  const offenders = []
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8')
    for (const match of text.matchAll(/<img\b[\s\S]*?>/g)) {
      const tag = match[0]
      const rel = path.relative(SITE, file)
      /* `:alt` / `:width` are the bound form; both write the same attribute. */
      const has = (attr) => new RegExp(`(^|\\s):?${attr}[=\\s>]`).test(tag)
      const where = `${rel}: ${tag.split('\n')[0]}`
      for (const attr of ['alt', 'width', 'height']) {
        if (!has(attr)) offenders.push(`${where} — <img> without ${attr}`)
      }
      if (!/decoding="async"/.test(tag)) offenders.push(`${where} — <img> is not \`decoding="async"\``)
      /* A mark in the top bar is 26 px and in the first viewport: deferring it would
         delay the one image the page means to show at once. Everything a person has
         to scroll to is deferred. */
      const width = Number((/\swidth="(\d+)"/.exec(tag) || [])[1] || 0)
      if (width > 64 && !/loading="lazy"/.test(tag)) {
        offenders.push(`${where} — a ${width}px <img> is not \`loading="lazy"\``)
      }
    }
  }
  assert.deepEqual(offenders, [], `images must be sized, described and deferred:\n${offenders.join('\n')}`)
})

test('the social card is a real 1200 × 630 PNG', async () => {
  const { OG_IMAGE } = await import(siteHead)
  const file = path.join(SITE, 'public', OG_IMAGE.path.replace(/^\/assets\//, 'assets/'))
  assert.ok(fs.existsSync(file), `${path.relative(ROOT, file)} is missing — \`npm run website:og\` draws it`)

  const png = fs.readFileSync(file)
  assert.equal(png.subarray(1, 4).toString(), 'PNG', 'the card must be a PNG: crawlers do not take WebP')
  /* IHDR width/height are the two 32-bit big-endian words at byte 16. */
  assert.equal(png.readUInt32BE(16), OG_IMAGE.width, 'the card is not the width the head claims')
  assert.equal(png.readUInt32BE(20), OG_IMAGE.height, 'the card is not the height the head claims')
  assert.equal(OG_IMAGE.type, 'image/png')
})

/* ── the head ────────────────────────────────────────────────────────────── */

test('a page head carries a canonical, a card and an absolute image', async () => {
  const { socialHead } = await import(siteHead)
  const html = socialHead({
    site: 'https://entity.example.com',
    url: 'https://entity.example.com/blog/post.html',
    title: 'A post — entity',
    description: 'One sentence.',
  })
  const need = [
    /<link rel="canonical" href="https:\/\/entity\.example\.com\/blog\/post\.html">/,
    /<meta property="og:type" content="website">/,
    /<meta property="og:url" content="https:\/\/entity\.example\.com\/blog\/post\.html">/,
    /<meta property="og:image" content="https:\/\/entity\.example\.com\/assets\/og\.png">/,
    /<meta property="og:image:width" content="1200">/,
    /<meta property="og:image:height" content="630">/,
    /<meta property="og:image:alt" content="[^"]+">/,
    /<meta property="og:site_name" content="entity">/,
    /<meta name="twitter:card" content="summary_large_image">/,
    /<meta name="twitter:image" content="https:\/\/entity\.example\.com\/assets\/og\.png">/,
  ]
  for (const pattern of need) assert.match(html, pattern)
})

test('the front page is described as the product, the post as the article', async () => {
  const { homeJsonLd, postJsonLd } = await import(siteHead)
  const site = 'https://entity.example.com'

  const home = homeJsonLd({ site })['@graph']
  const types = home.map((node) => node['@type'])
  assert.deepEqual(types, ['WebSite', 'SoftwareApplication'])
  const app = home[1]
  assert.equal(app.offers.price, '0', 'entity is free to run: no offer would read as unpriced')
  assert.match(app.license, /agpl-3\.0/, 'the licence is part of the pitch and must be stated')
  assert.match(app.codeRepository, /github\.com\/agung2001\/entity/)
  assert.ok(app.featureList.length >= 3)

  const [post, crumbs] = postJsonLd({
    site,
    post: {
      slug: 'hello',
      title: 'Hello',
      description: 'One sentence.',
      date: '2026-12-14',
      category: { label: 'Migration', slug: 'migration' },
      tags: [{ label: 'multica', slug: 'multica' }],
    },
  })
  assert.equal(post['@type'], 'BlogPosting')
  assert.equal(post.datePublished, '2026-12-14')
  assert.equal(post.articleSection, 'Migration')
  assert.equal(post.keywords, 'multica')
  assert.equal(post.url, `${site}/blog/hello.html`)
  assert.equal(crumbs['@type'], 'BreadcrumbList')
  assert.deepEqual(
    crumbs.itemListElement.map((step) => step.name),
    ['Home', 'Blog', 'Migration', 'Hello'],
    'a post is reached home → blog → category → post, matching the visible breadcrumb',
  )
})

test('a post carries the image, publisher logo and its real modified date', async () => {
  const { postJsonLd } = await import(siteHead)
  const site = 'https://entity.example.com'
  const post = {
    slug: 'hello',
    title: 'Hello',
    description: 'One sentence.',
    date: '2026-12-14',
    updated: '2026-12-20',
    category: null,
    tags: [],
  }
  const [node] = postJsonLd({ site, post })
  assert.deepEqual(node.image, [`${site}/assets/og.png`], 'the shared card is the article image')
  assert.equal(node.dateModified, '2026-12-20', 'an `updated:` line changes dateModified')
  assert.equal(node.publisher.logo.url, `${site}/assets/og.png`, 'publisher needs a logo')
  assert.equal(node.publisher.sameAs[0], 'https://github.com/agung2001/entity')
  assert.equal(postJsonLd({ site, post: { ...post, updated: undefined } })[0].dateModified, '2026-12-14')
})

test('the download page describes itself and points at the one app entity', async () => {
  const { downloadJsonLd } = await import(siteHead)
  const site = 'https://entity.example.com'
  const url = `${site}/download/`
  const [page, app] = downloadJsonLd({ site, url, title: 'Download — entity', description: 'Get it.' })['@graph']
  assert.equal(page['@type'], 'WebPage')
  assert.equal(page.url, url)
  assert.equal(page.mainEntity['@id'], `${site}/#app`)
  assert.equal(app['@type'], 'SoftwareApplication')
  assert.equal(app.url, `${site}/`, 'the app still has one URL, its home')
})

test('the site origin is normalized, and an unset value warns instead of lying', async () => {
  const { normalizeSite } = await import(siteHead)
  assert.equal(normalizeSite('https://example.test/'), 'https://example.test')
  assert.equal(normalizeSite('  https://example.test///  '), 'https://example.test')
  assert.equal(normalizeSite(''), 'https://entity.example.com')
  assert.equal(normalizeSite(undefined), 'https://entity.example.com')

  const build = read('scripts/build-blog.mjs')
  assert.match(build, /normalizeSite\(process\.env\.WEBSITE_URL\)/, 'the build normalizes once')
  assert.match(build, /WEBSITE_URL is unset/, 'a local fallback warns')
  assert.match(read('docker-compose.yml'), /WEBSITE_URL: \$\{WEBSITE_URL:\?/, 'a deploy cannot publish without the origin')
  assert.match(read('docs/deploy.md'), /requires `WEBSITE_URL`/, 'deploy docs name the requirement')
})

test('a one-post hub is noindex, follow and absent from the sitemap', () => {
  const build = read('scripts/build-blog.mjs')
  assert.match(build, /const MIN_HUB_POSTS = 2/, 'the threshold is named')
  assert.match(build, /noindex: hub\.posts\.length < MIN_HUB_POSTS/, 'thin hubs are noindex')
  assert.match(build, /if \(!noindex\) entries\.push/, 'thin hubs stay out of the sitemap')
  assert.match(build, /noindex, follow/, 'a thin hub still passes link equity')
})

test('section links work from every page, not only the front page', () => {
  for (const file of ['website/components/Header.vue', 'website/components/Footer.vue']) {
    const text = read(file)
    const hashes = [...text.matchAll(/href="(\/[^"]*)?(#[^"]+)"/g)]
      .filter((match) => match[2] !== '#main')
      .map((match) => match[0])
    for (const href of hashes) {
      assert.match(href, /href="\/#/, `${file}: ${href} must resolve from /blog/ and /download/ too`)
    }
  }
})

test('the home page advertises its feed like the generated pages do', () => {
  const build = read('scripts/build-blog.mjs')
  assert.match(build, /const homeHead = \[[\s\S]*?rel="alternate" type="application\/rss\+xml"/, 'home head carries the feed link')
  assert.match(build, /feed: false/, 'the 404 does not advertise the feed')
})

test('structured data cannot close its own script tag', async () => {
  const { jsonLd } = await import(siteHead)
  const html = jsonLd({ headline: 'A </script><script>alert(1)</script> title' })
  /* The wrapper is the only real closing tag; the payload's one is escaped, so a
     title can never end the script early. */
  assert.equal(html.match(/<\/script>/g).length, 1, 'the payload closed the script tag')
  assert.match(html, /\\u003c\/script>/, 'the payload was not escaped')
  const body = html.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '')
  assert.equal(JSON.parse(body).headline, 'A </script><script>alert(1)</script> title')
})

test('robots.txt points at the sitemap, and 404 is noindex', () => {
  const { robotsTxt } = require(path.join(ROOT, 'scripts', 'site-head.mjs'))
  const txt = robotsTxt({ site: 'https://entity.example.com' })
  assert.match(txt, /^User-agent: \*$/m)
  assert.match(txt, /^Sitemap: https:\/\/entity\.example\.com\/sitemap\.xml$/m)

  const build = read('scripts/build-blog.mjs')
  assert.match(build, /robotsTxt\(\{ site: SITE_URL \}\)/, 'the build must write robots.txt')
  assert.match(build, /noindex: true/, 'the 404 page must not be indexed')
  assert.match(build, /structuredData: postJsonLd/, 'a post page must carry its structured data')
  assert.match(build, /homeJsonLd\(\{ site: SITE_URL \}\)/, 'the front page must carry its structured data')
})

test('the home shell keeps one source for its title, and no URL it cannot know', () => {
  const shell = read('website/index.html')
  assert.match(shell, /<title>[^<]+<\/title>/)
  assert.match(shell, /<meta name="description" content="[^"]+"/)
  assert.match(shell, /<meta name="theme-color" content="#[0-9a-f]{6}" media="\(prefers-color-scheme: light\)">/)
  assert.match(shell, /<meta name="theme-color" content="#[0-9a-f]{6}" media="\(prefers-color-scheme: dark\)">/)
  /* The canonical URL, the card and the structured data need WEBSITE_URL, so
     `build-blog.mjs` writes them. A copy here would be a lie in every deploy that
     sets another host — and would print twice in the built page. */
  assert.doesNotMatch(shell, /rel="canonical"/)
  assert.doesNotMatch(shell, /property="og:image"/)
  assert.doesNotMatch(shell, /"@type"/)
})

test('analytics head is inert without an id and emits one gtag snippet when set', async () => {
  const { analyticsHead } = await import(siteHead)
  for (const value of [undefined, null, '', '   ']) {
    assert.equal(analyticsHead(value), '', 'no id must leave the head untouched')
  }

  const html = analyticsHead('G-TEST12345')
  assert.equal(
    (html.match(/googletagmanager\.com\/gtag\/js\?id=G-TEST12345/g) || []).length,
    1,
    'the gtag loader appears once with the configured id',
  )
  assert.equal((html.match(/gtag\('config'/g) || []).length, 1, 'one config call')
  assert.match(html, /window\.dataLayer = window\.dataLayer \|\| \[\]/)
  assert.match(html, /gtag\('config', "G-TEST12345"\)/)
  assert.equal(analyticsHead('G-TEST12345'), html, 'same id, same bytes')
  assert.match(analyticsHead('GT-TEST12345'), /GT-TEST12345/, 'a Google Tag ID is accepted too')
})

test('analytics supports a GTM container id with the configured snippet', async () => {
  const { analyticsHead } = await import(siteHead)
  const head = analyticsHead('GTM-TEST12345')
  assert.match(
    head,
    /^<script async src="https:\/\/www\.googletagmanager\.com\/gtm\.js\?id=GTM-TEST12345"><\/script>\n<script>/,
  )
  assert.match(head, /window\.dataLayer = window\.dataLayer \|\| \[\]/)
  assert.match(head, /function gtag\(\)\{dataLayer\.push\(arguments\);\}/)
  assert.match(head, /gtag\('js', new Date\(\)\);/)
  assert.equal((head.match(/GTM-TEST12345/g) || []).length, 1)
  assert.equal(analyticsHead('GTM-TEST12345'), head, 'same id, same bytes')
  assert.doesNotMatch(head, /ns\.html/, 'the configured snippet is head-only')
})

test('analytics rejects malformed ids instead of injecting them', async () => {
  const { analyticsHead } = await import(siteHead)
  const bad = [
    'G-',
    'G-abc def',
    'G-abc" onload="x',
    'G-<script>alert(1)</script>',
    'UA-12345',
    'gt-TEST12345',
    'G-abc_def',
    'GTM-',
    'GTM-abc def',
    'GTM-<script>alert(1)</script>',
    `G-${'A'.repeat(64)}`,
  ]
  for (const value of bad) {
    assert.equal(analyticsHead(value), '', `must reject ${JSON.stringify(value)}`)
  }
})

test('the build injects analytics into every page head from WEBSITE_GA_ID only', () => {
  const build = read('scripts/build-blog.mjs')
  assert.match(build, /process\.env\.WEBSITE_GA_ID/, 'the build reads WEBSITE_GA_ID from the environment')
  assert.match(build, /analyticsHead\(GA_ID\)/, 'it goes through the validating helper')
  assert.match(build, /\$\{analyticsTag\}\$\{css\}/, 'document() (posts, index, hubs, 404) carries the tag')
  assert.match(build, /const homeHead = \[[\s\S]*?\n\s*analytics,/, 'the front page head carries the tag')

  assert.match(read('.env.example'), /^WEBSITE_GA_ID=$/m, '.env.example names the var and stays empty')
  assert.match(read('docker-compose.yml'), /WEBSITE_GA_ID: \$\{WEBSITE_GA_ID:-\}/, 'site-build passes it through')
  assert.match(read('docs/deploy.md'), /WEBSITE_GA_ID=G-…/, 'deploy docs explain how to opt in')
})

test('no real GA measurement ID is committed to the public repo', () => {
  const { execFileSync } = require('node:child_process')
  /* Only the clearly fake test ids are allowed anywhere in tracked files. */
  const allowed = new Set(['G-TEST12345', 'GT-TEST12345', 'GTM-TEST12345'])
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
  const hits = []
  for (const file of files) {
    let text
    try {
      text = read(file)
    } catch {
      continue
    }
    if (text.includes('\0')) continue
    for (const match of text.matchAll(/\b(?:G|GT|GTM)-[A-Z0-9]{8,}\b/g)) {
      if (!allowed.has(match[0])) hits.push(`${file}: ${match[0].slice(0, 2)}…`)
    }
  }
  assert.deepEqual(hits, [], `a real measurement ID must never enter the public repo:\n${hits.join('\n')}`)
})

test('the image compresses and caches what it serves', () => {
  const conf = read('website/nginx.conf')
  assert.match(conf, /^\s*gzip on;$/m, 'the front page is ~170 kB of HTML: it must be compressed')
  assert.match(conf, /application\/javascript/, 'the bundle must be compressed too')
  assert.match(conf, /Cache-Control "no-cache"/, 'a document names its bundles and must be revalidated')
  assert.match(
    conf,
    /location ~ "\^\/assets\/\.\+-\[A-Za-z0-9_-\]\{8\}\\?\.\(js\|css\|woff2/,
    'a fingerprinted bundle is immutable for a year',
  )
  assert.match(conf, /location \/assets\/ \{/, 'hand-named assets need their own, shorter cache')
})
