<script setup>
defineProps({
  posts: { type: Array, default: () => [] },
  page: { type: Number, default: 1 },
  pages: { type: Number, default: 1 },
})

const pageHref = (n) => (n === 1 ? '/blog/' : `/blog/page/${n}/`)
</script>

<template>
  <section class="wrap blog">
    <p class="eyebrow"><span class="pip"></span>Writing</p>
    <h1>Blog</h1>
    <p class="lede">Notes from building a local workspace for AI agents.</p>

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

    <nav v-if="pages > 1" class="pager" aria-label="Blog pages">
      <a v-if="page > 1" class="btn btn-ghost" :href="pageHref(page - 1)" rel="prev">← Newer</a>
      <span class="pager-count">{{ page }} / {{ pages }}</span>
      <a v-if="page < pages" class="btn btn-ghost" :href="pageHref(page + 1)" rel="next">Older →</a>
    </nav>
  </section>
</template>
