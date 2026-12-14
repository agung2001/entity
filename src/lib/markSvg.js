/**
 * The entity mark's drawing — the 9 × 9 voxel character as maths and strings.
 *
 * Pure by construction: no Vue, no store, no `window`, no `document`. The app
 * (src/composables/entityMark.js) owns the motion; the marketing site
 * (website/components/EntityMark.vue) lets CSS own it. One drawing, two
 * surfaces, no drift.
 */

const U = 4
const N = 9
const O = -18

const EYES = [
  [2, 3],
  [5, 3],
]

/**
 * Twenty-five silhouettes, all on the same 9 × 9 pixel field so the face,
 * blink, gaze and breathing stay intact. They are hand-drawn masks rather than
 * vector paths: a missing pixel is as meaningful as a filled one, and an arch
 * or a sparkle can keep a hole without changing the animation pipeline.
 */
export const SHAPES = [
  {
    id: 'squircle',
    name: 'Squircle',
    /* The original nine-row face. The logo and every entity that never picked
       a silhouette keep exactly the shape and animation they had before the
       shape picker existed. */
    mask: [
      '011111110', '111111111', '111111111', '111111111', '111111111',
      '111111111', '111111111', '111111111', '011111110',
    ],
  },
  {
    id: 'blob',
    name: 'Blob',
    mask: [
      '001111000', '011111100', '111111110', '111111111', '111111111',
      '111111110', '111111100', '011111000', '001110000',
    ],
  },
  {
    id: 'pebble',
    name: 'Pebble',
    mask: [
      '000000000', '001111000', '011111100', '111111110', '111111111',
      '111111110', '011111100', '001111000', '000000000',
    ],
  },
  {
    id: 'bean',
    name: 'Bean',
    mask: [
      '001110000', '011111100', '111111110', '111111110', '111111110',
      '111111100', '111111000', '011110000', '001100000',
    ],
  },
  {
    id: 'egg',
    name: 'Egg',
    mask: [
      '000111000', '001111100', '011111110', '011111110', '111111110',
      '111111110', '111111100', '011111100', '001111000',
    ],
  },
  {
    id: 'tablet',
    name: 'Tablet',
    mask: [
      '000000000', '011111110', '011111110', '011111110', '011111110',
      '011111110', '011111110', '011111110', '000000000',
    ],
  },
  {
    id: 'capsule',
    name: 'Capsule',
    mask: [
      '000000000', '001111000', '011111110', '111111111', '111111111',
      '111111111', '011111110', '001111000', '000000000',
    ],
  },
  {
    id: 'cylinder',
    name: 'Cylinder',
    mask: [
      '000000000', '001111100', '011111110', '011111110', '011111110',
      '011111110', '011111110', '001111100', '000000000',
    ],
  },
  {
    id: 'hex',
    name: 'Hex',
    mask: [
      '000111000', '001111100', '011111110', '111111111', '111111111',
      '111111111', '011111110', '001111100', '000111000',
    ],
  },
  {
    id: 'gem',
    name: 'Gem',
    mask: [
      '000011000', '000111100', '001111110', '011111110', '011111110',
      '001111100', '000111000', '000010000', '000000000',
    ],
  },
  {
    id: 'crystal',
    name: 'Crystal',
    mask: [
      '000011000', '000111100', '001111110', '001111110', '011111110',
      '011111110', '001111110', '000111100', '000011000',
    ],
  },
  {
    id: 'wedge',
    name: 'Wedge',
    mask: [
      '000010000', '000111000', '001111100', '011111110', '011111110',
      '111111110', '111111110', '011111110', '001111100',
    ],
  },
  {
    id: 'shield',
    name: 'Shield',
    mask: [
      '000000000', '111111111', '111111111', '111111111', '111111111',
      '011111110', '011111110', '001111100', '000111000',
    ],
  },
  {
    id: 'dome',
    name: 'Dome',
    mask: [
      '000000000', '001111100', '011111110', '111111111', '111111111',
      '111111111', '111111111', '111111111', '000000000',
    ],
  },
  {
    id: 'arch',
    name: 'Arch',
    mask: [
      '000000000', '001111100', '011111110', '111111111', '111111111',
      '111001111', '111001111', '111001111', '111001111',
    ],
  },
  {
    id: 'cloud',
    name: 'Cloud',
    mask: [
      '000110000', '001111100', '011111110', '111111111', '111111111',
      '111111111', '111111111', '011111110', '001111000',
    ],
  },
  {
    id: 'teardrop',
    name: 'Drop',
    mask: [
      '000010000', '000111000', '001111100', '001111100', '011111110',
      '011111110', '011111110', '001111100', '000111000',
    ],
  },
  {
    id: 'leaf',
    name: 'Leaf',
    mask: [
      '000110000', '001111000', '001111100', '011111110', '011111110',
      '011111100', '001111000', '000110000', '000000000',
    ],
  },
  {
    id: 'square',
    name: 'Square',
    mask: [
      '000000000', '011111110', '011111110', '011111110', '011111110',
      '011111110', '011111110', '011111110', '000000000',
    ],
  },
  {
    id: 'sparkle',
    name: 'Sparkle',
    mask: [
      '000010000', '000111000', '001111100', '111111111', '111111111',
      '111111111', '001111100', '000111000', '000010000',
    ],
  },
  {
    id: 'clover',
    name: 'Clover',
    mask: [
      '001100110', '011111110', '111111111', '111111111', '011111110',
      '011111110', '111111111', '111111111', '001100110',
    ],
  },
  {
    id: 'flower',
    name: 'Flower',
    mask: [
      '000010000', '001111100', '011011110', '111111111', '111111111',
      '111111111', '011011110', '001111100', '000010000',
    ],
  },
  {
    id: 'heart',
    name: 'Heart',
    mask: [
      '000000000', '001111100', '011111110', '111111111', '111111111',
      '011111110', '001111100', '000111000', '000010000',
    ],
  },
  {
    id: 'house',
    name: 'House',
    mask: [
      '000010000', '000111000', '001111100', '011111110', '111111110',
      '111111110', '111111110', '111111110', '000000000',
    ],
  },
  {
    id: 'star',
    name: 'Star',
    mask: [
      '000010000', '000111000', '001111100', '111111111', '011111110',
      '001111100', '001111100', '011101110', '010000010',
    ],
  },
  {
    id: 'pentagon',
    name: 'Pentagon',
    mask: [
      '000010000', '000111000', '001111100', '011111110', '111111111',
      '111111111', '111111111', '011111110', '000000000',
    ],
  },
  {
    id: 'octagon',
    name: 'Octagon',
    mask: [
      '001111100', '011111110', '111111111', '111111111', '111111111',
      '111111111', '111111111', '011111110', '001111100',
    ],
  },
  {
    id: 'diamond',
    name: 'Diamond',
    mask: [
      '000010000', '000111000', '001111100', '011111110', '111111111',
      '011111110', '001111100', '000111000', '000010000',
    ],
  },
  {
    id: 'bowl',
    name: 'Bowl',
    mask: [
      '000000000', '111111111', '111111111', '111111111', '111111111',
      '011111110', '001111100', '000111000', '000000000',
    ],
  },
  {
    id: 'tag',
    name: 'Tag',
    mask: [
      '000000000', '111111100', '111111110', '111111111', '111111110',
      '111111100', '011111000', '001110000', '000100000',
    ],
  },
]

export const shapeById = (id) => SHAPES.find((shape) => shape.id === id) || SHAPES[0]

const on = (mask, r, c) =>
  r >= 0 && r < N && c >= 0 && c < N && mask[r].charAt(c) === '1'

/* Light falls from the top-left: the top row and left column are the lit
   faces, the bottom row and right column fall into the extrusion shadow. */
function cell(mask, r, c) {
  const up = !on(mask, r - 1, c)
  const left = !on(mask, r, c - 1)
  const down = !on(mask, r + 1, c)
  const right = !on(mask, r, c + 1)
  if (up) return 'hi'
  if (left && !down) return 'hi'
  if (down || right || left) return 'sh'
  return 'fc'
}

/* Merge cells into runs so the surface has no seams and the DOM stays small. */
function runs(mask, d, fixed) {
  let s = ''
  for (let r = 0; r < N; r++) {
    let c = 0
    while (c < N) {
      if (!on(mask, r, c)) {
        c++
        continue
      }
      const k = fixed || cell(mask, r, c)
      let e = c
      while (e + 1 < N && on(mask, r, e + 1) && (fixed || cell(mask, r, e + 1) === k)) e++
      const x = O + c * U + d
      const y = O + r * U + d
      const w = (e - c + 1) * U
      s += `<rect class="${k}" x="${x}" y="${y}" width="${w}" height="${U}"/>`
      c = e + 1
    }
  }
  return s
}

function eyesFor(row) {
  return EYES.map((p, i) => {
    const x = O + p[0] * U
    const w = U * 2
    return (
      '<g class="ey">' +
      `<rect class="eye" x="${x}" y="${O + row * U}" width="${w}" height="${w}"/>` +
      `<rect class="glint" x="${x}" y="${O + row * U}" width="${U}" height="${U}"/>` +
      `<rect class="lid${i ? ' b' : ''}" x="${x}" y="${O + row * U}" width="${w}" height="${w}"/>` +
      '</g>'
    )
  }).join('')
}

const svgCache = new Map()
export function svgFor(shapeId) {
  const shape = shapeById(shapeId)
  if (svgCache.has(shape.id)) return svgCache.get(shape.id)
  const mask = shape.mask
  const svg =
    '<svg viewBox="-21 -21 50 50" shape-rendering="crispEdges" aria-hidden="true" focusable="false">' +
    '<g class="hd"><g class="bd">' +
    runs(mask, U * 2, 'dx2') +
    runs(mask, U, 'dx1') +
    runs(mask, 0) +
    eyesFor(3) +
    '</g></g></svg>'
  svgCache.set(shape.id, svg)
  return svg
}

/* ── the cast ──────────────────────────────────────────────────────────────
   The website's characters: the same mask, extruded four bands deep in flat
   shades and lit in three tones, so the block reads solid — the Minecraft
   read, in vector. Two eyes with the app's 1 × 1 glint and a lid CSS owns.
   The app's own mark (svgFor above) keeps its shallower extrusion and is not
   touched by any of this. */

/* One hex in, its five tones out: a negative t moves the colour toward black,
   a positive t toward white — the family the app derives from `--mk`. */
const tone = (hex, t) => {
  const to = t < 0 ? 0 : 255
  return (
    '#' +
    [1, 3, 5]
      .map((i) => {
        const v = parseInt(hex.slice(i, i + 2), 16)
        return Math.round(v + (to - v) * Math.abs(t))
          .toString(16)
          .padStart(2, '0')
      })
      .join('')
  )
}

/* only the cells of one tone, so the lit face can be drawn as three flat
   shades from the same cell() that already decides them */
const toneMask = (mask, k) =>
  mask.map((row, r) =>
    [...row].map((ch, c) => (ch === '1' && cell(mask, r, c) === k ? '1' : '0')).join('')
  )

const faceOf = (mask, hex) => {
  const hi = tone(hex, 0.34)
  return (
    `<g fill="${hi}">${runs(toneMask(mask, 'hi'), 0, 'hi')}</g>` +
    `<g fill="${hex}">${runs(toneMask(mask, 'fc'), 0, 'fc')}</g>` +
    `<g fill="${tone(hex, -0.16)}">${runs(toneMask(mask, 'sh'), 0, 'sh')}</g>`
  )
}

/* the app's two 2 × 2 eyes, a 1 × 1 glint each, and a solid lid for the blink */
const eyesOfCast = (hex, lid) =>
  '<g data-part="eyes">' +
  EYES.map(([col, row]) => {
    const x = O + col * U
    const y = O + row * U
    const w = U * 2
    return (
      `<rect x="${x}" y="${y}" width="${w}" height="${w}" fill="#151006"/>` +
      `<rect x="${x}" y="${y}" width="${U}" height="${U}" fill="${tone(hex, 0.34)}"/>` +
      (lid ? `<rect class="lid" x="${x}" y="${y}" width="${w}" height="${w}" fill="${hex}"/>` : '')
    )
  }).join('') +
  '</g>'

/* the deep mark: four bands, far to near, then the lit face and the eyes */
export function castSvg(shapeId, colorHex) {
  const mask = shapeById(shapeId).mask
  const band = (d, t) => `<g fill="${tone(colorHex, -t)}">${runs(mask, d, 'dx')}</g>`
  return (
    '<svg viewBox="-19 -19 54 54" shape-rendering="crispEdges" aria-hidden="true" focusable="false">' +
    band(15, 0.66) +
    band(11, 0.5) +
    band(7, 0.34) +
    band(4, 0.18) +
    faceOf(mask, colorHex) +
    eyesOfCast(colorHex, true) +
    '</svg>'
  )
}

/* the flat face alone, for the 30 shape buttons: no depth band, no lid */
export function previewSvg(shapeId, colorHex) {
  const mask = shapeById(shapeId).mask
  return (
    '<svg viewBox="-19 -19 38 38" shape-rendering="crispEdges" aria-hidden="true" focusable="false">' +
    faceOf(mask, colorHex) +
    eyesOfCast(colorHex, false) +
    '</svg>'
  )
}
