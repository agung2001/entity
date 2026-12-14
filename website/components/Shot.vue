<script setup>
/* One product shot: the still the page ships, and the recording it plays when the
 * figure is a screen away.
 *
 * `name` is the file stem under `public/assets/shots/` — `<name>.poster.webp` is the
 * settled last frame of the capture, `<name>.webp` is the capture itself (5–7 s of
 * the app actually working). The pair is the repository's own convention for an
 * animated WebP (see `docs/assets/README.md`): the still is the `img`, so a client
 * that cannot play the animation — or a visitor who asked for less motion, or a
 * browser with no JavaScript — still shows the screen instead of a hole.
 *
 * `data-anim` is what `src/site.js` swaps in when the figure comes within a screen of
 * the viewport. Ten captures are 5.4 MB together and the front page used to fetch all
 * of them before the first section was read; the poster is 20–50 kB, so the page
 * starts on the still and pays for the loop only where someone is looking. The swap
 * keeps the element and its box, so nothing shifts — the browser holds the poster
 * until the animation is ready.
 */
defineProps({
  name: { type: String, required: true },
  alt: { type: String, required: true },
})
</script>

<template>
  <img
    :src="`/assets/shots/${name}.poster.webp`"
    :data-anim="`/assets/shots/${name}.webp`"
    width="1440"
    height="1000"
    loading="lazy"
    decoding="async"
    :alt="alt"
  >
</template>
