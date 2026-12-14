<script setup>
import Header from '../components/Header.vue'
import Footer from '../components/Footer.vue'
import '../site.css'
</script>

<template>
  <a class="skip" href="#main">Skip to content</a>
  <Header />
  <main id="main">
    <slot />
  </main>
  <Footer />
</template>
