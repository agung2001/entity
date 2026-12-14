# entity — website design

The marketing site for Entity, designed in the app's own language. This document is the
spec: what each section decides, the tokens and scale it draws from, how it behaves on a
narrow screen, and what is still an open question.

The site is a Vite multi-page app: every page is a document of its own, prerendered at
build time — `/` from `pages/Home.vue`, the blog from Markdown — and hydrated in the
browser. No router, no client-side render of content, no network calls except the
docs/GitHub links.

```
website/
  index.html             the `/` entry: document head, #app, /src/main.js
  layouts/SiteLayout.vue skip link, Header, <main>, Footer — the one shell
  components/            Header.vue, Footer.vue
  pages/                 Home.vue (this page), Blog.vue, Post.vue, NotFound.vue
  src/main.js            mounts Home in the layout for `/`
  src/site.js            theme, sticky bar, section spy, copy button, reveal
  src/blog.js            those behaviours for the prerendered blog pages
  src/ssr.js             prerender entry: renders the layout to a string
  posts/<slug>.md        one post: frontmatter + Markdown (`POSTS_DIR`)
  site.css               the site's own scale, on the app's imported tokens
  public/assets/         mark.svg, harness/*.svg, shots/*.webp — copied as-is
  vite.config.js         client build: `/` and src/blog.js
  vite.config.ssr.js     prerender build: src/ssr.js → .ssr/ssr.js
  Dockerfile             the site image: build, then nginx
  nginx.conf             the image's one mapping: 404 → /404.html
```

**Serving.** `npm run website:build` renders into `website/dist/` — `/`, `/blog/` and its
pages, `/404.html`, `/rss.xml`, `/sitemap.xml` — and `npm run website` serves that
folder at http://localhost:5185/ (`-- --port`, `-- --lan`). Content is deliberately not
in this repository: `POSTS_DIR` points at the posts (default `website/posts`) and
`SITE_OUT` at the output (default `website/dist`), so a deploy renders a host directory
into a host directory. A path the folder does not have gets `404.html` with a 404
status, from that server and from the image's nginx. A page no longer opens straight
from disk: the stylesheet is bundled and the typeface is the app's own `.woff2`, which
is the price of one token source. `npm run website:publish` runs the same build in the
site's `build` stage and writes it where nginx is already serving it — the site image is
nginx and a config, never a rebuild per post. See `docs/deploy.md`.

**What the image may read.** The build context is the repo root, but the image is not the
repo: the `build` stage copies the app files the pages render through — the token sheet,
the typeface, `src/lib/markSvg.js`, `src/components/IntegrationMark.vue` and the two icons
that component bundles — one named `COPY` per file. A page that imports one more app file
fails the image build rather than the local render, so `tests/unit/website-image.test.cjs`
reads those imports and names the missing `COPY` in `npm test` first.

---

## 1. What the site has to do

Entity is a local-first workspace for agent CLIs. A visitor arrives with one of three
questions, and every screen answers one of them:

1. **What is this?** An app that keeps the assistants, files and receipts I already have.
2. **Do I believe it?** It runs real processes, keeps real files, reports real prices.
3. **What does it look like, and how do I start?** One download, no account.

The page answers them in that order: hero → eight harnesses → the instruction file →
conversations → the receipt → workspaces → six screens → files → cost → where it fits →
download. Nothing is asked for before it is earned; the only form-shaped thing on the page
is a download card.

**The one design decision.** The page is a *document*, not a deck: a sticky index rail on
the left, hairline rules between sections, numbered sections in mono, and facts set in
mono. That structure is the app's own — panels, rules, mono facts — lifted to page scale.
It is why the page looks like the product without a single decorative gradient card.

---

## 2. Voice

Straight from `README.md` and `DESIGN.md`: short, plain, a fact rather than an
instruction. No exclamation marks, no "supercharge", no "imagine if". A sentence earns its
place by stating something the app actually does.

- Headings are claims: *The instruction is a file.* *Nothing is simulated.* *Rooms, not
  projects.* *Files, not a server.*
- Captions name the decision, not the pixels: "A real turn: the answer, the steps that
  produced it, and the dock that sent it."
- Numbers are always mono and always labelled with what reported them: "Figures are what
  each harness reported."
- The awkward row is shown, not hidden: a run that failed because the CLI was not signed
  in gets its own row in the cost ledger.

---

## 3. Tokens

Every colour, radius, font and semantic value comes from `src/styles/tokens.css`, which
`site.css` imports: one source, so a change in the app reaches the page with no copy to
keep in step. `src/styles/shell.css` — the app's `#app`, `.main-scroll` and `.view`
layout — is deliberately not imported, because this page is a document that scrolls
itself, not a window with a scroll column inside it. Nothing on the page introduces a
new colour.

| token | light | dark |
| --- | --- | --- |
| `--bg` | `#ffffff` | `#151411` |
| `--surface` | `#f9f8f5` | `#1d1b17` |
| `--surface-2` | `#f3f1ec` | `#27241e` |
| `--ink` / `--ink-2` | `#0a0a0a` / `#3d3f42` | `#f2eee4` / `#c7c2b6` |
| `--muted` | `#6b6e73` | `#948d80` |
| `--border` / `--border-strong` | `#e3e2dd` / `#d3d1c9` | `#33302a` / `#4c463c` |
| `--accent` / `--accent-soft` / `--accent-ink` | `#f8b956` / `#ffeed1` / `#7a5005` | `#f8b956` / `#3a2e17` / `#ffd88a` |
| `--on-accent` | `#2a2208` | `#171407` |
| `--late` / `--late-soft` | `#9c5606` / `#fbf0de` | `#edab63` / `#2c2116` |
| `--ok-ink` | `#277544` | `#58b575` |
| radii | `2 · 4 · 8 · 10 · 12 · 16 · 20 · pill` | same |

The one addition is the **night band** for the download section: `#151411` /
`#1d1b17` / `#33302a` — the app's own dark values, used inside a light page. It gives the
last screen a different ground without inventing a colour.

Themes follow the app: `data-theme` on `<html>`, the system preference on first load, the
choice remembered in `localStorage['entity-site-theme']`. The toggle is in the top bar and
announces its state with `aria-pressed`.

### The site's own scale

The app's type ladder tops out at 30px, which is right for a window and wrong for a page.
The site adds a display ladder and nothing else:

| token | value | used for |
| --- | --- | --- |
| `--t-display` | `clamp(38px, 4.9vw, 64px)` | the h1 |
| `--t-h2` | `clamp(26px, 2.7vw, 37px)` | section headings |
| `--t-h3` | `clamp(17px, 1.5vw, 20px)` | (available, unused at page level) |
| `--t-lede` | `clamp(17px, 1.3vw, 19.5px)` | the hero paragraph, section sub-lines |
| `--t-body` | `15px` | body |
| `--t-small` | `13.5px` | dense prose, bullets, card copy is `13px` |
| `--t-micro` | `10.5px` | mono labels, eyebrows, facts |

Weights: 600 for headings and lead-ins, 400 for everything else. Letter-spacing tightens
as size grows (`-.028em` on the h1, `-.022em` on h2), and every mono label is uppercase
with `.11–.16em` of tracking.

---

## 4. Grid

- Page: `max-width: 1240px`, `28px` inline gutters → `20px` under 720px.
- Top bar: a floating glass pill — fixed `14px` from the top, `1240px` wide at most, `52px`
  tall, translucent `--bg` over a `16px` blur with one hairline ring; after 8px of scroll
  the glass densifies, the shadow lifts and the pill narrows to 98.5%. It sits above the
  document, so every page carries its own top offset (`140px` on the hero, `120px` on the
  blog and the 404).
- Body: `208px | 904px` with a `72px` gap. The left column is a sticky index — the page's
  spine, and the only navigation besides the top bar.
- Sections: `78px` of vertical padding, a hairline above each one, `scroll-margin-top`
  matching the sticky chrome so an anchored heading is never hidden.
- Splits: two equal columns (`52px` gap) for a shot beside prose; one wide shot followed
  by a two-column detail row for the conversation section.

Ink measure: headings `max-width: 660px`; prose columns are the grid column itself, with a
`12px` right rag so a line that fills the measure does not read as clipped by the page
edge.

---

## 5. Section by section

### Hero
Two columns: the claim on the left, the app on the right. The h1 is the README's own line.
The four facts (`Harnesses 8 agent CLIs`, `Platforms macOS · Windows · Linux`,
`Licence AGPL-3.0`, `Account None needed`) are the objection-handling, set as a spec sheet
with hairlines rather than as icons.

The primary button carries two lines — the platform and the build size — because the
question behind a download click is "is this the right file for me?" The secondary is
*See it work*, which scrolls to the first section instead of opening a video.

The product shot is a window: a 30px title strip with three dots, a mono path
(`northwind-studio`) and a right-hand note (`six assistants · one folder`). It is not a
tilted mockup or a floating card — it is framed the way the app frames a panel.

### Harness strip
"It does not ship a model" — the eight CLIs, each as a pill with the mark, the product
name and the binary (`claude`, `codex`, `opencode`, `gemini`, `pi`, `ollama`, `hermes`,
`agy`). This is the strip that makes the product legible in five seconds: it is a
workspace for the tools you already run.

### 01 · The instruction is a file
A code panel (`northwind-studio / entities / brand-writer.md`) with the real frontmatter
and body of an entity, beside three facts: any editor, any version, any person. The panel
uses the app's `--surface` and `--mono`; keys are `--accent-ink`, comments `--muted`.
Nothing is syntax-highlighted beyond keys, headings and prose — the app has no rainbow
code theme, so neither does the page.

### 02 · Conversations you can re-read
The widest shot on the page (904px) because this is the claim that needs proof. Under it,
a two-column row: a *folded turn* panel (the app's own step list: thought, read, write,
durations) and three bullets — a mention leaves a session, `spawn 4` fans one instruction
out to four runs, an answer can be kept as a file.

### 03 · Nothing is simulated
The timeline shot beside a receipt: process, exit code, transcript, config. The last line
is the honest failure: "When a machine has no binary or no signed-in session, the row says
so before you spend a turn on it."

### 04 · Rooms, not projects
Prose and a folder tree (`entities/`, `skills/`, `mcp.json`, `chats/`, `artifacts/`,
`runs/`) beside the workspace picker. The tree is the argument: a workspace is a directory,
so it can be copied, exported, or shared.

### 05 · One screen per job
Six cards, two by two: Skills, Machines, Artifacts, Connectors, Learning, Activity. Each is
a real screenshot (16:10 crop of the app) and one sentence. Under the grid, one mono line
carries the keyboard facts: `⌘K` opens everything, `⌘/` searches the list in front of you.
The screenshots repeat the app's own left rail — deliberate: it says *same app, six jobs*.

### 06 · Files, not a server
A panel on `--surface-2` with a `--r-xl` corner — the page's version of an app panel —
holding three cards: no database, no lock-in, no upload. This is the section a
self-hoster forwards to their team.

### 07 · What a run costs
Usage shot beside a four-row ledger. Two columns only (run + reported cost) with the
harness, duration and tokens in a mono sub-line, because five columns at 406px is a table
that clips. The failed row is tinted `--late-soft` and reads `not signed in` — a failure is
data, not a gap.

### 08 · Where it fits
Five rows: campaigns & budgets, research memos, support inboxes, travel, code. Each row is
a use case, a sentence, and the harnesses it usually runs on, in mono at the right. This
replaces the testimonial block the page deliberately does not have — no invented quotes.

### Download
The night band. Four platform cards, the macOS arm64 build in `--accent` as the default.
Release facts (`4.2.1 · 118 MB`) sit in mono under the platform name. A mono requirement
line anchors the left column; a full-width footnote carries the "wire this to the latest
release" note and the link to all builds.

### Footer
Wordmark, one-line description, licence, and four link columns (Product, Docs, Community,
Legal). The bottom line is mono: `© 2026 entity` / `no account · no dashboard to maintain`.

---

## 6. Blog

A post is a Markdown file: `website/posts/<slug>.md`, a frontmatter block, then the body.
`title`, `description` and `date` are required; `category` (one label) and `tags` (a
comma list, because the parser has no list shape) are optional.

```
---
title: Migrating from Multica
description: one sentence — the meta description and the row's subtitle
date: 2026-12-14
category: Migration
tags: multica, migration, workspaces
---
```

`npm run website:build` renders it: `scripts/build-blog.mjs` parses that block, runs the
body through `marked`, drops the one `# ` heading the page repeats itself, and prerenders
`/blog/<slug>.html` through the same `SiteLayout` the home page mounts. Each post gets its
own `<title>`, description, canonical and `og:*`/Twitter tags (`og:type` `article`, plus
`article:published_time`, `article:section` and one `article:tag` per tag); `/blog/` is
the index, newest first, and `/rss.xml` the feed. Absolute URLs come from `WEBSITE_URL`
and default to a reserved example domain.

**Categories and tags are pages, not just metadata.** Every label a post carries becomes a
hub — `/blog/category/<slug>/`, `/blog/tag/<slug>/` — with its own title, description and
canonical, because a search result should land on "everything about X" rather than on the
whole archive. The index lists both, with the count each one holds, so every hub is one
click from the front of the blog; a post carries its own as chips under the lede. Labels
slug the same way (`MCP servers` and `mcp-servers` are one hub) and exist only while a
post carries them — there is no taxonomy file to keep in step.

The body is the one place on the site that is read rather than skimmed: a 68ch measure,
heading rhythm, and code, table and quote styling, all drawn from the app's tokens. Dates
are mono, like every other fact here.

The index is paginated at twenty rows — `/blog/`, then `/blog/page/2/` — because one
page listing thousands of posts is a megabyte of HTML and a slow paint; a busy hub
paginates the same way under its own path. The feed keeps the newest fifty and carries
each post's labels as `<category>`; `sitemap.xml` lists every page, every hub and every
post, with the newest date in each as its `lastmod`. Generated images are not in the
build at all: they live in `MEDIA_DIR`
and are served at `/blog/media/…` with a one-year immutable cache, named by content hash
so a URL never changes its bytes.

A new *page* is a new folder with an `index.html` — the entry list is a glob of every
`.html` under `website/`. The blog needs no config change at all: drop in a file, build.

---

## 7. Motion

Four behaviours, all of them small enough to be invisible when they fail:

| where | what |
| --- | --- |
| Top bar | the glass densifies, the shadow lifts and the pill narrows to 98.5% after 8px of scroll |
| Sections | `.reveal` rises 10px and fades in once, 500ms, `cubic-bezier(.22,.61,.36,1)` |
| Rail | the current section's link turns `--ink` with a 2px `--accent` left rule |
| Copy | the code panel's Copy button reads `Copied` for 1.6s |

`prefers-reduced-motion: reduce` removes the transform and the transition and reveals
everything immediately. No parallax, no scroll-jacking, no cursor effects.

---

## 8. Narrow screens

| breakpoint | what changes |
| --- | --- |
| 1180px | hero becomes one column; splits stack; the rail turns into a sticky horizontal chip strip under the top bar, with a mask fade that says "there is more to scroll" |
| 940px | top nav hides (the sticky chip strip carries in-page navigation); download and footer go single-column; use-case rows lose their right-hand mono column's width |
| 720px | gutters 20px; the six cards become one column at 16:10; download cards stack; footer columns 2×2 |
| 520px | hero buttons go full width; the primary's label and sub-label centre |
| 366px | the fact sheet drops to one column |

The top bar keeps three things at every width: the mark, the theme toggle and Download.
No hamburger, because everything it would hold is already in the chip strip or the footer.

---

## 9. Accessibility

- Heading order is `h1` → `h2` per section → `h3` per card/fact. No skipped levels.
- The rail and footer are `<nav>` with labels; the ledger uses `role="table"` with
  column headers; images carry descriptive `alt` text.
- Focus is always visible: a 2px `--field-edge` ring with a 2px offset, never removed.
- Body text contrast (measured): `--ink-2` on `--bg` 10.6:1, `--muted` on `--bg` 5.1:1,
  `--muted` on `--surface-2` 4.5:1, `--accent-ink` on `--accent-soft` 6.2:1, `--on-accent`
  on `--accent` 9.1:1, the failed row's `--late` on `--late-soft` 5.0:1. Mono labels are
  `--muted`, never lighter.
- The night band flips its own `--ink`/`--muted` pair so the same components keep working.
- `⌘K` / `⌘/` are shown as `<kbd>`; nothing on the page requires a keyboard chord.
- The theme toggle has `aria-pressed` and a label that follows the current theme.

---

## 10. Imagery rules

All product imagery is a real 1440×1000 capture from `docs/assets` — no redrawn UI, no
fake data. That has three consequences worth keeping:

1. A shot is never stretched: `width: 100%`, `height: auto`, inside a framed window.
2. A card crops (16:10, `object-fit: cover`, `object-position: 50% 0`) and never zooms.
3. The screenshots show a light app even in dark theme. That is honest — the app ships
   light screenshots — and the frame's own border absorbs the jump in brightness.

**A shot is a still first, a recording second.** Each figure is `components/Shot.vue`:
`public/assets/shots/<name>.poster.webp` is the capture's settled last frame and the
`img` the page ships, `<name>.webp` beside it is the 5–7 s loop, and `src/site.js` fetches
the loop only when the figure comes within a screen of the viewport. The pair is the
repository's own convention for an animated WebP (`docs/assets/README.md`); the site's
stills are WebP rather than that convention's JPEG because the page already requires
WebP. `prefers-reduced-motion: reduce` never swaps, so a loop is required motion, not
decoration.

Budget, checked by `tests/unit/website-seo.test.cjs`: a poster ≤ 128 kB, a recording
≤ 1024 kB, every recording paired both ways, and no file in `shots/` that no `<Shot>`
names. Ten recordings is 5.4 MB — that is the whole reason the still comes first.

Demo data is the app's demo profile: `northwind-studio`, invented assistants
(`campaign-writer`, `line-editor`, `research-assistant`), invented files. No real name,
host, token or path appears in the page's own markup.

---

## 11. Weight and the head

The page is a document with ten recordings in it, so the first paint must not wait for
any of them. Measured on the built site, before/after this section existed:

| | before | after |
| --- | --- | --- |
| front-page transfer | 5.7 MB, uncompressed | 0.49 MB raw — 0.21 MB through the image's gzip |
| image bytes at load | 5.3 MB | 98 kB (one poster, plus the marks) |
| HTML + CSS + JS | 357 kB, served uncompressed | 89 kB on the wire (26 + 10 + 53) |
| external requests | 1 (a 353 kB CDN icon for an 18 px tile) | 0 |

What keeps it there:

- **Still first, loop on demand** — §10. The front page costs one poster.
- **Every image is sized, described and deferred.** `alt`, `width`, `height`,
  `decoding="async"` on all of them; `loading="lazy"` on everything over 64 px. Only the
  26 px mark in the top bar loads eagerly, because it is the one image in the first
  viewport.
- **The typeface is preloaded.** `build-blog.mjs` finds Vite's fingerprinted
  `geist-*.woff2` and preloads it, so the display type is not a round trip behind the
  stylesheet. `font-display: swap` is the token sheet's own.
- **No third-party requests.** The last one was the Orca connector mark, fetched from a
  CDN at 353 kB for an 18 px tile; it is bundled now (`src/assets/connectors/orca.png`),
  like Maka's and Habitify's, so a built-in connector needs no network anywhere.
- **The image compresses and caches.** `website/nginx.conf` turns gzip on for HTML, CSS,
  JS, SVG and XML (nothing in front of the container is guaranteed to add it), gives
  fingerprinted bundles a year and `immutable`, hand-named assets a week, and documents
  `no-cache` — a page names the bundles it was built with, so a cached document is a
  document pointing at files that are gone.

### The head

Every page — the front page, each post, each hub, the blog index, the 404 — is written by
`scripts/site-head.mjs`, so a crawler reads the same facts wherever it lands:

- `canonical`, `og:url`, `og:site_name`, `og:locale` and the full `og:*` set, with
  `og:image` absolute (a relative one is ignored by every crawler).
- `twitter:card` is `summary_large_image` because the card exists:
  `public/assets/og.png`, 1200×630, drawn from this page's own tokens and typeface by
  `npm run website:og`. A post has no image of its own and shares it rather than shipping
  a blank preview.
- Structured data: `WebSite` + `SoftwareApplication` (licence, repository, a zero price)
  on the front page; `BlogPosting` + `BreadcrumbList` on a post; `CollectionPage` with an
  `ItemList` on the index and every hub.
- `robots.txt` with the `Sitemap:` line, written by the same build; `/404.html` is
  `noindex` and carries no canonical or card, because a 404 is not a page to find, link
  or share.
- The title, the description and the theme colours live in `website/index.html` and are
  read back out of it by the build — the one thing that file cannot know is `WEBSITE_URL`,
  which is why the canonical and the card are appended during the build rather than
  written there twice.

---

## 12. Still open

- **Real links.** Docs, changelog, licence and security link into the repository,
  `Migrating from Multica` links to its own post, and the four download cards point at the
  releases page. The release facts (`4.2.1`, sizes) are still illustrative and marked as
  such on the page.
- **Screenshots for later features.** `Automations`, `News`, `Goals`, `MCP` and the command
  palette have no current 1440×1000 shot; the palette card was replaced by Activity for
  this reason. Five more shots would fill the sixth card honestly.
- **A dedicated download page.** The band is designed to be the whole story, but a
  `/download` page (checksums, older versions, system requirements) will be wanted, and can
  reuse the night band's card, the mono facts and the requirement line.
- **No page for docs.** The docs live outside this design; the top bar links out.
- **No dark-app screenshots.** If the app ever ships dark screenshots, the dark theme can
  show them; today it shows the light ones.
- **No copy for pricing or a hosted plan.** Entity is AGPL-3.0 and local; if a paid tier
  appears, the nav needs a fifth item and the hero a second fact.
