<script setup>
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
</script>

<template>
  <section class="wrap blog">
    <p class="eyebrow"><span class="pip"></span>{{ eyebrow }}</p>
    <h1>{{ title }}</h1>
    <p class="lede">{{ lede }}</p>

    <ul v-if="posts.length" class="posts">
      <li v-for="post in posts" :key="post.slug">
        <a :href="`/blog/${post.slug}.html`">
          <time class="date" :datetime="post.date">{{ post.label }}</time>
          <b>{{ post.title }}</b>
          <span>{{ post.description }}</span>
        </a>
      </li>
    </ul>
    <p v-else class="empty">Nothing published yet.</p>

    <nav v-if="pages > 1" class="pager" aria-label="Pages">
      <a v-if="page > 1" class="btn btn-ghost" :href="pageHref(page - 1)" rel="prev">← Newer</a>
      <span class="pager-count">{{ page }} / {{ pages }}</span>
      <a v-if="page < pages" class="btn btn-ghost" :href="pageHref(page + 1)" rel="next">Older →</a>
    </nav>

    <nav v-if="categories.length" class="taxonomy" aria-label="Categories">
      <p class="taxonomy-h">Categories</p>
      <div class="taxonomy-row">
        <a v-for="item in categories" :key="item.slug" :href="`/blog/category/${item.slug}/`">
          {{ item.label }} <span>{{ item.count }}</span>
        </a>
      </div>
    </nav>

    <nav v-if="tags.length" class="taxonomy" aria-label="Tags">
      <p class="taxonomy-h">Tags</p>
      <div class="taxonomy-row">
        <a v-for="item in tags" :key="item.slug" :href="`/blog/tag/${item.slug}/`">
          #{{ item.label }} <span>{{ item.count }}</span>
        </a>
      </div>
    </nav>
  </section>
</template>
