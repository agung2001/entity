#!/usr/bin/env node
/**
 * Draw the site's one social card — `website/public/assets/og.png`, 1200 × 630 —
 * from the page's own tokens, mark and typeface.
 *
 *   npm run website:og
 *
 * Why a generator rather than a hand-exported PNG: the card is read at a glance (a
 * feed, a chat, a search result), so it has to keep saying the same thing as the
 * front page. Drawn from `src/styles/tokens.css` and `src/assets/fonts/geist.woff2`,
 * a change to the accent colour reaches it, and `scripts/site-head.mjs` points every
 * page's `og:image` at this one file.
 *
 * Playwright is a dev dependency and is not part of the site build: run this when the
 * copy, the palette or the typeface changes, and commit the PNG it writes. The image
 * build never needs a browser.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'website/public/assets/og.png')

/* The light palette, read out of the one sheet that defines it: `--tok: #hex;` pairs
   in `:root`, so a token that moves here moves the card with it. */
function tokens() {
  const css = readFileSync(path.join(ROOT, 'src/styles/tokens.css'), 'utf8')
  const root = /:root\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] || ''
  const found = {}
  for (const match of root.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) found[match[1]] = match[2].trim()
  const missing = ['bg', 'ink', 'ink-2', 'muted', 'accent', 'surface-2', 'border'].filter(
    (token) => !found[token],
  )
  if (missing.length) throw new Error(`[og] tokens.css no longer defines: ${missing.join(', ')}`)
  return found
}

const token = tokens()
const font = readFileSync(path.join(ROOT, 'src/assets/fonts/geist.woff2')).toString('base64')
const mark = readFileSync(path.join(ROOT, 'website/public/assets/mark.svg')).toString('base64')

/* The claim is the page's own h1 (`website/pages/Home.vue`); the foot is the fact
   sheet under it. Both are checked by `tests/unit/website-seo.test.cjs` against the
   page, so the card cannot promise something the page no longer says. */
const CLAIM = 'One calm place for everything you ask AI to do.'
const FACTS = ['local-first', '8 agent CLIs', 'AGPL-3.0', 'macOS · Windows · Linux']

const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
@font-face {
  font-family: 'Geist';
  font-style: normal;
  font-weight: 300 700;
  src: url(data:font/woff2;base64,${font}) format('woff2');
}
* { margin: 0; box-sizing: border-box; }
body {
  width: 1200px;
  height: 630px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 76px 80px 64px;
  background: ${token.bg};
  color: ${token.ink};
  font-family: 'Geist', system-ui, sans-serif;
  /* the page's own display ladder, pulled to the card's scale */
  --t-display: 64px;
}
.brand { display: flex; align-items: center; gap: 18px; }
.brand img { width: 56px; height: 56px; }
.wordmark { font-size: 34px; font-weight: 600; letter-spacing: -.03em; }
.rule { width: 56px; height: 4px; border-radius: 2px; background: ${token.accent}; margin-top: 26px; }
h1 {
  max-width: 940px;
  font-size: var(--t-display);
  font-weight: 600;
  line-height: 1.04;
  letter-spacing: -.028em;
  text-wrap: balance;
}
.foot {
  display: flex;
  align-items: center;
  gap: 14px;
  padding-top: 26px;
  border-top: 1px solid ${token.border};
  font-size: 15px;
  letter-spacing: .12em;
  text-transform: uppercase;
  color: ${token.muted};
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.foot i { width: 4px; height: 4px; border-radius: 50%; background: ${token.accent}; }
</style></head>
<body>
  <div>
    <div class="brand">
      <img src="data:image/svg+xml;base64,${mark}" alt="">
      <span class="wordmark">entity</span>
    </div>
    <div class="rule"></div>
  </div>
  <h1>${CLAIM}</h1>
  <p class="foot">${FACTS.map((fact) => `<span>${fact}</span>`).join('<i></i>')}</p>
</body></html>`

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
await page.setContent(html, { waitUntil: 'load' })
await page.evaluate(() => document.fonts.ready)
const png = await page.screenshot({ type: 'png' })
await browser.close()

writeFileSync(OUT, png)
console.log(`[og] wrote ${path.relative(ROOT, OUT)} (${Math.round(png.length / 1024)} kB)`)
