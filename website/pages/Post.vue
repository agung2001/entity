<script setup>
defineProps({ post: { type: Object, required: true } })
</script>

<template>
  <article class="wrap post">
    <a class="post-back" href="/blog/">← All posts</a>
    <p class="date"><time :datetime="post.date">{{ post.label }}</time></p>
    <h1>{{ post.title }}</h1>
    <p class="lede">{{ post.description }}</p>

    <p v-if="post.category || post.tags.length" class="post-meta">
      <a v-if="post.category" class="chip" :href="`/blog/category/${post.category.slug}/`">{{ post.category.label }}</a>
      <a v-for="tag in post.tags" :key="tag.slug" class="chip" :href="`/blog/tag/${tag.slug}/`">#{{ tag.label }}</a>
    </p>

    <!-- v-html over Markdown this repository owns (`website/posts/`), never over input. -->
    <div class="post-body" v-html="post.html" />
  </article>
</template>
