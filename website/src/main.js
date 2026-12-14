import { createApp, createSSRApp, h } from 'vue'
import SiteLayout from '../layouts/SiteLayout.vue'
import Home from '../pages/Home.vue'

/* One entry, one page component. A second page adds `website/<path>/index.html`
   plus its own file here — the entry list in `vite.config.js` is a glob, so the
   config does not change. */
const root = { render: () => h(SiteLayout, null, { default: () => h(Home) }) }
const app = document.getElementById('app')

/* The built page arrives with this markup already in `#app`, so the browser
   hydrates it. `npm run website:dev` serves the document without a prerender
   step, so there it is a plain mount — the same tree either way. */
;(app.firstChild ? createSSRApp(root) : createApp(root)).mount(app)

/* ponytail: `site.js` is one DOM script, not five composables — it reads
   `#theme-btn`, `.rail-nav a` and `.reveal` off the rendered tree, so it has to
   run after mount, which is why this is a dynamic import and not a static one.
   Move the behaviours into composables when a second interactive page needs to
   share one. */
import('./site.js')
