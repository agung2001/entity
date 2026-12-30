<script setup>
import EntityMark from '../components/EntityMark.vue'
import DownloadHero from '../components/DownloadHero.vue'

const props = defineProps({
  posts: { type: Array, default: () => [] },
  page: { type: Number, default: 1 },
  pages: { type: Number, default: 1 },
  eyebrow: { type: String, default: 'Writing' },
  title: { type: String, default: 'Blog' },
  lede: { type: String, default: 'Notes from building a local workspace for AI agents.' },
  basePath: { type: String, default: '/blog/' },
  categories: { type: Array, default: () => [] },
  tags: { type: Array, default: () => [] },
})

const pageHref = (n) => (n === 1 ? props.basePath : `${props.basePath}page/${n}/`)
const isHub = () => props.basePath !== '/blog/'
const isActive = (kind, slug) => props.basePath === `/blog/${kind}/${slug}/`

/* Each post carries one of the cast, picked from its slug so the row keeps the
   same character between builds. Every one carries a mood badge. */
const CAST = [
  { shape: 'leaf', color: 'mint', mood: '😄' },
  { shape: 'hex', color: 'orchid', mood: '😎' },
  { shape: 'crystal', color: 'sky', mood: '🧠' },
  { shape: 'blob', color: 'lime', mood: '🤩' },
  { shape: 'flower', color: 'ember', mood: '😴' },
  { shape: 'cloud', color: 'sun', mood: '😄' },
  { shape: 'house', color: 'orchid', mood: '😎' },
  { shape: 'star', color: 'mint', mood: '🤩' },
]
function postCast(post) {
  const seed = [...post.slug].reduce((sum, ch) => sum + ch.charCodeAt(0), 0)
  return CAST[seed % CAST.length]
}
</script>

<template>
  <article class="blog">
    <header class="blog-hero">
      <div class="wrap blog-hero-in">
        <p class="eyebrow"><span class="pip"></span>{{ eyebrow }}</p>
        <h1>{{ title }}</h1>
        <p class="lede">{{ lede }}</p>
        <p v-if="pages > 1" class="blog-page-mark">Page {{ page }} / {{ pages }}</p>
      </div>
    </header>

    <div class="wrap blog-layout">
      <div class="blog-main">
        <ul v-if="posts.length" class="posts">
          <li v-for="(post, i) in posts" :key="post.slug">
            <a :href="`/blog/${post.slug}.html`">
              <span class="post-row-meta">
                <time class="date" :datetime="post.date">{{ post.label }}</time>
                <span v-if="post.category" class="post-row-cat">{{ post.category.label }}</span>
              </span>
              <EntityMark class="post-row-ent" v-bind="postCast(post)" :width="58" :style="{ '--d': `${-0.45 * i}s` }" />
              <b>{{ post.title }}</b>
              <span class="post-desc">{{ post.description }}</span>
              <span v-if="post.tags && post.tags.length" class="post-row-tags">
                <span v-for="tag in post.tags" :key="tag.slug">#{{ tag.label }}</span>
              </span>
              <span class="post-arrow" aria-hidden="true">→</span>
            </a>
          </li>
        </ul>
        <p v-else class="empty">Nothing published yet.</p>

        <nav v-if="pages > 1" class="pager" aria-label="Pages">
          <a v-if="page > 1" class="btn btn-ghost" :href="pageHref(page - 1)" rel="prev">← Newer</a>
          <span class="pager-count">{{ page }} / {{ pages }}</span>
          <a v-if="page < pages" class="btn btn-ghost" :href="pageHref(page + 1)" rel="next">Older →</a>
        </nav>
      </div>

      <aside class="blog-side" aria-label="Filter posts">
        <div class="filter-card">
          <div class="filter-head">
            <p class="filter-title">
              <svg class="filter-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>
              <span class="filter-h">Filter</span>
            </p>
            <a v-if="isHub()" class="filter-clear" href="/blog/">Clear ×</a>
          </div>

          <nav class="filter-group" aria-label="Categories">
            <p class="filter-label">Category</p>
            <ul class="filter-list">
              <li>
                <a href="/blog/" :class="{ 'is-active': !isHub() }" :aria-current="!isHub() ? 'page' : null">
                  <span class="filter-name">All posts</span>
                </a>
              </li>
              <li v-for="item in categories" :key="item.slug">
                <a :href="`/blog/category/${item.slug}/`"
                   :class="{ 'is-active': isActive('category', item.slug) }"
                   :aria-current="isActive('category', item.slug) ? 'page' : null">
                  <span class="filter-name">{{ item.label }}</span>
                  <span class="filter-count">{{ item.count }}</span>
                </a>
              </li>
            </ul>
          </nav>

          <nav v-if="tags.length" class="filter-group" aria-label="Tags">
            <p class="filter-label">Tags</p>
            <div class="filter-tags">
              <a v-for="item in tags" :key="item.slug" :href="`/blog/tag/${item.slug}/`"
                 :class="{ 'is-active': isActive('tag', item.slug) }"
                 :aria-current="isActive('tag', item.slug) ? 'page' : null">
                <span>#{{ item.label }}</span> <span class="filter-count">{{ item.count }}</span>
              </a>
            </div>
          </nav>
        </div>

        <div class="side-meta">
          <a class="side-rss" href="/rss.xml">
            <svg class="side-rss-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="18" r="1"/><path d="M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16"/></svg>
            <span>Subscribe via RSS</span>
            <span class="side-rss-go" aria-hidden="true">↗</span>
          </a>
        </div>
      </aside>
    </div>
  </article>

  <DownloadHero />
</template>
