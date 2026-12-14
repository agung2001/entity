import { readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

const SITE = fileURLToPath(new URL('.', import.meta.url))

/* Every `.html` under `website/` is an entry: `/` today, `/docs/` or `/blog/…`
   tomorrow, without touching this file. `dist/` is the output and is skipped.
   `src/blog.js` is the second entry: it is the behaviour script for the
   prerendered blog pages, which have no `main.js` of their own. */
function htmlEntries(dir, found = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name !== 'dist' && entry.name !== 'node_modules') {
        htmlEntries(path.join(dir, entry.name), found)
      }
    } else if (entry.name.endsWith('.html')) {
      found.push(path.join(dir, entry.name))
    }
  }
  return found
}

/* ponytail: a multi-page site without vue-router — each page is its own
   document, so there is no history fallback to get wrong. */
export default defineConfig({
  root: SITE,
  base: '/',
  plugins: [vue()],
  resolve: {
    /* The site reuses what the app already draws — the cast and the connector
       marks — so the app's own `@/` imports resolve here too. */
    alias: { '@': path.join(SITE, '..', 'src') },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    manifest: true,
    rollupOptions: {
      input: {
        ...Object.fromEntries(
          htmlEntries(SITE).map((file) => [
            path.relative(SITE, file).replace(/\.html$/, '').split(path.sep).join('-'),
            file,
          ]),
        ),
        blog: path.join(SITE, 'src', 'blog.js'),
      },
    },
  },
  server: {
    /* The site is not the app: it keeps its own port so both can run. */
    port: 5185,
  },
})
