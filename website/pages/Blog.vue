<script setup>
defineProps({ posts: { type: Array, default: () => [] } })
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
  </section>
</template>
