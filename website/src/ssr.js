import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import SiteLayout from '../layouts/SiteLayout.vue'
import Home from '../pages/Home.vue'
import Blog from '../pages/Blog.vue'
import NotFound from '../pages/NotFound.vue'
import Post from '../pages/Post.vue'

/* Prerender entry. It renders the layout, never a document: the `<html>`, the
   head and the stylesheet/script tags are added by `scripts/build-blog.mjs`,
   which is the only place that knows where the client build put its files. */
function renderPage(page, props) {
  return renderToString(
    createSSRApp({ render: () => h(SiteLayout, null, { default: () => h(page, props) }) }),
  )
}

export const renderHome = () => renderPage(Home)
export const renderBlogIndex = (posts, page, pages) => renderPage(Blog, { posts, page, pages })
export const renderNotFound = () => renderPage(NotFound)
export const renderPost = (post) => renderPage(Post, { post })
