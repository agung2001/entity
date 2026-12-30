/**
 * The head every page the site writes shares: the social card, the canonical URL
 * and the structured data. `scripts/build-blog.mjs` writes it into the blog, the
 * hubs, the 404 and — injected into the shell Vite emitted — the front page, so a
 * crawler reads the same facts whichever page it lands on.
 *
 * Pure functions over plain values: no clock, no filesystem, no network, so the
 * build is reproducible (two builds of one tree write the same bytes) and
 * `tests/unit/website-seo.test.cjs` can read the output without running Vite.
 */

export const SITE_NAME = 'entity'
export const REPO_URL = 'https://github.com/agung2001/entity'
export const RELEASES_URL = `${REPO_URL}/releases/latest`
export const LICENSE_URL = 'https://www.gnu.org/licenses/agpl-3.0.html'
export const DESCRIPTION =
  'entity is a local-first workspace for AI agents: Markdown assistants, folder workspaces, and real claude, codex, pi or gemini runs on your machine.'

/* One card for the whole site, drawn by `scripts/og-image.mjs` from this site's own
   tokens and typeface. A post has no image of its own, so it shares this one rather
   than shipping a blank preview. */
export const OG_IMAGE = {
  path: '/assets/og.png',
  type: 'image/png',
  width: 1200,
  height: 630,
  alt: 'The entity wordmark above the line “One calm place for everything you ask AI to do.”, in the app’s own cream and amber.',
}

/** One origin for every absolute URL: trimmed, and with no trailing slash so
 *  `${site}/path` never becomes `origin//path`. Unset falls back to the reserved
 *  example host (local builds only — `docker compose` requires the real value). */
export function normalizeSite(value, fallback = 'https://entity.example.com') {
  const raw = String(value ?? '').trim().replace(/\/+$/, '')
  return raw || fallback
}

/** Attribute-safe text for a meta/link value. */
const esc = (value) =>
  String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])

/** A JS string literal that cannot close a surrounding `<script>` tag. */
const escJs = (value) => JSON.stringify(String(value)).replace(/</g, '\\u003c')

/** GA4 measurement ID (`G-…`) or Google Tag ID (`GT-…`): bounded, alphanumeric. */
export const GA_ID_PATTERN = /^(?:G|GT)-[A-Za-z0-9]{4,32}$/

/** Google Tag Manager container ID (`GTM-…`): bounded, alphanumeric. */
export const GTM_ID_PATTERN = /^GTM-[A-Za-z0-9]{4,32}$/

/**
 * The analytics head snippet, or an empty string when the build was given no
 * ID (or an invalid one). `G-`/`GT-` gets the standard gtag.js snippet;
 * `GTM-` gets the Google Tag Manager container snippet. Pure and deterministic:
 * no clock, no filesystem, no network — the same env value always writes the
 * same bytes.
 */
export function analyticsHead(gaId) {
  const id = String(gaId ?? '').trim()
  if (!id) return ''
  if (GTM_ID_PATTERN.test(id)) {
    return [
      `<script async src="https://www.googletagmanager.com/gtm.js?id=${esc(id)}"></script>`,
      `<script>\n  window.dataLayer = window.dataLayer || [];\n  function gtag(){dataLayer.push(arguments);}\n  gtag('js', new Date());\n</script>`,
    ].join('\n')
  }
  if (!GA_ID_PATTERN.test(id)) return ''
  return [
    `<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(id)}"></script>`,
    `<script>window.dataLayer = window.dataLayer || [];function gtag(){dataLayer.push(arguments);}gtag('js', new Date());gtag('config', ${escJs(id)});</script>`,
  ].join('\n')
}

/**
 * Canonical + Open Graph + Twitter, for one page.
 *
 * `twitter:card` is `summary_large_image` because the card exists: without an
 * image the large card would render as a big empty box, which is worse than the
 * small one. `og:image` is absolute — a relative path is ignored by every
 * crawler — so `site` comes from `WEBSITE_URL` and defaults to the reserved
 * example domain in the build script.
 */
export function socialHead({ site, url, title, description, ogType = 'website', image = OG_IMAGE }) {
  const src = `${site.replace(/\/$/, '')}${image.path}`
  return [
    `<link rel="canonical" href="${esc(url)}">`,
    `<meta property="og:site_name" content="${SITE_NAME}">`,
    `<meta property="og:locale" content="en">`,
    `<meta property="og:type" content="${esc(ogType)}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta property="og:image" content="${esc(src)}">`,
    `<meta property="og:image:type" content="${image.type}">`,
    `<meta property="og:image:width" content="${image.width}">`,
    `<meta property="og:image:height" content="${image.height}">`,
    `<meta property="og:image:alt" content="${esc(image.alt)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(description)}">`,
    `<meta name="twitter:image" content="${esc(src)}">`,
    `<meta name="twitter:image:alt" content="${esc(image.alt)}">`,
  ].join('\n')
}

/**
 * One `<script type="application/ld+json">`. `<` is escaped so a post title can
 * never close the tag early; JSON.parse reads the escape back as the same string.
 */
export function jsonLd(value) {
  const body = JSON.stringify(value).replace(/</g, '\\u003c')
  return `<script type="application/ld+json">${body}</script>`
}

/** The Organization behind a post: the same brand, with its repo and card logo. */
function organization(site) {
  return {
    '@type': 'Organization',
    name: SITE_NAME,
    url: `${site}/`,
    logo: {
      '@type': 'ImageObject',
      url: `${site}${OG_IMAGE.path}`,
      width: OG_IMAGE.width,
      height: OG_IMAGE.height,
    },
    sameAs: [REPO_URL],
  }
}

/** The app node, shared by the front page and the download page. */
function softwareApplication(site) {
  return {
    '@type': 'SoftwareApplication',
    '@id': `${site}/#app`,
    name: SITE_NAME,
    applicationCategory: 'DeveloperApplication',
    applicationSubCategory: 'AI agent workspace',
    operatingSystem: 'macOS, Windows, Linux',
    description: DESCRIPTION,
    url: `${site}/`,
    image: `${site}${OG_IMAGE.path}`,
    downloadUrl: RELEASES_URL,
    codeRepository: REPO_URL,
    sameAs: [REPO_URL],
    license: LICENSE_URL,
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    featureList: [
      'Assistants are Markdown files',
      'Workspaces are folders',
      'Runs are real claude, codex, opencode, gemini, pi, ollama, hermes or agy processes',
      'Local-first: no account and no upload',
    ],
  }
}

/** The front page: the product, and the site it lives on. */
export function homeJsonLd({ site }) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${site}/#website`,
        url: `${site}/`,
        name: SITE_NAME,
        description: DESCRIPTION,
        inLanguage: 'en',
      },
      softwareApplication(site),
    ],
  }
}

/** The download page: its own WebPage node pointing at the one app entity, so
 *  the SoftwareApplication is not duplicated under a second URL. */
export function downloadJsonLd({ site, url, title, description }) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': `${url}#webpage`,
        url,
        name: title,
        description,
        inLanguage: 'en',
        isPartOf: { '@type': 'WebSite', '@id': `${site}/#website`, name: SITE_NAME, url: `${site}/` },
        mainEntity: { '@id': `${site}/#app` },
      },
      softwareApplication(site),
    ],
  }
}

/** The blog index and every category/tag hub: a list of writing, named. */
export function listJsonLd({ site, url, title, description, posts = [] }) {
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': url,
    url,
    name: title,
    description,
    inLanguage: 'en',
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${site}/` },
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: posts.map((post, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        url: `${site}/blog/${post.slug}.html`,
        name: post.title,
      })),
    },
  }
}

/** One post: the article, and the trail that reached it. */
export function postJsonLd({ site, post }) {
  const url = `${site}/blog/${post.slug}.html`
  const trail = [{ name: 'Home', url: `${site}/` }, { name: 'Blog', url: `${site}/blog/` }]
  if (post.category) {
    trail.push({ name: post.category.label, url: `${site}/blog/category/${post.category.slug}/` })
  }
  trail.push({ name: post.title, url })

  return [
    {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      '@id': url,
      url,
      mainEntityOfPage: url,
      headline: post.title,
      description: post.description,
      image: [`${site}${OG_IMAGE.path}`],
      datePublished: post.date,
      dateModified: post.updated || post.date,
      inLanguage: 'en',
      author: organization(site),
      publisher: organization(site),
      ...(post.category ? { articleSection: post.category.label } : {}),
      ...(post.tags.length ? { keywords: post.tags.map((tag) => tag.label).join(', ') } : {}),
      isPartOf: { '@type': 'Blog', name: `${SITE_NAME} — blog`, url: `${site}/blog/` },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: trail.map((step, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: step.name,
        item: step.url,
      })),
    },
  ]
}

/** `robots.txt`: the sitemap a crawler should read. */
export function robotsTxt({ site }) {
  return `User-agent: *
Allow: /
Disallow: /404.html

Sitemap: ${site.replace(/\/$/, '')}/sitemap.xml
`
}
