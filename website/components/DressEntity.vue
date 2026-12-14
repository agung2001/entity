<script setup>
import { computed, ref } from 'vue'
import EntityMark from './EntityMark.vue'
import { SHAPES, previewSvg } from '../../src/lib/markSvg.js'
import { COLORS, MOODS, colorById, moodById } from '../src/marks.js'

/* The app stores one of these three settings per assistant, so the workshop is
   three pickers and a redraw — not a builder. */
const shape = ref('squircle')
const color = ref('sun')
const mood = ref('😄')

const hex = computed(() => colorById(color.value).hex)
const shapeName = computed(() => SHAPES.find((s) => s.id === shape.value).name)
const moodName = computed(() => moodById(mood.value).name)

/* the thirty swatches recolour with the current colour, so they are drawn from
   the same hex the big character uses */
const previews = computed(() =>
  SHAPES.map((s) => ({ id: s.id, name: s.name, svg: previewSvg(s.id, hex.value) }))
)

/* The whole cast, one per silhouette, each already wearing a colour and a mood:
   press one and the character above wears all three. */
const CAST_COLORS = ['sun', 'ember', 'lime', 'mint', 'sky', 'orchid']
const cast = SHAPES.map((s, i) => {
  const color = CAST_COLORS[i % CAST_COLORS.length]
  const mood = MOODS[(i * 5) % MOODS.length]
  return {
    shape: s.id,
    name: s.name,
    color,
    colorName: colorById(color).name,
    mood: mood.id,
    moodName: mood.name,
    delay: `${((i % 6) * 0.42).toFixed(2)}s`,
  }
})

const stage = ref(null)

/* Re-adding the class on the same element only replays once it is reflowed. */
function pop() {
  const el = stage.value?.querySelector('.ent')
  if (!el) return
  el.classList.remove('is-pop')
  void el.offsetWidth
  el.classList.add('is-pop')
  setTimeout(() => el.classList.remove('is-pop'), 440)
}

function pickShape(id) { shape.value = id; pop() }
function pickColor(id) { color.value = id; pop() }
function pickMood(id) { mood.value = id; pop() }

function wear(character) {
  shape.value = character.shape
  color.value = character.color
  mood.value = character.mood
  pop()
}

function surprise() {
  const pick = (list) => list[Math.floor(Math.random() * list.length)]
  shape.value = pick(SHAPES).id
  color.value = pick(COLORS).id
  mood.value = pick(MOODS).id
  pop()
}
</script>

<template>
  <div class="play-in">
    <div ref="stage" class="play-stage">
      <span class="play-tag">click the character</span>
      <EntityMark :shape="shape" :color="color" :mood="mood" :width="216" />
    </div>

    <div class="play-ctl">
      <div class="ctl">
        <p class="ctl-h">Shape <b>{{ shapeName }}</b></p>
        <div class="shapes" role="group" aria-label="Silhouette">
          <button
            v-for="s in previews"
            :key="s.id"
            type="button"
            class="shape-btn"
            :aria-pressed="s.id === shape"
            :aria-label="s.name"
            @click="pickShape(s.id)"
            v-html="s.svg"
          ></button>
        </div>
      </div>

      <div class="ctl">
        <p class="ctl-h">Colour <b>{{ colorById(color).name }}</b></p>
        <div class="colors" role="group" aria-label="Colour">
          <button
            v-for="c in COLORS"
            :key="c.id"
            type="button"
            class="color-btn"
            :style="{ background: c.hex }"
            :aria-pressed="c.id === color"
            :aria-label="c.name"
            @click="pickColor(c.id)"
          ></button>
        </div>
      </div>

      <div class="ctl">
        <p class="ctl-h">Mood <b>{{ moodName }}</b></p>
        <div class="moods" role="group" aria-label="Mood">
          <button
            v-for="m in MOODS"
            :key="m.id"
            type="button"
            class="mood-btn"
            :aria-pressed="m.id === mood"
            :aria-label="m.name"
            @click="pickMood(m.id)"
          >{{ m.id || '·' }}</button>
        </div>
      </div>

      <div class="play-act">
        <button class="btn btn-ghost" type="button" data-sfx="roll" @click="surprise"><span aria-hidden="true">🎲</span> Surprise me</button>
        <span class="play-count">thirty silhouettes, six colours</span>
      </div>

      <p class="mark-line"><b>entity.mark</b> · northwind-studio::brand-writer<br>{ shape: "{{ shape }}", color: "{{ color }}", mood: "{{ mood || 'none' }}" }</p>
    </div>
  </div>

  <div class="cast">
    <p class="cast-h">Cast <b>thirty silhouettes — click one to wear it</b></p>
    <div class="cast-row">
      <button
        v-for="c in cast"
        :key="c.shape"
        type="button"
        class="cast-pick"
        :aria-label="`Wear ${c.name} in ${c.colorName}, ${c.moodName}`"
        @click="wear(c)"
      >
        <EntityMark :shape="c.shape" :color="c.color" :mood="c.mood" :width="46" :style="`--d:${c.delay}`" />
      </button>
    </div>
    <p class="cast-note">Thirty silhouettes · six colours · any mood — one per assistant, stored with the workspace</p>
  </div>
</template>
