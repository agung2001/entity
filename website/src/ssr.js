import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import SiteLayout from '../layouts/SiteLayout.vue'
import Home from '../pages/Home.vue'
import Blog from '../pages/Blog.vue'
import NotFound from '../pages/NotFound.vue'
import Post from '../pages/Post.vue'
import Download from '../pages/Download.vue'

/* Prerender entry. It renders the layout, never a document: the `<html>`, the
   head and the stylesheet/script tags are added by `scripts/build-blog.mjs`,
   which is the only place that knows where the client build put its files. */
function renderPage(page, props) {
  return renderToString(
    createSSRApp({ render: () => h(SiteLayout, null, { default: () => h(page, props) }) }),
  )
}

export const renderHome = () => renderPage(Home)
/* One list renderer for the blog index and every category and tag hub: the page
   only passes its own heading, lede and path, so the three cannot look different. */
export const renderPostList = (page) => renderPage(Blog, page)
export const renderNotFound = () => renderPage(NotFound)
export const renderPost = (post) => renderPage(Post, { post })
export const renderDownload = () => renderPage(Download)
