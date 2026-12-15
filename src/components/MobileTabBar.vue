<script setup>
/**
 * The phone tab bar — the destinations the rail carries on a desktop window, in
 * the thumb zone. Two of them (Entities, Artifacts) are panels, not routes:
 * tapping one opens its list in the drawer, the same way the rail opens it
 * beside the page.
 *
 * The bar is one horizontal scroller, not nine squeezed cells. Nine destinations
 * at 320 px would be 35 px each — narrower than the 44 px a thumb needs and too
 * narrow for any word — so the track keeps a readable cell and the groups are
 * reached by a swipe. The active cell is scrolled into view when the route
 * changes; nothing is hidden behind the breakpoint any more (News used to yield
 * its cell to Tasks).
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import NavIcon from '@/components/NavIcon.vue'
import { hub } from '@/stores/hub'
import { isActive as isActiveNav, linkFor, navGroups } from '@/lib/nav'

const route = useRoute()
const router = useRouter()
const track = ref(null)
const groups = computed(() => navGroups())

function isActive(item) {
  return isActiveNav(item, route)
}

/* Re-tapping the tab you are already on opens that section's list — the drawer
   is the second tier, so on /overview this is the only way in without the
   appbar. A different tab is a plain navigation, and the route watch in
   AppRail clears the drawer for us. */
function onTab(item, event) {
  if (isActive(item)) {
    event.preventDefault()
    hub.rail.drawer = true
    return
  }
  hub.rail.entities = false
  hub.rail.artifacts = false
}

function openPanel(item) {
  /* On a page with no second tier there is no drawer to open: the tap lands on
     the section's own page, with the URL — not a flag — deciding what is current. */
  if (route.meta.rail === false) {
    hub.rail.entities = false
    hub.rail.artifacts = false
    hub.rail.drawer = false
    if (item.panel === 'artifacts') {
      router.push({ name: 'artifacts', params: { workspace: hub.workspace } })
    }
    return
  }
  hub.rail.entities = item.panel === 'entities'
  hub.rail.artifacts = item.panel === 'artifacts'
  hub.rail.drawer = true
}

/* A swiped track can park the current destination off screen after a deep link
   or Back, so the bar follows the route. Measure both rects: `offsetLeft` is
   relative to the nearest positioned ancestor (`.tabbar` is fixed), not to the
   scrolling content. */
function revealActive() {
  nextTick(() => {
    const el = track.value?.querySelector('.tab[aria-current="page"]')
    if (!el || !track.value) return
    const cell = el.getBoundingClientRect()
    const box = track.value.getBoundingClientRect()
    const delta = cell.left - box.left - (box.width - cell.width) / 2
    track.value.scrollTo({ left: Math.max(0, track.value.scrollLeft + delta), behavior: 'smooth' })
  })
}

onMounted(revealActive)
watch(() => route.fullPath, revealActive)
</script>

<template>
  <nav class="tabbar" aria-label="Sections">
    <div ref="track" class="tab-track">
      <template v-for="(group, groupIndex) in groups" :key="group.id">
        <span v-if="groupIndex" class="tab-sep" aria-hidden="true"></span>
        <div class="tab-group" role="group" :aria-label="group.label">
          <template v-for="item in group.items" :key="item.view">
            <router-link
              v-if="item.name"
              class="tab"
              :data-nav="item.view"
              :to="linkFor(item)"
              :aria-current="isActive(item) ? 'page' : undefined"
              @click="onTab(item, $event)"
            >
              <NavIcon :name="item.icon" />
              <span class="tab-lb">
                <span class="tab-lb-full">{{ item.label }}</span>
                <!-- A 62 px cell still cannot spell `Configurations`; the short
                     word is the tab bar's own, and the rail keeps the full one. -->
                <span class="tab-lb-short">{{ item.short || item.label }}</span>
              </span>
              <span v-if="item.count && item.count()" class="rail-badge tab-n">{{ item.count() }}</span>
            </router-link>
            <button
              v-else
              class="tab"
              type="button"
              :data-nav="item.view"
              :aria-current="isActive(item) ? 'page' : undefined"
              @click="openPanel(item)"
            >
              <NavIcon :name="item.icon" />
              <span class="tab-lb">
                <span class="tab-lb-full">{{ item.label }}</span>
                <span class="tab-lb-short">{{ item.short || item.label }}</span>
              </span>
              <span v-if="item.count && item.count()" class="rail-badge tab-n">{{ item.count() }}</span>
            </button>
          </template>
        </div>
      </template>
    </div>
  </nav>
</template>
