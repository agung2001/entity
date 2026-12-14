import path from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

const SITE = fileURLToPath(new URL('.', import.meta.url))

/* The prerender half of `npm run website:build`: `src/ssr.js` compiled to
   `.ssr/ssr.js`, which `scripts/build-blog.mjs` imports in Node. Vue and
   `@vue/server-renderer` stay external, so it runs against the installed copy. */
export default defineConfig({
  root: SITE,
  plugins: [vue()],
  resolve: {
    /* the same `@/` the client build and the app use */
    alias: { '@': path.join(SITE, '..', 'src') },
  },
  build: {
    ssr: 'src/ssr.js',
    outDir: '.ssr',
    emptyOutDir: true,
  },
})
