<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import EntityMark from './EntityMark.vue'
import IntegrationMark from '@/components/IntegrationMark.vue'

/* The app's chat, replaying five threads — each one a step further than the last:
   a plain question, then a skill, then two connectors, then a thread that opens
   sub-threads, then four runs across four harnesses. Pick a thread and it
   replays; left alone, the demo walks the five in order and starts again.
   Every name here is the site's invented demo workspace; the flow is the app's. */

const THREADS = [
  {
    id: 'spring',
    title: 'Spring launch note',
    entity: 'campaign-writer',
    ago: '8d ago',
    shape: 'blob',
    color: 'mint',
    mood: '😄',
    does: 'a plain question',
    steps: [
      ['type', 'Write the launch note for the spring papers. Six new sheets, the studio is in the title, and the pre-order closes on the 30th.'],
      ['send'],
      ['work'],
      ['answer', [
        'Six new papers, printed by hand and pressed one sheet at a time.',
        'Each is a 200-copy run: cotton rag, brass type, warm grey ink. When the run is gone, it is gone — that is the point of a small press.',
        'Pre-orders close on the 30th. If you want the set, say so this week and we will hold one back for you.\n\n— Northwind Studio',
      ]],
      ['fold', '31s · 1 reasoning · 2 tools'],
    ],
  },
  {
    id: 'proof',
    title: 'Proof the catalogue',
    entity: 'line-editor',
    ago: '9d ago',
    shape: 'crystal',
    color: 'sky',
    mood: '',
    does: 'a skill it was taught',
    steps: [
      ['type', '/proof the catalogue sheet before the press run — eight pages, 180gsm, cream.'],
      ['send'],
      ['work'],
      ['answer', [
        'Proofed against the house checklist, not against memory.',
        'The score line lands on the fold at 9/11, the folio mark sits a hair low on page 4, and the cream stock holds the brass rule.',
        'One fix: lift the folio 2 mm and it is ready for the press.',
      ]],
      ['fold', '14s · skill /proof · 3 checks'],
      ['tools', [{ label: '/proof', note: 'skill' }]],
    ],
  },
  {
    id: 'window',
    title: 'A line for the window card',
    entity: 'campaign-writer',
    ago: '9d ago',
    shape: 'pebble',
    color: 'orchid',
    mood: '😎',
    does: 'two connectors',
    steps: [
      ['type', '@gmail: find the printer note about the window card. @drive: pull the latest cover. Write one line for the card.'],
      ['send'],
      ['work'],
      ['answer', [
        'The printer confirmed 240 cards on the 300 gsm board, cutting on Thursday.',
        'The cover in Drive is the revision from the 12th — the one with the brass rule moved left.',
        'One line for the card: “Cotton rag, cut by hand — 240 of 240.”',
      ]],
      ['fold', '27s · 2 connectors · 4 reads'],
      ['tools', [
        { name: 'gmail', label: '@gmail:' },
        { name: 'drive', label: '@drive:' },
      ]],
    ],
  },
  {
    id: 'winter',
    title: 'Winter email edit',
    entity: 'line-editor',
    ago: '10d ago',
    shape: 'hex',
    color: 'ember',
    mood: '😴',
    does: 'three sub-threads',
    steps: [
      ['type', 'Take the winter email and split it three ways — a subject, a body, a sign-off. Give each of them its own sub-thread.'],
      ['send'],
      ['work'],
      ['answer', [
        'Split, then handed out: three sub-threads, each carrying the parent brief and one job. This thread waits and stitches what they send back.',
      ]],
      ['fold', '48s · 3 sub-threads'],
      ['runs', [
        { shape: 'hex', color: 'ember', label: 'subject', note: 'sub-thread' },
        { shape: 'cloud', color: 'lime', label: 'body', note: 'sub-thread' },
        { shape: 'flower', color: 'orchid', label: 'sign-off', note: 'sub-thread' },
      ]],
      ['kept', 'Three sub-threads, one parent — everything lands back in this thread.'],
    ],
  },
  {
    id: 'fair',
    title: 'Week before the fair',
    entity: 'studio-manager',
    ago: '15d ago',
    shape: 'flower',
    color: 'orchid',
    mood: '🤩',
    does: 'four runs, four harnesses',
    steps: [
      ['type', 'Write the stand note for the spring fair — one page, the address, the dates, and what we are showing.'],
      ['send'],
      ['work'],
      ['answer', ['Stand note drafted: one page, both dates, the address on the second line, and the six papers in the order they were printed.']],
      ['fold', '38s · 1 reasoning · 1 tool'],
      ['type', 'spawn 4 — one tone each: warm, plain, short, long.'],
      ['send', 'quiet'],
      ['runs', [
        { shape: 'squircle', color: 'sun', label: 'warm', note: 'claude' },
        { shape: 'blob', color: 'mint', label: 'plain', note: 'codex' },
        { shape: 'pebble', color: 'sky', label: 'short', note: 'pi' },
        { shape: 'hex', color: 'orchid', label: 'long', note: 'gemini' },
      ]],
      ['kept', 'Four answers, one instruction — keep the best.'],
    ],
  },
]

const active = ref(0)
const blocks = ref([])
const typed = ref('')
const typing = ref(false)
const host = ref(null)

/* a pick bumps the token, which is how the running replay learns to stop */
const token = ref(0)
let alive = true
let visible = true
let observer = null

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const reduced = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/* every wait goes through here: it pauses off screen and gives up the moment a
   different thread is picked, so a click never waits out the old script */
async function step(ms, mine) {
  await sleep(ms)
  while (alive && token.value === mine && !visible) await sleep(250)
  return alive && token.value === mine
}

function push(kind, extra) {
  blocks.value.push({ kind, ...extra })
  return blocks.value.length - 1
}

const MARK = () => THREADS[active.value]

async function run(mine) {
  const t = MARK()
  let ans = -1
  let fold = -1
  for (const [kind, arg] of t.steps) {
    if (!(await step(0, mine))) return
    if (kind === 'type') {
      typed.value = ''
      typing.value = true
      for (const ch of arg) {
        typed.value += ch
        if (!(await step(20, mine))) {
          typing.value = false
          return
        }
      }
      typing.value = false
      if (!(await step(400, mine))) return
    } else if (kind === 'send') {
      push('mine', { text: typed.value })
      typed.value = ''
      ans = -1
      fold = -1
      if (arg !== 'quiet') {
        ans = push('answer', { text: '' })
        fold = push('fold', { text: '', live: true })
      }
      if (!(await step(arg === 'quiet' ? 420 : 1000, mine))) return
    } else if (kind === 'answer') {
      for (const word of arg.join('\n\n').split(' ')) {
        const b = blocks.value[ans]
        b.text += (b.text ? ' ' : '') + word
        if (!(await step(42, mine))) return
      }
      if (!(await step(200, mine))) return
    } else if (kind === 'fold') {
      blocks.value[fold].text = arg
      blocks.value[fold].live = false
      if (!(await step(320, mine))) return
    } else if (kind === 'tools' || kind === 'runs') {
      push(kind, { items: arg })
      if (!(await step(360, mine))) return
    } else if (kind === 'kept') {
      push('kept', { text: arg })
      if (!(await step(0, mine))) return
    }
  }
}

/* the same script, resolved: what a visitor with reduced motion sees, and what
   the panel opens on before the replay starts */
function hold(n) {
  active.value = n
  typed.value = ''
  typing.value = false
  const out = []
  for (const [kind, arg] of THREADS[n].steps) {
    if (kind === 'type') out.push({ kind: 'mine', text: arg })
    else if (kind === 'answer') out.push({ kind: 'answer', text: arg.join('\n\n') })
    else if (kind === 'fold') out.push({ kind: 'fold', text: arg, live: false })
    else if (kind === 'tools' || kind === 'runs') out.push({ kind, items: arg })
    else if (kind === 'kept') out.push({ kind: 'kept', text: arg })
  }
  blocks.value = out
}

async function play() {
  if (reduced()) {
    hold(0)
    return
  }
  hold(0)
  /* a plain wait, not a gated one: a pick during the opening beat is an
     instruction to start, never a reason to stop */
  await sleep(2400)
  while (alive) {
    const mine = token.value
    blocks.value = []
    typed.value = ''
    typing.value = false
    await run(mine)
    if (!alive || token.value !== mine) continue
    if (!(await step(2800, mine))) continue
    active.value = (active.value + 1) % THREADS.length
  }
}

function pick(n) {
  active.value = n
  token.value += 1
  if (reduced()) hold(n)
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
    class="demo-block"
    role="group"
    aria-label="A replay of the app's chat. Pick a thread to replay it: the five run from a plain question to four runs across four harnesses."
  >
    <div class="demo">
      <p class="demo-bar" aria-hidden="true">
        <span class="demo-dots"><i></i><i></i><i></i></span>
        <span class="demo-bar-t">entity — northwind-studio</span>
      </p>

      <div class="demo-body">
        <div class="demo-rail">
          <p class="demo-rail-h" aria-hidden="true"><span>Chats</span><b>22</b><i>+</i></p>
          <p class="demo-search" aria-hidden="true">Search threads</p>
          <ul class="demo-threads" aria-label="Replay a thread">
            <li v-for="(t, i) in THREADS" :key="t.id">
              <button
                type="button"
                class="demo-row"
                :class="{ 'is-on': i === active }"
                :aria-current="i === active ? 'true' : undefined"
                :aria-label="`${i + 1} of ${THREADS.length}: ${t.title} — ${t.does}`"
                @click="pick(i)"
              >
                <EntityMark :shape="t.shape" :color="t.color" :mood="t.mood" :width="26" aria-hidden="true" />
                <span class="demo-t">
                  <span class="demo-t-title">{{ t.title }}</span>
                  <span class="demo-t-meta"><em>done</em>{{ t.entity }}</span>
                  <span class="demo-t-sub">{{ t.does }}</span>
                </span>
              </button>
            </li>
          </ul>
        </div>

        <div class="demo-thread" aria-hidden="true">
          <p class="demo-crumb"><span>ENTITY / CHAT</span><span class="demo-crumb-tools"><i>Search</i><i>Timeline</i><i>Metadata</i></span></p>
          <div class="demo-head">
            <EntityMark :shape="MARK().shape" :color="MARK().color" :mood="MARK().mood" :width="26" />
            <span class="demo-h-t">
              <span class="demo-h-title">{{ MARK().title }}</span>
              <span class="demo-h-sub">Last message {{ MARK().ago }} · Add tags</span>
            </span>
          </div>

          <div class="demo-msgs">
            <template v-for="(b, i) in blocks" :key="i">
              <div v-if="b.kind === 'mine'" class="demo-mine">
                <p>{{ b.text }}</p>
                <EntityMark :shape="MARK().shape" :color="MARK().color" :mood="MARK().mood" :width="22" />
              </div>

              <div v-else-if="b.kind === 'answer' && b.text" class="demo-turn">
                <EntityMark :shape="MARK().shape" :color="MARK().color" :mood="MARK().mood" :width="22" />
                <p class="demo-answer">{{ b.text }}</p>
              </div>

              <p v-else-if="b.kind === 'fold'" class="demo-fold" :class="{ 'is-live': b.live }">
                <span v-if="b.live">working</span>
                <span v-else>{{ b.text }}</span>
              </p>

              <div v-else-if="b.kind === 'tools' || b.kind === 'runs'" class="demo-runs">
                <p v-for="(c, j) in b.items" :key="j" class="demo-run">
                  <IntegrationMark v-if="c.name" :name="c.name" :size="16" />
                  <EntityMark v-else :shape="c.shape" :color="c.color" :width="18" />
                  <span>{{ c.label }}</span>
                  <code>{{ c.note }}</code>
                </p>
              </div>

              <p v-else-if="b.kind === 'kept'" class="demo-kept">{{ b.text }}</p>
            </template>
          </div>

          <div class="demo-composer">
            <p class="demo-chips"><span>studio-workstation</span><span>Claude Code ⌄</span><span>MCP 4 ⌄</span></p>
            <p class="demo-input">
              <span v-if="typed">{{ typed }}</span>
              <span v-else class="demo-ph">Message {{ MARK().entity }} — /skills · @ mentions</span>
              <i class="demo-caret" :class="{ 'is-off': !typing }"></i>
            </p>
            <span class="demo-send" :class="{ 'is-live': typed.length > 12 }">↑</span>
          </div>
        </div>
      </div>
    </div>

    <p class="demo-note">
      <b>{{ active + 1 }} / {{ THREADS.length }}</b> · {{ MARK().does }}<span class="demo-hint">
        — pick a thread on the left to replay it</span>.
      The workspace, the paper and the runs are invented; the flow is the app's.
    </p>
  </div>
</template>
