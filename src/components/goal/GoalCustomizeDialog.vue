<script setup>
/**
 * How the goal looks — an icon, a colour and a backdrop.
 *
 * The two controls are the entity drawer's own language: the icon opens a
 * searchable emoji drawer, the colour is the palette plus the same wheel the
 * mark picker uses (`mk-wheel`), because a goal's page and an entity's mark are
 * the same kind of choice. Nothing here changes the plan.
 *
 * The picture cannot be a field: it is downscaled here (a 12 MP photo has no
 * business in a workspace file) and handed to the page, which stores it beside
 * the goal.
 */
import { computed, nextTick, ref, watch } from 'vue'
import {
  COLORS,
  EMOJI_GROUPS,
  hexToHsl,
  hslToHex,
} from '@/composables/entityMark'
import { matchesQuery } from '@/composables/search'
import { useDialogDismiss } from '@/composables/useDialog'

const props = defineProps({
  open: { type: Boolean, default: false },
  goal: { type: Object, default: null },
  /* the stored picture, already loaded by the page — '' when there is none */
  image: { type: String, default: '' },
  /* a refusal from the write, shown in the dialog that asked for it */
  error: { type: String, default: '' },
})
const emit = defineEmits(['close', 'apply'])

const BACKDROPS = [
  { id: 'none', label: 'Plain', desc: 'The report on its own colour.' },
  { id: 'sky', label: 'Sky', desc: 'The voxel skyline the new-goal page uses.' },
  { id: 'stars', label: 'Dust', desc: 'Warm specks drifting behind the report.' },
  { id: 'image', label: 'Image', desc: 'One picture, scaled to fit the page.' },
]

const icon = ref('')
const backdrop = ref('none')
const color = ref('')
const uploaded = ref('')
const picked = ref('')
const reading = ref(false)
const refused = ref('')
/* Remove is a decision; switching to Sky and back is not. Only this clears. */
const cleared = ref(false)

/* the drawer is the emoji library, not a text field with a few suggestions */
const drawerOpen = ref(false)
const query = ref('')
const group = ref('all')
const searchInput = ref(null)
const emoji = computed(() =>
  EMOJI_GROUPS.flatMap((entry) => entry.items.map((item) => ({ ...item, group: entry.id }))).filter(
    (item) => (group.value === 'all' || item.group === group.value) &&
      (!query.value.trim() || matchesQuery(`${item.name} ${item.keywords}`, query.value.trim())),
  ),
)
const glyphCount = computed(() => emoji.value.length)

/* the wheel: hue around, saturation out from the middle, lightness on the rail */
const wheel = ref(null)
const dragging = ref(false)
const wheelHue = ref(78)
const wheelSat = ref(0.72)
const wheelLight = ref(0.62)
const wheelHex = computed(() => hslToHex(wheelHue.value, wheelSat.value, wheelLight.value))
const wheelDot = computed(() => {
  const radians = (wheelHue.value * Math.PI) / 180
  const radius = wheelSat.value * 43
  return {
    left: `${50 + Math.cos(radians) * radius}%`,
    top: `${50 + Math.sin(radians) * radius}%`,
    background: wheelHex.value,
  }
})

useDialogDismiss({
  active: () => props.open,
  close: () => emit('close'),
})

/* the drawer is a surface inside the dialog: Escape closes it first */
useDialogDismiss({
  active: () => props.open && drawerOpen.value,
  close: () => {
    drawerOpen.value = false
  },
})

function syncWheel() {
  if (dragging.value) return
  const hsl = color.value ? hexToHsl(color.value) : { h: 78, s: 0.72, l: 0.62 }
  wheelHue.value = hsl.h
  wheelSat.value = hsl.s
  wheelLight.value = hsl.l
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    icon.value = String(props.goal?.appearance?.icon || '')
    backdrop.value = String(props.goal?.appearance?.backdrop || 'none')
    color.value = String(props.goal?.appearance?.color || '')
    uploaded.value = ''
    picked.value = props.image || ''
    cleared.value = false
    refused.value = ''
    drawerOpen.value = false
    query.value = ''
    group.value = 'all'
    syncWheel()
  },
)

const shown = computed(() => uploaded.value || props.image)
const canSave = computed(() => backdrop.value !== 'image' || Boolean(shown))

async function openDrawer() {
  drawerOpen.value = !drawerOpen.value
  if (drawerOpen.value) {
    await nextTick()
    searchInput.value?.focus()
  }
}

function choose(glyph) {
  icon.value = glyph
  drawerOpen.value = false
}

function setFromWheel(event) {
  const el = wheel.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const x = event.clientX - (rect.left + rect.width / 2)
  const y = event.clientY - (rect.top + rect.height / 2)
  const max = rect.width / 2 - 8
  wheelHue.value = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
  wheelSat.value = Math.min(1, Math.max(0, Math.hypot(x, y) / max))
  color.value = wheelHex.value
}

function onWheelDown(event) {
  event.preventDefault()
  dragging.value = true
  wheel.value?.setPointerCapture?.(event.pointerId)
  setFromWheel(event)
}

function onWheelMove(event) {
  if (!dragging.value) return
  setFromWheel(event)
}

function onWheelUp(event) {
  if (!dragging.value) return
  dragging.value = false
  wheel.value?.releasePointerCapture?.(event.pointerId)
}

/** A file becomes one bounded JPEG: 1600 px on the long edge, 0.82 quality. */
async function pickFile(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  reading.value = true
  refused.value = ''
  try {
    if (!file.type.startsWith('image/')) throw new Error('That file is not an image.')
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(new Error('The file could not be read.'))
      reader.readAsDataURL(file)
    })
    const picture = await new Promise((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error('That image could not be decoded.'))
      img.src = dataUrl
    })
    const scale = Math.min(1, 1600 / Math.max(picture.width, picture.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(picture.width * scale))
    canvas.height = Math.max(1, Math.round(picture.height * scale))
    canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height)
    picked.value = canvas.toDataURL('image/jpeg', 0.82)
    uploaded.value = picked.value
    cleared.value = false
    backdrop.value = 'image'
  } catch (problem) {
    refused.value = problem?.message || 'That image could not be read.'
  } finally {
    reading.value = false
  }
}

function clearImage() {
  picked.value = ''
  uploaded.value = ''
  cleared.value = true
}

function save() {
  const next = {
    icon: icon.value.trim().slice(0, 4),
    backdrop: backdrop.value,
    color: color.value,
  }
  /* `image` is only in the patch when this dialog changed it: leaving it out
     keeps the stored picture while the backdrop switches to Sky and back */
  const image = uploaded.value || (cleared.value ? '' : undefined)
  emit('apply', { appearance: next, image })
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="scrim scrim-dialog" data-open="1" @click="emit('close')" />
    <div
      v-if="open"
      class="modal goalcustom"
      data-open="1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="goalcustom-t"
      tabindex="-1"
    >
      <div class="mo-head">
        <h2 id="goalcustom-t">Customize this goal</h2>
        <p class="tasklede">How the page looks. Nothing here changes the plan, the tasks or the date.</p>
        <button class="x mo-x" type="button" aria-label="Close" @click="emit('close')">
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </div>

      <div class="mo-body goals-page goalcustom-body">
        <section class="gc-fld">
          <div class="gc-fld-head">
            <b>Icon</b>
            <span>The mark the goals index shows beside this goal.</span>
          </div>
          <div class="gc-icon-row">
            <button class="gc-icon-btn" type="button" :aria-expanded="drawerOpen ? 'true' : 'false'" @click="openDrawer">
              <span v-if="icon">{{ icon }}</span>
              <span v-else class="gc-icon-add" aria-hidden="true">＋</span>
            </button>
            <span class="gc-icon-txt">{{ icon ? 'Change the icon' : 'Choose an icon' }}</span>
            <button v-if="icon" class="lnk" type="button" @click="icon = ''">Clear</button>
          </div>

          <div v-if="drawerOpen" class="gc-drawer">
            <div class="gc-drawer-top">
              <input
                ref="searchInput"
                v-model="query"
                class="gc-search"
                type="search"
                placeholder="Search the emoji library"
                aria-label="Search emoji"
              />
              <span class="gc-count">{{ glyphCount }}</span>
            </div>
            <div class="gc-groups" role="tablist" aria-label="Emoji groups">
              <button type="button" role="tab" :aria-selected="group === 'all' ? 'true' : 'false'" @click="group = 'all'">All</button>
              <button
                v-for="entry in EMOJI_GROUPS"
                :key="entry.id"
                type="button"
                role="tab"
                :aria-selected="group === entry.id ? 'true' : 'false'"
                @click="group = entry.id"
              >
                {{ entry.label }}
              </button>
            </div>
            <div class="gc-glyphs">
              <button
                v-for="item in emoji"
                :key="`${item.group}-${item.glyph}`"
                type="button"
                :title="item.name"
                :aria-label="item.name"
                @click="choose(item.glyph)"
              >
                {{ item.glyph }}
              </button>
              <p v-if="!emoji.length" class="gc-none">No emoji for that search.</p>
            </div>
          </div>
        </section>

        <section class="gc-fld">
          <div class="gc-fld-head">
            <b>Colour</b>
            <span>The hue this goal wears on its page. Empty uses the app&rsquo;s accent.</span>
          </div>
          <div class="gc-colors">
            <button
              v-for="swatch in COLORS"
              :key="swatch.id"
              class="gc-swatch"
              type="button"
              :style="{ background: swatch.hex }"
              :title="swatch.name"
              :aria-label="swatch.name"
              :aria-pressed="color === swatch.hex ? 'true' : 'false'"
              @click="color = swatch.hex; syncWheel()"
            ></button>
            <button
              class="gc-swatch gc-swatch-none"
              type="button"
              title="The app accent"
              aria-label="The app accent"
              :aria-pressed="color ? 'false' : 'true'"
              @click="color = ''; syncWheel()"
            ></button>
          </div>
          <div class="mk-wheel-row gc-wheel-row">
            <div
              ref="wheel"
              class="mk-wheel"
              role="slider"
              tabindex="0"
              aria-label="Custom colour wheel"
              aria-valuemin="0"
              aria-valuemax="360"
              :aria-valuenow="Math.round(wheelHue)"
              @pointerdown="onWheelDown"
              @pointermove="onWheelMove"
              @pointerup="onWheelUp"
              @pointercancel="onWheelUp"
            >
              <span class="mk-wheel-dot" :style="wheelDot"></span>
            </div>
            <label class="gc-light">
              <span>Lightness</span>
              <input v-model.number="wheelLight" type="range" min="30" max="82" @input="color = wheelHex" />
              <b>{{ wheelHex }}</b>
            </label>
          </div>
        </section>

        <section class="gc-fld">
          <div class="gc-fld-head">
            <b>Backdrop</b>
            <span>The page behind the report. Every animation stops under reduced motion.</span>
          </div>
          <div class="gc-backs">
            <button
              v-for="option in BACKDROPS"
              :key="option.id"
              class="gc-back"
              type="button"
              :data-back="option.id"
              :aria-pressed="backdrop === option.id"
              @click="backdrop = option.id"
            >
              <span class="gc-back-sw" :data-back="option.id" :style="{ '--sw': color || undefined }" aria-hidden="true">
                <img v-if="option.id === 'image' && shown" :src="shown" alt="" />
              </span>
              <b>{{ option.label }}</b>
              <span>{{ option.desc }}</span>
            </button>
          </div>
        </section>

        <section v-if="backdrop === 'image'" class="gc-fld">
          <div class="gc-fld-head">
            <b>Your image</b>
            <span>Scaled to 1600 px and stored with the goal, not in the goals file.</span>
          </div>
          <div class="gc-photo-row">
            <span class="gc-photo" :data-empty="shown ? undefined : '1'">
              <img v-if="shown" :src="shown" alt="The chosen background" />
              <span v-else>No image yet</span>
            </span>
            <div class="gc-photo-acts">
              <label class="btn gc-file">
                {{ reading ? 'Reading…' : shown ? 'Replace image' : 'Choose image' }}
                <input type="file" accept="image/*" :disabled="reading" @change="pickFile" />
              </label>
              <button v-if="shown" class="btn" type="button" @click="clearImage">Remove</button>
            </div>
          </div>
          <p v-if="refused" class="gc-refused" role="status">{{ refused }}</p>
        </section>
      </div>

      <p v-if="error" class="gc-refused gc-refused-foot" role="status">{{ error }}</p>

      <div class="mo-foot">
        <span class="galfoot-why">{{ canSave ? 'Saved to this goal only.' : 'Choose an image first.' }}</span>
        <button class="btn" type="button" @click="emit('close')">Cancel</button>
        <button class="btn btn-primary" type="button" :disabled="!canSave || reading" @click="save">
          Save appearance
        </button>
      </div>
    </div>
  </Teleport>
</template>
