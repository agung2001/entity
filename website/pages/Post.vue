<script setup>
import EntityMark from '../components/EntityMark.vue'
import DownloadHero from '../components/DownloadHero.vue'

defineProps({ post: { type: Object, required: true } })
</script>

<template>
  <article class="post">
    <header class="post-hero">
      <div class="post-cast" aria-hidden="true">
        <EntityMark class="post-ent post-ent-a" shape="leaf" color="mint" mood="😄" :width="54" />
        <EntityMark class="post-ent post-ent-b" shape="hex" color="orchid" mood="😎" :width="48" />
        <EntityMark class="post-ent post-ent-c" shape="crystal" color="sky" :width="52" />
        <EntityMark class="post-ent post-ent-d" shape="blob" color="lime" :width="54" />
      </div>

      <div class="wrap post-hero-in">
        <nav class="breadcrumbs" aria-label="Breadcrumb">
          <ol>
            <li><a href="/">Home</a></li>
            <li><a href="/blog/">Blog</a></li>
            <li v-if="post.category"><a :href="`/blog/category/${post.category.slug}/`">{{ post.category.label }}</a></li>
            <li aria-current="page">{{ post.title }}</li>
          </ol>
        </nav>
        <p class="date"><time :datetime="post.date">{{ post.label }}</time></p>
        <h1>{{ post.title }}</h1>
        <p class="lede">{{ post.description }}</p>

        <p v-if="post.category || post.tags.length" class="post-meta">
          <a v-if="post.category" class="chip" :href="`/blog/category/${post.category.slug}/`">{{ post.category.label }}</a>
          <a v-for="tag in post.tags" :key="tag.slug" class="chip" :href="`/blog/tag/${tag.slug}/`">#{{ tag.label }}</a>
        </p>
      </div>
    </header>

    <div class="wrap post-content">
      <!-- v-html over Markdown this repository owns (`website/posts/`), never over input. -->
      <div class="post-body" v-html="post.html" />
    </div>
  </article>

  <DownloadHero />
</template>
