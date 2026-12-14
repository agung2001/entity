<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import EntityMark from './EntityMark.vue'

/* The app's chat, replaying a turn: the composer types, the turn runs, an answer
   streams in, and one instruction spawns four runs. Every name here is the
   site's invented demo workspace; the flow is the app's own. */

const threads = [
  { id: 'spring', title: 'Spring launch note', entity: 'campaign-writer', ago: '8d ago', shape: 'blob', color: 'mint', mood: '😄' },
  { id: 'proof', title: 'Proof the catalogue', entity: 'line-editor', ago: '9d ago', shape: 'crystal', color: 'sky', mood: '' },
  { id: 'window', title: 'A line for the window card', entity: 'campaign-writer', ago: '9d ago', shape: 'pebble', color: 'orchid', mood: '😎' },
  { id: 'winter', title: 'Winter email edit', entity: 'line-editor', ago: '10d ago', shape: 'hex', color: 'ember', mood: '😴' },
  { id: 'cotton', title: 'Cotton rag suppliers', entity: 'research-assistant', ago: '12d ago', shape: 'cloud', color: 'lime', mood: '' },
  { id: 'fair', title: 'Week before the fair', entity: 'studio-manager', ago: '15d ago', shape: 'flower', color: 'orchid', mood: '🤩' },
]

const RUNS = [
  { tone: 'warm', harness: 'claude', color: 'sun', shape: 'squircle' },
  { tone: 'plain', harness: 'codex', color: 'mint', shape: 'blob' },
  { tone: 'short', harness: 'pi', color: 'sky', shape: 'pebble' },
  { tone: 'long', harness: 'gemini', color: 'orchid', shape: 'hex' },
]

/* the thread's earlier turn, always there: the demo is a live thread, not an
   empty one, so the newest turn has something to land on */
const PAST = {
  mine: 'Proof the catalogue sheet before the press run — eight pages, 180gsm, cream.',
  answer:
    'Proofed. The score line lands on the fold at 9/11, the folio mark sits a hair low on page 4, and the cream stock holds the brass rule. Fix the folio and it is ready for the press.',
}

const PROMPT =
  'Write the launch note for the spring papers. Six new sheets, the studio is in the title, and the pre-order closes on the 30th.'
const SPAWN = 'spawn 4 — one tone each: warm, plain, short, long.'
const ANSWER = [
  'Six new papers, printed by hand and pressed one sheet at a time.',
  'Each is a 200-copy run: cotton rag, brass type, warm grey ink. When the run is gone, it is gone — that is the point of a small press.',
  'Pre-orders close on the 30th. If you want the set, say so this week and we will hold one back for you.',
  '— Northwind Studio',
]

const typed = ref('')
const mine = ref('')
const spawned = ref('')
const words = ref(0)
const thinking = ref(false)
const fold = ref(false)
const runs = ref(0)
const kept = ref(false)
const live = ref(true)

const WORDS = ANSWER.join(' ').split(' ')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let alive = true
let visible = true
let observer = null
const host = ref(null)

const reduced = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

async function type(text) {
  typed.value = ''
  for (const ch of text) {
    if (!alive) return
    typed.value += ch
    await sleep(30)
  }
}

/* at rest: the finished turn, no timers — the same picture, held still */
function hold() {
  typed.value = ''
  mine.value = PROMPT
  spawned.value = SPAWN
  words.value = WORDS.length
  fold.value = true
  thinking.value = false
  runs.value = RUNS.length
  kept.value = true
  live.value = false
}

async function play() {
  if (reduced()) {
    hold()
    return
  }
  while (alive) {
    if (!visible) {
      await sleep(400)
      continue
    }
    typed.value = ''
    mine.value = ''
    spawned.value = ''
    words.value = 0
    thinking.value = false
    fold.value = false
    runs.value = 0
    kept.value = false
    live.value = true
    await sleep(600)

    /* the composer types by itself */
    await type(PROMPT)
    await sleep(420)

    /* and sends */
    mine.value = PROMPT
    typed.value = ''
    thinking.value = true
    fold.value = true
    await sleep(1100)

    /* the turn answers, a word at a time */
    thinking.value = false
    for (let i = 1; i <= WORDS.length; i++) {
      if (!alive) return
      words.value = i
      await sleep(46)
    }
    await sleep(1500)

    /* one instruction, four runs */
    await type(SPAWN)
    await sleep(360)
    spawned.value = SPAWN
    typed.value = ''
    runs.value = 0
    for (let i = 1; i <= RUNS.length; i++) {
      runs.value = i
      await sleep(280)
    }
    await sleep(900)
    kept.value = true
    await sleep(3200)
  }
}

onMounted(() => {
  if (!host.value || typeof IntersectionObserver === 'undefined') {
    play()
    return
  }
  observer = new IntersectionObserver(
    (entries) => {
      visible = entries[0].isIntersecting
    },
    { rootMargin: '0px 0px -10% 0px' }
  )
  observer.observe(host.value)
  play()
})

onBeforeUnmount(() => {
  alive = false
  if (observer) observer.disconnect()
})
</script>

<template>
  <div
    ref="host"
    class="demo"
    role="img"
    aria-label="A replay of the app's chat: a rail of threads on the left, and on the right a composer typing a request, the turn answering, and one instruction spawning four runs."
  >
    <p class="demo-bar" aria-hidden="true">
      <span class="demo-dots"><i></i><i></i><i></i></span>
      <span class="demo-bar-t">entity — northwind-studio</span>
    </p>

    <div class="demo-body">
      <div class="demo-rail" aria-hidden="true">
        <p class="demo-rail-h"><span>Chats</span><b>22</b><i>+</i></p>
        <p class="demo-search">Search threads</p>
        <ul class="demo-threads">
          <li v-for="t in threads" :key="t.id" class="demo-row" :class="{ 'is-on': t.id === 'spring' }">
            <EntityMark :shape="t.shape" :color="t.color" :mood="t.mood" :width="26" />
            <span class="demo-t">
              <span class="demo-t-title">{{ t.title }}</span>
              <span class="demo-t-meta"><em>done</em>{{ t.entity }}</span>
              <span class="demo-t-sub">1 query · {{ t.ago }}</span>
            </span>
          </li>
        </ul>
      </div>

      <div class="demo-thread" aria-hidden="true">
        <p class="demo-crumb"><span>ENTITY / CHAT</span><span class="demo-crumb-tools"><i>Search</i><i>Timeline</i><i>Metadata</i></span></p>
        <div class="demo-head">
          <EntityMark shape="blob" color="mint" mood="😄" :width="26" />
          <span class="demo-h-t">
            <span class="demo-h-title">Spring launch note</span>
            <span class="demo-h-sub">Last message Nov 15, 4:00 PM · Add tags</span>
          </span>
        </div>

        <div class="demo-msgs">
          <div class="demo-past">
            <div class="demo-mine">
              <p>{{ PAST.mine }}</p>
              <EntityMark shape="blob" color="mint" mood="😄" :width="22" />
            </div>
            <div class="demo-turn">
              <EntityMark shape="blob" color="mint" mood="😄" :width="22" />
              <p class="demo-answer">{{ PAST.answer }}</p>
            </div>
          </div>

          <div v-if="mine" class="demo-mine">
            <p>{{ mine }}</p>
            <EntityMark shape="blob" color="mint" mood="😄" :width="22" />
          </div>

          <div v-if="words" class="demo-turn">
            <EntityMark shape="blob" color="mint" mood="😄" :width="22" />
            <p class="demo-answer">{{ WORDS.slice(0, words).join(' ') }}</p>
          </div>

          <div v-if="spawned" class="demo-mine">
            <p>{{ spawned }}</p>
            <EntityMark shape="blob" color="mint" mood="😄" :width="22" />
          </div>

          <template v-if="fold">
            <p class="demo-fold" :class="{ 'is-live': thinking }">
              <span v-if="thinking">working</span>
              <span v-else>31s · 1 reasoning · 2 tools</span>
            </p>
          </template>

          <div v-if="runs" class="demo-runs">
            <p v-for="(r, i) in RUNS.slice(0, runs)" :key="r.tone" class="demo-run">
              <EntityMark :shape="r.shape" :color="r.color" :width="18" />
              <span>{{ r.tone }}</span>
              <code>{{ r.harness }}</code>
            </p>
          </div>
          <p v-if="kept" class="demo-kept">Four answers, one instruction — keep the best.</p>
        </div>

        <div class="demo-composer">
          <p class="demo-chips"><span>studio-workstation</span><span>Claude Code ⌄</span><span>MCP 4 ⌄</span></p>
          <p class="demo-input">
            <span v-if="typed">{{ typed }}</span>
            <span v-else class="demo-ph">Message campaign-writer — /skills · @ mentions</span>
            <i class="demo-caret" :class="{ 'is-off': mine && !typed }"></i>
          </p>
          <span class="demo-send" :class="{ 'is-live': typed.length > 12 }">↑</span>
        </div>
      </div>
    </div>
  </div>
</template>
