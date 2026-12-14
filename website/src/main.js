import { createApp, h } from 'vue'
import SiteLayout from '../layouts/SiteLayout.vue'
import Home from '../pages/Home.vue'

/* One entry, one page component. A second page adds `website/<path>/index.html`
   plus `website/src/pages/<Name>.vue` and its own file here — the entry list in
   `vite.config.js` is a glob, so the config does not change. */
createApp({ render: () => h(SiteLayout, null, { default: () => h(Home) }) }).mount('#app')

/* ponytail: `site.js` is one DOM script, not five composables — it reads
   `#theme-btn`, `.rail-nav a` and `.reveal` off the rendered tree, so it has to
   run after mount, which is why this is a dynamic import and not a static one.
   Move the behaviours into composables when a second interactive page needs to
   share one. */
import('./site.js')
