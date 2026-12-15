/* The entity mark, copied from src/lib/markSvg.js and
 * src/composables/entityMark.js.
 *
 * The gallery has no build step and opens from file://, so this is a classic
 * script rather than a module. The copy differs from the app in exactly three
 * mechanical ways, and tests/unit/design-gallery.test.cjs re-derives it from
 * src to prove nothing else moved:
 *
 *   1. the vue import became a pass-through — this file animates the DOM
 *      itself, the app uses reactivity to re-render around it;
 *   2. the two files are inlined in the order the app loads them (the drawing
 *      first, its consumer second), since a classic script cannot import;
 *   3. the exports became one global, window.EntityMark.
 *
 * Everything below the shim is the app code, byte for byte.
 */
(function () {
  const reactive = (value) => value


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
const SHAPES = [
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

const shapeById = (id) => SHAPES.find((shape) => shape.id === id) || SHAPES[0]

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
function svgFor(shapeId) {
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
function castSvg(shapeId, colorHex) {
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
function previewSvg(shapeId, colorHex) {
  const mask = shapeById(shapeId).mask
  return (
    '<svg viewBox="-19 -19 38 38" shape-rendering="crispEdges" aria-hidden="true" focusable="false">' +
    faceOf(mask, colorHex) +
    eyesOfCast(colorHex, false) +
    '</svg>'
  )
}



/* The drawing lives in src/lib/markSvg.js so the marketing site can render
   the same character without this module's Vue, rAF loop and document.
   Re-exported here: this module is still the app's public surface. */

const DEFAULT_SHAPE = 'squircle'

/* One cadence for every mark. How far the gaze travels, how often it re-aims,
   how often the lids close, how greedy a wink is and how slow the breath is. */
const BASE = { gaze: 3.2, gazeEvery: [2100, 2800], blinkEvery: [2400, 3400], wink: 0.28, breathe: 520, lid: 0 }

const MOODS = [
  { id: 'none', name: 'Default', glyph: '' },
  { id: 'happy', name: 'Happy', glyph: '😄' },
  { id: 'cool', name: 'Cool', glyph: '😎' },
  { id: 'focus', name: 'Focused', glyph: '🧠' },
  { id: 'sleepy', name: 'Sleepy', glyph: '😴' },
  { id: 'hype', name: 'Excited', glyph: '🤩' },
]

/**
 * The mood drawer. Quick moods are only the shortlist; this is the searchable
 * library behind it, grouped so the drawer can be browsed without typing. It is
 * the full Unicode emoji set, not a shortlist, with keywords for every glyph.
 */
const EMOJI_SOURCE = [["faces", "Faces", "\ud83d\ude00\tGrinning\tGrinning Face face grin nice happy laugh smile teeth cheery smiling cheerful grinning\n\ud83d\ude03\tSmiling Face With Open Mouth\tbig yay eyes face grin open happy mouth smile teeth awesome smiling grinning grinning face with big eyes with\n\ud83d\ude04\tHappy\tSmiling Face With Open Mouth And Eyes Happy eye lol eyes face grin open happy laugh mouth smile smiling grinning with and joy\n\ud83d\ude01\tBeaming\tGrinning Face With Smiling Eyes Beaming eye eyes face grin nice happy smile teeth beaming smiling grinning with\n\ud83d\ude06\tLaughing\tSmiling Face With Open Mouth And Tightly-Closed Eyes Laughing lol eyes face haha open rofl happy laugh mouth smile closed hahaha smiling grinning squinting with and tightly grin\n\ud83d\ude05\tRelieved\tSmiling Face With Open Mouth And Cold Sweat Relieved cold face open mouth smile sweat stress excited nervous smiling dejected grinning stressed with and\n\ud83e\udd23\tRolling On The Floor Laughing\tjoy lol face haha hehe lmao rofl tear floor funny happy laugh crying roflmao rolling hilarious rolling on the floor laughing on the laughing\n\ud83d\ude02\tTears of joy\tFace With Tears Of Joy of joy lol face haha hehe lmao rofl tear feels funny happy laugh crying roflmao hilarious with tears cry\n\ud83d\ude42\tCalm\tSlightly Smiling Face Calm face happy smile smiling slightly\n\ud83d\ude43\tUpside down\tUpside-Down Face Upside down face hehe smile upside silly\n\ud83e\udee0\tMelting Face\thot lol face haha heat melt liquid melting sarcasm dissolve disappear sarcastic embarrassed melting face\n\ud83d\ude09\tWink\tWinking Face Wink face sexy wink flirt slide tease winks winking heartbreaker\n\ud83d\ude0a\tContent\tSmiling Face With Eyes Content eye eyes face glad blush smile smiling satisfied with\n\ud83d\ude07\tAngel\tSmiling Face With Halo Angel face halo tale angel fairy happy smile angels spirit angelic blessed fantasy smiling innocent peaceful fairytale with\n\ud83e\udd70\tLoved\tSmiling Face With Eyes And Three Hearts Loved 3 ily you face love adore crush heart smile hearts romance smiling with eyes and three\n\ud83d\ude0d\tHeart eyes\tSmiling Face With Heart-Shaped Eyes Heart eyes 143 bae eye ily face love xoxo feels smile hearts kisses romance romantic heart smiling with shaped\n\ud83e\udd29\tStarstruck\tGrinning Face With Star Eyes Starstruck wow eyes face star smile excited grinning struck starry eyed with hype\n\ud83d\ude18\tFace Throwing A Kiss\tbae ily you face kiss love miss muah xoxo flirt heart lover adorbs smooch blowing romantic face blowing a kiss throwing a\n\ud83d\ude17\tKissing Face\t143 ily you date face kiss love xoxo flirt dating smooch smooches kissing face kissing\n\u263a\ufe0f\tSmiling Face\tface happy smile relaxed smiling outlined smiling face\n\ud83d\ude1a\tKissing Face With Closed Eyes\t143 bae eye ily date eyes face xoxo blush flirt closed dating kisses kissing smooches kissing face with closed eyes with\n\ud83d\ude19\tKissing Face With Smiling Eyes\t143 eye ily date eyes face kiss love flirt night smile closed dating kisses kissing smiling kissing face with smiling eyes with\n\ud83e\udd72\tSmiling Face With Tear\tjoy face glad pain tear happy proud smile smiley smiling touched grateful relieved smiling face with tear with\n\ud83d\ude0b\tFace Savouring Delicious Food\tum eat yum face food full savor smile tasty yummy hungry smiling delicious face savoring food savouring\n\ud83d\ude1b\tFace With Stuck-Out Tongue\tcool face nice party sweet tongue awesome stuck out face with tongue with stuck out\n\ud83d\ude1c\tFace With Stuck-Out Tongue And Winking Eye\teye epic face joke wink yolo crazy funny loopy nutty party wacky tongue weirdo winking stuck out winking face with tongue with stuck out and\n\ud83e\udd2a\tGrinning Face With One Large And One Small Eye\teye eyes face zany crazy goofy large small zany face grinning with one and\n\ud83d\ude1d\tFace With Stuck-Out Tongue And Tightly-Closed Eyes\teye omg eyes face yolo gross taste closed tongue horrible whatever squinting stuck out squinting face with tongue with stuck out and tightly\n\ud83e\udd11\tMoney-Mouth Face\tface paid money mouth money mouth money mouth face\n\ud83e\udd17\tHug\tHugging Face Hug hug face open hands hugging smiling with warm\n\ud83e\udd2d\tGiggle\tSmiling Face With Eyes And Hand Covering Mouth Giggle face hand oops mouth shock giggle secret sudden whoops giggling surprise realization with over smiling eyes and covering\n\ud83e\udee2\tFace With Open Eyes And Hand Over Mouth\tawe omg eyes face gasp hand open over mouth quiet shock scared surprise amazement disbelief embarrass face with open eyes and hand over mouth with and\n\ud83e\udee3\tFace With Peeking Eye\teye shy face hide peek peep stare hiding scared peeking embarrass captivated face with peeking eye with\n\ud83e\udd2b\tQuiet\tFace With Finger Covering Closed Lips Quiet shh face quiet shush shushing with finger covering closed lips\n\ud83e\udd14\tThinking\tThinking Face hmm chin face ponder consider thinking pondering wondering\n\ud83e\udee1\tSalute\tSaluting Face Salute ok sir yes face good luck ma\u2019am salute troops respect saluting\n\ud83e\udd10\tZipper-Mouth Face\tzip face keep shut mouth quiet secret zipper zipper mouth zipper mouth face\n\ud83e\udd28\tFace With One Eyebrow Raised\thmm face mild what emoji raised eyebrow skeptic distrust surprise disbelief skeptical skepticism disapproval face with raised eyebrow with one\n\ud83d\ude10\tNeutral Face\toh meh face fine blank shade awkward deadpan jealous neutral unhappy straight unamused whatever unimpressed neutral face expressionless\n\ud83d\ude11\tExpressionless Face\toh uh meh not omg dead face fine awkward jealous unhappy straight whatever unimpressed inexpressive expressionless expressionless face\n\ud83d\ude36\tFace Without Mouth\tface mute blank mouth quiet secret silent awkward silence mouthless speechless expressionless face without mouth without\n\ud83e\udee5\tDotted Line Face\tmeh wtv face hide line dotted hidden whatever depressed disappear introvert invisible dotted line face\n\ud83d\ude36\u200d\ud83c\udf2b\ufe0f\tFace In Clouds\tfog face head clouds absentminded face in clouds in\n\ud83d\ude0f\tSmirk\tSmirking Face Smirk sly boss face leer smug swag flirt homie shade slick smirk suave dapper kidding snicker suspicious smirking clever\n\ud83d\ude12\tUnamused Face\t... jel smh ugh uhh face fine bored jelly weird pissed jealous unhappy unamused whatever unamused face\n\ud83d\ude44\tFace With Rolling Eyes\tugh eyes face shade eyeroll rolling whatever face with rolling eyes with\n\ud83d\ude2c\tGrimacing Face\tawk face smile awkward dentist grimace smiling grinning grimacing grimacing face\n\ud83d\ude2e\u200d\ud83d\udca8\tFace Exhaling\tblow face gasp sigh groan smoke exhale relief smiley blowing whisper whistle exhaling exhausted face exhaling\n\ud83e\udd25\tLying Face\tlie face liar lying pinocchio lying face\n\ud83e\udee8\tShaking Face\tomg wow daze face whoa crazy panic shock shaking vibrate surprise earthquake shaking face\n\ud83d\ude42\u200d\u2194\ufe0f\tHead Shaking Horizontally\tno head shake shaking horizontally head shaking horizontally\n\ud83d\ude42\u200d\u2195\ufe0f\tHead Shaking Vertically\tnod yes head shaking vertically head shaking vertically\n\ud83d\ude0c\tPeaceful\tRelieved Face Peaceful zen calm face peace relief relieved\n\ud83d\ude14\tPensive Face\tsad died face lost awful bored sucks losing pensive dejected pensive face disappointed\n\ud83d\ude2a\tDrowsy\tSleepy Face Drowsy sad face good night sleep tired crying sleepy sleeping\n\ud83e\udd24\tDrooling\tDrooling Face face drooling hungry\n\ud83d\ude34\tSleepy\tSleeping Face Sleepy bed nap zzz face good yawn night sleep tired bedtime sleeping whatever goodnight\n\ud83e\udee9\tFace With Bags Under Eyes\tbags eyes face late bored tired weary sleepy fatigued exhausted face with bags under eyes with under\n\ud83d\ude37\tFace With Medical Mask\tdr cold face mask sick germs doctor dentist medical medicine dermatologist face with medical mask with\n\ud83e\udd12\tFace With Thermometer\till face sick thermometer face with thermometer with\n\ud83e\udd15\tFace With Head-Bandage\tface hurt ouch injury bandage head bandage face with head bandage with head\n\ud83e\udd22\tNauseated Face\tface sick gross nasty vomit nauseated nauseated face\n\ud83e\udd2e\tFace With Open Mouth Vomiting\tew up barf face puke sick spew gross throw vomit vomiting face vomiting with open mouth\n\ud83e\udd27\tSneezing Face\tflu face sick fever sneeze sneezing gesundheit sneezing face\n\ud83e\udd75\tOverheated Face\thot face heat dying stroke tongue panting hot face feverish sweating red faced overheated\n\ud83e\udd76\tFreezing\tFreezing Face blue cold face teeth icicles subzero freezing frostbite faced\n\ud83e\udd74\tFace With Uneven Eyes And Wavy Mouth\teyes face wavy dizzy drunk mouth tipsy woozy uneven woozy face intoxicated with and\n\ud83d\ude35\tDizzy Face\tout dead eyes face sick dizzy feels tired knocked crossed out face with crossed out eyes\n\ud83d\ude35\u200d\ud83d\udcab\tFace With Spiral Eyes\tomg eyes face whoa woah dizzy woozy smiley spiral trouble confused hypnotized face with spiral eyes with\n\ud83e\udd2f\tMind blown\tShocked Face With Exploding Head Mind blown no way head mind explode shocked exploding mindblown face with wow\n\ud83e\udd20\tFace With Cowboy Hat\that face cowboy cowgirl cowboy hat face with\n\ud83e\udd73\tParty\tFace With Party Horn And Hat hat bday face horn happy party hooray excited birthday partying celebrate celebration with and\n\ud83e\udd78\tDisguised Face\tspy face nose tash tache person eyebrow glasses disguise mustache incognito moustache disguised face disguised\n\ud83d\ude0e\tCool\tSmiling Face With Sunglasses Cool bro rad win cool face slay swag beach smile style bright shades awesome relaxed chilling sunglasses smiling with\n\ud83e\udd13\tNerd\tNerd Face face geek nerd smart brainy clever expert gifted glasses intelligent\n\ud83e\uddd0\tCurious\tFace With Monocle Curious face rich fancy classy stuffy monocle wealthy with think\n\ud83d\ude15\tConfused Face\thm meh not sad face sure dunno frown sorry confused befuddled confusing confused face\n\ud83e\udee4\tFace With Diagonal Mouth\tmeh wtv face doubt mouth unsure confused diagonal doubtful whatever confusion skeptical frustrated frustration disappointed face with diagonal mouth with\n\ud83d\ude1f\tWorried Face\tsad face worry nerves stress anxious nervous worried stressed surprised butterflies worried face\n\ud83d\ude41\tSlightly Frowning Face\tsad face frown frowning slightly slightly frowning face\n\u2639\ufe0f\tFrowning Face\tsad face frown frowning frowning face\n\ud83d\ude2e\tSurprised\tFace With Open Mouth Surprised omg wow you face open whoa mouth forgot unreal believe shocked sympathy surprised unbelievable with oh\n\ud83d\ude2f\tHushed Face\tomg epic face whoa woah hushed stunned surprised hushed face\n\ud83d\ude32\tAstonished\tAstonished Face no omg way cost face shocked totally astonished wow\n\ud83d\ude33\tFlushed Face\thot wow dead face geez heat jeez what crazy dazed amazed awkward flushed disbelief impressed embarrassed flushed face\n\ud83e\udd7a\tPleading\tFace With Pleading Eyes big not sad why eyes face mercy puppy please pretty begging pleading with\n\ud83e\udd79\tFace Holding Back Tears\taww cry joy sad back face proud tears please resist holding feelings grateful gratitude admiration embarrassed face holding back tears\n\ud83d\ude26\tFrowning Face With Open Mouth\twow face open what frown guard mouth scary caught scared frowning surprise frowning face with open mouth with\n\ud83d\ude27\tAnguished Face\twow face what scary forgot scared unhappy stressed surprise anguished anguished face\n\ud83d\ude28\tFearful Face\tface fear blame afraid scared anxious fearful worried fearful face\n\ud83d\ude30\tFace With Open Mouth And Cold Sweat\teek blue cold face open mouth sweat yikes rushed scared anxious nervous anxious face with sweat with and\n\ud83d\ude25\tDisappointed But Relieved Face\tnot sad call face time whew close sweat anxious relieved complicated disappointed sad but relieved face but\n\ud83d\ude22\tSad\tCrying Face Sad cry sad face miss tear awful feels crying triste unhappy\n\ud83d\ude2d\tSobbing\tLoudly Crying Face Sobbing cry sad sob face tear tears crying loudly bawling unhappy\n\ud83d\ude31\tScream\tFace Screaming In Fear Scream epic face fear woah munch scared scream fearful shocked screamer screaming surprised in\n\ud83d\ude16\tConfounded Face\tmad sad face feels cringe annoyed confused confounded distraught frustrated confounded face\n\ud83d\ude23\tPersevering Face\tface focus headache persevere concentrate persevering concentration persevering face\n\ud83d\ude1e\tDisappointed Face\tsad face fail awful blame losing unhappy dejected disappointed disappointed face\n\ud83d\ude13\tFace With Cold Sweat\tsad cold face close feels sweat yikes scared nervous downcast headache downcast face with sweat with\n\ud83d\ude29\tWeary Face\tmad sad face fail nooo feels tired weary crying hungry sleepy unhappy weary face\n\ud83d\ude2b\tTired Face\tnap sad cost face feels tired sneeze tired face\n\ud83e\udd71\tYawning Face\tnap zzz face yawn bored night sleep tired sleepy bedtime yawning whatever goodnight yawning face\n\ud83d\ude24\tDetermined\tFace With Look Of Triumph Determined mad won face fume fury nose anger angry feels steam fuming furious triumph unhappy with from look of huff\n\ud83d\ude21\tPouting Face\tmad red face rage anger angry feels shade upset enraged pouting unhappy maddening enraged face\n\ud83d\ude20\tAngry\tAngry Face mad face rage anger angry blame feels shade upset unhappy maddening frustrated\n\ud83e\udd2c\tSerious Face With Symbols Covering Mouth\tmad face mouth censor pissed cursing cussing symbols swearing face with symbols on mouth serious with covering\n\ud83d\ude08\tSmiling Face With Horns\tevil face tale demon devil fairy horns shade smile purple fantasy smiling fairytale smiling face with horns with\n\ud83d\udc7f\tImp\timp evil face tale angry demon devil fairy horns shade purple fantasy fairytale mischievous angry face with horns\n\ud83d\udc80\tSkull\ti\u2019m body dead face lmao tale yolo skull death fairy monster fairytale\n\u2620\ufe0f\tSkull And Crossbones\tbone dead face death skull monster crossbones skull and crossbones and\n\ud83d\udca9\tPile Of Poo\tbs doo fml poo smh dung face pile poop turd comic stink smelly stinks stinky monster pile of poo of\n\ud83e\udd21\tClown Face\tface clown clown face\n\ud83d\udc79\tJapanese Ogre\togre face mask tale devil fairy scary fantasy monster creature fairytale japanese\n\ud83d\udc7a\tJapanese Goblin\tface mask mean tale angry fairy goblin fantasy monster creature fairytale japanese\n\ud83d\udc7b\tGhost\tboo face tale ghost fairy scary silly excited fantasy monster creature haunting fairytale halloween\n\ud83d\udc7d\tAlien\tExtraterrestrial Alien ufo face tale alien fairy space fantasy monster creature fairytale extraterrestrial\n\ud83d\udc7e\tAlien Monster\tufo face game tale alien fairy gamer games space fantasy monster creature fairytale pixelated alien monster extraterrestrial\n\ud83e\udd16\tRobot\tRobot Face face robot monster bot ai\n\ud83d\ude3a\tSmiling Cat Face With Open Mouth\tcat face open mouth smile animal smiling grinning grinning cat with\n\ud83d\ude38\tGrinning Cat Face With Smiling Eyes\tcat eye eyes face grin smile animal smiling grinning grinning cat with smiling eyes with\n\ud83d\ude39\tCat Face With Tears Of Joy\tcat joy lol face tear laugh tears animal laughing cat with tears of joy with of\n\ud83d\ude3b\tSmiling Cat Face With Heart-Shaped Eyes\tcat eye face love heart smile animal smiling heart eyes smiling cat with heart eyes with shaped eyes\n\ud83d\ude3c\tCat Face With Wry Smile\tcat wry face smile animal ironic cat with wry smile with\n\ud83d\ude3d\tKissing Cat Face With Closed Eyes\tcat eye eyes face kiss animal closed kissing kissing cat with\n\ud83d\ude40\tWeary Cat Face\toh cat face weary animal weary cat surprised\n\ud83d\ude3f\tCrying Cat Face\tcat cry sad face tear animal crying crying cat\n\ud83d\ude3e\tPouting Cat Face\tcat face animal pouting pouting cat\n\ud83d\ude48\tSee-No-Evil Monkey\tno omg smh evil face hide watch forgot monkey scared secret gesture forbidden prohibited embarrassed see no evil monkey see\n\ud83d\ude49\tHear-No-Evil Monkey\tno not shh tmi ears evil face hear animal listen monkey secret gesture forbidden prohibited hear no evil monkey\n\ud83d\ude4a\tSpeak-No-Evil Monkey\tno not evil face oops quiet speak animal monkey secret gesture stealth forbidden prohibited speak no evil monkey\n\ud83d\udc8c\tLove Letter\tlove mail heart letter romance valentine love letter\n\ud83d\udc98\tHeart With Arrow\t143 ily date love arrow cupid heart adorbs emotion romance valentine heart with arrow with\n\ud83d\udc9d\tHeart With Ribbon\t143 ily xoxo heart kisses ribbon emotion valentine anniversary heart with ribbon with\n\ud83d\udc96\tSparkling Heart\t143 ily good xoxo heart night kisses emotion excited morning sparkle sparkling sparkling heart\n\ud83d\udc97\tGrowing Heart\t143 ily muah xoxo heart pulse kisses emotion excited growing nervous heartpulse growing heart\n\ud83d\udc93\tBeating Heart\t143 ily love heart pulse cardio beating emotion heartbeat pulsating beating heart\n\ud83d\udc9e\tRevolving Hearts\t143 heart adorbs hearts emotion revolving anniversary revolving hearts\n\ud83d\udc95\tTwo Hearts\t143 ily two date love xoxo heart dating hearts kisses loving emotion two hearts anniversary\n\ud83d\udc9f\tHeart Decoration\t143 heart white hearth purple emotion decoration heart decoration\n\u2763\ufe0f\tHeavy Heart Exclamation Mark Ornament\tmark heart heavy exclamation punctuation heart exclamation ornament\n\ud83d\udc94\tBroken Heart\tsad break heart broken lonely crushed emotion heartbroken broken heart\n\u2764\ufe0f\u200d\ud83d\udd25\tHeart On Fire\tburn fire love lust heart sacred heart on fire on\n\u2764\ufe0f\u200d\ud83e\ude79\tMending Heart\twell heart mending healthier improving recovering recuperating mending heart\n\u2764\ufe0f\tHeavy Black Heart\tred love heart emotion red heart heavy black\n\ud83e\ude77\tPink Heart\t143 ily cute like love pink heart sweet emotion special adorable pink heart\n\ud83e\udde1\tOrange Heart\t143 heart orange orange heart\n\ud83d\udc9b\tYellow Heart\t143 ily love heart yellow cardiac emotion yellow heart\n\ud83d\udc9a\tGreen Heart\t143 ily love green heart emotion romantic green heart\n\ud83d\udc99\tBlue Heart\t143 ily blue love heart emotion romance blue heart\n\ud83e\ude75\tLight Blue Heart\t143 ily sky blue cute cyan like love teal heart light emotion special light blue heart\n\ud83d\udc9c\tPurple Heart\t143 ily love heart purple bestest emotion purple heart\n\ud83e\udd0e\tBrown Heart\t143 brown heart brown heart\n\ud83d\udda4\tHeart\tevil black heart wicked black heart\n\ud83e\ude76\tGrey Heart\t143 ily gray grey love heart slate silver emotion special grey heart\n\ud83e\udd0d\tHeart\t143 heart white white heart\n\ud83d\udc8b\tKiss Mark\tkiss lips mark sexy heart dating emotion kissing romance kiss mark\n\ud83d\udcaf\tHundred Points Symbol\ta+ 100 yup full keep true agree fleek point score truth clearly hundred perfect faithful definitely hundred points points symbol\n\ud83d\udca2\tAnger Symbol\tmad anger angry comic upset symbol anger symbol\n\ud83d\udca5\tCollision Symbol\tbomb boom comic collide explode collision symbol\n\ud83d\udcab\tDizzy\tDizzy Symbol star dizzy comic stars shining shooting symbol\n\ud83d\udca6\tSplashing Sweat Symbol\twet drip work comic drops sweat water squirt droplet workout droplets splashing sweat droplets symbol\n\ud83d\udca8\tDash Symbol\tgo away dash fart fast gone cloud comic gotta smoke dashing running dashing away symbol\n\ud83d\udd73\ufe0f\tHole\thole\n\ud83d\udcac\tSpeech Balloon\tsms talk text comic bubble dialog speech typing balloon message speech balloon\n\ud83d\udc41\ufe0f\u200d\ud83d\udde8\ufe0f\tEye In Speech Bubble\teye bubble speech balloon witness eye in speech bubble in\n\ud83d\udde8\ufe0f\tLeft Speech Bubble\tleft bubble dialog speech balloon left speech bubble\n\ud83d\uddef\ufe0f\tRight Anger Bubble\tmad anger angry right bubble balloon right anger bubble\n\ud83d\udcad\tThought Balloon\tidea cloud comic dream think bubble invent wonder balloon cartoon realize daydream thoughts decisions invention thought balloon thought\n\ud83d\udca4\tSleeping Symbol\tzzz good comic night sleep tired sleepy sleeping goodnight symbol\n\ud83d\udc4b\tWaving Hand Sign\thi yo bye cya g2g gtg hey you hand ttfn ttyl wave hello later outtie greetings waving hand waving sign\n\ud83e\udd1a\tRaised Back Of Hand\tback hand raised backhand raised back of hand of\n\ud83d\udd90\ufe0f\tRaised Hand With Fingers Splayed\thand stop finger raised fingers splayed hand with fingers splayed with\n\u270b\tRaised Hand\t5 five hand high stop raised raised hand\n\ud83d\udd96\tRaised Hand With Part Between Middle And Ring Fingers\thand hands finger salute vulcan vulcan salute raised with part between middle and ring fingers\n\ud83e\udef1\tRightwards Hand\thand hold reach right shake handshake rightward rightwards rightwards hand\n\ud83e\udef2\tLeftwards Hand\thand hold left reach shake leftward handshake leftwards leftwards hand\n\ud83e\udef3\tPalm Down Hand\tup down drop hand palm pick shoo dismiss dropped palm down hand\n\ud83e\udef4\tPalm Up Hand\tme come hand hold know lift palm tell catch offer beckon palm up hand up\n\ud83e\udef7\tLeftwards Pushing Hand\tfive halt hand high hold push slap stop wait block pause refuse pushing leftward leftwards leftwards pushing hand\n\ud83e\udef8\tRightwards Pushing Hand\tfive halt hand high hold push slap stop wait block pause refuse pushing rightward rightwards rightwards pushing hand\n\ud83d\udc4c\tOk Hand Sign\tok bet got rad dope hand okay sure fleek fosho legit pinch sweet three gotcha ok hand awesome sign\n\ud83e\udd0c\tPinched Fingers\thuh ugh zip hand hold what relax fingers gesture pinched patience sarcastic interrogation pinched fingers\n\ud83e\udd0f\tPinching Hand\tbit hand sort small amount little fingers pinching pinching hand\n\u270c\ufe0f\tVictory Hand\tv hand peace victory victory hand\n\ud83e\udd1e\tHand With Index And Middle Fingers Crossed\thand luck cross finger crossed fingers crossed fingers with index and middle\n\ud83e\udef0\tHand With Index Finger And Thumb Crossed\t<3 hand love snap heart index money thumb finger crossed expensive hand with index finger and thumb crossed with and\n\ud83e\udd1f\tI Love You Hand Sign\tily you hand love three fingers gesture love you love you gesture i sign\n\ud83e\udd18\tSign Of The Horns\thand sign horns finger rock on sign of the horns of the\n\ud83e\udd19\tCall Me Hand\tme call hand hang loose shaka call me hand\n\ud83d\udc48\tLeft Pointing Backhand Index\thand left index point finger backhand pointing backhand index pointing left\n\ud83d\udc49\tRight Pointing Backhand Index\thand index point right finger backhand pointing backhand index pointing right\n\ud83d\udc46\tUp Pointing Backhand Index\tup hand index point finger backhand pointing backhand index pointing up\n\ud83d\udd95\tReversed Hand With Middle Finger Extended\thand finger middle middle finger reversed with extended\n\ud83d\udc47\tDown Pointing Backhand Index\tdown hand index point finger backhand pointing backhand index pointing down\n\u261d\ufe0f\tUp Pointing Index\tup hand this index point finger pointing index pointing up\n\ud83e\udef5\tIndex Pointing At The Viewer\tat you hand poke index finger viewer pointing index pointing at the viewer the\n\ud83d\udc4d\tThumbs Up Sign\t+1 up yes good hand like thumb thumbs up thumbs sign\n\ud83d\udc4e\tThumbs Down Sign\t1 no bad down good hand nope thumb thumbs dislike thumbs down sign\n\u270a\tRaised Fist\tfist hand punch raised clenched solidarity raised fist\n\ud83d\udc4a\tFisted Hand Sign\tbro boom bruh bump fist hand rock ttyl agree pound punch correct knuckle clenched oncoming absolutely oncoming fist fisted sign\n\ud83e\udd1b\tLeft-Facing Fist\tfist leftwards left facing left facing fist left facing\n\ud83e\udd1c\tRight-Facing Fist\tfist rightwards right facing right facing fist right facing\n\ud83d\udc4f\tClapping Hands Sign\tjob yay clap good hand nice well great homie prayed awesome excited applause approval congrats clapping hands congratulations clapping hands sign\n\ud83d\ude4c\tPerson Raising Both Hands In Celebration\thand hands hooray praise raised gesture raising celebration raising hands person both in\n\ud83e\udef6\tHeart Hands\t<3 you love hands heart heart hands\n\ud83d\udc50\tOpen Hands Sign\thug hand jazz open hands swerve open hands sign\n\ud83e\udd32\tPalms Up Together\tup dua pray wish hands palms cupped prayer together palms up together\n\ud83e\udd1d\tHandshake\tdeal hand shake meeting handshake agreement\n\ud83d\ude4f\tPerson With Folded Hands\task beg bow thx cmon five hand high pray folded please thanks blessed gesture appreciate folded hands person with hands\n\u270d\ufe0f\tWriting Hand\thand write writing writing hand\n\ud83d\udc85\tNail Polish\tcare done nail bored makeup polish manicure whatever cosmetics nail polish\n\ud83e\udd33\tSelfie\tphone selfie camera\n\ud83d\udcaa\tFlexed Biceps\tarm bro gym flex beast bench curls gains press biceps jacked muscle ripped strong weightlift bodybuilder flexed biceps flexed\n\ud83e\uddbe\tMechanical Arm\tarm mechanical prosthetic accessibility mechanical arm\n\ud83e\uddbf\tMechanical Leg\tleg mechanical prosthetic accessibility mechanical leg\n\ud83e\uddb5\tLeg\tleg bent foot kick knee limb\n\ud83e\uddb6\tFoot\tfoot feet kick ankle stomp\n\ud83d\udc42\tEar\tear body ears hear sound listen hearing listening\n\ud83e\uddbb\tEar With Hearing Aid\taid ear hard hearing accessibility ear with hearing aid with\n\ud83d\udc43\tNose\tnose body odor noses nosey smell smells\n\ud83e\udde0\tBrain\tBrain brain smart intelligent focus think\n\ud83e\udec0\tAnatomical Heart\tred beat real heart organ pulse heartbeat anatomical cardiology anatomical heart\n\ud83e\udec1\tLungs\tlung lungs organ breath breathe exhalation inhalation respiration\n\ud83e\uddb7\tTooth\ttooth teeth white pearly dentist\n\ud83e\uddb4\tBone\tdog bone bones skeleton wishbone\n\ud83d\udc40\tEyes\teye omg see eyes body face look peep googly seeing looking\n\ud83d\udc41\ufe0f\tEye\t1 eye one body\n\ud83d\udc45\tTongue\tbody lick slurp tongue\n\ud83d\udc44\tMouth\tbody kiss lips mouth beauty kissing lipstick\n\ud83e\udee6\tUncomfortable\tlip bite fear kiss sexy flirt worry biting anxious nervous worried flirting lipstick biting lip uncomfortable\n\ud83d\udc76\tBaby\tgoo baby young babies infant newborn children pregnant\n\ud83e\uddd2\tChild\tkid child young younger grandchild bright eyed\n\ud83d\udc66\tBoy\tboy kid son child young younger grandson bright eyed\n\ud83d\udc67\tGirl\tkid girl child virgo young zodiac younger daughter bright eyed granddaughter\n\ud83e\uddd1\tAdult\tadult person\n\ud83d\udc71\tPerson With Blond Hair\tblond human person blond haired person: blond hair with hair\n\ud83d\udc68\tMan\tman bro adult\n\ud83e\uddd4\tBearded Person\tbeard person bearded whiskers person: beard\n\ud83e\uddd4\u200d\u2642\ufe0f\tMan: Beard\tman beard bearded whiskers man: beard\n\ud83e\uddd4\u200d\u2640\ufe0f\tWoman: Beard\tbeard woman bearded whiskers woman: beard\n\ud83d\udc68\u200d\ud83e\uddb0\tMan: Red Hair\tbro man adult red hair man: red hair red hair\n\ud83d\udc68\u200d\ud83e\uddb1\tMan: Curly Hair\tbro man adult curly hair man: curly hair curly hair\n\ud83d\udc68\u200d\ud83e\uddb3\tMan: White Hair\tbro man adult white hair man: white hair white hair\n\ud83d\udc68\u200d\ud83e\uddb2\tMan: Bald\tbro man bald adult man: bald\n\ud83d\udc69\tWoman\tlady woman adult\n\ud83d\udc69\u200d\ud83e\uddb0\tWoman: Red Hair\tlady adult woman red hair woman: red hair red hair\n\ud83e\uddd1\u200d\ud83e\uddb0\tPerson: Red Hair\tadult person red hair person: red hair red hair\n\ud83d\udc69\u200d\ud83e\uddb1\tWoman: Curly Hair\tlady adult woman curly hair woman: curly hair curly hair\n\ud83e\uddd1\u200d\ud83e\uddb1\tPerson: Curly Hair\tadult person curly hair person: curly hair curly hair\n\ud83d\udc69\u200d\ud83e\uddb3\tWoman: White Hair\tlady adult woman white hair woman: white hair white hair\n\ud83e\uddd1\u200d\ud83e\uddb3\tPerson: White Hair\tadult person white hair person: white hair white hair\n\ud83d\udc69\u200d\ud83e\uddb2\tWoman: Bald\tbald lady adult woman woman: bald\n\ud83e\uddd1\u200d\ud83e\uddb2\tPerson: Bald\tbald adult person person: bald\n\ud83d\udc71\u200d\u2640\ufe0f\tWoman: Blond Hair\thair blond woman blonde blond haired woman: blond hair\n\ud83d\udc71\u200d\u2642\ufe0f\tMan: Blond Hair\tman hair blond blond haired man: blond hair\n\ud83e\uddd3\tOlder Adult\told wise adult person elderly grandparent older person older\n\ud83d\udc74\tOlder Man\tman old bald wise adult gramps old man elderly grandpa grandfather older\n\ud83d\udc75\tOlder Woman\told lady wise adult woman granny elderly grandma old woman grandmother older\n\ud83d\ude4d\tPerson Frowning\tfrown upset person annoyed gesture frowning disturbed irritated frustrated disgruntled disappointed person frowning\n\ud83d\ude4d\u200d\u2642\ufe0f\tDisappointed\tman frown upset annoyed gesture frowning disturbed irritated frustrated disgruntled man frowning disappointed\n\ud83d\ude4d\u200d\u2640\ufe0f\tWoman Frowning\tfrown upset woman annoyed gesture frowning disturbed irritated frustrated disgruntled disappointed woman frowning\n\ud83d\ude4e\tPerson With Pouting Face\tsulk frown scowl upset whine person grimace pouting downtrodden disappointed person pouting with face\n\ud83d\ude4e\u200d\u2642\ufe0f\tDisappointed\tman sulk frown scowl upset whine grimace pouting man pouting downtrodden disappointed\n\ud83d\ude4e\u200d\u2640\ufe0f\tWoman Pouting\tsulk frown scowl upset whine woman grimace pouting downtrodden disappointed woman pouting\n\ud83d\ude45\tFace With No Good Gesture\tno not hand person gesture prohibit forbidden person gesturing no face with good\n\ud83d\ude45\u200d\u2642\ufe0f\tMan Gesturing No\tno man not hand gesture prohibit forbidden man gesturing no gesturing\n\ud83d\ude45\u200d\u2640\ufe0f\tWoman Gesturing No\tno not hand woman gesture prohibit forbidden woman gesturing no gesturing\n\ud83d\ude46\tFace With Ok Gesture\tok omg hand person gesture exercise gesturing person gesturing ok face with\n\ud83d\ude46\u200d\u2642\ufe0f\tMan Gesturing Ok\tok man omg hand gesture exercise gesturing man gesturing ok\n\ud83d\ude46\u200d\u2640\ufe0f\tWoman Gesturing Ok\tok omg hand woman gesture exercise gesturing woman gesturing ok\n\ud83d\udc81\tInformation Desk Person\tflip hand fetch flick sassy gossip person sarcasm tipping whatever sarcastic seriously person tipping hand information desk\n\ud83d\udc81\u200d\u2642\ufe0f\tMan Tipping Hand\tman flip hand fetch flick sassy gossip sarcasm tipping whatever sarcastic seriously man tipping hand\n\ud83d\udc81\u200d\u2640\ufe0f\tWoman Tipping Hand\tflip hand fetch flick sassy woman gossip sarcasm tipping whatever sarcastic seriously woman tipping hand\n\ud83d\ude4b\tHappy Person Raising One Hand\tme hand here know pick raise person gesture raising question person raising hand happy one\n\ud83d\ude4b\u200d\u2642\ufe0f\tMan Raising Hand\tme man hand here know pick raise gesture raising question man raising hand\n\ud83d\ude4b\u200d\u2640\ufe0f\tWoman Raising Hand\tme hand here know pick raise woman gesture raising question woman raising hand\n\ud83e\uddcf\tDeaf Person\tear deaf hear person gesture deaf person accessibility\n\ud83e\uddcf\u200d\u2642\ufe0f\tAccessibility\tear man deaf hear gesture deaf man accessibility\n\ud83e\uddcf\u200d\u2640\ufe0f\tAccessibility\tear deaf hear woman gesture deaf woman accessibility\n\ud83d\ude47\tPerson Bowing Deeply\task beg bow pity favor sorry bowing person regret apology forgive gesture meditate meditation person bowing deeply\n\ud83d\ude47\u200d\u2642\ufe0f\tMeditation\task beg bow man pity favor sorry bowing regret apology forgive gesture meditate man bowing meditation\n\ud83d\ude47\u200d\u2640\ufe0f\tWoman Bowing\task beg bow pity favor sorry woman bowing regret apology forgive gesture meditate meditation woman bowing\n\ud83e\udd26\tFace Palm\tno oh not omg smh again shock person bewilder facepalm disbelief exasperation person facepalming face palm\n\ud83e\udd26\u200d\u2642\ufe0f\tMan Facepalming\tno oh man not omg smh again shock bewilder facepalm disbelief exasperation man facepalming facepalming\n\ud83e\udd26\u200d\u2640\ufe0f\tWoman Facepalming\tno oh not omg smh again shock woman bewilder facepalm disbelief exasperation woman facepalming facepalming\n\ud83e\udd37\tShrug\tidk who doubt dunno guess knows maybe shrug person whatever ignorance shrugging indifference person shrugging\n\ud83e\udd37\u200d\u2642\ufe0f\tMan Shrugging\tidk man who doubt dunno guess knows maybe shrug whatever ignorance shrugging indifference man shrugging\n\ud83e\udd37\u200d\u2640\ufe0f\tWoman Shrugging\tidk who doubt dunno guess knows maybe shrug woman whatever ignorance shrugging indifference woman shrugging\n\ud83e\uddd1\u200d\u2695\ufe0f\tHealth Worker\tnurse doctor health worker therapist healthcare health worker\n\ud83d\udc68\u200d\u2695\ufe0f\tMan Health Worker\tman nurse doctor health worker therapist healthcare man health worker\n\ud83d\udc69\u200d\u2695\ufe0f\tWoman Health Worker\tnurse woman doctor health worker therapist healthcare woman health worker\n\ud83e\uddd1\u200d\ud83c\udf93\tGraduate\tstudent graduate\n\ud83d\udc68\u200d\ud83c\udf93\tMan Student\tman student graduate man student\n\ud83d\udc69\u200d\ud83c\udf93\tWoman Student\twoman student graduate woman student\n\ud83e\uddd1\u200d\ud83c\udfeb\tInstructor\tteacher lecturer professor instructor\n\ud83d\udc68\u200d\ud83c\udfeb\tMan Teacher\tman teacher lecturer professor instructor man teacher\n\ud83d\udc69\u200d\ud83c\udfeb\tWoman Teacher\twoman teacher lecturer professor instructor woman teacher\n\ud83e\uddd1\u200d\u2696\ufe0f\tJustice\tlaw judge scales justice\n\ud83d\udc68\u200d\u2696\ufe0f\tMan Judge\tlaw man judge scales justice man judge\n\ud83d\udc69\u200d\u2696\ufe0f\tWoman Judge\tlaw judge woman scales justice woman judge\n\ud83e\uddd1\u200d\ud83c\udf3e\tGardener\tfarmer rancher gardener\n\ud83d\udc68\u200d\ud83c\udf3e\tMan Farmer\tman farmer rancher gardener man farmer\n\ud83d\udc69\u200d\ud83c\udf3e\tWoman Farmer\twoman farmer rancher gardener woman farmer\n\ud83e\uddd1\u200d\ud83c\udf73\tChef\tcook chef\n\ud83d\udc68\u200d\ud83c\udf73\tMan Cook\tman chef cook man cook\n\ud83d\udc69\u200d\ud83c\udf73\tWoman Cook\tchef cook woman woman cook\n\ud83e\uddd1\u200d\ud83d\udd27\tTradesperson\tplumber mechanic electrician tradesperson\n\ud83d\udc68\u200d\ud83d\udd27\tTradesperson\tman plumber mechanic electrician man mechanic tradesperson\n\ud83d\udc69\u200d\ud83d\udd27\tWoman Mechanic\twoman plumber mechanic electrician tradesperson woman mechanic\n\ud83e\uddd1\u200d\ud83c\udfed\tFactory Worker\tworker factory assembly industrial factory worker\n\ud83d\udc68\u200d\ud83c\udfed\tMan Factory Worker\tman worker factory assembly industrial man factory worker\n\ud83d\udc69\u200d\ud83c\udfed\tWoman Factory Worker\twoman worker factory assembly industrial woman factory worker\n\ud83e\uddd1\u200d\ud83d\udcbc\tOffice Worker\toffice worker manager business architect white collar office worker\n\ud83d\udc68\u200d\ud83d\udcbc\tMan Office Worker\tman office worker manager business architect white collar man office worker\n\ud83d\udc69\u200d\ud83d\udcbc\tWoman Office Worker\twoman office worker manager business architect white collar woman office worker\n\ud83e\uddd1\u200d\ud83d\udd2c\tMathematician\tchemist engineer scientist biologist physicist mathematician\n\ud83d\udc68\u200d\ud83d\udd2c\tMathematician\tman chemist engineer biologist physicist scientist man scientist mathematician\n\ud83d\udc69\u200d\ud83d\udd2c\tWoman Scientist\twoman chemist engineer biologist physicist scientist mathematician woman scientist\n\ud83e\uddd1\u200d\ud83d\udcbb\tTechnologist\tcoder computer inventor software developer technologist\n\ud83d\udc68\u200d\ud83d\udcbb\tMan Technologist\tman coder computer inventor software developer technologist man technologist\n\ud83d\udc69\u200d\ud83d\udcbb\tWoman Technologist\tcoder woman computer inventor software developer technologist woman technologist\n\ud83e\uddd1\u200d\ud83c\udfa4\tEntertainer\trock star actor singer rockstar entertainer\n\ud83d\udc68\u200d\ud83c\udfa4\tEntertainer\tman rock star actor singer rockstar man singer entertainer\n\ud83d\udc69\u200d\ud83c\udfa4\tWoman Singer\trock star actor woman singer rockstar entertainer woman singer\n\ud83e\uddd1\u200d\ud83c\udfa8\tPalette\tartist palette\n\ud83d\udc68\u200d\ud83c\udfa8\tMan Artist\tman artist palette man artist\n\ud83d\udc69\u200d\ud83c\udfa8\tWoman Artist\twoman artist palette woman artist\n\ud83e\uddd1\u200d\u2708\ufe0f\tPlane\tpilot plane\n\ud83d\udc68\u200d\u2708\ufe0f\tMan Pilot\tman pilot plane man pilot\n\ud83d\udc69\u200d\u2708\ufe0f\tWoman Pilot\tpilot plane woman woman pilot\n\ud83e\uddd1\u200d\ud83d\ude80\tAstronaut\tspace rocket astronaut\n\ud83d\udc68\u200d\ud83d\ude80\tMan Astronaut\tman space rocket astronaut man astronaut\n\ud83d\udc69\u200d\ud83d\ude80\tWoman Astronaut\tspace woman rocket astronaut woman astronaut\n\ud83e\uddd1\u200d\ud83d\ude92\tFirefighter\tfire firetruck firefighter\n\ud83d\udc68\u200d\ud83d\ude92\tMan Firefighter\tman fire firetruck firefighter man firefighter\n\ud83d\udc69\u200d\ud83d\ude92\tWoman Firefighter\tfire woman firetruck firefighter woman firefighter\n\ud83d\udc6e\tPolice Officer\tcop law over arrest police pulled officer citation apprehend undercover police officer\n\ud83d\udc6e\u200d\u2642\ufe0f\tMan Police Officer\tcop law man over arrest police pulled officer citation apprehend undercover man police officer\n\ud83d\udc6e\u200d\u2640\ufe0f\tWoman Police Officer\tcop law over woman arrest police pulled officer citation apprehend undercover woman police officer\n\ud83d\udd75\ufe0f\tSleuth Or Spy\tspy sleuth detective or\n\ud83d\udd75\ufe0f\u200d\u2642\ufe0f\tMan Detective\tman spy sleuth detective man detective\n\ud83d\udd75\ufe0f\u200d\u2640\ufe0f\tWoman Detective\tspy woman sleuth detective woman detective\n\ud83d\udc82\tGuardsman\tguard helmet london palace buckingham guardsman\n\ud83d\udc82\u200d\u2642\ufe0f\tBuckingham\tman guard helmet london palace man guard buckingham\n\ud83d\udc82\u200d\u2640\ufe0f\tWoman Guard\tguard woman helmet london palace buckingham woman guard\n\ud83e\udd77\tNinja\tsly war ninja fight hidden person secret skills fighter soldier stealth assassin\n\ud83d\udc77\tConstruction Worker\tfix hat man work build person repair worker hardhat rebuild remodel construction construction worker\n\ud83d\udc77\u200d\u2642\ufe0f\tMan Construction Worker\tfix hat man work build repair worker hardhat rebuild remodel construction man construction worker\n\ud83d\udc77\u200d\u2640\ufe0f\tWoman Construction Worker\tfix hat man work build woman repair worker hardhat rebuild remodel construction woman construction worker\n\ud83e\udec5\tPerson With Crown\tcrown noble regal royal person monarch royalty person with crown with\n\ud83e\udd34\tPrince\tking tale crown fairy royal prince fantasy royalty fairytale\n\ud83d\udc78\tPrincess\ttale crown fairy queen royal fantasy royalty princess fairytale\n\ud83d\udc73\tMan With Turban\tperson turban wearing person wearing turban man with\n\ud83d\udc73\u200d\u2642\ufe0f\tMan Wearing Turban\tman turban wearing man wearing turban\n\ud83d\udc73\u200d\u2640\ufe0f\tWoman Wearing Turban\twoman turban wearing woman wearing turban\n\ud83d\udc72\tMan With Gua Pi Mao\tpi cap gua hat mao guapi person chinese skullcap person with skullcap man with\n\ud83e\uddd5\tPerson With Headscarf\thead hijab woman tichel bandana kerchief mantilla headscarf woman with headscarf person with\n\ud83e\udd35\tMan In Tuxedo\tformal person tuxedo wedding person in tuxedo man in\n\ud83e\udd35\u200d\u2642\ufe0f\tMan In Tuxedo\tman groom formal tuxedo wedding man in tuxedo in\n\ud83e\udd35\u200d\u2640\ufe0f\tWoman In Tuxedo\twoman formal tuxedo wedding woman in tuxedo in\n\ud83d\udc70\tBride With Veil\tveil person wedding person with veil bride with\n\ud83d\udc70\u200d\u2642\ufe0f\tMan With Veil\tman veil wedding man with veil with\n\ud83d\udc70\u200d\u2640\ufe0f\tWoman With Veil\tveil bride woman wedding woman with veil with\n\ud83e\udd30\tPregnant Woman\twoman pregnant pregnant woman\n\ud83e\udec3\tPregnant Man\tman full belly bloated overeat pregnant pregnant man\n\ud83e\udec4\tPregnant Person\tfull belly person bloated overeat stuffed pregnant pregnant person\n\ud83e\udd31\tBreast-Feeding\tmom baby woman breast mother feeding nursing breast feeding\n\ud83d\udc69\u200d\ud83c\udf7c\tWoman Feeding Baby\tmom baby feed nanny woman mother feeding newborn nursing woman feeding baby\n\ud83d\udc68\u200d\ud83c\udf7c\tMan Feeding Baby\tdad man baby feed nanny father feeding newborn nursing man feeding baby\n\ud83e\uddd1\u200d\ud83c\udf7c\tPerson Feeding Baby\tbaby feed nanny parent feeding newborn nursing person feeding baby person\n\ud83d\udc7c\tBaby Angel\tbaby face tale angel fairy church fantasy fairytale baby angel\n\ud83c\udf85\tFather Christmas\ttale xmas claus fairy merry santa father fantasy holiday christmas santa claus celebration\n\ud83e\udd36\tMother Christmas\tmrs tale xmas claus fairy merry santa mother fantasy holiday christmas mrs. claus celebration\n\ud83e\uddd1\u200d\ud83c\udf84\tCelebration\tmx tale xmas claus fairy merry santa fantasy holiday mx claus christmas celebration\n\ud83e\uddb8\tSuperhero\tgood hero superhero superpower\n\ud83e\uddb8\u200d\u2642\ufe0f\tMan Superhero\tman good hero superhero superpower man superhero\n\ud83e\uddb8\u200d\u2640\ufe0f\tWoman Superhero\tgood hero woman heroine superhero superpower woman superhero\n\ud83e\uddb9\tSupervillain\tbad evil villain criminal superpower supervillain\n\ud83e\uddb9\u200d\u2642\ufe0f\tMan Supervillain\tbad man evil villain criminal superpower supervillain man supervillain\n\ud83e\uddb9\u200d\u2640\ufe0f\tWoman Supervillain\tbad evil woman villain criminal superpower supervillain woman supervillain\n\ud83e\uddd9\tMage\tmage play magic spell witch summon wizard fantasy sorcery sorcerer sorceress\n\ud83e\uddd9\u200d\u2642\ufe0f\tSorceress\tman mage play magic spell witch summon wizard fantasy sorcery man mage sorcerer sorceress\n\ud83e\uddd9\u200d\u2640\ufe0f\tWoman Mage\tmage play magic spell witch woman summon wizard fantasy sorcery sorcerer sorceress woman mage\n\ud83e\uddda\tFairy\tmyth tale fairy pixie wings person fantasy fairytale\n\ud83e\uddda\u200d\u2642\ufe0f\tFairytale\tman myth puck tale fairy pixie wings oberon person fantasy man fairy fairytale\n\ud83e\uddda\u200d\u2640\ufe0f\tWoman Fairy\tmyth tale fairy pixie wings woman person fantasy titania fairytale woman fairy\n\ud83e\udddb\tVampire\tblood fangs scary teeth undead vampire dracula halloween supernatural\n\ud83e\udddb\u200d\u2642\ufe0f\tSupernatural\tman blood fangs scary teeth undead vampire halloween man vampire supernatural\n\ud83e\udddb\u200d\u2640\ufe0f\tWoman Vampire\tblood fangs scary teeth woman undead vampire halloween supernatural woman vampire\n\ud83e\udddc\tMerperson\tsea ocean siren trident creature folklore merperson fairytale\n\ud83e\udddc\u200d\u2642\ufe0f\tFairytale\tsea ocean siren merman triton neptune trident creature folklore poseidon fairytale\n\ud83e\udddc\u200d\u2640\ufe0f\tFairytale\tsea ocean siren mermaid trident creature folklore merwoman fairytale\n\ud83e\udddd\tElf\telf myth elves magic fantasy magical folklore enchantment\n\ud83e\udddd\u200d\u2642\ufe0f\tEnchantment\telf man myth elves magic man elf fantasy magical folklore enchantment\n\ud83e\udddd\u200d\u2640\ufe0f\tEnchantment\telf myth elves magic woman fantasy magical folklore woman elf enchantment\n\ud83e\uddde\tGenie\trub jinn lamp myth genie djinn wishes fantasy\n\ud83e\uddde\u200d\u2642\ufe0f\tMan Genie\tman rub jinn lamp myth djinn genie wishes fantasy man genie\n\ud83e\uddde\u200d\u2640\ufe0f\tWoman Genie\trub jinn lamp myth djinn genie woman wishes fantasy woman genie\n\ud83e\udddf\tZombie\tdead scary zombie horror undead walking halloween apocalypse\n\ud83e\udddf\u200d\u2642\ufe0f\tApocalypse\tman dead scary horror undead zombie walking halloween man zombie apocalypse\n\ud83e\udddf\u200d\u2640\ufe0f\tWoman Zombie\tdead scary woman horror undead zombie walking halloween apocalypse woman zombie\n\ud83e\uddcc\tTrolling\ttale troll fairy fantasy monster trolling\n\ud83d\udc86\tFace Massage\tspa face relax salon person soothe getting massage tension therapy headache relaxing treatment person getting massage\n\ud83d\udc86\u200d\u2642\ufe0f\tMan Getting Massage\tman spa face relax salon soothe getting massage tension therapy headache relaxing treatment man getting massage\n\ud83d\udc86\u200d\u2640\ufe0f\tWoman Getting Massage\tspa face relax salon woman soothe getting massage tension therapy headache relaxing treatment woman getting massage\n\ud83d\udc87\tHaircut\tcut chop hair groom style barber beauty parlor person shears haircut cosmetology person getting haircut\n\ud83d\udc87\u200d\u2642\ufe0f\tMan Getting Haircut\tcut man chop hair groom style barber beauty parlor person shears haircut cosmetology man getting haircut getting\n\ud83d\udc87\u200d\u2640\ufe0f\tWoman Getting Haircut\tcut chop hair groom style woman barber beauty parlor person shears haircut cosmetology woman getting haircut getting\n\ud83d\udeb6\tPedestrian\tman gait hike pace walk amble person stride stroll walking pedestrian person walking\n\ud83d\udeb6\u200d\u2642\ufe0f\tMan Walking\tman gait hike pace walk amble stride stroll walking pedestrian man walking\n\ud83d\udeb6\u200d\u2640\ufe0f\tWoman Walking\tman gait hike pace walk amble woman stride stroll walking pedestrian woman walking\n\ud83d\udeb6\u200d\u27a1\ufe0f\tPerson Walking: Facing Right\tman gait hike pace walk amble right facing person stride stroll walking pedestrian person walking: facing right\n\ud83d\udeb6\u200d\u2640\ufe0f\u200d\u27a1\ufe0f\tWoman Walking: Facing Right\tman gait hike pace walk amble right woman facing stride stroll walking pedestrian woman walking: facing right\n\ud83d\udeb6\u200d\u2642\ufe0f\u200d\u27a1\ufe0f\tMan Walking: Facing Right\tman gait hike pace walk amble right facing stride stroll walking pedestrian man walking: facing right\n\ud83e\uddcd\tStanding Person\tstand person standing person standing\n\ud83e\uddcd\u200d\u2642\ufe0f\tMan Standing\tman stand standing man standing\n\ud83e\uddcd\u200d\u2640\ufe0f\tWoman Standing\tstand woman standing woman standing\n\ud83e\uddce\tKneeling Person\tkneel knees person kneeling person kneeling\n\ud83e\uddce\u200d\u2642\ufe0f\tMan Kneeling\tman kneel knees kneeling man kneeling\n\ud83e\uddce\u200d\u2640\ufe0f\tWoman Kneeling\tkneel knees woman kneeling woman kneeling\n\ud83e\uddce\u200d\u27a1\ufe0f\tPerson Kneeling: Facing Right\tkneel knees right facing person kneeling person kneeling: facing right\n\ud83e\uddce\u200d\u2640\ufe0f\u200d\u27a1\ufe0f\tWoman Kneeling: Facing Right\tkneel knees right woman facing kneeling woman kneeling: facing right\n\ud83e\uddce\u200d\u2642\ufe0f\u200d\u27a1\ufe0f\tMan Kneeling: Facing Right\tman kneel knees right facing kneeling man kneeling: facing right\n\ud83e\uddd1\u200d\ud83e\uddaf\tPerson With White Cane\tcane blind white person probing accessibility person with white cane with\n\ud83e\uddd1\u200d\ud83e\uddaf\u200d\u27a1\ufe0f\tPerson With White Cane: Facing Right\tcane blind right white facing person probing accessibility person with white cane: facing right with\n\ud83d\udc68\u200d\ud83e\uddaf\tMan With White Cane\tman cane blind white probing accessibility man with white cane with\n\ud83d\udc68\u200d\ud83e\uddaf\u200d\u27a1\ufe0f\tMan With White Cane: Facing Right\tman cane blind right white facing probing accessibility man with white cane: facing right with\n\ud83d\udc69\u200d\ud83e\uddaf\tWoman With White Cane\tcane blind white woman probing accessibility woman with white cane with\n\ud83d\udc69\u200d\ud83e\uddaf\u200d\u27a1\ufe0f\tWoman With White Cane: Facing Right\tcane blind right white woman facing probing accessibility woman with white cane: facing right with\n\ud83e\uddd1\u200d\ud83e\uddbc\tPerson In Motorized Wheelchair\tperson motorized wheelchair accessibility person in motorized wheelchair in\n\ud83e\uddd1\u200d\ud83e\uddbc\u200d\u27a1\ufe0f\tPerson In Motorized Wheelchair: Facing Right\tright facing person motorized wheelchair accessibility person in motorized wheelchair: facing right in\n\ud83d\udc68\u200d\ud83e\uddbc\tMan In Motorized Wheelchair\tman motorized wheelchair accessibility man in motorized wheelchair in\n\ud83d\udc68\u200d\ud83e\uddbc\u200d\u27a1\ufe0f\tMan In Motorized Wheelchair: Facing Right\tman right facing motorized wheelchair accessibility man in motorized wheelchair: facing right in\n\ud83d\udc69\u200d\ud83e\uddbc\tWoman In Motorized Wheelchair\twoman motorized wheelchair accessibility woman in motorized wheelchair in\n\ud83d\udc69\u200d\ud83e\uddbc\u200d\u27a1\ufe0f\tWoman In Motorized Wheelchair: Facing Right\tright woman facing motorized wheelchair accessibility woman in motorized wheelchair: facing right in\n\ud83e\uddd1\u200d\ud83e\uddbd\tPerson In Manual Wheelchair\tmanual person wheelchair accessibility person in manual wheelchair in\n\ud83e\uddd1\u200d\ud83e\uddbd\u200d\u27a1\ufe0f\tPerson In Manual Wheelchair: Facing Right\tright facing manual person wheelchair accessibility person in manual wheelchair: facing right in\n\ud83d\udc68\u200d\ud83e\uddbd\tMan In Manual Wheelchair\tman manual wheelchair accessibility man in manual wheelchair in\n\ud83d\udc68\u200d\ud83e\uddbd\u200d\u27a1\ufe0f\tMan In Manual Wheelchair: Facing Right\tman right facing manual wheelchair accessibility man in manual wheelchair: facing right in\n\ud83d\udc69\u200d\ud83e\uddbd\tWoman In Manual Wheelchair\twoman manual wheelchair accessibility woman in manual wheelchair in\n\ud83d\udc69\u200d\ud83e\uddbd\u200d\u27a1\ufe0f\tWoman In Manual Wheelchair: Facing Right\tright woman facing manual wheelchair accessibility woman in manual wheelchair: facing right in\n\ud83c\udfc3\tRunner\trun fast move race rush hurry quick speed person racing marathon person running runner\n\ud83c\udfc3\u200d\u2642\ufe0f\tMan Running\tman run fast move race rush hurry quick speed racing marathon man running running\n\ud83c\udfc3\u200d\u2640\ufe0f\tWoman Running\trun fast move race rush hurry quick speed woman racing marathon woman running running\n\ud83c\udfc3\u200d\u27a1\ufe0f\tPerson Running: Facing Right\trun fast move race rush hurry quick right speed facing person racing marathon person running: facing right running\n\ud83c\udfc3\u200d\u2640\ufe0f\u200d\u27a1\ufe0f\tWoman Running: Facing Right\trun fast move race rush hurry quick right speed woman facing racing marathon woman running: facing right running\n\ud83c\udfc3\u200d\u2642\ufe0f\u200d\u27a1\ufe0f\tMan Running: Facing Right\tman run fast move race rush hurry quick right speed facing racing marathon man running: facing right running\n\ud83d\udc83\tDancer\tdance flair let\u2019s salsa tango woman dancer groove dancing elegant festive flamenco woman dancing\n\ud83d\udd7a\tMan Dancing\tman dance flair let\u2019s salsa tango dancer groove dancing elegant festive flamenco man dancing\n\ud83d\udd74\ufe0f\tMan In Business Suit Levitating\tsuit person business levitating person in suit levitating man in\n\ud83d\udc6f\tWoman With Bunny Ears\tbff ear pair twin bunny party bestie dancer double people partying soulmate twinsies identical counterpart people with bunny ears woman with ears\n\ud83d\udc6f\u200d\u2642\ufe0f\tMen With Bunny Ears\tbff ear men pair twin bunny party bestie dancer double people partying soulmate twinsies identical counterpart men with bunny ears with ears\n\ud83d\udc6f\u200d\u2640\ufe0f\tWomen With Bunny Ears\tbff ear pair twin bunny party women bestie dancer double people partying soulmate twinsies identical counterpart women with bunny ears with ears\n\ud83e\uddd6\tPerson In Steamy Room\tday spa room relax sauna steam pamper person unwind luxurious steambath person in steamy room in steamy\n\ud83e\uddd6\u200d\u2642\ufe0f\tMan In Steamy Room\tday man spa room relax sauna steam pamper unwind luxurious steambath man in steamy room in steamy\n\ud83e\uddd6\u200d\u2640\ufe0f\tWoman In Steamy Room\tday spa room relax sauna steam woman pamper unwind luxurious steambath woman in steamy room in steamy\n\ud83e\uddd7\tPerson Climbing\tup rock climb scale person climber climbing mountain person climbing\n\ud83e\uddd7\u200d\u2642\ufe0f\tMan Climbing\tup man rock climb scale climber climbing mountain man climbing\n\ud83e\uddd7\u200d\u2640\ufe0f\tWoman Climbing\tup rock climb scale woman climber climbing mountain woman climbing\n\ud83e\udd3a\tFencer\tsword fencer person fencing person fencing\n\ud83c\udfc7\tHorse Racing\thorse sport jockey racing riding racehorse horse racing\n\u26f7\ufe0f\tSkier\tski snow skier\n\ud83c\udfc2\tSnowboarder\tski snow sport snowboard snowboarder\n\ud83c\udfcc\ufe0f\tGolfer\tpga tee ball golf putt caddy green range birdie person driving golfing person golfing golfer\n\ud83c\udfcc\ufe0f\u200d\u2642\ufe0f\tMan Golfing\tman pga tee ball golf putt caddy green range birdie driving golfing man golfing\n\ud83c\udfcc\ufe0f\u200d\u2640\ufe0f\tWoman Golfing\tpga tee ball golf putt caddy green range woman birdie driving golfing woman golfing\n\ud83c\udfc4\tSurfer\tsurf beach ocean sport swell waves person surfer surfing person surfing\n\ud83c\udfc4\u200d\u2642\ufe0f\tMan Surfing\tman surf beach ocean sport swell waves surfer surfing man surfing\n\ud83c\udfc4\u200d\u2640\ufe0f\tWoman Surfing\tsurf beach ocean sport swell waves person surfer surfing woman surfing woman\n\ud83d\udea3\tRowboat\toar row boat lake raft canoe river cruise paddle person rowing fishing rowboat person rowing boat\n\ud83d\udea3\u200d\u2642\ufe0f\tMan Rowing Boat\tman oar row boat lake raft canoe river cruise paddle rowing fishing rowboat man rowing boat\n\ud83d\udea3\u200d\u2640\ufe0f\tWoman Rowing Boat\toar row boat lake raft canoe river woman cruise paddle rowing fishing rowboat woman rowing boat\n\ud83c\udfca\tSwimmer\tswim sport person swimmer swimming freestyle triathlon person swimming\n\ud83c\udfca\u200d\u2642\ufe0f\tMan Swimming\tman swim sport swimmer swimming freestyle triathlon man swimming\n\ud83c\udfca\u200d\u2640\ufe0f\tWoman Swimming\tman swim sport swimmer swimming freestyle triathlon woman swimming woman\n\u26f9\ufe0f\tPerson With Ball\tnet ball throw person player dribble athletic bouncing basketball championship person bouncing ball with\n\u26f9\ufe0f\u200d\u2642\ufe0f\tMan Bouncing Ball\tman net ball throw player dribble athletic bouncing basketball championship man bouncing ball\n\u26f9\ufe0f\u200d\u2640\ufe0f\tWoman Bouncing Ball\tnet ball throw woman player dribble athletic bouncing basketball championship woman bouncing ball\n\ud83c\udfcb\ufe0f\tWeight Lifter\tlifter person weight barbell lifting weights workout deadlift bodybuilder powerlifting weightlifter person lifting weights\n\ud83c\udfcb\ufe0f\u200d\u2642\ufe0f\tMan Lifting Weights\tman lifter weight barbell lifting weights workout deadlift bodybuilder powerlifting weightlifter man lifting weights\n\ud83c\udfcb\ufe0f\u200d\u2640\ufe0f\tWoman Lifting Weights\twoman lifter weight barbell lifting weights workout deadlift bodybuilder powerlifting weightlifter woman lifting weights\n\ud83d\udeb4\tBicyclist\tbike cycle sport biking person riding bicycle cyclist bicyclist person biking\n\ud83d\udeb4\u200d\u2642\ufe0f\tMan Biking\tman bike cycle sport biking riding bicycle cyclist bicyclist man biking\n\ud83d\udeb4\u200d\u2640\ufe0f\tWoman Biking\tbike cycle sport woman biking riding bicycle cyclist bicyclist woman biking\n\ud83d\udeb5\tMountain Bicyclist\tbike cycle sport biking person riding bicycle cyclist mountain bicyclist person mountain biking\n\ud83d\udeb5\u200d\u2642\ufe0f\tMan Mountain Biking\tman bike cycle sport biking riding bicycle cyclist mountain bicyclist man mountain biking\n\ud83d\udeb5\u200d\u2640\ufe0f\tWoman Mountain Biking\tbike cycle sport woman biking riding bicycle cyclist mountain bicyclist woman mountain biking\n\ud83e\udd38\tPerson Doing Cartwheel\tflip happy active person excited cartwheel gymnastics somersault cartwheeling person cartwheeling doing\n\ud83e\udd38\u200d\u2642\ufe0f\tMan Cartwheeling\tman flip happy active excited cartwheel gymnastics somersault cartwheeling man cartwheeling\n\ud83e\udd38\u200d\u2640\ufe0f\tWoman Cartwheeling\tflip happy woman active excited cartwheel gymnastics somersault cartwheeling woman cartwheeling\n\ud83e\udd3c\tWrestlers\tduel ring combat people grapple wrestle wrestling tournament people wrestling wrestlers\n\ud83e\udd3c\u200d\u2642\ufe0f\tMen Wrestling\tmen duel ring combat grapple wrestle wrestling tournament men wrestling\n\ud83e\udd3c\u200d\u2640\ufe0f\tWomen Wrestling\tduel ring women combat grapple wrestle wrestling tournament women wrestling\n\ud83e\udd3d\tWater Polo\tpolo sport water person playing swimming waterpolo person playing water polo\n\ud83e\udd3d\u200d\u2642\ufe0f\tMan Playing Water Polo\tman polo sport water playing swimming waterpolo man playing water polo\n\ud83e\udd3d\u200d\u2640\ufe0f\tWoman Playing Water Polo\tpolo sport water woman playing swimming waterpolo woman playing water polo\n\ud83e\udd3e\tHandball\tlob ball hurl toss catch chuck pitch sport throw person playing handball athletics person playing handball\n\ud83e\udd3e\u200d\u2642\ufe0f\tMan Playing Handball\tlob man ball hurl toss catch chuck pitch sport throw playing handball athletics man playing handball\n\ud83e\udd3e\u200d\u2640\ufe0f\tWoman Playing Handball\tlob ball hurl toss catch chuck pitch sport throw woman playing handball athletics woman playing handball\n\ud83e\udd39\tJuggling\tact skill handle juggle manage person balance juggling balancing multitask person juggling\n\ud83e\udd39\u200d\u2642\ufe0f\tMan Juggling\tact man skill handle juggle manage balance juggling balancing multitask man juggling\n\ud83e\udd39\u200d\u2640\ufe0f\tWoman Juggling\tact skill woman handle juggle manage balance juggling balancing multitask woman juggling\n\ud83e\uddd8\tPerson In Lotus Position\tzen legs yoga yogi cross lotus peace relax legged person position serenity meditation person in lotus position in\n\ud83e\uddd8\u200d\u2642\ufe0f\tMan In Lotus Position\tman zen legs yoga yogi cross lotus peace relax legged position serenity meditation man in lotus position in\n\ud83e\uddd8\u200d\u2640\ufe0f\tWoman In Lotus Position\tzen legs yoga yogi cross lotus peace relax woman legged position serenity meditation woman in lotus position in\n\ud83d\udec0\tBath\ttub bath person taking bathtub person taking bath\n\ud83d\udecc\tSleeping Accommodation\tbed nap zzz good hotel night sleep tired person bedtime goodnight person in bed sleeping accommodation\n\ud83e\uddd1\u200d\ud83e\udd1d\u200d\ud83e\uddd1\tPeople Holding Hands\tbae bff hand hold flirt twins bestie couple dating people friends people holding hands holding hands\n\ud83d\udc6d\tTwo Women Holding Hands\tbae bff hand hold flirt girls twins women bestie couple dating friends sisters women holding hands two holding hands\n\ud83d\udc6b\tMan And Woman Holding Hands\tbae bff man hand hold flirt twins woman bestie couple dating friends woman and man holding hands and holding hands\n\ud83d\udc6c\tTwo Men Holding Hands\tbae bff men boys hand hold flirt twins bestie couple dating friends brothers men holding hands two holding hands\n\ud83d\udc8f\tKiss\tbae kiss babe date love mwah xoxo heart couple dating person romance together anniversary\n\ud83d\udc69\u200d\u2764\ufe0f\u200d\ud83d\udc8b\u200d\ud83d\udc68\tKiss: Woman, Man\tbae man babe date kiss love mwah xoxo heart woman couple dating person romance together anniversary kiss: woman, man\n\ud83d\udc68\u200d\u2764\ufe0f\u200d\ud83d\udc8b\u200d\ud83d\udc68\tKiss: Man, Man\tbae man babe date kiss love mwah xoxo heart couple dating person romance together anniversary kiss: man, man\n\ud83d\udc69\u200d\u2764\ufe0f\u200d\ud83d\udc8b\u200d\ud83d\udc69\tKiss: Woman, Woman\tbae babe date kiss love mwah xoxo heart woman couple dating person romance together anniversary kiss: woman, woman\n\ud83d\udc91\tCouple With Heart\tbae you babe kiss love heart couple dating person romance together anniversary relationship couple with heart with\n\ud83d\udc69\u200d\u2764\ufe0f\u200d\ud83d\udc68\tCouple With Heart: Woman, Man\tbae man you babe kiss love heart woman couple dating person romance together anniversary relationship couple with heart: woman, man with\n\ud83d\udc68\u200d\u2764\ufe0f\u200d\ud83d\udc68\tCouple With Heart: Man, Man\tbae man you babe kiss love heart couple dating person romance together anniversary relationship couple with heart: man, man with\n\ud83d\udc69\u200d\u2764\ufe0f\u200d\ud83d\udc69\tCouple With Heart: Woman, Woman\tbae you babe kiss love heart woman couple dating person romance together anniversary relationship couple with heart: woman, woman with\n\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc66\tFamily: Man, Woman, Boy\tboy man child woman family family: man, woman, boy\n\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67\tFamily: Man, Woman, Girl\tman girl child woman family family: man, woman, girl\n\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67\u200d\ud83d\udc66\tFamily: Man, Woman, Girl, Boy\tboy man girl child woman family family: man, woman, girl, boy\n\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc66\u200d\ud83d\udc66\tFamily: Man, Woman, Boy, Boy\tboy man child woman family family: man, woman, boy, boy\n\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67\u200d\ud83d\udc67\tFamily: Man, Woman, Girl, Girl\tman girl child woman family family: man, woman, girl, girl\n\ud83d\udc68\u200d\ud83d\udc68\u200d\ud83d\udc66\tFamily: Man, Man, Boy\tboy man child family family: man, man, boy\n\ud83d\udc68\u200d\ud83d\udc68\u200d\ud83d\udc67\tFamily: Man, Man, Girl\tman girl child family family: man, man, girl\n\ud83d\udc68\u200d\ud83d\udc68\u200d\ud83d\udc67\u200d\ud83d\udc66\tFamily: Man, Man, Girl, Boy\tboy man girl child family family: man, man, girl, boy\n\ud83d\udc68\u200d\ud83d\udc68\u200d\ud83d\udc66\u200d\ud83d\udc66\tFamily: Man, Man, Boy, Boy\tboy man child family family: man, man, boy, boy\n\ud83d\udc68\u200d\ud83d\udc68\u200d\ud83d\udc67\u200d\ud83d\udc67\tFamily: Man, Man, Girl, Girl\tman girl child family family: man, man, girl, girl\n\ud83d\udc69\u200d\ud83d\udc69\u200d\ud83d\udc66\tFamily: Woman, Woman, Boy\tboy child woman family family: woman, woman, boy\n\ud83d\udc69\u200d\ud83d\udc69\u200d\ud83d\udc67\tFamily: Woman, Woman, Girl\tgirl child woman family family: woman, woman, girl\n\ud83d\udc69\u200d\ud83d\udc69\u200d\ud83d\udc67\u200d\ud83d\udc66\tFamily: Woman, Woman, Girl, Boy\tboy girl child woman family family: woman, woman, girl, boy\n\ud83d\udc69\u200d\ud83d\udc69\u200d\ud83d\udc66\u200d\ud83d\udc66\tFamily: Woman, Woman, Boy, Boy\tboy child woman family family: woman, woman, boy, boy\n\ud83d\udc69\u200d\ud83d\udc69\u200d\ud83d\udc67\u200d\ud83d\udc67\tFamily: Woman, Woman, Girl, Girl\tgirl child woman family family: woman, woman, girl, girl\n\ud83d\udc68\u200d\ud83d\udc66\tFamily: Man, Boy\tboy man child family family: man, boy\n\ud83d\udc68\u200d\ud83d\udc66\u200d\ud83d\udc66\tFamily: Man, Boy, Boy\tboy man child family family: man, boy, boy\n\ud83d\udc68\u200d\ud83d\udc67\tFamily: Man, Girl\tman girl child family family: man, girl\n\ud83d\udc68\u200d\ud83d\udc67\u200d\ud83d\udc66\tFamily: Man, Girl, Boy\tboy man girl child family family: man, girl, boy\n\ud83d\udc68\u200d\ud83d\udc67\u200d\ud83d\udc67\tFamily: Man, Girl, Girl\tman girl child family family: man, girl, girl\n\ud83d\udc69\u200d\ud83d\udc66\tFamily: Woman, Boy\tboy child woman family family: woman, boy\n\ud83d\udc69\u200d\ud83d\udc66\u200d\ud83d\udc66\tFamily: Woman, Boy, Boy\tboy child woman family family: woman, boy, boy\n\ud83d\udc69\u200d\ud83d\udc67\tFamily: Woman, Girl\tgirl child woman family family: woman, girl\n\ud83d\udc69\u200d\ud83d\udc67\u200d\ud83d\udc66\tFamily: Woman, Girl, Boy\tboy girl child woman family family: woman, girl, boy\n\ud83d\udc69\u200d\ud83d\udc67\u200d\ud83d\udc67\tFamily: Woman, Girl, Girl\tgirl child woman family family: woman, girl, girl\n\ud83d\udde3\ufe0f\tSpeaking Head In Silhouette\tface head speak speaking silhouette speaking head in\n\ud83d\udc64\tBust In Silhouette\tbust shadow mysterious silhouette bust in silhouette in\n\ud83d\udc65\tBusts In Silhouette\tbff bust busts friend people friends everyone silhouette busts in silhouette in\n\ud83e\udec2\tPeople Hugging\thug love hello people thanks comfort embrace goodbye hugging farewell friendship people hugging\n\ud83d\udc6a\tFamily\tchild family\n\ud83e\uddd1\u200d\ud83e\uddd1\u200d\ud83e\uddd2\tFamily: Adult, Adult, Child\tadult child family family: adult, adult, child\n\ud83e\uddd1\u200d\ud83e\uddd1\u200d\ud83e\uddd2\u200d\ud83e\uddd2\tFamily: Adult, Adult, Child, Child\tadult child family family: adult, adult, child, child\n\ud83e\uddd1\u200d\ud83e\uddd2\tFamily: Adult, Child\tadult child family family: adult, child\n\ud83e\uddd1\u200d\ud83e\uddd2\u200d\ud83e\uddd2\tFamily: Adult, Child, Child\tadult child family family: adult, child, child\n\ud83d\udc63\tFootprints\tomw walk print barefoot clothing footprint footprints\n\ud83e\udec6\tFingerprint\tclue crime print trace safety mystery identity detective forensics fingerprint"], ["creatures", "Creatures", "\ud83d\udc35\tMonkey Face\tface animal banana monkey monkey face\n\ud83d\udc12\tMonkey\tmonkey animal banana\n\ud83e\udd8d\tGorilla\tanimal gorilla\n\ud83e\udda7\tOrangutan\tape animal monkey orangutan\n\ud83d\udc36\tDog\tDog Face dog pet face puppy adorbs animal puppies\n\ud83d\udc15\tDog\tdog pet dogs animal animals\n\ud83e\uddae\tGuide Dog\tdog blind guide animal guide dog accessibility\n\ud83d\udc15\u200d\ud83e\uddba\tAccessibility\tdog animal service assistance service dog accessibility\n\ud83d\udc29\tPoodle\tdog poodle animal fluffy\n\ud83d\udc3a\tWolf Face\twolf face animal\n\ud83e\udd8a\tFox\tFox Face fox face animal clever\n\ud83e\udd9d\tRaccoon\tsly animal raccoon curious\n\ud83d\udc31\tCat\tCat Face cat pet face kitty animal kitten\n\ud83d\udc08\tCat\tcat pet cats animal kitten animals\n\ud83d\udc08\u200d\u2b1b\tHalloween\tcat meow black animal feline unlucky black cat halloween\n\ud83e\udd81\tLion Face\tleo lion face mane rawr roar alpha order animal safari strong zodiac\n\ud83d\udc2f\tTiger Face\tbig cat face tiger animal predator tiger face\n\ud83d\udc05\tTiger\tbig cat zoo tiger animal predator\n\ud83d\udc06\tLeopard\tbig cat zoo animal leopard predator\n\ud83d\udc34\tHorse Face\tface farm horse animal equine horses dressage horse face\n\ud83e\udece\tAntlers\telk moose alces animal mammal antlers\n\ud83e\udecf\tStubborn\tass mule burro hinny donkey animal mammal stubborn\n\ud83d\udc0e\tHorse\tfarm horse animal racing racehorse equestrian\n\ud83e\udd84\tUnicorn\tUnicorn Face face unicorn magic\n\ud83e\udd93\tZebra Face\tzebra animal stripe face\n\ud83e\udd8c\tDeer\tdeer animal\n\ud83e\uddac\tBison\therd bison animal wisent buffalo\n\ud83d\udc2e\tCow Face\tcow moo face farm milk animal cow face\n\ud83d\udc02\tOx\tox bull farm animal taurus zodiac animals\n\ud83d\udc03\tWater Buffalo\tzoo water animal buffalo water buffalo\n\ud83d\udc04\tCow\tcow moo farm milk animal animals\n\ud83d\udc37\tPig Face\tpig face farm pork bacon animal pig face\n\ud83d\udc16\tPig\tpig sow farm pork bacon animal\n\ud83d\udc17\tBoar\tpig boar animal\n\ud83d\udc3d\tPig Nose\tpig face farm nose smell snout animal pig nose\n\ud83d\udc0f\tRam\tram zoo male aries horns sheep animal zodiac\n\ud83d\udc11\tSheep\tewe baa farm lamb wool sheep animal female fluffy\n\ud83d\udc10\tGoat\tgoat farm milk animal zodiac capricorn\n\ud83d\udc2a\tDromedary Camel\tone hump camel animal desert dromedary\n\ud83d\udc2b\tBactrian Camel\ttwo hump camel animal desert bactrian two hump two hump camel\n\ud83e\udd99\tLlama\twool llama alpaca animal vicu\u00f1a guanaco\n\ud83e\udd92\tGiraffe Face\tspots animal giraffe face\n\ud83d\udc18\tElephant\tanimal elephant\n\ud83e\udda3\tMammoth\ttusk large wooly animal mammoth extinction\n\ud83e\udd8f\tRhinoceros\tanimal rhinoceros\n\ud83e\udd9b\tHippopotamus\thippo animal hippopotamus\n\ud83d\udc2d\tMouse Face\tface mouse animal mouse face\n\ud83d\udc01\tMouse\tmouse animal animals\n\ud83d\udc00\tRat\trat animal\n\ud83d\udc39\tHamster Face\tpet face animal hamster\n\ud83d\udc30\tRabbit Face\tpet face bunny animal rabbit rabbit face\n\ud83d\udc07\tRabbit\tpet bunny rabbit animal\n\ud83d\udc3f\ufe0f\tChipmunk\tanimal chipmunk squirrel\n\ud83e\uddab\tBeaver\tdam teeth beaver animal\n\ud83e\udd94\tHedgehog\tspiny animal hedgehog\n\ud83e\udd87\tBat\tbat animal vampire\n\ud83d\udc3b\tBear Face\tbear face growl honey animal grizzly\n\ud83d\udc3b\u200d\u2744\ufe0f\tPolar Bear\tbear polar white animal arctic polar bear\n\ud83d\udc28\tKoala\tKoala bear down face koala under animal australia marsupial calm\n\ud83d\udc3c\tPanda\tPanda Face face panda animal bamboo bear\n\ud83e\udda5\tSloth\tlazy slow sloth\n\ud83e\udda6\tOtter\totter animal fishing playful\n\ud83e\udda8\tSkunk\tskunk stink animal\n\ud83e\udd98\tKangaroo\tjoey jump animal kangaroo marsupial\n\ud83e\udda1\tBadger\thoney badger animal pester\n\ud83d\udc3e\tPaw Prints\tpaw feet paws print prints paw prints\n\ud83e\udd83\tTurkey\tbird turkey gobble thanksgiving\n\ud83d\udc14\tChicken\tbird animal chicken ornithology\n\ud83d\udc13\tRooster\tbird animal rooster ornithology\n\ud83d\udc23\tHatching Chick\tegg baby bird chick animal hatching hatching chick\n\ud83d\udc24\tBaby Chick\tbaby bird chick animal baby chick ornithology\n\ud83d\udc25\tFront-Facing Baby Chick\tbaby bird chick animal newborn ornithology front facing front facing baby chick front facing\n\ud83d\udc26\tBird\tbird animal ornithology\n\ud83d\udc27\tPenguin\tPenguin bird animal penguin antarctica ornithology cold\n\ud83d\udd4a\ufe0f\tDove Of Peace\tfly dove bird peace ornithology of\n\ud83e\udd85\tEagle\tEagle bird eagle animal ornithology focus\n\ud83e\udd86\tDuck\tduck bird animal ornithology\n\ud83e\udda2\tSwan\tswan bird ugly animal cygnet duckling ornithology\n\ud83e\udd89\tOwl\tOwl owl bird wise animal ornithology night\n\ud83e\udda4\tDodo\tdodo bird large animal extinction ornithology\n\ud83e\udeb6\tFeather\tbird light flight feather plumage\n\ud83e\udda9\tFlamingo\tbird animal flamingo tropical flamboyant ornithology\n\ud83e\udd9a\tPeacock\tbird proud animal peahen pretty peacock colorful ornithology ostentatious\n\ud83e\udd9c\tParrot\tbird talk parrot animal pirate ornithology\n\ud83e\udebd\tMythology\tfly wing bird soar ascend flying angelic aviation heavenly mythology\n\ud83d\udc26\u200d\u2b1b\tOrnithology\tcaw beak bird crow rook black raven animal corvid black bird ornithology\n\ud83e\udebf\tOrnithology\tbird duck fowl honk goose flock geese silly animal gaggle gander ornithology\n\ud83d\udc26\u200d\ud83d\udd25\tReincarnation\trise glory ascend emerge revive phoenix fantasy rebirth renewal revival firebird immortal reinvent ascension transform reincarnation\n\ud83d\udc38\tFrog\tFrog Face frog face animal green\n\ud83d\udc0a\tCrocodile\tzoo animal crocodile\n\ud83d\udc22\tTurtle\tTurtle turtle animal terrapin tortoise slow\n\ud83e\udd8e\tLizard\tlizard animal reptile\n\ud83d\udc0d\tSnake\tsnake animal bearer zodiac serpent ophiuchus\n\ud83d\udc32\tDragon\tDragon Face face tale fairy animal dragon fairytale myth\n\ud83d\udc09\tDragon\ttale fairy dragon animal knights fairytale\n\ud83e\udd95\tDinosaur\tSauropod Dinosaur sauropod dinosaur diplodocus brontosaurus brachiosaurus long neck\n\ud83e\udd96\tT-Rex\tT-Rex t rex dinosaur tyrannosaurus\n\ud83d\udc33\tWhale\tSpouting Whale face beach ocean whale animal spouting sea big\n\ud83d\udc0b\tWhale\twhale beach ocean animal\n\ud83d\udc2c\tDolphin\tbeach ocean animal dolphin flipper\n\ud83e\uddad\tSeal\tsea seal lion ocean animal\n\ud83d\udc1f\tFish\tfish animal dinner fishes pisces zodiac fishing\n\ud83d\udc20\tTropical Fish\tfish animal fishes tropical tropical fish\n\ud83d\udc21\tBlowfish\tfish animal blowfish\n\ud83e\udd88\tShark\tfish shark animal\n\ud83d\udc19\tOctopus\tOctopus ocean animal octopus creature sea smart\n\ud83d\udc1a\tSpiral Shell\tsea beach conch shell animal spiral spiral shell\n\ud83e\udeb8\tClimate\tsea reef coral ocean change climate\n\ud83e\udebc\tInvertebrate\tsea burn life ouch jelly ocean sting animal marine stinger aquarium plankton jellyfish tentacles invertebrate\n\ud83e\udd80\tCrab\tcrab cancer zodiac\n\ud83e\udd9e\tLobster\tclaws animal bisque lobster seafood\n\ud83e\udd90\tShrimp\tfood small shrimp shellfish\n\ud83e\udd91\tSquid\tfood squid animal mollusk\n\ud83e\uddaa\tOyster\tpearl oyster diving\n\ud83d\udc0c\tSnail\tslug snail animal garden nature escargot\n\ud83e\udd8b\tButterfly\tButterfly insect pretty butterfly transform\n\ud83d\udc1b\tBug\tbug animal garden insect\n\ud83d\udc1c\tAnt\tant animal garden insect\n\ud83d\udc1d\tBee\tHoneybee Bee bee honey animal insect nature spring honeybee bumblebee busy\n\ud83e\udeb2\tBeetle\tbug beetle animal insect\n\ud83d\udc1e\tLady Beetle\tlady animal beetle garden insect nature ladybug ladybird lady beetle\n\ud83e\udd97\tCricket\tbug animal insect cricket orthoptera grasshopper\n\ud83e\udeb3\tCockroach\tpest roach animal insect cockroach\n\ud83d\udd77\ufe0f\tSpider\tspider animal insect\n\ud83d\udd78\ufe0f\tSpider Web\tweb spider spider web\n\ud83e\udd82\tScorpion\tzodiac scorpio scorpion scorpius\n\ud83e\udd9f\tMosquito\tbite pest fever virus insect disease malaria mosquito\n\ud83e\udeb0\tFly\tfly pest animal insect maggot disease rotting\n\ud83e\udeb1\tWorm\tworm animal annelid parasite earthworm\n\ud83e\udda0\tMicrobe\tvirus amoeba microbe science bacteria\n\ud83d\udc90\tBouquet\tdate love plant flower bouquet romance birthday anniversary\n\ud83c\udf38\tBlossom\tCherry Blossom plant cherry flower spring blossom springtime\n\ud83d\udcae\tFlower\twhite flower white flower\n\ud83e\udeb7\tSerenity\tcalm lotus peace beauty flower purity buddhism hinduism serenity\n\ud83c\udff5\ufe0f\tRosette\tplant rosette\n\ud83c\udf39\tRose\tred rose love plant beauty flower elegant valentine\n\ud83e\udd40\tWilted Flower\tdying flower wilted wilted flower\n\ud83c\udf3a\tHibiscus\tplant flower hibiscus\n\ud83c\udf3b\tSunflower\tSunflower sun plant flower outdoors sunflower\n\ud83c\udf3c\tBlossom\tplant flower blossom buttercup dandelion\n\ud83c\udf37\tTulip\ttulip plant flower growth blossom\n\ud83e\udebb\tSnapdragon\tbloom lilac plant shrub flower indigo lupine purple spring violet hyacinth lavender bluebonnet snapdragon\n\ud83c\udf31\tSeedling\tplant young sprout sapling seedling\n\ud83e\udeb4\tPotted Plant\tpot grow decor house plant potted nurturing potted plant\n\ud83c\udf32\tTree\tEvergreen Tree pine tree forest christmas evergreen\n\ud83c\udf33\tOak\tDeciduous Tree Oak tree green forest habitat shedding deciduous\n\ud83c\udf34\tPalm Tree\tpalm tree beach plant tropical palm tree\n\ud83c\udf35\tCactus\tCactus plant cactus desert nature drought\n\ud83c\udf3e\tEar Of Rice\tear rice grain plant sheaf grains sheaf of rice of\n\ud83c\udf3f\tHerb\therb leaf plant\n\u2618\ufe0f\tShamrock\tirish plant shamrock\n\ud83c\udf40\tClover\tFour Leaf Clover 4 four leaf irish lucky plant clover luck\n\ud83c\udf41\tMaple Leaf\tleaf maple falling maple leaf\n\ud83c\udf42\tLeaves\tFallen Leaf Leaves fall leaf autumn fallen falling\n\ud83c\udf43\tLeaf Fluttering In Wind\tblow leaf wind flutter fluttering leaf fluttering in wind in\n\ud83e\udeb9\tEmpty Nest\thome nest empty branch nesting empty nest\n\ud83e\udeba\tNest With Eggs\tegg bird eggs nest branch nesting nest with eggs with\n\ud83c\udf44\tMushroom\tfungus mushroom toadstool\n\ud83e\udebe\tLeafless Tree\tbare dead tree wood trunk barren winter drought branches leafless leafless tree"], ["work", "Work", "\ud83c\udf83\tJack-O-Lantern\tjack lantern pumpkin halloween celebration jack o lantern o\n\ud83c\udf84\tChristmas Tree\ttree christmas celebration christmas tree\n\ud83c\udf86\tFireworks\tboom yolo fireworks celebration entertainment\n\ud83c\udf87\tFirework Sparkler\tboom sparkle sparkler fireworks celebration firework\n\ud83e\udde8\tFirecracker\tpop fire light spark popping dynamite explosive fireworks firecracker\n\u2728\tSparkles\tSparkles * star magic sparkle sparkles new\n\ud83c\udf88\tBalloon\tballoon birthday celebrate celebration\n\ud83c\udf89\tParty Popper\ttada party hooray popper woohoo awesome excited birthday celebrate celebration party popper\n\ud83c\udf8a\tConfetti Ball\tball party woohoo confetti celebrate celebration confetti ball\n\ud83c\udf8b\tTanabata Tree\ttree banner japanese tanabata celebration tanabata tree\n\ud83c\udf8d\tPine Decoration\tpine plant bamboo japanese decoration celebration pine decoration\n\ud83c\udf8e\tJapanese Dolls\tdoll dolls festival japanese celebration japanese dolls\n\ud83c\udf8f\tCarp Streamer\tcarp streamer celebration carp streamer\n\ud83c\udf90\tWind Chime\tbell wind chime wind chime celebration\n\ud83c\udf91\tMoon Viewing Ceremony\tmoon viewing ceremony celebration moon viewing ceremony\n\ud83e\udde7\tRed Gift Envelope\tlai red see gift good luck money h\u00f3ngb\u0101o envelope red envelope\n\ud83c\udf80\tRibbon\tribbon celebration\n\ud83c\udf81\tWrapped Present\tbow box gift present wrapped birthday surprise christmas celebration wrapped gift\n\ud83c\udf97\ufe0f\tReminder Ribbon\tribbon reminder celebration reminder ribbon\n\ud83c\udf9f\ufe0f\tAdmission Tickets\tticket tickets admission admission tickets\n\ud83c\udfab\tTicket\tstub ticket admission\n\ud83c\udf96\ufe0f\tMilitary Medal\taward medal military celebration military medal\n\ud83c\udfc6\tTrophy\tTrophy win slay prize sport trophy champs victory winning champion\n\ud83c\udfc5\tSports Medal\tgold award medal sports winner sports medal\n\ud83e\udd47\tFirst Place Medal\t1st gold first medal place 1st place medal\n\ud83e\udd48\tSecond Place Medal\t2nd medal place second silver 2nd place medal\n\ud83e\udd49\tThird Place Medal\t3rd medal place third bronze 3rd place medal\n\u26bd\tSoccer Ball\tball sport futbol soccer football soccer ball\n\u26be\tBaseball\tball sport baseball\n\ud83e\udd4e\tSoftball\tball glove sports softball underarm\n\ud83c\udfc0\tBasketball And Hoop\tball hoop sport basketball and\n\ud83c\udfd0\tVolleyball\tball game volleyball\n\ud83c\udfc8\tAmerican Football\tball bowl sport super american football american football\n\ud83c\udfc9\tRugby Football\tball rugby sport football rugby football\n\ud83c\udfbe\tTennis Racquet And Ball\tball sport tennis racquet and\n\ud83e\udd4f\tFlying Disc\tdisc flying ultimate flying disc\n\ud83c\udfb3\tBowling\tball game sport strike bowling\n\ud83c\udfcf\tCricket Bat And Ball\tbat ball game cricket cricket game and\n\ud83c\udfd1\tField Hockey Stick And Ball\tball game field stick hockey field hockey and\n\ud83c\udfd2\tIce Hockey Stick And Puck\tice game puck stick hockey ice hockey and\n\ud83e\udd4d\tLacrosse Stick And Ball\tball goal stick sports lacrosse and\n\ud83c\udfd3\tTable Tennis Paddle And Ball\tbat ball game ping pong table paddle tennis pingpong ping pong and\n\ud83c\udff8\tBadminton Racquet And Shuttlecock\tgame birdie racquet badminton shuttlecock and\n\ud83e\udd4a\tBoxing Glove\tglove boxing boxing glove\n\ud83e\udd4b\tMartial Arts Uniform\tarts judo karate martial uniform taekwondo martial arts uniform\n\ud83e\udd45\tGoal Net\tnet goal goal net\n\u26f3\tFlag In Hole\tflag golf hole sport flag in hole in\n\u26f8\ufe0f\tIce Skate\tice skate skating ice skate\n\ud83c\udfa3\tFishing Pole And Fish\tfish pole sport fishing fishing pole entertainment and\n\ud83e\udd3f\tDiving Mask\tmask scuba diving snorkeling diving mask\n\ud83c\udfbd\tRunning Shirt With Sash\tsash shirt running athletics running shirt with\n\ud83c\udfbf\tSki And Ski Boot\tski skis snow sport and boot\n\ud83d\udef7\tSled\tsled luge snow sledge sleigh toboggan\n\ud83e\udd4c\tCurling Stone\tgame rock stone curling curling stone\n\ud83c\udfaf\tTarget\tDirect Hit Target hit bull dart game direct target bullseye entertainment goal focus\n\ud83e\ude80\tYo-Yo\ttoy yo yo fluctuate yo\n\ud83e\ude81\tKite\tfly kite soar\n\ud83d\udd2b\tPistol\tgun tool water pistol weapon handgun revolver water pistol\n\ud83c\udfb1\tBilliards\t8 ball game pool 8ball eight billiard pool 8 ball billiards\n\ud83d\udd2e\tCrystal Ball\tball tale tool fairy magic future crystal fantasy fortune fairytale crystal ball\n\ud83e\ude84\tWand\tMagic Wand wand magic witch wizard magician\n\ud83c\udfae\tVideo Game\tgame video video game controller entertainment\n\ud83d\udd79\ufe0f\tJoystick\tgame video joystick videogame\n\ud83c\udfb0\tSlot Machine\tgame slot slots casino gamble machine gambling slot machine\n\ud83c\udfb2\tGame Die\tdie dice game game die entertainment\n\ud83e\udde9\tPuzzle\tJigsaw Puzzle Piece clue piece jigsaw puzzle interlocking solve\n\ud83e\uddf8\tTeddy Bear\ttoy bear plush teddy stuffed plaything teddy bear\n\ud83e\ude85\tPinata\tde mayo candy cinco party pi\u00f1ata pinada pinata festive celebrate celebration\n\ud83e\udea9\tMirror Ball\tball dance disco party mirror glitter mirror ball\n\ud83e\ude86\tNesting Dolls\tdoll dolls russia nesting babushka babooshka baboushka matryoshka nesting dolls\n\u2660\ufe0f\tSpade Suit\tcard game suit spade spade suit\n\u2665\ufe0f\tHeart Suit\tcard game suit heart hearts emotion heart suit\n\u2666\ufe0f\tDiamond Suit\tcard game suit diamond diamond suit\n\u2663\ufe0f\tClub Suit\tcard club game suit clubs club suit\n\u265f\ufe0f\tChess Pawn\tdupe pawn chess chess pawn expendable\n\ud83c\udccf\tPlaying Card Black Joker\tcard game joker wildcard playing black\n\ud83c\udc04\tMahjong Tile Red Dragon\tred game dragon mahjong mahjong red dragon tile\n\ud83c\udfb4\tFlower Playing Cards\tcard game cards flower playing japanese flower playing cards\n\ud83c\udfad\tPerforming Arts\tart arts mask actor actress theater theatre thespian performing entertainment performing arts\n\ud83d\uddbc\ufe0f\tFrame With Picture\tart frame framed museum picture painting framed picture with\n\ud83c\udfa8\tPalette\tArtist Palette art arty artsy artist museum painter palette colorful creative painting entertainment design\n\ud83e\uddf5\tSpool Of Thread\tspool thread needle sewing string of\n\ud83e\udea1\tSewing Needle\tsew needle sewing thread sutures stitches tailoring embroidery sewing needle\n\ud83e\uddf6\tBall Of Yarn\tyarn ball knit crochet of\n\ud83e\udea2\tKnot\ttie knot cord rope twine twist tangled"], ["nature", "Nature", "\ud83c\udf0d\tEarth\tEarth Globe Europe-Africa earth globe world africa europe showing\n\ud83c\udf0e\tEarth Globe Americas\tearth globe world showing americas globe showing americas\n\ud83c\udf0f\tEarth Globe Asia-Australia\tasia earth globe world showing australia asia australia globe showing asia australia\n\ud83c\udf10\tGlobe With Meridians\tweb earth globe world internet meridians worldwide globe with meridians with\n\ud83d\uddfa\ufe0f\tWorld Map\tmap world world map\n\ud83d\uddfe\tSilhouette Of Japan\tmap japan map of japan silhouette of\n\ud83e\udded\tCompass\tCompass compass magnetic direction navigation orienteering navigate\n\ud83c\udfd4\ufe0f\tSnow Capped Mountain\tcold snow mountain snow capped snow capped mountain capped\n\u26f0\ufe0f\tMountain\tmountain\n\ud83c\udf0b\tVolcano\tnature volcano eruption mountain\n\ud83d\uddfb\tMount Fuji\tfuji mount nature mountain mount fuji\n\ud83c\udfd5\ufe0f\tCamping\tcamping\n\ud83c\udfd6\ufe0f\tBeach With Umbrella\tbeach umbrella beach with umbrella with\n\ud83c\udfdc\ufe0f\tDesert\tdesert\n\ud83c\udfdd\ufe0f\tDesert Island\tdesert island desert island\n\ud83c\udfde\ufe0f\tNational Park\tpark national national park\n\ud83c\udfdf\ufe0f\tStadium\tstadium\n\ud83c\udfdb\ufe0f\tClassical Building\tbuilding classical classical building\n\ud83c\udfd7\ufe0f\tBuilding Construction\tcrane building construction building construction\n\ud83e\uddf1\tBrick\tclay wall brick bricks mortar\n\ud83e\udea8\tRock\trock heavy solid stone tough boulder\n\ud83e\udeb5\tWood\tlog wood lumber timber\n\ud83d\uded6\tHut\thut home yurt house shelter roundhouse\n\ud83c\udfd8\ufe0f\tHouse Buildings\thouse houses buildings\n\ud83c\udfda\ufe0f\tDerelict House Building\thome house derelict derelict house building\n\ud83c\udfe0\tHouse Building\thome house heart ranch where settle simple country building suburban suburbia\n\ud83c\udfe1\tHouse With Garden\thome heart house ranch where garden settle simple country building suburban suburbia house with garden with\n\ud83c\udfe2\tOffice Building\tjob city office cubical building office building\n\ud83c\udfe3\tJapanese Post Office\tpost office building japanese japanese post office\n\ud83c\udfe4\tEuropean Post Office\tpost office building european post office\n\ud83c\udfe5\tHospital\tdoctor hospital building medicine\n\ud83c\udfe6\tBank\tbank building\n\ud83c\udfe8\tHotel\thotel building\n\ud83c\udfe9\tLove Hotel\tlove hotel building love hotel\n\ud83c\udfea\tConvenience Store\t24 hours store building convenience convenience store\n\ud83c\udfeb\tSchool\tschool building\n\ud83c\udfec\tDepartment Store\tstore building department department store\n\ud83c\udfed\tFactory\tfactory building\n\ud83c\udfef\tJapanese Castle\tcastle building japanese japanese castle\n\ud83c\udff0\tEuropean Castle\tcastle building european\n\ud83d\udc92\tWedding\tchapel wedding hitched romance nuptials\n\ud83d\uddfc\tTokyo Tower\ttokyo tower tokyo tower\n\ud83d\uddfd\tStatue Of Liberty\tny new nyc york statue liberty statue of liberty of\n\u26ea\tChurch\tbless cross church chapel religion christian\n\ud83d\udd4c\tMosque\tislam mosque masjid muslim religion\n\ud83d\uded5\tHindu Temple\thindu temple hindu temple\n\ud83d\udd4d\tSynagogue\tjew jewish temple judaism religion synagogue\n\u26e9\ufe0f\tShinto Shrine\tshinto shrine religion shinto shrine\n\ud83d\udd4b\tKaaba\thajj kaaba islam umrah muslim religion\n\u26f2\tFountain\tfountain\n\u26fa\tTent\ttent camping\n\ud83c\udf01\tFoggy\tfog foggy\n\ud83c\udf03\tNight With Stars\tstar night stars night with stars with\n\ud83c\udfd9\ufe0f\tCityscape\tcity cityscape\n\ud83c\udf04\tSunrise Over Mountains\tsun over morning sunrise mountains sunrise over mountains\n\ud83c\udf05\tSunrise\tsun nature sunrise morning\n\ud83c\udf06\tCityscape At Dusk\tat sun city dusk sunset evening building cityscape landscape cityscape at dusk\n\ud83c\udf07\tSunset Over Buildings\tsun dusk sunset building over buildings\n\ud83c\udf09\tBridge At Night\tat night bridge bridge at night\n\u2668\ufe0f\tHot Springs\thot springs steaming hotsprings hot springs\n\ud83c\udfa0\tCarousel Horse\thorse carousel entertainment carousel horse\n\ud83d\udedd\tPlayground Slide\tpark play slide theme playing sliding amusement playground playground slide\n\ud83c\udfa1\tFerris Wheel\tpark theme wheel ferris amusement ferris wheel\n\ud83c\udfa2\tRoller Coaster\tpark theme roller coaster amusement roller coaster\n\ud83d\udc88\tBarber Pole\tcut pole fresh shave barber haircut barber pole\n\ud83c\udfaa\tCircus Tent\ttent circus circus tent\n\ud83d\ude82\tSteam Locomotive\tsteam train engine trains travel caboose railway locomotive\n\ud83d\ude83\tRailway Car\tcar tram train travel railway electric trolleybus railway car\n\ud83d\ude84\tHigh-Speed Train\tspeed train railway high speed shinkansen high speed train high\n\ud83d\ude85\tHigh-Speed Train With Bullet Nose\tnose speed train bullet travel railway high speed shinkansen bullet train high with\n\ud83d\ude86\tTrain\tchoo train arrived railway\n\ud83d\ude87\tMetro\tmetro subway travel\n\ud83d\ude88\tLight Rail\trail light arrived railway monorail light rail\n\ud83d\ude89\tStation\ttrain station railway\n\ud83d\ude8a\tTram\ttram trolleybus\n\ud83d\ude9d\tMonorail\tvehicle monorail\n\ud83d\ude9e\tMountain Railway\tcar trip railway mountain mountain railway\n\ud83d\ude8b\tTram Car\tbus car tram trolley tram car trolleybus\n\ud83d\ude8c\tBus\tbus school vehicle\n\ud83d\ude8d\tOncoming Bus\tbus cars oncoming oncoming bus\n\ud83d\ude8e\tTrolleybus\tbus tram trolley trolleybus\n\ud83d\ude90\tMinibus\tbus van drive minibus vehicle\n\ud83d\ude91\tAmbulance\tvehicle ambulance emergency\n\ud83d\ude92\tFire Engine\tfire truck engine fire engine\n\ud83d\ude93\tPolice Car\t5\u20130 car cops patrol police police car\n\ud83d\ude94\tOncoming Police Car\tcar police oncoming oncoming police car\n\ud83d\ude95\tTaxi\tcab car taxi drive cabbie yellow vehicle\n\ud83d\ude96\tOncoming Taxi\tcab cars hail taxi drove cabbie yellow oncoming oncoming taxi\n\ud83d\ude97\tAutomobile\tcar driving vehicle automobile\n\ud83d\ude98\tOncoming Automobile\tcar cars drove vehicle oncoming automobile oncoming automobile\n\ud83d\ude99\tRecreational Vehicle\tcar drive sport utility vehicle recreational sportutility sport utility vehicle\n\ud83d\udefb\tPickup Truck\tcar truck pickup flatbed pick up automobile pickup truck transportation\n\ud83d\ude9a\tDelivery Truck\tcar drive truck vehicle delivery delivery truck\n\ud83d\ude9b\tArticulated Lorry\tcar move semi drive lorry truck vehicle articulated articulated lorry\n\ud83d\ude9c\tTractor\ttractor vehicle\n\ud83c\udfce\ufe0f\tRacing Car\tcar zoom racing racing car\n\ud83c\udfcd\ufe0f\tRacing Motorcycle\tracing motorcycle\n\ud83d\udef5\tMotor Scooter\tmotor scooter motor scooter\n\ud83e\uddbd\tManual Wheelchair\tmanual wheelchair accessibility manual wheelchair\n\ud83e\uddbc\tMotorized Wheelchair\tmotorized wheelchair accessibility motorized wheelchair\n\ud83d\udefa\tAuto Rickshaw\ttuk auto rickshaw auto rickshaw\n\ud83d\udeb2\tBicycle\tbike gang ride spin class cycle bicycle cycling cyclist spinning\n\ud83d\udef4\tScooter\tkick scooter kick scooter\n\ud83d\udef9\tSkateboard\tboard skate skater wheels skateboard\n\ud83d\udefc\tRoller Skate\tskate sport blades roller skates roller skate\n\ud83d\ude8f\tBus Stop\tbus stop busstop bus stop\n\ud83d\udee3\ufe0f\tMotorway\troad highway motorway\n\ud83d\udee4\ufe0f\tRailway Track\ttrack train railway railway track\n\ud83d\udee2\ufe0f\tOil Drum\toil drum oil drum\n\u26fd\tFuel Pump\tgas fuel pump diesel station fuelpump gasoline fuel pump\n\ud83d\udede\tVehicle\tcar tire turn wheel circle vehicle\n\ud83d\udea8\tPolice Cars Revolving Light\tcar alarm alert light siren beacon police emergency revolving police car light cars\n\ud83d\udea5\tHorizontal Traffic Light\tstop light signal traffic stoplight horizontal intersection horizontal traffic light\n\ud83d\udea6\tVertical Traffic Light\tstop drove light signal traffic vertical stoplight intersection vertical traffic light\n\ud83d\uded1\tOctagonal Sign\tsign stop stop sign octagonal\n\ud83d\udea7\tConstruction Sign\tbarrier construction sign\n\u2693\tAnchor\tship tool anchor\n\ud83d\udedf\tPreserver\tbuoy life ring save swim float saver rescue safety ring buoy lifesaver preserver\n\u26f5\tSailboat\tsea boat yacht resort sailing sailboat\n\ud83d\udef6\tCanoe\tboat canoe\n\ud83d\udea4\tSpeedboat\tboat lake luxury summer travel speedboat billionaire millionaire\n\ud83d\udef3\ufe0f\tPassenger Ship\tship passenger passenger ship\n\u26f4\ufe0f\tFerry\tboat ferry passenger\n\ud83d\udee5\ufe0f\tMotor Boat\tboat motor motorboat motor boat\n\ud83d\udea2\tShip\tship boat travel passenger\n\u2708\ufe0f\tAirplane\tfly jet plane flying travel airplane aeroplane\n\ud83d\udee9\ufe0f\tSmall Airplane\tplane small airplane aeroplane small airplane\n\ud83d\udeeb\tAirplane Departure\tplane airplane check in aeroplane departure departures airplane departure\n\ud83d\udeec\tAirplane Arriving\tplane arrival landing airplane arrivals arriving aeroplane airplane arrival\n\ud83e\ude82\tParachute\tskydive parasail parachute hang glide\n\ud83d\udcba\tSeat\tseat chair\n\ud83d\ude81\tHelicopter\tcopter travel vehicle helicopter roflcopter\n\ud83d\ude9f\tSuspension Railway\trailway suspension suspension railway\n\ud83d\udea0\tMountain Cableway\tski lift cable gondola cableway mountain mountain cableway\n\ud83d\udea1\tAerial Tramway\tcar cable aerial gondola ropeway tramway aerial tramway\n\ud83d\udef0\ufe0f\tSatellite\tspace satellite\n\ud83d\ude80\tRocket\tRocket space rocket launch travel rockets ship fast\n\ud83d\udef8\tFlying Saucer\tufo extra aliens flying saucer terrestrial flying saucer\n\ud83d\udece\ufe0f\tBellhop Bell\tbell hotel bellhop bellhop bell\n\ud83e\uddf3\tLuggage\tbag roller travel luggage packing suitcase\n\u231b\tHourglass\tdone sand time timer hourglass hourglass done\n\u23f3\tHourglass With Flowing Sand\tnot done sand yolo hours timer flowing waiting hourglass hourglass not done with\n\u231a\tWatch\ttime watch clock\n\u23f0\tAlarm Clock\thrs late time alarm clock hours waiting alarm clock\n\u23f1\ufe0f\tStopwatch\ttime clock stopwatch\n\u23f2\ufe0f\tTimer Clock\tclock timer timer clock\n\ud83d\udd70\ufe0f\tMantelpiece Clock\ttime clock mantelpiece mantelpiece clock\n\ud83d\udd5b\tClock Face Twelve Oclock\t12 time 12:00 clock twelve o\u2019clock twelve o\u2019clock face oclock\n\ud83d\udd67\tClock Face Twelve-Thirty\t12 30 time 12:30 clock thirty twelve twelve thirty face\n\ud83d\udd50\tClock Face One Oclock\t1 one 1:00 time clock o\u2019clock one o\u2019clock face oclock\n\ud83d\udd5c\tClock Face One-Thirty\t1 30 one 1:30 time clock thirty one thirty face\n\ud83d\udd51\tClock Face Two Oclock\t2 two 2:00 time clock o\u2019clock two o\u2019clock face oclock\n\ud83d\udd5d\tClock Face Two-Thirty\t2 30 two 2:30 time clock thirty two thirty face\n\ud83d\udd52\tClock Face Three Oclock\t3 3:00 time clock three o\u2019clock three o\u2019clock face oclock\n\ud83d\udd5e\tClock Face Three-Thirty\t3 30 3:30 time clock three thirty three thirty face\n\ud83d\udd53\tClock Face Four Oclock\t4 4:00 four time clock o\u2019clock four o\u2019clock face oclock\n\ud83d\udd5f\tClock Face Four-Thirty\t4 30 4:30 four time clock thirty four thirty face\n\ud83d\udd54\tClock Face Five Oclock\t5 5:00 five time clock o\u2019clock five o\u2019clock face oclock\n\ud83d\udd60\tClock Face Five-Thirty\t5 30 5:30 five time clock thirty five thirty face\n\ud83d\udd55\tClock Face Six Oclock\t6 six 6:00 time clock o\u2019clock six o\u2019clock face oclock\n\ud83d\udd61\tClock Face Six-Thirty\t6 30 six 6:30 clock thirty six thirty face\n\ud83d\udd56\tClock Face Seven Oclock\t0 7 7:00 clock seven o\u2019clock seven o\u2019clock face oclock\n\ud83d\udd62\tClock Face Seven-Thirty\t7 30 7:30 clock seven thirty seven thirty face\n\ud83d\udd57\tClock Face Eight Oclock\t8 8:00 time clock eight o\u2019clock eight o\u2019clock face oclock\n\ud83d\udd63\tClock Face Eight-Thirty\t8 30 8:30 time clock eight thirty eight thirty face\n\ud83d\udd58\tClock Face Nine Oclock\t9 9:00 nine time clock o\u2019clock nine o\u2019clock face oclock\n\ud83d\udd64\tClock Face Nine-Thirty\t9 30 9:30 nine time clock thirty nine thirty face\n\ud83d\udd59\tClock Face Ten Oclock\t0 10 ten 10:00 clock o\u2019clock ten o\u2019clock face oclock\n\ud83d\udd65\tClock Face Ten-Thirty\t10 30 ten time 10:30 clock thirty ten thirty face\n\ud83d\udd5a\tClock Face Eleven Oclock\t11 time 11:00 clock eleven o\u2019clock eleven o\u2019clock face oclock\n\ud83d\udd66\tClock Face Eleven-Thirty\t11 30 time 11:30 clock eleven thirty eleven thirty face\n\ud83c\udf11\tNew Moon Symbol\tnew dark moon space new moon symbol\n\ud83c\udf12\tWaxing Crescent Moon Symbol\tmoon space dreams waxing crescent waxing crescent moon symbol\n\ud83c\udf13\tFirst Quarter Moon Symbol\tmoon first space quarter first quarter moon symbol\n\ud83c\udf14\tWaxing Gibbous Moon Symbol\tmoon space waxing gibbous waxing gibbous moon symbol\n\ud83c\udf15\tFull Moon Symbol\tfull moon space full moon symbol\n\ud83c\udf16\tWaning Gibbous Moon Symbol\tmoon space waning gibbous waning gibbous moon symbol\n\ud83c\udf17\tLast Quarter Moon Symbol\tlast moon space quarter last quarter moon symbol\n\ud83c\udf18\tWaning Crescent Moon Symbol\tmoon space waning crescent waning crescent moon symbol\n\ud83c\udf19\tMoon\tCrescent Moon moon space ramadan crescent night sleep\n\ud83c\udf1a\tNew Moon With Face\tnew face moon space new moon face with\n\ud83c\udf1b\tFirst Quarter Moon With Face\tface moon first space quarter first quarter moon face with\n\ud83c\udf1c\tLast Quarter Moon With Face\tface last moon dreams quarter last quarter moon face with\n\ud83c\udf21\ufe0f\tThermometer\tweather thermometer\n\u2600\ufe0f\tSun\tSun With Rays sun rays space sunny bright weather with day light\n\ud83c\udf1d\tFull Moon With Face\tface full moon bright full moon face with\n\ud83c\udf1e\tSun With Face\tday sun face heat beach shine sunny bright weather sunshine sun with face with\n\ud83e\ude90\tRinged Planet\tplanet ringed saturn saturnine ringed planet\n\u2b50\tStar\tMedium Star star stars white medium astronomy favorite\n\ud83c\udf1f\tGlowing Star\twin glow star night glowing shining sparkle glittery glowing star\n\ud83c\udf20\tShooting Star\tstar night space falling shooting shooting star\n\ud83c\udf0c\tMilky Way\tway milky space milky way\n\u2601\ufe0f\tCloud\tcloud weather\n\u26c5\tSun Behind Cloud\tsun cloud behind cloudy weather sun behind cloud\n\u26c8\ufe0f\tThunder Cloud And Rain\train cloud thunder lightning thunderstorm cloud with lightning and rain and\n\ud83c\udf24\ufe0f\tSun With Small Cloud\tsun cloud behind weather sun behind small cloud with small\n\ud83c\udf25\ufe0f\tSun Behind Cloud\tsun cloud behind weather sun behind large cloud\n\ud83c\udf26\ufe0f\tSun Behind Cloud With Rain\tsun rain cloud behind weather sun behind rain cloud with\n\ud83c\udf27\ufe0f\tCloud With Rain\train cloud weather cloud with rain with\n\ud83c\udf28\ufe0f\tCloud With Snow\tcold snow cloud weather cloud with snow with\n\ud83c\udf29\ufe0f\tCloud With Lightning\tcloud weather lightning cloud with lightning with\n\ud83c\udf2a\ufe0f\tCloud With Tornado\tcloud tornado weather whirlwind with\n\ud83c\udf2b\ufe0f\tFog\tfog cloud weather\n\ud83c\udf2c\ufe0f\tWind Blowing Face\tblow face wind cloud wind face blowing\n\ud83c\udf00\tCyclone\tdizzy cyclone twister typhoon weather hurricane\n\ud83c\udf08\tRainbow\tRainbow gay glbt lgbt rain glbtq lgbtq pride queer trans nature rainbow lesbian lgbtqia weather genderqueer transgender color\n\ud83c\udf02\tClosed Umbrella\train closed clothing umbrella closed umbrella\n\u2602\ufe0f\tUmbrella\train umbrella clothing\n\u2614\tUmbrella With Rain Drops\tdrop rain drops weather clothing umbrella umbrella with rain drops with\n\u26f1\ufe0f\tUmbrella On Ground\tsun rain ground umbrella umbrella on ground on\n\u26a1\tBolt\tHigh Voltage Sign Bolt zap high danger nature thunder voltage electric lightning electricity thunderbolt sign fast power\n\u2744\ufe0f\tSnowflake\tSnowflake cold snow weather snowflake\n\u2603\ufe0f\tSnowman\tman cold snow snowman\n\u26c4\tSnowman Without Snow\tman cold snow snowman snowman without snow without\n\u2604\ufe0f\tComet\tcomet space\n\ud83d\udd25\tFire\tFire af hot lit fire burn tool flame litaf\n\ud83d\udca7\tDroplet\tsad cold drop tear comic sweat water nature droplet weather\n\ud83c\udf0a\tWave\tWater Wave surf wave ocean water nature surfer surfing sea"], ["food", "Food", "\ud83c\udf47\tGrapes\tGrapes fruit grape grapes dionysus\n\ud83c\udf48\tMelon\tmelon fruit cantaloupe\n\ud83c\udf49\tWatermelon\tWatermelon fruit watermelon\n\ud83c\udf4a\tTangerine\tc fruit citrus orange vitamin tangerine nectarine\n\ud83c\udf4b\tLemon\tLemon sour lemon fruit citrus\n\ud83c\udf4b\u200d\ud83d\udfe9\tRefreshing\tkey lime sour zest fruit salsa tangy citrus mojito acidity garnish tequila cocktail tropical margarita refreshing\n\ud83c\udf4c\tBanana\tfruit banana potassium\n\ud83c\udf4d\tPineapple\tpina fruit colada tropical pineapple\n\ud83e\udd6d\tMango\tfood mango fruit tropical\n\ud83c\udf4e\tApple\tRed Apple red diet food ripe apple fruit health\n\ud83c\udf4f\tGreen Apple\tapple fruit green green apple\n\ud83c\udf50\tPear\tpear fruit\n\ud83c\udf51\tPeach\tpeach fruit\n\ud83c\udf52\tCherries\tred fruit cherry berries cherries\n\ud83c\udf53\tStrawberry\tStrawberry berry fruit strawberry\n\ud83e\uded0\tBlueberries\tblue food berry fruit berries bilberry blueberry blueberries\n\ud83e\udd5d\tKiwifruit\tfood kiwi fruit kiwi fruit kiwifruit\n\ud83c\udf45\tTomato\tfood fruit tomato vegetable\n\ud83e\uded2\tOlive\tfood olive\n\ud83e\udd65\tCoconut\tpalm pi\u00f1a colada coconut\n\ud83e\udd51\tAvocado\tAvocado food fruit avocado\n\ud83c\udf46\tAubergine\teggplant aubergine vegetable\n\ud83e\udd54\tPotato\tfood potato vegetable\n\ud83e\udd55\tCarrot\tfood carrot vegetable\n\ud83c\udf3d\tEar Of Maize\tear corn farm maze crops maize ear of corn of\n\ud83c\udf36\ufe0f\tHot Pepper\thot pepper hot pepper\n\ud83e\uded1\tBell Pepper\tbell food pepper capsicum vegetable bell pepper\n\ud83e\udd52\tCucumber\tfood pickle cucumber vegetable\n\ud83e\udd6c\tLeafy Green\tbok choy kale green leafy salad burgers cabbage lettuce leafy green\n\ud83e\udd66\tBroccoli\twild cabbage broccoli\n\ud83e\uddc4\tGarlic\tgarlic flavoring\n\ud83e\uddc5\tOnion\tonion flavoring\n\ud83e\udd5c\tPeanuts\tnut food peanut peanuts vegetable\n\ud83e\uded8\tLegume\tfood beans small kidney legume\n\ud83c\udf30\tChestnut\tplant almond chestnut\n\ud83e\udeda\tGinger Root\tbeer herb root spice ginger health natural ginger root\n\ud83e\udedb\tVegetable\tpea pod beans legume veggie pea pod edamame soybean beanstalk vegetable\n\ud83c\udf44\u200d\ud83d\udfeb\tBrown Mushroom\tfood fungi pizza spore fungus nature shroom sprout veggie truffle mushroom shiitake toppings vegetable portobello vegetarian brown mushroom brown\n\ud83e\udedc\tRoot Vegetable\tbeet food root salad garden radish turnip vegetable vegetarian root vegetable\n\ud83c\udf5e\tBread\tfood loaf bread carbs grain toast wheat restaurant\n\ud83e\udd50\tCroissant\tfood roll bread french crescent croissant breakfast\n\ud83e\udd56\tBaguette Bread\tfood bread french baguette baguette bread\n\ud83e\uded3\tFlatbread\tfood naan pita arepa bread lavash gordita flatbread\n\ud83e\udd68\tPretzel\tPretzel pretzel twisted convoluted snack\n\ud83e\udd6f\tBagel\tbagel bread bakery schmear breakfast\n\ud83e\udd5e\tPancakes\tfood cr\u00eape hotcake pancake pancakes breakfast\n\ud83e\uddc7\tWaffle\tiron waffle breakfast indecisive\n\ud83e\uddc0\tCheese Wedge\twedge cheese cheese wedge\n\ud83c\udf56\tMeat On Bone\tbone meat meat on bone on\n\ud83c\udf57\tPoultry Leg\tleg bone hungry turkey chicken poultry drumstick poultry leg\n\ud83e\udd69\tCut Of Meat\tcut red chop meat steak lambchop porkchop cut of meat of\n\ud83e\udd53\tBacon\tfood meat bacon breakfast\n\ud83c\udf54\tHamburger\teat fast food burger hungry hamburger\n\ud83c\udf5f\tFrench Fries\tfast food fries french french fries\n\ud83c\udf55\tPizza\tSlice Of Pizza food pizza slice cheese hungry pepperoni of\n\ud83c\udf2d\tHot Dog\tdog hot hotdog hot dog sausage frankfurter\n\ud83e\udd6a\tSandwich\tbread sandwich\n\ud83c\udf2e\tTaco\ttaco mexican\n\ud83c\udf2f\tBurrito\twrap burrito mexican\n\ud83e\uded4\tTamale\tfood tamale mexican pamonha wrapped\n\ud83e\udd59\tStuffed Flatbread\tfood gyro kebab falafel stuffed flatbread stuffed flatbread\n\ud83e\uddc6\tFalafel\tfalafel chickpea meatball\n\ud83e\udd5a\tEgg\tegg food breakfast\n\ud83c\udf73\tCooking\tup egg fry pan easy over side sunny frying cooking breakfast restaurant\n\ud83e\udd58\tShallow Pan Of Food\tpan food paella shallow casserole shallow pan of food of\n\ud83c\udf72\tPot Of Food\tpot food soup stew pot of food of\n\ud83e\uded5\tFondue\tpot ski food fondue cheese melted chocolate\n\ud83e\udd63\tBowl With Spoon\tbowl spoon cereal congee oatmeal porridge breakfast bowl with spoon with\n\ud83e\udd57\tGreen Salad\tfood green salad green salad\n\ud83c\udf7f\tPopcorn\tPopcorn pop corn movie popcorn snack\n\ud83e\uddc8\tButter\tdairy butter\n\ud83e\uddc2\tSalt Shaker\tmad salt salty taste upset flavor shaker condiment\n\ud83e\udd6b\tCanned Food\tcan food canned canned food\n\ud83c\udf71\tBento Box\tbox food bento bento box\n\ud83c\udf58\tRice Cracker\tfood rice cracker rice cracker\n\ud83c\udf59\tRice Ball\tball food rice japanese rice ball\n\ud83c\udf5a\tCooked Rice\tfood rice cooked cooked rice\n\ud83c\udf5b\tCurry And Rice\tfood rice curry curry rice and\n\ud83c\udf5c\tSteaming Bowl\tpho bowl food soup ramen noodle steaming chopsticks steaming bowl\n\ud83c\udf5d\tSpaghetti\tfood pasta spaghetti meatballs restaurant\n\ud83c\udf60\tRoasted Sweet Potato\tfood sweet potato roasted roasted sweet potato\n\ud83c\udf62\tOden\toden food kebab stick skewer seafood restaurant\n\ud83c\udf63\tSushi\tfood sushi\n\ud83c\udf64\tFried Shrimp\tfried prawn shrimp tempura fried shrimp\n\ud83c\udf65\tFish Cake With Swirl Design\tcake fish food swirl pastry restaurant fish cake with swirl with design\n\ud83e\udd6e\tMoon Cake\tcake moon autumn yu\u00e8b\u01d0ng festival moon cake\n\ud83c\udf61\tDango\tdango stick sweet skewer dessert japanese\n\ud83e\udd5f\tDumpling\tgy\u014dza jiaozi pierogi dumpling empanada potsticker\n\ud83e\udd60\tFortune Cookie\tcookie fortune prophecy fortune cookie\n\ud83e\udd61\tTakeout Box\tbox food pail oyster takeout delivery chopsticks takeout box\n\ud83c\udf66\tSoft Ice Cream\tice food soft cream serve sweet dessert icecream restaurant soft ice cream\n\ud83c\udf67\tShaved Ice\tice sweet shaved dessert shaved ice restaurant\n\ud83c\udf68\tIce Cream\tice food cream sweet dessert ice cream restaurant\n\ud83c\udf69\tDonut\tDoughnut Donut food donut sweet dessert doughnut breakfast\n\ud83c\udf6a\tCookie\tCookie chip sweet cookie dessert chocolate\n\ud83c\udf82\tBirthday Cake\tbday cake happy sweet pastry dessert birthday celebration birthday cake\n\ud83c\udf70\tShortcake\tcake slice sweet pastry dessert shortcake\n\ud83e\uddc1\tCupcake\tCupcake sugar sweet treat bakery cupcake dessert sprinkles\n\ud83e\udd67\tPie\tpie meat apple fruit slice pastry filling pumpkin\n\ud83c\udf6b\tChocolate Bar\tbar candy sweet tooth dessert chocolate halloween chocolate bar\n\ud83c\udf6c\tCandy\tcandy sweet tooth dessert wrapper cavities halloween restaurant\n\ud83c\udf6d\tLollipop\tfood candy sweet dessert lollipop restaurant\n\ud83c\udf6e\tCustard\tsweet custard dessert pudding\n\ud83c\udf6f\tHoney Pot\tjar pot bear food honey sweet barrel honeypot honey pot\n\ud83c\udf7c\tBaby Bottle\tbaby born milk birth drink babies bottle infant newborn baby bottle\n\ud83e\udd5b\tGlass Of Milk\tmilk drink glass glass of milk of\n\u2615\tCoffee\tHot Beverage Coffee hot tea cafe chai drink coffee morning beverage caffeine steaming fuel\n\ud83e\uded6\tTeapot\tpot tea brew food drink teapot\n\ud83c\udf75\tTea\tTeacup Without Handle Tea cup tea drink handle oolong teacup beverage without calm\n\ud83c\udf76\tSake Bottle And Cup\tbar cup sake drink bottle beverage restaurant and\n\ud83c\udf7e\tBottle With Popping Cork\tbar cork drink bottle popping bottle with popping cork with\n\ud83c\udf77\tWine Glass\tbar club wine booze drink glass drinks alcohol beverage drinking wine glass restaurant\n\ud83c\udf78\tCocktail Glass\tbar mad men club booze drink glass drinks alcohol martini cocktail drinking cocktail glass\n\ud83c\udf79\tTropical Drink\tbar mai tai club booze drink drunk party drinks alcohol tropics cocktail drinking tropical tropical drink\n\ud83c\udf7a\tBeer Mug\tale bar mug beer pint booze drink stein drinks summer alcohol beer mug drinking octoberfest oktoberfest\n\ud83c\udf7b\tClinking Beer Mugs\tbar beer mugs booze clink cheers drinks alcohol bottoms clinking drinking clinking beer mugs\n\ud83e\udd42\tClinking Glasses\tclink drink glass glasses clinking celebrate clinking glasses\n\ud83e\udd43\tTumbler Glass\tshot glass liquor scotch whisky tumbler whiskey tumbler glass\n\ud83e\uded7\tPouring Liquid\toops pour drink empty glass spill water liquid pouring accident pouring liquid\n\ud83e\udd64\tCup With Straw\tcup malt soda soft drink juice straw water cup with straw with\n\ud83e\uddcb\tBubble Tea\ttea boba food milk pearl bubble bubble tea\n\ud83e\uddc3\tBeverage Box\tbox juice straw sweet beverage beverage box\n\ud83e\uddc9\tMate Drink\tmate drink\n\ud83e\uddca\tIce Cube\tice cold cube iceberg\n\ud83e\udd62\tChopsticks\thashi kuaizi jeotgarak chopsticks\n\ud83c\udf7d\ufe0f\tFork And Knife With Plate\teat fork knife plate dinner cooking fork and knife with plate and with\n\ud83c\udf74\tFork And Knife\teat yum feed food fork knife lunch yummy breaky dinner hungry cooking cutlery breakfast delicious restaurant fork and knife and\n\ud83e\udd44\tSpoon\teat spoon tableware\n\ud83d\udd2a\tHocho\tchef tool hocho knife weapon cooking kitchen kitchen knife\n\ud83e\uded9\tContainer\tjar empty sauce store nothing condiment container\n\ud83c\udffa\tAmphora\tjug tool drink weapon zodiac amphora cooking aquarius"], ["symbols", "Symbols", "\ud83c\udfe7\tAutomated Teller Machine\tatm bank cash sign money teller atm sign automated machine\n\ud83d\udeae\tPut Litter In Its Place Symbol\tbin sign litter litterbin litter in bin sign put in its place symbol\n\ud83d\udeb0\tPotable Water Symbol\twater potable drinking potable water symbol\n\u267f\tWheelchair Symbol\taccess symbol handicap wheelchair wheelchair symbol\n\ud83d\udeb9\tMens Symbol\twc man room men\u2019s toilet bathroom lavatory restroom men\u2019s room mens symbol\n\ud83d\udeba\tWomens Symbol\twc room woman toilet women\u2019s bathroom lavatory restroom women\u2019s room womens symbol\n\ud83d\udebb\tRestroom\twc toilet restroom bathroom lavatory\n\ud83d\udebc\tBaby Symbol\tbaby symbol changing baby symbol\n\ud83d\udebe\tWater Closet\twc water closet toilet bathroom lavatory restroom water closet\n\ud83d\udec2\tPassport Control\tcontrol passport passport control\n\ud83d\udec3\tCustoms\tcustoms packing\n\ud83d\udec4\tBaggage Claim\tbags case trip claim plane ready travel arrived baggage checked journey packing baggage claim\n\ud83d\udec5\tLeft Luggage\tcase left locker baggage luggage left luggage\n\u26a0\ufe0f\tWarning Sign\twarning caution sign\n\ud83d\udeb8\tChildren Crossing\tchild traffic children crossing pedestrian children crossing\n\u26d4\tNo Entry\tdo no not fail pass entry traffic no entry forbidden prohibited\n\ud83d\udeab\tNo Entry Sign\tno not entry smoke forbidden prohibited sign\n\ud83d\udeb3\tNo Bicycles\tno not bike bicycle bicycles forbidden prohibited no bicycles\n\ud83d\udead\tNo Smoking Symbol\tno not smoke smoking forbidden no smoking prohibited symbol\n\ud83d\udeaf\tDo Not Litter Symbol\tno not litter forbidden littering prohibited no littering do symbol\n\ud83d\udeb1\tNon-Potable Water Symbol\tdry water prohibited non potable non drinking non potable water non potable symbol\n\ud83d\udeb7\tNo Pedestrians\tno not forbidden pedestrian prohibited pedestrians no pedestrians\n\ud83d\udcf5\tNo Mobile Phones\tno not cell phone mobile phones forbidden telephone prohibited no mobile phones\n\ud83d\udd1e\tNo One Under Eighteen Symbol\t18 no age not one eighteen underage forbidden prohibited restriction no one under eighteen under symbol\n\u2622\ufe0f\tRadioactive Sign\tsign radioactive\n\u2623\ufe0f\tBiohazard Sign\tsign biohazard\n\u2b06\ufe0f\tUpwards Black Arrow\tup arrow north up arrow cardinal direction upwards black\n\u2197\ufe0f\tNorth East Arrow\tarrow up right direction northeast intercardinal up right arrow north east\n\u27a1\ufe0f\tRightwards Arrow\teast arrow right cardinal direction right arrow rightwards\n\u2198\ufe0f\tSouth East Arrow\tarrow direction southeast down right intercardinal down right arrow south east\n\u2b07\ufe0f\tDownwards Black Arrow\tdown arrow south cardinal direction down arrow downwards black\n\u2199\ufe0f\tSouth West Arrow\tarrow direction down left southwest intercardinal down left arrow south west\n\u2b05\ufe0f\tLeftwards Black Arrow\tleft west arrow cardinal direction left arrow leftwards black\n\u2196\ufe0f\tNorth West Arrow\tarrow up left direction northwest up left arrow intercardinal north west\n\u2195\ufe0f\tUp Down Arrow\tarrow up down up down arrow up down\n\u2194\ufe0f\tLeft Right Arrow\tarrow left right left right arrow left right\n\u21a9\ufe0f\tLeftwards Arrow With Hook\tleft arrow right curving right arrow curving left leftwards with hook\n\u21aa\ufe0f\tRightwards Arrow With Hook\tleft arrow right curving left arrow curving right rightwards with hook\n\u2934\ufe0f\tArrow Pointing Rightwards Then Curving Upwards\tup arrow right curving right arrow curving up pointing rightwards then upwards\n\u2935\ufe0f\tArrow Pointing Rightwards Then Curving Downwards\tdown arrow right curving right arrow curving down pointing rightwards then downwards\n\ud83d\udd03\tClockwise Downwards And Upwards Open Circle Arrows\tarrow arrows reload refresh vertical clockwise clockwise vertical arrows downwards and upwards open circle\n\ud83d\udd04\tAnticlockwise Downwards And Upwards Open Circle Arrows\tvu deja again arrow arrows button refresh anticlockwise rewindershins counterclockwise counterclockwise arrows button downwards and upwards open circle\n\ud83d\udd19\tBack With Leftwards Arrow Above\tback arrow back arrow with leftwards above\n\ud83d\udd1a\tEnd With Leftwards Arrow Above\tend arrow end arrow with leftwards above\n\ud83d\udd1b\tOn With Exclamation Mark With Left Right Arrow Above\ton! mark arrow on! arrow on with exclamation left right above\n\ud83d\udd1c\tSoon With Rightwards Arrow Above\tbrb omw soon arrow soon arrow with rightwards above\n\ud83d\udd1d\tTop With Upwards Arrow Above\tup top arrow homie top arrow with upwards above\n\ud83d\uded0\tPlace Of Worship\tpray place worship religion place of worship of\n\u269b\ufe0f\tAtom Symbol\tatom symbol atheist atom symbol\n\ud83d\udd49\ufe0f\tOm Symbol\tom hindu religion symbol\n\u2721\ufe0f\tStar Of David\tjew star david jewish judaism religion star of david of\n\u2638\ufe0f\tWheel Of Dharma\twheel dharma buddhist religion wheel of dharma of\n\u262f\ufe0f\tYin Yang\ttao yin yang lives total taoist yinyang yin yang religion difficult\n\u271d\ufe0f\tLatin Cross\tcross latin christ religion christian latin cross\n\u2626\ufe0f\tOrthodox Cross\tcross orthodox religion christian orthodox cross\n\u262a\ufe0f\tStar And Crescent\tstar islam muslim ramadan crescent religion star and crescent and\n\u262e\ufe0f\tPeace Symbol\tpeace symbol healing peaceful peace symbol\n\ud83d\udd4e\tMenorah With Nine Branches\tjewish menorah judaism hanukkah religion candelabrum candlestick with nine branches\n\ud83d\udd2f\tSix Pointed Star With Middle Dot\tstar dotted jewish fortune judaism six pointed dotted six pointed star six pointed with middle dot\n\ud83e\udeaf\tReligion\tdeg sikh tegh fateh khanda khalsa sikhism religion\n\u2648\tAries\tram aries zodiac horoscope\n\u2649\tTaurus\tox bull taurus zodiac horoscope\n\u264a\tGemini\ttwins gemini zodiac horoscope\n\u264b\tCancer\tcrab cancer zodiac horoscope\n\u264c\tLeo\tleo lion zodiac horoscope\n\u264d\tVirgo\tvirgo zodiac horoscope\n\u264e\tLibra\tlibra scales zodiac balance justice horoscope\n\u264f\tScorpius\tzodiac scorpio scorpion scorpius horoscope\n\u2650\tSagittarius\tarcher zodiac horoscope sagittarius\n\u2651\tCapricorn\tgoat zodiac capricorn horoscope\n\u2652\tAquarius\twater bearer zodiac aquarius horoscope\n\u2653\tPisces\tfish pisces zodiac horoscope\n\u26ce\tOphiuchus\tsnake bearer zodiac serpent ophiuchus\n\ud83d\udd00\tTwisted Rightwards Arrows\tarrow button tracks crossed shuffle shuffle tracks button twisted rightwards arrows\n\ud83d\udd01\tClockwise Rightwards And Leftwards Open Circle Arrows\tarrow button repeat clockwise repeat button rightwards and leftwards open circle arrows\n\ud83d\udd02\tClockwise Rightwards And Leftwards Open Circle Arrows With Circled One Overlay\tonce arrow button repeat single clockwise repeat single button rightwards and leftwards open circle arrows with circled one overlay\n\u25b6\ufe0f\tRight-Pointing Triangle\tplay arrow right button triangle play button pointing\n\u23e9\tRight-Pointing Double Triangle\tfast arrow button double forward fast forward fast forward button right pointing triangle\n\u23ed\ufe0f\tRight-Pointing Double Triangle With Vertical Bar\tnext arrow scene track button triangle next track button right pointing double with vertical bar\n\u23ef\ufe0f\tRight-Pointing Triangle With Double Vertical Bar\tplay arrow pause right button triangle play or pause button pointing with double vertical bar\n\u25c0\ufe0f\tLeft-Pointing Triangle\tleft arrow button reverse triangle reverse button pointing\n\u23ea\tLeft-Pointing Double Triangle\tfast arrow button double rewind reverse fast reverse button left pointing triangle\n\u23ee\ufe0f\tLeft-Pointing Double Triangle With Vertical Bar\tlast arrow scene track button previous triangle last track button left pointing double with vertical bar\n\ud83d\udd3c\tUp-Pointing Small Red Triangle\tup red arrow button upwards upwards button pointing small triangle\n\u23eb\tUp-Pointing Double Triangle\tup fast arrow button double fast up button pointing triangle\n\ud83d\udd3d\tDown-Pointing Small Red Triangle\tred down arrow button downwards downwards button pointing small triangle\n\u23ec\tDown-Pointing Double Triangle\tdown fast arrow button double fast down button pointing triangle\n\u23f8\ufe0f\tDouble Vertical Bar\tbar pause button double vertical pause button\n\u23f9\ufe0f\tSquare For Stop\tstop button square stop button for\n\u23fa\ufe0f\tCircle For Record\tbutton circle record record button for\n\u23cf\ufe0f\tEject Symbol\teject button eject button symbol\n\ud83c\udfa6\tCinema\tfilm movie cinema camera\n\ud83d\udd05\tLow Brightness Symbol\tdim low button dim button brightness symbol\n\ud83d\udd06\tHigh Brightness Symbol\tlight bright button brightness bright button high symbol\n\ud83d\udcf6\tAntenna With Bars\tbar bars cell phone mobile signal antenna telephone antenna bars communication with\n\ud83d\udedc\tConnectivity\twifi wlan wi fi router hotspot network wireless computer internet broadband smartphone connectivity\n\ud83d\udcf3\tVibration Mode\tcell mode phone mobile telephone vibration communication vibration mode\n\ud83d\udcf4\tMobile Phone Off\toff cell phone mobile telephone mobile phone off\n\u2640\ufe0f\tFemale Sign\tsign woman female female sign\n\u2642\ufe0f\tMale Sign\tman male sign male sign\n\u26a7\ufe0f\tMale With Stroke And Male And Female Sign\tsymbol transgender transgender symbol male with stroke and female sign\n\u2716\ufe0f\tHeavy Multiplication X\tx \u00d7 sign cancel multiply multiplication heavy\n\u2795\tHeavy Plus Sign\t+ plus heavy sign\n\u2796\tHeavy Minus Sign\t\u2212 math sign minus heavy\n\u2797\tHeavy Division Sign\t\u00f7 math sign heavy divide division\n\ud83d\udff0\tHeavy Equals Sign\tmath sign equal heavy answer equals equality heavy equals sign\n\u267e\ufe0f\tPermanent Paper Sign\tforever infinity unbounded universal permanent paper sign\n\u203c\ufe0f\tDouble Exclamation Mark\t! !! mark double bangbang exclamation punctuation double exclamation mark\n\u2049\ufe0f\tExclamation Question Mark\t! ? !? mark question exclamation interrobang punctuation exclamation question mark\n\u2753\tQuestion\tQuestion Mark Ornament ? red mark question punctuation ornament help\n\u2754\tQuestion Mark Ornament\t? mark white outlined question punctuation white question mark ornament\n\u2755\tExclamation Mark Ornament\t! mark white outlined exclamation punctuation white exclamation mark ornament\n\u2757\tAlert\tHeavy Exclamation Mark Symbol Alert ! red mark exclamation punctuation heavy symbol important\n\u3030\ufe0f\tWavy Dash\tdash wavy wavy dash punctuation\n\ud83d\udcb1\tCurrency Exchange\tbank money currency exchange currency exchange\n\ud83d\udcb2\tHeavy Dollar Sign\tpay cash sign heavy money charge dollar billion million currency heavy dollar sign\n\u2695\ufe0f\tStaff Of Aesculapius\tstaff symbol medical medicine aesculapius medical symbol of\n\u267b\ufe0f\tRecycle\tUniversal Recycling Symbol Recycle symbol recycle recycling universal loop reuse\n\u269c\ufe0f\tFleur-De-Lis\tknights fleur de lis fleur de lis\n\ud83d\udd31\tTrident Emblem\tship tool anchor emblem trident poseidon trident emblem\n\ud83d\udcdb\tName Badge\tname badge name badge\n\ud83d\udd30\tJapanese Symbol For Beginner\tleaf tool green symbol yellow chevron beginner japanese japanese symbol for beginner for\n\u2b55\tHeavy Large Circle\to red heavy large circle hollow hollow red circle\n\u2705\tDone\tHeavy Check Mark Done \u2713 done mark tick check fixed button checked complete checkmark completed heavy ok\n\u2611\ufe0f\tBallot Box With Check\t\u2713 box off done tick check ballot checked check box with check with\n\u2714\ufe0f\tHeavy Check Mark\t\u2713 done mark tick check heavy checked checkmark check mark\n\u274c\tCross Mark\tx \u00d7 mark cross cancel multiply cross mark multiplication\n\u274e\tCross Mark\tx \u00d7 mark cross button square multiply multiplication cross mark button\n\u27b0\tCurly Loop\tcurl loop curly curly loop\n\u27bf\tDouble Curly Loop\tcurl loop curly double double curly loop\n\u303d\ufe0f\tPart Alternation Mark\tmark part alternation part alternation mark\n\u2733\ufe0f\tEight Spoked Asterisk\t* asterisk eight spoked eight spoked asterisk eight spoked\n\u2734\ufe0f\tEight Pointed Black Star\t* star eight pointed eight pointed star eight pointed black\n\u2747\ufe0f\tSparkle\t* sparkle\n\u00a9\ufe0f\tCopyright Sign\tc copyright sign\n\u00ae\ufe0f\tRegistered Sign\tr registered sign\n\u2122\ufe0f\tTrade Mark Sign\ttm mark trade trademark trade mark sign\n\ud83e\udedf\tSplatter\tink drip holi mess paint spill stain liquid splatter\n#\ufe0f\u20e3\tKeycap: #\tkeycap keycap: #\n*\ufe0f\u20e3\tKeycap: *\tkeycap keycap: *\n0\ufe0f\u20e3\tKeycap: 0\t0 zero keycap keycap: 0\n1\ufe0f\u20e3\tKeycap: 1\t1 one keycap keycap: 1\n2\ufe0f\u20e3\tKeycap: 2\t2 two keycap keycap: 2\n3\ufe0f\u20e3\tKeycap: 3\t3 three keycap keycap: 3\n4\ufe0f\u20e3\tKeycap: 4\t4 four keycap keycap: 4\n5\ufe0f\u20e3\tKeycap: 5\t5 five keycap keycap: 5\n6\ufe0f\u20e3\tKeycap: 6\t6 six keycap keycap: 6\n7\ufe0f\u20e3\tKeycap: 7\t7 seven keycap keycap: 7\n8\ufe0f\u20e3\tKeycap: 8\t8 eight keycap keycap: 8\n9\ufe0f\u20e3\tKeycap: 9\t9 nine keycap keycap: 9\n\ud83d\udd1f\tKeycap Ten\tkeycap keycap: 10 ten\n\ud83d\udd20\tInput Symbol For Latin Capital Letters\tabcd input latin letters uppercase input latin uppercase symbol for capital\n\ud83d\udd21\tInput Symbol For Latin Small Letters\tabcd input latin letters lowercase input latin lowercase symbol for small\n\ud83d\udd22\tInput Symbol For Numbers\t1234 input numbers input numbers symbol for\n\ud83d\udd23\tInput Symbol For Symbols\t% & \u266a \u3012 input symbols input symbols symbol for\n\ud83d\udd24\tInput Symbol For Latin Letters\tabc input latin letters alphabet input latin letters symbol for\n\ud83c\udd70\ufe0f\tLatin Capital Letter A\ttype blood button a button (blood type) latin capital letter a\n\ud83c\udd8e\tAb\tab type blood button ab button (blood type)\n\ud83c\udd71\ufe0f\tLatin Capital Letter B\tb type blood button b button (blood type) latin capital letter\n\ud83c\udd91\tCl\tcl button cl button\n\ud83c\udd92\tCool\tcool button cool button\n\ud83c\udd93\tFree\tfree button free button\n\u2139\ufe0f\tInformation Source\ti information source\n\ud83c\udd94\tId\tid button identity id button\n\u24c2\ufe0f\tLatin Capital Letter M\tm circle circled circled m latin capital letter\n\ud83c\udd95\tNew\tnew button new button\n\ud83c\udd96\tNg\tng button ng button\n\ud83c\udd7e\ufe0f\tLatin Capital Letter O\to type blood button o button (blood type) latin capital letter\n\ud83c\udd97\tOk\tok okay button ok button\n\ud83c\udd7f\ufe0f\tLatin Capital Letter P\tp button parking p button latin capital letter\n\ud83c\udd98\tSos\tsos help button sos button\n\ud83c\udd99\tUp With Exclamation Mark\tup up! mark button up! button with exclamation\n\ud83c\udd9a\tVs\tvs button versus vs button\n\ud83c\ude01\tKatakana Koko\there button japanese katakana japanese \u201chere\u201d button koko\n\ud83c\ude02\ufe0f\tKatakana Sa\tbutton charge service japanese katakana japanese \u201cservice charge\u201d button sa\n\ud83c\ude37\ufe0f\tCjk Unified Ideograph-6708\tamount button monthly japanese ideograph japanese \u201cmonthly amount\u201d button cjk unified\n\ud83c\ude36\tCjk Unified Ideograph-6709\tnot free button charge japanese ideograph japanese \u201cnot free of charge\u201d button cjk unified\n\ud83c\ude2f\tCjk Unified Ideograph-6307\tbutton japanese reserved ideograph japanese \u201creserved\u201d button cjk unified\n\ud83c\ude50\tIdeograph Advantage\tbutton bargain japanese ideograph japanese \u201cbargain\u201d button advantage\n\ud83c\ude39\tCjk Unified Ideograph-5272\tbutton discount japanese ideograph japanese \u201cdiscount\u201d button cjk unified\n\ud83c\ude1a\tCjk Unified Ideograph-7121\tfree button charge japanese ideograph japanese \u201cfree of charge\u201d button cjk unified\n\ud83c\ude32\tCjk Unified Ideograph-7981\tbutton japanese ideograph prohibited japanese \u201cprohibited\u201d button cjk unified\n\ud83c\ude51\tIdeograph Accept\tbutton japanese ideograph acceptable japanese \u201cacceptable\u201d button accept\n\ud83c\ude38\tCjk Unified Ideograph-7533\tbutton japanese ideograph application japanese \u201capplication\u201d button cjk unified\n\ud83c\ude34\tCjk Unified Ideograph-5408\tgrade button passing japanese ideograph japanese \u201cpassing grade\u201d button cjk unified\n\ud83c\ude33\tCjk Unified Ideograph-7A7A\tbutton vacancy japanese ideograph japanese \u201cvacancy\u201d button cjk unified a\n\u3297\ufe0f\tIdeograph Congratulation\tbutton japanese ideograph congratulations japanese \u201ccongratulations\u201d button congratulation\n\u3299\ufe0f\tIdeograph Secret\tbutton secret japanese ideograph japanese \u201csecret\u201d button\n\ud83c\ude3a\tCjk Unified Ideograph-55B6\topen button business japanese ideograph japanese \u201copen for business\u201d button cjk unified b\n\ud83c\ude35\tCjk Unified Ideograph-6E80\tno button vacancy japanese ideograph japanese \u201cno vacancy\u201d button cjk unified e\n\ud83d\udd34\tLarge Red Circle\tred circle geometric red circle large\n\ud83d\udfe0\tLarge Orange Circle\tcircle orange orange circle large\n\ud83d\udfe1\tLarge Yellow Circle\tcircle yellow yellow circle large\n\ud83d\udfe2\tLarge Green Circle\tgreen circle green circle large\n\ud83d\udd35\tLarge Blue Circle\tblue circle geometric blue circle large\n\ud83d\udfe3\tLarge Purple Circle\tcircle purple purple circle large\n\ud83d\udfe4\tLarge Brown Circle\tbrown circle brown circle large\n\u26ab\tMedium Black Circle\tblack circle geometric black circle medium\n\u26aa\tMedium White Circle\twhite circle geometric white circle medium\n\ud83d\udfe5\tLarge Red Square\tred card square penalty red square large\n\ud83d\udfe7\tLarge Orange Square\torange square orange square large\n\ud83d\udfe8\tLarge Yellow Square\tcard square yellow penalty yellow square large\n\ud83d\udfe9\tLarge Green Square\tgreen square green square large\n\ud83d\udfe6\tLarge Blue Square\tblue square blue square large\n\ud83d\udfea\tLarge Purple Square\tpurple square purple square large\n\ud83d\udfeb\tLarge Brown Square\tbrown square brown square large\n\u2b1b\tLarge Square\tblack large square geometric black large square\n\u2b1c\tLarge Square\tlarge white square geometric white large square\n\u25fc\ufe0f\tMedium Square\tblack medium square geometric black medium square\n\u25fb\ufe0f\tMedium Square\twhite medium square geometric white medium square\n\u25fe\tMedium Small Square\tblack square geometric medium small black medium small square medium small\n\u25fd\tMedium Small Square\twhite square geometric medium small white medium small square medium small\n\u25aa\ufe0f\tSmall Square\tblack small square geometric black small square\n\u25ab\ufe0f\tSmall Square\tsmall white square geometric white small square\n\ud83d\udd36\tLarge Orange Diamond\tlarge orange diamond geometric large orange diamond\n\ud83d\udd37\tLarge Blue Diamond\tblue large diamond geometric large blue diamond\n\ud83d\udd38\tSmall Orange Diamond\tsmall orange diamond geometric small orange diamond\n\ud83d\udd39\tSmall Blue Diamond\tblue small diamond geometric small blue diamond\n\ud83d\udd3a\tUp-Pointing Red Triangle\tup red pointed triangle geometric red triangle pointed up pointing\n\ud83d\udd3b\tDown-Pointing Red Triangle\tred down pointed triangle geometric red triangle pointed down pointing\n\ud83d\udca0\tDiamond Shape With A Dot Inside\tdot comic diamond geometric diamond with a dot shape with a inside\n\ud83d\udd18\tRadio Button\tradio button geometric radio button\n\ud83d\udd33\tSquare Button\twhite button square outlined geometric white square button\n\ud83d\udd32\tSquare Button\tblack button square geometric black square button"], ["objects", "Objects", "\ud83d\udc53\tEyeglasses\teye glasses eyewear clothing eyeglasses\n\ud83d\udd76\ufe0f\tDark Sunglasses\teye dark eyewear glasses sunglasses\n\ud83e\udd7d\tGoggles\teye dive scuba goggles welding swimming protection\n\ud83e\udd7c\tLab Coat\tdr lab coat white doctor jacket clothes lab coat scientist experiment\n\ud83e\uddba\tSafety Vest\tvest safety emergency safety vest\n\ud83d\udc54\tNecktie\ttie shirt necktie serious clothing employed\n\ud83d\udc55\tT-Shirt\tblue shirt casual collar tshirt t shirt clothes dressed weekend clothing shopping t\n\ud83d\udc56\tJeans\tblue jeans denim pants casual clothes dressed weekend clothing shopping trousers\n\ud83e\udde3\tScarf\tup cold neck scarf bundle\n\ud83e\udde4\tGloves\thand gloves\n\ud83e\udde5\tCoat\tup brr coat cold bundle jacket\n\ud83e\udde6\tSocks\tsocks stocking\n\ud83d\udc57\tDress\tdress fancy clothes dressed clothing shopping\n\ud83d\udc58\tKimono\tkimono clothing comfortable\n\ud83e\udd7b\tSari\tsari dress clothing\n\ud83e\ude71\tOne-Piece Swimsuit\tsuit bathing swimsuit one piece one piece swimsuit one piece\n\ud83e\ude72\tBriefs\tsuit briefs bathing swimsuit one piece underwear\n\ud83e\ude73\tShorts\tsuit pants shorts bathing swimsuit underwear\n\ud83d\udc59\tBikini\tpool suit swim beach bikini bathing clothing\n\ud83d\udc5a\tWomans Clothes\tlady dress shirt woman blouse collar clothes dressed woman\u2019s clothing shopping woman\u2019s clothes womans\n\ud83e\udead\tFolding Hand Fan\tfan hot shy clap cool hand clack dance flirt cooling flutter folding folding hand fan\n\ud83d\udc5b\tPurse\tcoin purse dress fancy clothes handbag clothing shopping\n\ud83d\udc5c\tHandbag\tbag lady dress purse handbag clothes clothing shopping\n\ud83d\udc5d\tPouch\tbag dress pouch purse clutch clothes handbag clothing clutch bag\n\ud83d\udecd\ufe0f\tShopping Bags\tbag bags hotel shopping shopping bags\n\ud83c\udf92\tSchool Satchel\tbag school bookbag satchel backpack rucksack education backpacking\n\ud83e\ude74\tThong Sandal\tflip flop shoe z\u014dri beach thong sandal thongs sandals thong sandal\n\ud83d\udc5e\tMans Shoe\tman feet foot kick shoe brown man\u2019s shoes clothes clothing shopping man\u2019s shoe mans\n\ud83d\udc5f\tAthletic Shoe\tfast kick shoe shoes tennis clothes running sneaker athletic clothing shopping running shoe\n\ud83e\udd7e\tHiking Boot\tboot shoe brown hiking camping outdoors hiking boot backpacking\n\ud83e\udd7f\tFlat Shoe\tflat shoe comfy flats ballet slip on slipper flat shoe\n\ud83d\udc60\tHigh-Heeled Shoe\theel shoe dress heels shoes woman clothes fashion clothing shopping stiletto high heeled high heeled shoe high heeled\n\ud83d\udc61\tWomans Sandal\tshoe woman sandal woman\u2019s clothing woman\u2019s sandal womans\n\ud83e\ude70\tBallet Shoes\tdance shoes ballet ballet shoes\n\ud83d\udc62\tWomans Boots\tboot shoe dress shoes woman clothes woman\u2019s clothing shopping woman\u2019s boot womans boots\n\ud83e\udeae\tHair Pick\tafro comb hair pick groom hair pick\n\ud83d\udc51\tCrown\twin king crown queen royal family royalty clothing medieval\n\ud83d\udc52\tWomans Hat\that hats party woman garden clothes woman\u2019s clothing woman\u2019s hat womans\n\ud83c\udfa9\tTop Hat\that top fancy magic formal tophat top hat clothes clothing\n\ud83c\udf93\tGraduation Cap\tcap hat scholar clothing education graduation celebration graduation cap\n\ud83e\udde2\tBilled Cap\tcap dad hat bent billed baseball billed cap\n\ud83e\ude96\tMilitary Helmet\twar army helmet soldier warrior military military helmet\n\u26d1\ufe0f\tHelmet With White Cross\taid hat face cross helmet rescue worker\u2019s rescue worker\u2019s helmet with white\n\ud83d\udcff\tPrayer Beads\tbeads prayer clothing necklace religion prayer beads\n\ud83d\udc84\tLipstick\tdate makeup lipstick cosmetics\n\ud83d\udc8d\tRing\tring shiny diamond engaged married romance wedding sparkling engagement\n\ud83d\udc8e\tGem\tGem Stone gem jewel money stone diamond romance wedding engagement value\n\ud83d\udd07\tSpeaker With Cancellation Stroke\tmute muted quiet sound silent speaker muted speaker with cancellation stroke\n\ud83d\udd08\tSpeaker\tlow soft sound volume speaker speaker low volume\n\ud83d\udd09\tSpeaker With One Sound Wave\tsound medium volume speaker speaker medium volume with one wave\n\ud83d\udd0a\tSpeaker With Three Sound Waves\thigh loud music sound volume speaker speaker high volume with three waves\n\ud83d\udce2\tPublic Address Loudspeaker\tloud sound public address loudspeaker communication\n\ud83d\udce3\tCheering Megaphone\tsound cheering megaphone\n\ud83d\udcef\tPostal Horn\thorn post postal postal horn\n\ud83d\udd14\tBell\tBell bell break sound church notify\n\ud83d\udd15\tBell With Cancellation Stroke\tno not bell mute quiet slash sound silent forbidden prohibited bell with slash with cancellation stroke\n\ud83c\udfbc\tMusical Score\tnote music score musical musical score\n\ud83c\udfb5\tMusic\tMusical Note Music note music sound musical\n\ud83c\udfb6\tMultiple Musical Notes\tnote music notes sound musical musical notes multiple\n\ud83c\udf99\ufe0f\tStudio Microphone\tmic music studio microphone studio microphone\n\ud83c\udf9a\ufe0f\tLevel Slider\tlevel music slider level slider\n\ud83c\udf9b\ufe0f\tControl Knobs\tknobs music control control knobs\n\ud83c\udfa4\tMicrophone\tmic sing music sound karaoke microphone\n\ud83c\udfa7\tHeadphone\tsound earbud headphone\n\ud83d\udcfb\tRadio\ttbt radio video entertainment\n\ud83c\udfb7\tSaxophone\tsax music saxophone instrument\n\ud83c\udfba\tTrumpet\tmusic trumpet instrument\n\ud83e\ude97\tAccordion\tbox music squeeze accordion concertina instrument squeezebox\n\ud83c\udfb8\tGuitar\tmusic strat guitar instrument\n\ud83c\udfb9\tMusical Keyboard\tmusic piano musical keyboard instrument musical keyboard\n\ud83c\udfbb\tViolin\tmusic violin instrument\n\ud83e\ude95\tBanjo\tbanjo music stringed\n\ud83e\udd41\tDrum With Drumsticks\tdrum music drumsticks with\n\ud83e\ude98\tLong Drum\tbeat drum long conga rhythm long drum instrument\n\ud83e\ude87\tPercussion\tcha dance music party shake rattle shaker maracas instrument percussion\n\ud83e\ude88\tInstrument\tband fife pipe flute music piccolo flautist marching recorder woodwind orchestra instrument\n\ud83e\ude89\tInstrument\tharp love cupid music orchestra instrument\n\ud83d\udcf1\tMobile Phone\tcell phone mobile telephone mobile phone communication\n\ud83d\udcf2\tMobile Phone With Rightwards Arrow At Left\tcall cell arrow build phone mobile receive telephone communication mobile phone with arrow with rightwards at left\n\u260e\ufe0f\tTelephone\tphone telephone\n\ud83d\udcde\tTelephone Receiver\tvoip phone receiver telephone communication telephone receiver\n\ud83d\udcdf\tPager\tpager communication\n\ud83d\udce0\tFax Machine\tfax machine fax machine communication\n\ud83d\udd0b\tBattery\tbattery\n\ud83e\udeab\tLow Battery\tlow power energy battery drained electronic low battery\n\ud83d\udd0c\tElectric Plug\tplug electric electricity electric plug\n\ud83d\udcbb\tLaptop\tPersonal Computer Laptop pc laptop office computer personal code work\n\ud83d\udda5\ufe0f\tDesktop Computer\tdesktop monitor computer desktop computer\n\ud83d\udda8\ufe0f\tPrinter\tprinter computer\n\u2328\ufe0f\tKeyboard\tKeyboard keyboard computer type code\n\ud83d\uddb1\ufe0f\tThree Button Mouse\tmouse computer computer mouse three button\n\ud83d\uddb2\ufe0f\tTrackball\tcomputer trackball\n\ud83d\udcbd\tMinidisc\tdisk optical computer minidisk computer disk minidisc\n\ud83d\udcbe\tFloppy Disk\tdisk floppy computer floppy disk\n\ud83d\udcbf\tOptical Disc\tcd dvd disk blu ray optical computer optical disk disc\n\ud83d\udcc0\tDvd\tcd dvd disk blu ray optical computer\n\ud83e\uddee\tAbacus\tabacus calculator calculation\n\ud83c\udfa5\tMovie Camera\tfilm movie camera cinema record bollywood hollywood movie camera\n\ud83c\udf9e\ufe0f\tFilm Frames\tfilm movie cinema frames film frames\n\ud83d\udcfd\ufe0f\tFilm Projector\tfilm movie video cinema projector film projector\n\ud83c\udfac\tClapper Board\tboard movie action clapper clapper board\n\ud83d\udcfa\tTelevision\ttv video television\n\ud83d\udcf7\tCamera\ttbt snap trip photo video camera selfie\n\ud83d\udcf8\tCamera With Flash\tflash video camera camera with flash with\n\ud83d\udcf9\tVideo Camera\ttbt video camera camcorder video camera\n\ud83d\udcfc\tVideocassette\told vcr vhs tape video school videocassette\n\ud83d\udd0d\tLeft-Pointing Magnifying Glass\tlab left tool glass search tilted science magnifying left pointing magnifying glass tilted left pointing\n\ud83d\udd0e\tRight-Pointing Magnifying Glass\tlab tool glass right search tilted contact science magnifying right pointing magnifying glass tilted right pointing\n\ud83d\udd6f\ufe0f\tCandle\tlight candle\n\ud83d\udca1\tIdea\tElectric Light Bulb Idea bulb idea comic light electric\n\ud83d\udd26\tElectric Torch\ttool light torch electric flashlight\n\ud83c\udfee\tIzakaya Lantern\tbar red light paper lantern restaurant red paper lantern izakaya\n\ud83e\ude94\tDiya Lamp\toil diya lamp light diya lamp\n\ud83d\udcd4\tNotebook With Decorative Cover\tbook cover school writing notebook decorated education decorative notebook with decorative cover with\n\ud83d\udcd5\tClosed Book\tbook closed education closed book\n\ud83d\udcd6\tOpen Book\tbook open novels fantasy library reading open book education knowledge\n\ud83d\udcd7\tGreen Book\tbook green fantasy library reading education green book\n\ud83d\udcd8\tBlue Book\tblue book fantasy library reading blue book education\n\ud83d\udcd9\tOrange Book\tbook orange fantasy library reading education orange book\n\ud83d\udcda\tBooks\tBooks book books study novels school fantasy library reading education knowledge read learn\n\ud83d\udcd3\tNotebook\tnotebook\n\ud83d\udcd2\tLedger\tledger notebook\n\ud83d\udcc3\tPage With Curl\tcurl page paper document page with curl with\n\ud83d\udcdc\tScroll\tpaper scroll\n\ud83d\udcc4\tPage Facing Up\tup page paper facing document page facing up\n\ud83d\udcf0\tNewspaper\tnews paper newspaper communication\n\ud83d\uddde\ufe0f\tRolled-Up Newspaper\tnews paper rolled newspaper rolled up rolled up newspaper up\n\ud83d\udcd1\tBookmark Tabs\tmark tabs marker bookmark bookmark tabs\n\ud83d\udd16\tBookmark\tmark bookmark\n\ud83c\udff7\ufe0f\tLabel\ttag label\n\ud83e\ude99\tCoin\tcoin euro gold rich metal money dollar silver treasure\n\ud83d\udcb0\tMoney Bag\tbag bet pot win bank cash cost gold paid rich money dollar paying billion million moneybag money bag\n\ud83d\udcb4\tBanknote With Yen Sign\tyen bank bill note money banknote currency yen banknote with sign\n\ud83d\udcb5\tBanknote With Dollar Sign\tbank bill note money dollar banknote currency dollar banknote with sign\n\ud83d\udcb6\tBanknote With Euro Sign\t100 bank bill euro note rich money banknote currency euro banknote with sign\n\ud83d\udcb7\tBanknote With Pound Sign\tbank bill cash note money pound pounds billion banknote currency pound banknote with sign\n\ud83d\udcb8\tMoney With Wings\tfly pay bank bill cash note money wings dollar billion million banknote money with wings with\n\ud83d\udcb3\tCredit Card\tpay bank card cash money charge credit credit card\n\ud83e\uddfe\tReceipt\tproof receipt invoice evidence accounting bookkeeping\n\ud83d\udcb9\tChart With Upwards Trend And Yen Sign\tyen bank rise chart graph money trend growth market upward currency increasing chart increasing with yen with upwards and sign\n\u2709\ufe0f\tEnvelope\temail e mail letter envelope\n\ud83d\udce7\tE-Mail Symbol\tmail email e mail letter e symbol\n\ud83d\udce8\tIncoming Envelope\tmail sent email e mail letter receive envelope incoming delivering incoming envelope\n\ud83d\udce9\tEnvelope With Downwards Arrow Above\tdown mail send sent arrow email e mail letter envelope outgoing communication envelope with arrow with downwards above\n\ud83d\udce4\tOutbox Tray\tbox mail sent tray email letter outbox outbox tray\n\ud83d\udce5\tInbox Tray\tbox mail tray zero email inbox letter receive inbox tray\n\ud83d\udce6\tPackage\tPackage box parcel package delivery shipping communication ship\n\ud83d\udceb\tClosed Mailbox With Raised Flag\tflag mail closed raised mailbox postbox communication closed mailbox with raised flag with\n\ud83d\udcea\tClosed Mailbox With Lowered Flag\tflag mail closed lowered mailbox postbox closed mailbox with lowered flag with\n\ud83d\udcec\tOpen Mailbox With Raised Flag\tflag mail open raised mailbox postbox open mailbox with raised flag with\n\ud83d\udced\tOpen Mailbox With Lowered Flag\tflag mail open lowered mailbox postbox open mailbox with lowered flag with\n\ud83d\udcee\tPostbox\tmail postbox mailbox\n\ud83d\uddf3\ufe0f\tBallot Box With Ballot\tbox ballot ballot box with ballot with\n\u270f\ufe0f\tPencil\tPencil pencil write edit\n\u2712\ufe0f\tNib\tnib pen black black nib\n\ud83d\udd8b\ufe0f\tLower Left Fountain Pen\tpen fountain fountain pen lower left\n\ud83d\udd8a\ufe0f\tLower Left Ballpoint Pen\tpen ballpoint lower left\n\ud83d\udd8c\ufe0f\tLower Left Paintbrush\tpainting paintbrush lower left\n\ud83d\udd8d\ufe0f\tLower Left Crayon\tcrayon lower left\n\ud83d\udcdd\tNotes\tMemo Notes memo media notes pencil communication write\n\ud83d\udcbc\tBriefcase\toffice briefcase\n\ud83d\udcc1\tFile Folder\tfile folder file folder\n\ud83d\udcc2\tOpen File Folder\tfile open folder open file folder\n\ud83d\uddc2\ufe0f\tFiles\tCard Index Dividers Files card index dividers organize\n\ud83d\udcc5\tCalendar\tdate calendar\n\ud83d\udcc6\tTear-Off Calendar\tcalendar tear off tear off calendar tear off\n\ud83d\uddd2\ufe0f\tSpiral Note Pad\tpad note spiral notepad spiral notepad\n\ud83d\uddd3\ufe0f\tSpiral Calendar Pad\tpad spiral calendar spiral calendar\n\ud83d\udcc7\tCard Index\told card index school rolodex card index\n\ud83d\udcc8\tChart With Upwards Trend\tup data chart graph right trend growth upward increasing chart increasing with upwards\n\ud83d\udcc9\tChart With Downwards Trend\tdata down chart graph trend downward negative decreasing chart decreasing with downwards\n\ud83d\udcca\tBar Chart\tbar data chart graph bar chart\n\ud83d\udccb\tClipboard\tdo list notes clipboard\n\ud83d\udccc\tPushpin\tpin pushpin collage\n\ud83d\udccd\tRound Pushpin\tmap pin round pushpin location round pushpin\n\ud83d\udcce\tPaperclip\tpaperclip\n\ud83d\udd87\ufe0f\tLinked Paperclips\tlink linked paperclip paperclips linked paperclips\n\ud83d\udccf\tStraight Ruler\tedge math angle ruler straight straightedge straight ruler\n\ud83d\udcd0\tTriangular Ruler\tset math rule angle ruler slide triangle triangular triangular ruler\n\u2702\ufe0f\tScissors\tcut tool paper cutting scissors\n\ud83d\uddc3\ufe0f\tCard File Box\tbox card file card file box\n\ud83d\uddc4\ufe0f\tFile Cabinet\tfile paper filing cabinet file cabinet\n\ud83d\uddd1\ufe0f\tWastebasket\tcan trash waste garbage wastebasket\n\ud83d\udd12\tLocked\tLock Locked lock locked closed private secure\n\ud83d\udd13\tOpen Lock\tlock open unlock cracked unlocked\n\ud83d\udd0f\tLock With Ink Pen\tink nib pen lock locked privacy locked with pen with\n\ud83d\udd10\tClosed Lock With Key\tkey bike lock closed locked secure locked with key with\n\ud83d\udd11\tKey\tKey key keys lock major unlock password access\n\ud83d\udddd\ufe0f\tOld Key\tkey old clue lock old key\n\ud83d\udd28\tHammer\thome tool hammer repairs improvement\n\ud83e\ude93\tAxe\tax axe chop wood split hatchet\n\u26cf\ufe0f\tPick\tpick tool hammer mining\n\u2692\ufe0f\tHammer And Pick\tpick tool hammer hammer and pick and\n\ud83d\udee0\ufe0f\tTools\tHammer And Wrench Tools tool hammer wrench spanner and fix build\n\ud83d\udde1\ufe0f\tDagger Knife\tknife dagger weapon\n\u2694\ufe0f\tCrossed Swords\tswords weapon crossed crossed swords\n\ud83d\udca3\tBomb\thot bomb boom comic dangerous explosion\n\ud83e\ude83\tBoomerang\tweapon rebound boomerang repercussion\n\ud83c\udff9\tBow And Arrow\tbow tool arrow archer weapon zodiac archery sagittarius bow and arrow and\n\ud83d\udee1\ufe0f\tShield\tshield weapon\n\ud83e\ude9a\tCarpentry Saw\tcut saw tool trim lumber carpenter carpentry carpentry saw\n\ud83d\udd27\tWrench\tWrench home tool wrench spanner improvement fix\n\ud83e\ude9b\tScrewdriver\ttool handy screw flathead screwdriver\n\ud83d\udd29\tNut And Bolt\tnut bolt home tool improvement nut and bolt and\n\u2699\ufe0f\tGear\tGear cog gear tool cogwheel settings build\n\ud83d\udddc\ufe0f\tCompression\ttool vice clamp compress compression\n\u2696\ufe0f\tScales\ttool libra scale scales weight zodiac balance justice balance scale\n\ud83e\uddaf\tProbing Cane\tcane blind white probing white cane accessibility\n\ud83d\udd17\tLink Symbol\tlink links symbol\n\u26d3\ufe0f\u200d\ud83d\udca5\tBroken Chain\tbreak chain cuffs broken freedom breaking broken chain\n\u26d3\ufe0f\tChains\tchain chains\n\ud83e\ude9d\tHook\thook catch crook curve point ensnare selling\n\ud83e\uddf0\tToolbox\tToolbox box red tool chest toolbox mechanic fix build\n\ud83e\uddf2\tMagnet\tu shape magnet magnetic negative positive horseshoe attraction\n\ud83e\ude9c\tLadder\trung step climb ladder\n\ud83e\ude8f\tGarden\tdig bury hole snow plant scoop spade shovel garden\n\u2697\ufe0f\tAlembic\ttool alembic chemistry\n\ud83e\uddea\tLab\tTest Tube Lab lab test tube chemist science chemistry experiment\n\ud83e\uddeb\tPetri Dish\tlab dish petri biology culture bacteria biologist petri dish\n\ud83e\uddec\tDna Double Helix\tdna gene life genetics biologist evolution double helix\n\ud83d\udd2c\tMicroscope\tMicroscope lab tool science microscope experiment inspect detail\n\ud83d\udd2d\tTelescope\tTelescope tool contact science telescope extraterrestrial explore\n\ud83d\udce1\tSatellite Antenna\tdish aliens antenna contact science satellite satellite antenna\n\ud83d\udc89\tSyringe\tflu shot sick tool doctor needle syringe medicine vaccination\n\ud83e\ude78\tDrop Of Blood\tdrop bleed blood injury donation medicine menstruation drop of blood of\n\ud83d\udc8a\tPill\tpill sick drugs pills doctor vitamin medicine medicated\n\ud83e\ude79\tAdhesive Bandage\tbandage adhesive adhesive bandage\n\ud83e\ude7c\tDisability\taid cane help hurt stick crutch injured mobility disability\n\ud83e\ude7a\tStethoscope\theart doctor medicine stethoscope\n\ud83e\ude7b\tSkeleton\txray x ray bones skull doctor medical skeleton\n\ud83d\udeaa\tDoor\tdoor back front closet\n\ud83d\uded7\tElevator\tlift hoist elevator accessibility\n\ud83e\ude9e\tMirror\tmirror makeup speculum reflector reflection\n\ud83e\ude9f\tWindow\tair view frame fresh window opening transparent\n\ud83d\udecf\ufe0f\tBed\tbed hotel sleep\n\ud83d\udecb\ufe0f\tCouch And Lamp\tlamp couch hotel couch and lamp and\n\ud83e\ude91\tChair\tsit seat chair\n\ud83d\udebd\tToilet\ttoilet bathroom\n\ud83e\udea0\tPlunger\tcup poop force toilet plunger plumber suction\n\ud83d\udebf\tShower\twater shower\n\ud83d\udec1\tBathtub\tbath bathtub\n\ud83e\udea4\tMouse Trap\tbait lure trap mouse snare cheese mousetrap mouse trap\n\ud83e\ude92\tRazor\trazor sharp shave\n\ud83e\uddf4\tLotion Bottle\tbottle lotion shampoo sunscreen moisturizer lotion bottle\n\ud83e\uddf7\tSafety Pin\tpin punk rock diaper safety safety pin\n\ud83e\uddf9\tBroom\tbroom witch cleaning sweeping\n\ud83e\uddfa\tBasket\tbasket picnic farming laundry\n\ud83e\uddfb\tRoll Of Paper\troll paper toilet towels roll of paper of\n\ud83e\udea3\tBucket\tvat cask pail bucket\n\ud83e\uddfc\tBar Of Soap\tbar soap clean lather bathing cleaning soapdish of\n\ud83e\udee7\tBubbles\tUnderwater Bubbles burp soap clean pearl bubble bubbles floating underwater\n\ud83e\udea5\tToothbrush\tbrush clean teeth dental hygiene bathroom toiletry toothbrush\n\ud83e\uddfd\tSponge\tsoak sponge porous cleaning absorbing\n\ud83e\uddef\tFire Extinguisher\tfire quench extinguish extinguisher fire extinguisher\n\ud83d\uded2\tShopping Trolley\tcart trolley shopping shopping cart\n\ud83d\udeac\tSmoking Symbol\tsmoking cigarette symbol\n\u26b0\ufe0f\tCoffin\tdead death coffin vampire\n\ud83e\udea6\tHeadstone\trip dead tomb grave cemetery memorial headstone graveyard tombstone\n\u26b1\ufe0f\tFuneral Urn\turn ashes death funeral funeral urn\n\ud83e\uddff\tNazar Amulet\tbead blue charm nazar amulet evil eye talisman nazar amulet\n\ud83e\udeac\tProtection\thand mary palm hamsa guide amulet fatima miriam fortune protect protection\n\ud83d\uddff\tMoyai\tmoai face moyai statue travel stoneface\n\ud83e\udea7\tPlacard\tcard sign notice picket plaque placard protest demonstration\n\ud83e\udeaa\tIdentification Card\tid card license document security credentials identification identification card"], ["flags", "Flags", "\ud83c\udfc1\tChequered Flag\twin flag game race flags sport finish racing checkered chequered chequered flag\n\ud83d\udea9\tTriangular Flag On Post\tflag golf post triangular construction triangular flag on\n\ud83c\udf8c\tCrossed Flags\tcross flags crossed japanese celebration crossed flags\n\ud83c\udff4\tWaving Black Flag\tflag black waving black flag\n\ud83c\udff3\ufe0f\tWaving White Flag\tflag white waving white flag\n\ud83c\udff3\ufe0f\u200d\ud83c\udf08\tRainbow Flag\tgay flag glbt lgbt glbtq lgbtq pride queer trans lesbian lgbtqia rainbow bisexual genderqueer transgender rainbow flag\n\ud83c\udff3\ufe0f\u200d\u26a7\ufe0f\tTransgender Flag\tblue flag pink light white transgender transgender flag\n\ud83c\udff4\u200d\u2620\ufe0f\tPirate Flag\tflag jolly roger pirate plunder treasure pirate flag\n\ud83c\udde6\ud83c\udde8\tFlag \ud83c\udde6\ud83c\udde8\tac flag flag: ascension island\n\ud83c\udde6\ud83c\udde9\tFlag \ud83c\udde6\ud83c\udde9\tad flag flag: andorra\n\ud83c\udde6\ud83c\uddea\tFlag \ud83c\udde6\ud83c\uddea\tae flag flag: united arab emirates\n\ud83c\udde6\ud83c\uddeb\tFlag \ud83c\udde6\ud83c\uddeb\taf flag flag: afghanistan\n\ud83c\udde6\ud83c\uddec\tFlag \ud83c\udde6\ud83c\uddec\tag flag flag: antigua & barbuda\n\ud83c\udde6\ud83c\uddee\tFlag \ud83c\udde6\ud83c\uddee\tai flag flag: anguilla\n\ud83c\udde6\ud83c\uddf1\tFlag \ud83c\udde6\ud83c\uddf1\tal flag flag: albania\n\ud83c\udde6\ud83c\uddf2\tFlag \ud83c\udde6\ud83c\uddf2\tam flag flag: armenia\n\ud83c\udde6\ud83c\uddf4\tFlag \ud83c\udde6\ud83c\uddf4\tao flag flag: angola\n\ud83c\udde6\ud83c\uddf6\tFlag \ud83c\udde6\ud83c\uddf6\taq flag flag: antarctica\n\ud83c\udde6\ud83c\uddf7\tFlag \ud83c\udde6\ud83c\uddf7\tar flag flag: argentina\n\ud83c\udde6\ud83c\uddf8\tFlag \ud83c\udde6\ud83c\uddf8\tas flag flag: american samoa\n\ud83c\udde6\ud83c\uddf9\tFlag \ud83c\udde6\ud83c\uddf9\tat flag flag: austria\n\ud83c\udde6\ud83c\uddfa\tFlag \ud83c\udde6\ud83c\uddfa\tau flag flag: australia\n\ud83c\udde6\ud83c\uddfc\tFlag \ud83c\udde6\ud83c\uddfc\taw flag flag: aruba\n\ud83c\udde6\ud83c\uddfd\tFlag \ud83c\udde6\ud83c\uddfd\tax flag flag: \u00e5land islands\n\ud83c\udde6\ud83c\uddff\tFlag \ud83c\udde6\ud83c\uddff\taz flag flag: azerbaijan\n\ud83c\udde7\ud83c\udde6\tFlag \ud83c\udde7\ud83c\udde6\tba flag flag: bosnia & herzegovina\n\ud83c\udde7\ud83c\udde7\tFlag \ud83c\udde7\ud83c\udde7\tbb flag flag: barbados\n\ud83c\udde7\ud83c\udde9\tFlag \ud83c\udde7\ud83c\udde9\tbd flag flag: bangladesh\n\ud83c\udde7\ud83c\uddea\tFlag \ud83c\udde7\ud83c\uddea\tbe flag flag: belgium\n\ud83c\udde7\ud83c\uddeb\tFlag \ud83c\udde7\ud83c\uddeb\tbf flag flag: burkina faso\n\ud83c\udde7\ud83c\uddec\tFlag \ud83c\udde7\ud83c\uddec\tbg flag flag: bulgaria\n\ud83c\udde7\ud83c\udded\tFlag \ud83c\udde7\ud83c\udded\tbh flag flag: bahrain\n\ud83c\udde7\ud83c\uddee\tFlag \ud83c\udde7\ud83c\uddee\tbi flag flag: burundi\n\ud83c\udde7\ud83c\uddef\tFlag \ud83c\udde7\ud83c\uddef\tbj flag flag: benin\n\ud83c\udde7\ud83c\uddf1\tFlag \ud83c\udde7\ud83c\uddf1\tbl flag flag: st. barth\u00e9lemy\n\ud83c\udde7\ud83c\uddf2\tFlag \ud83c\udde7\ud83c\uddf2\tbm flag flag: bermuda\n\ud83c\udde7\ud83c\uddf3\tFlag \ud83c\udde7\ud83c\uddf3\tbn flag flag: brunei\n\ud83c\udde7\ud83c\uddf4\tFlag \ud83c\udde7\ud83c\uddf4\tbo flag flag: bolivia\n\ud83c\udde7\ud83c\uddf6\tFlag \ud83c\udde7\ud83c\uddf6\tbq flag flag: caribbean netherlands\n\ud83c\udde7\ud83c\uddf7\tFlag \ud83c\udde7\ud83c\uddf7\tbr flag flag: brazil\n\ud83c\udde7\ud83c\uddf8\tFlag \ud83c\udde7\ud83c\uddf8\tbs flag flag: bahamas\n\ud83c\udde7\ud83c\uddf9\tFlag \ud83c\udde7\ud83c\uddf9\tbt flag flag: bhutan\n\ud83c\udde7\ud83c\uddfb\tFlag \ud83c\udde7\ud83c\uddfb\tbv flag flag: bouvet island\n\ud83c\udde7\ud83c\uddfc\tFlag \ud83c\udde7\ud83c\uddfc\tbw flag flag: botswana\n\ud83c\udde7\ud83c\uddfe\tFlag \ud83c\udde7\ud83c\uddfe\tby flag flag: belarus\n\ud83c\udde7\ud83c\uddff\tFlag \ud83c\udde7\ud83c\uddff\tbz flag flag: belize\n\ud83c\udde8\ud83c\udde6\tFlag \ud83c\udde8\ud83c\udde6\tca flag flag: canada\n\ud83c\udde8\ud83c\udde8\tFlag \ud83c\udde8\ud83c\udde8\tcc flag flag: cocos (keeling) islands\n\ud83c\udde8\ud83c\udde9\tFlag \ud83c\udde8\ud83c\udde9\tcd flag flag: congo   kinshasa\n\ud83c\udde8\ud83c\uddeb\tFlag \ud83c\udde8\ud83c\uddeb\tcf flag flag: central african republic\n\ud83c\udde8\ud83c\uddec\tFlag \ud83c\udde8\ud83c\uddec\tcg flag flag: congo   brazzaville\n\ud83c\udde8\ud83c\udded\tFlag \ud83c\udde8\ud83c\udded\tch flag flag: switzerland\n\ud83c\udde8\ud83c\uddee\tFlag \ud83c\udde8\ud83c\uddee\tci flag flag: c\u00f4te d\u2019ivoire\n\ud83c\udde8\ud83c\uddf0\tFlag \ud83c\udde8\ud83c\uddf0\tck flag flag: cook islands\n\ud83c\udde8\ud83c\uddf1\tFlag \ud83c\udde8\ud83c\uddf1\tcl flag flag: chile\n\ud83c\udde8\ud83c\uddf2\tFlag \ud83c\udde8\ud83c\uddf2\tcm flag flag: cameroon\n\ud83c\udde8\ud83c\uddf3\tFlag \ud83c\udde8\ud83c\uddf3\tcn flag flag: china\n\ud83c\udde8\ud83c\uddf4\tFlag \ud83c\udde8\ud83c\uddf4\tco flag flag: colombia\n\ud83c\udde8\ud83c\uddf5\tFlag \ud83c\udde8\ud83c\uddf5\tcp flag flag: clipperton island\n\ud83c\udde8\ud83c\uddf6\tFlag \ud83c\udde8\ud83c\uddf6\tcq flag flag: sark\n\ud83c\udde8\ud83c\uddf7\tFlag \ud83c\udde8\ud83c\uddf7\tcr flag flag: costa rica\n\ud83c\udde8\ud83c\uddfa\tFlag \ud83c\udde8\ud83c\uddfa\tcu flag flag: cuba\n\ud83c\udde8\ud83c\uddfb\tFlag \ud83c\udde8\ud83c\uddfb\tcv flag flag: cape verde\n\ud83c\udde8\ud83c\uddfc\tFlag \ud83c\udde8\ud83c\uddfc\tcw flag flag: cura\u00e7ao\n\ud83c\udde8\ud83c\uddfd\tFlag \ud83c\udde8\ud83c\uddfd\tcx flag flag: christmas island\n\ud83c\udde8\ud83c\uddfe\tFlag \ud83c\udde8\ud83c\uddfe\tcy flag flag: cyprus\n\ud83c\udde8\ud83c\uddff\tFlag \ud83c\udde8\ud83c\uddff\tcz flag flag: czechia\n\ud83c\udde9\ud83c\uddea\tFlag \ud83c\udde9\ud83c\uddea\tde flag flag: germany\n\ud83c\udde9\ud83c\uddec\tFlag \ud83c\udde9\ud83c\uddec\tdg flag flag: diego garcia\n\ud83c\udde9\ud83c\uddef\tFlag \ud83c\udde9\ud83c\uddef\tdj flag flag: djibouti\n\ud83c\udde9\ud83c\uddf0\tFlag \ud83c\udde9\ud83c\uddf0\tdk flag flag: denmark\n\ud83c\udde9\ud83c\uddf2\tFlag \ud83c\udde9\ud83c\uddf2\tdm flag flag: dominica\n\ud83c\udde9\ud83c\uddf4\tFlag \ud83c\udde9\ud83c\uddf4\tdo flag flag: dominican republic\n\ud83c\udde9\ud83c\uddff\tFlag \ud83c\udde9\ud83c\uddff\tdz flag flag: algeria\n\ud83c\uddea\ud83c\udde6\tFlag \ud83c\uddea\ud83c\udde6\tea flag flag: ceuta & melilla\n\ud83c\uddea\ud83c\udde8\tFlag \ud83c\uddea\ud83c\udde8\tec flag flag: ecuador\n\ud83c\uddea\ud83c\uddea\tFlag \ud83c\uddea\ud83c\uddea\tee flag flag: estonia\n\ud83c\uddea\ud83c\uddec\tFlag \ud83c\uddea\ud83c\uddec\teg flag flag: egypt\n\ud83c\uddea\ud83c\udded\tFlag \ud83c\uddea\ud83c\udded\teh flag flag: western sahara\n\ud83c\uddea\ud83c\uddf7\tFlag \ud83c\uddea\ud83c\uddf7\ter flag flag: eritrea\n\ud83c\uddea\ud83c\uddf8\tFlag \ud83c\uddea\ud83c\uddf8\tes flag flag: spain\n\ud83c\uddea\ud83c\uddf9\tFlag \ud83c\uddea\ud83c\uddf9\tet flag flag: ethiopia\n\ud83c\uddea\ud83c\uddfa\tFlag \ud83c\uddea\ud83c\uddfa\teu flag flag: european union\n\ud83c\uddeb\ud83c\uddee\tFlag \ud83c\uddeb\ud83c\uddee\tfi flag flag: finland\n\ud83c\uddeb\ud83c\uddef\tFlag \ud83c\uddeb\ud83c\uddef\tfj flag flag: fiji\n\ud83c\uddeb\ud83c\uddf0\tFlag \ud83c\uddeb\ud83c\uddf0\tfk flag flag: falkland islands\n\ud83c\uddeb\ud83c\uddf2\tFlag \ud83c\uddeb\ud83c\uddf2\tfm flag flag: micronesia\n\ud83c\uddeb\ud83c\uddf4\tFlag \ud83c\uddeb\ud83c\uddf4\tfo flag flag: faroe islands\n\ud83c\uddeb\ud83c\uddf7\tFlag \ud83c\uddeb\ud83c\uddf7\tfr flag flag: france\n\ud83c\uddec\ud83c\udde6\tFlag \ud83c\uddec\ud83c\udde6\tga flag flag: gabon\n\ud83c\uddec\ud83c\udde7\tFlag \ud83c\uddec\ud83c\udde7\tgb flag flag: united kingdom\n\ud83c\uddec\ud83c\udde9\tFlag \ud83c\uddec\ud83c\udde9\tgd flag flag: grenada\n\ud83c\uddec\ud83c\uddea\tFlag \ud83c\uddec\ud83c\uddea\tge flag flag: georgia\n\ud83c\uddec\ud83c\uddeb\tFlag \ud83c\uddec\ud83c\uddeb\tgf flag flag: french guiana\n\ud83c\uddec\ud83c\uddec\tFlag \ud83c\uddec\ud83c\uddec\tgg flag flag: guernsey\n\ud83c\uddec\ud83c\udded\tFlag \ud83c\uddec\ud83c\udded\tgh flag flag: ghana\n\ud83c\uddec\ud83c\uddee\tFlag \ud83c\uddec\ud83c\uddee\tgi flag flag: gibraltar\n\ud83c\uddec\ud83c\uddf1\tFlag \ud83c\uddec\ud83c\uddf1\tgl flag flag: greenland\n\ud83c\uddec\ud83c\uddf2\tFlag \ud83c\uddec\ud83c\uddf2\tgm flag flag: gambia\n\ud83c\uddec\ud83c\uddf3\tFlag \ud83c\uddec\ud83c\uddf3\tgn flag flag: guinea\n\ud83c\uddec\ud83c\uddf5\tFlag \ud83c\uddec\ud83c\uddf5\tgp flag flag: guadeloupe\n\ud83c\uddec\ud83c\uddf6\tFlag \ud83c\uddec\ud83c\uddf6\tgq flag flag: equatorial guinea\n\ud83c\uddec\ud83c\uddf7\tFlag \ud83c\uddec\ud83c\uddf7\tgr flag flag: greece\n\ud83c\uddec\ud83c\uddf8\tFlag \ud83c\uddec\ud83c\uddf8\tgs flag flag: south georgia & south sandwich islands\n\ud83c\uddec\ud83c\uddf9\tFlag \ud83c\uddec\ud83c\uddf9\tgt flag flag: guatemala\n\ud83c\uddec\ud83c\uddfa\tFlag \ud83c\uddec\ud83c\uddfa\tgu flag flag: guam\n\ud83c\uddec\ud83c\uddfc\tFlag \ud83c\uddec\ud83c\uddfc\tgw flag flag: guinea bissau\n\ud83c\uddec\ud83c\uddfe\tFlag \ud83c\uddec\ud83c\uddfe\tgy flag flag: guyana\n\ud83c\udded\ud83c\uddf0\tFlag \ud83c\udded\ud83c\uddf0\thk flag flag: hong kong sar china\n\ud83c\udded\ud83c\uddf2\tFlag \ud83c\udded\ud83c\uddf2\thm flag flag: heard & mcdonald islands\n\ud83c\udded\ud83c\uddf3\tFlag \ud83c\udded\ud83c\uddf3\thn flag flag: honduras\n\ud83c\udded\ud83c\uddf7\tFlag \ud83c\udded\ud83c\uddf7\thr flag flag: croatia\n\ud83c\udded\ud83c\uddf9\tFlag \ud83c\udded\ud83c\uddf9\tht flag flag: haiti\n\ud83c\udded\ud83c\uddfa\tFlag \ud83c\udded\ud83c\uddfa\thu flag flag: hungary\n\ud83c\uddee\ud83c\udde8\tFlag \ud83c\uddee\ud83c\udde8\tic flag flag: canary islands\n\ud83c\uddee\ud83c\udde9\tFlag \ud83c\uddee\ud83c\udde9\tid flag flag: indonesia\n\ud83c\uddee\ud83c\uddea\tFlag \ud83c\uddee\ud83c\uddea\tie flag flag: ireland\n\ud83c\uddee\ud83c\uddf1\tFlag \ud83c\uddee\ud83c\uddf1\til flag flag: israel\n\ud83c\uddee\ud83c\uddf2\tFlag \ud83c\uddee\ud83c\uddf2\tim flag flag: isle of man\n\ud83c\uddee\ud83c\uddf3\tFlag \ud83c\uddee\ud83c\uddf3\tin flag flag: india\n\ud83c\uddee\ud83c\uddf4\tFlag \ud83c\uddee\ud83c\uddf4\tio flag flag: british indian ocean territory\n\ud83c\uddee\ud83c\uddf6\tFlag \ud83c\uddee\ud83c\uddf6\tiq flag flag: iraq\n\ud83c\uddee\ud83c\uddf7\tFlag \ud83c\uddee\ud83c\uddf7\tir flag flag: iran\n\ud83c\uddee\ud83c\uddf8\tFlag \ud83c\uddee\ud83c\uddf8\tis flag flag: iceland\n\ud83c\uddee\ud83c\uddf9\tFlag \ud83c\uddee\ud83c\uddf9\tit flag flag: italy\n\ud83c\uddef\ud83c\uddea\tFlag \ud83c\uddef\ud83c\uddea\tje flag flag: jersey\n\ud83c\uddef\ud83c\uddf2\tFlag \ud83c\uddef\ud83c\uddf2\tjm flag flag: jamaica\n\ud83c\uddef\ud83c\uddf4\tFlag \ud83c\uddef\ud83c\uddf4\tjo flag flag: jordan\n\ud83c\uddef\ud83c\uddf5\tFlag \ud83c\uddef\ud83c\uddf5\tjp flag flag: japan\n\ud83c\uddf0\ud83c\uddea\tFlag \ud83c\uddf0\ud83c\uddea\tke flag flag: kenya\n\ud83c\uddf0\ud83c\uddec\tFlag \ud83c\uddf0\ud83c\uddec\tkg flag flag: kyrgyzstan\n\ud83c\uddf0\ud83c\udded\tFlag \ud83c\uddf0\ud83c\udded\tkh flag flag: cambodia\n\ud83c\uddf0\ud83c\uddee\tFlag \ud83c\uddf0\ud83c\uddee\tki flag flag: kiribati\n\ud83c\uddf0\ud83c\uddf2\tFlag \ud83c\uddf0\ud83c\uddf2\tkm flag flag: comoros\n\ud83c\uddf0\ud83c\uddf3\tFlag \ud83c\uddf0\ud83c\uddf3\tkn flag flag: st. kitts & nevis\n\ud83c\uddf0\ud83c\uddf5\tFlag \ud83c\uddf0\ud83c\uddf5\tkp flag flag: north korea\n\ud83c\uddf0\ud83c\uddf7\tFlag \ud83c\uddf0\ud83c\uddf7\tkr flag flag: south korea\n\ud83c\uddf0\ud83c\uddfc\tFlag \ud83c\uddf0\ud83c\uddfc\tkw flag flag: kuwait\n\ud83c\uddf0\ud83c\uddfe\tFlag \ud83c\uddf0\ud83c\uddfe\tky flag flag: cayman islands\n\ud83c\uddf0\ud83c\uddff\tFlag \ud83c\uddf0\ud83c\uddff\tkz flag flag: kazakhstan\n\ud83c\uddf1\ud83c\udde6\tFlag \ud83c\uddf1\ud83c\udde6\tla flag flag: laos\n\ud83c\uddf1\ud83c\udde7\tFlag \ud83c\uddf1\ud83c\udde7\tlb flag flag: lebanon\n\ud83c\uddf1\ud83c\udde8\tFlag \ud83c\uddf1\ud83c\udde8\tlc flag flag: st. lucia\n\ud83c\uddf1\ud83c\uddee\tFlag \ud83c\uddf1\ud83c\uddee\tli flag flag: liechtenstein\n\ud83c\uddf1\ud83c\uddf0\tFlag \ud83c\uddf1\ud83c\uddf0\tlk flag flag: sri lanka\n\ud83c\uddf1\ud83c\uddf7\tFlag \ud83c\uddf1\ud83c\uddf7\tlr flag flag: liberia\n\ud83c\uddf1\ud83c\uddf8\tFlag \ud83c\uddf1\ud83c\uddf8\tls flag flag: lesotho\n\ud83c\uddf1\ud83c\uddf9\tFlag \ud83c\uddf1\ud83c\uddf9\tlt flag flag: lithuania\n\ud83c\uddf1\ud83c\uddfa\tFlag \ud83c\uddf1\ud83c\uddfa\tlu flag flag: luxembourg\n\ud83c\uddf1\ud83c\uddfb\tFlag \ud83c\uddf1\ud83c\uddfb\tlv flag flag: latvia\n\ud83c\uddf1\ud83c\uddfe\tFlag \ud83c\uddf1\ud83c\uddfe\tly flag flag: libya\n\ud83c\uddf2\ud83c\udde6\tFlag \ud83c\uddf2\ud83c\udde6\tma flag flag: morocco\n\ud83c\uddf2\ud83c\udde8\tFlag \ud83c\uddf2\ud83c\udde8\tmc flag flag: monaco\n\ud83c\uddf2\ud83c\udde9\tFlag \ud83c\uddf2\ud83c\udde9\tmd flag flag: moldova\n\ud83c\uddf2\ud83c\uddea\tFlag \ud83c\uddf2\ud83c\uddea\tme flag flag: montenegro\n\ud83c\uddf2\ud83c\uddeb\tFlag \ud83c\uddf2\ud83c\uddeb\tmf flag flag: st. martin\n\ud83c\uddf2\ud83c\uddec\tFlag \ud83c\uddf2\ud83c\uddec\tmg flag flag: madagascar\n\ud83c\uddf2\ud83c\udded\tFlag \ud83c\uddf2\ud83c\udded\tmh flag flag: marshall islands\n\ud83c\uddf2\ud83c\uddf0\tFlag \ud83c\uddf2\ud83c\uddf0\tmk flag flag: north macedonia\n\ud83c\uddf2\ud83c\uddf1\tFlag \ud83c\uddf2\ud83c\uddf1\tml flag flag: mali\n\ud83c\uddf2\ud83c\uddf2\tFlag \ud83c\uddf2\ud83c\uddf2\tmm flag flag: myanmar (burma)\n\ud83c\uddf2\ud83c\uddf3\tFlag \ud83c\uddf2\ud83c\uddf3\tmn flag flag: mongolia\n\ud83c\uddf2\ud83c\uddf4\tFlag \ud83c\uddf2\ud83c\uddf4\tmo flag flag: macao sar china\n\ud83c\uddf2\ud83c\uddf5\tFlag \ud83c\uddf2\ud83c\uddf5\tmp flag flag: northern mariana islands\n\ud83c\uddf2\ud83c\uddf6\tFlag \ud83c\uddf2\ud83c\uddf6\tmq flag flag: martinique\n\ud83c\uddf2\ud83c\uddf7\tFlag \ud83c\uddf2\ud83c\uddf7\tmr flag flag: mauritania\n\ud83c\uddf2\ud83c\uddf8\tFlag \ud83c\uddf2\ud83c\uddf8\tms flag flag: montserrat\n\ud83c\uddf2\ud83c\uddf9\tFlag \ud83c\uddf2\ud83c\uddf9\tmt flag flag: malta\n\ud83c\uddf2\ud83c\uddfa\tFlag \ud83c\uddf2\ud83c\uddfa\tmu flag flag: mauritius\n\ud83c\uddf2\ud83c\uddfb\tFlag \ud83c\uddf2\ud83c\uddfb\tmv flag flag: maldives\n\ud83c\uddf2\ud83c\uddfc\tFlag \ud83c\uddf2\ud83c\uddfc\tmw flag flag: malawi\n\ud83c\uddf2\ud83c\uddfd\tFlag \ud83c\uddf2\ud83c\uddfd\tmx flag flag: mexico\n\ud83c\uddf2\ud83c\uddfe\tFlag \ud83c\uddf2\ud83c\uddfe\tmy flag flag: malaysia\n\ud83c\uddf2\ud83c\uddff\tFlag \ud83c\uddf2\ud83c\uddff\tmz flag flag: mozambique\n\ud83c\uddf3\ud83c\udde6\tFlag \ud83c\uddf3\ud83c\udde6\tna flag flag: namibia\n\ud83c\uddf3\ud83c\udde8\tFlag \ud83c\uddf3\ud83c\udde8\tnc flag flag: new caledonia\n\ud83c\uddf3\ud83c\uddea\tFlag \ud83c\uddf3\ud83c\uddea\tne flag flag: niger\n\ud83c\uddf3\ud83c\uddeb\tFlag \ud83c\uddf3\ud83c\uddeb\tnf flag flag: norfolk island\n\ud83c\uddf3\ud83c\uddec\tFlag \ud83c\uddf3\ud83c\uddec\tng flag flag: nigeria\n\ud83c\uddf3\ud83c\uddee\tFlag \ud83c\uddf3\ud83c\uddee\tni flag flag: nicaragua\n\ud83c\uddf3\ud83c\uddf1\tFlag \ud83c\uddf3\ud83c\uddf1\tnl flag flag: netherlands\n\ud83c\uddf3\ud83c\uddf4\tFlag \ud83c\uddf3\ud83c\uddf4\tno flag flag: norway\n\ud83c\uddf3\ud83c\uddf5\tFlag \ud83c\uddf3\ud83c\uddf5\tnp flag flag: nepal\n\ud83c\uddf3\ud83c\uddf7\tFlag \ud83c\uddf3\ud83c\uddf7\tnr flag flag: nauru\n\ud83c\uddf3\ud83c\uddfa\tFlag \ud83c\uddf3\ud83c\uddfa\tnu flag flag: niue\n\ud83c\uddf3\ud83c\uddff\tFlag \ud83c\uddf3\ud83c\uddff\tnz flag flag: new zealand\n\ud83c\uddf4\ud83c\uddf2\tFlag \ud83c\uddf4\ud83c\uddf2\tom flag flag: oman\n\ud83c\uddf5\ud83c\udde6\tFlag \ud83c\uddf5\ud83c\udde6\tpa flag flag: panama\n\ud83c\uddf5\ud83c\uddea\tFlag \ud83c\uddf5\ud83c\uddea\tpe flag flag: peru\n\ud83c\uddf5\ud83c\uddeb\tFlag \ud83c\uddf5\ud83c\uddeb\tpf flag flag: french polynesia\n\ud83c\uddf5\ud83c\uddec\tFlag \ud83c\uddf5\ud83c\uddec\tpg flag flag: papua new guinea\n\ud83c\uddf5\ud83c\udded\tFlag \ud83c\uddf5\ud83c\udded\tph flag flag: philippines\n\ud83c\uddf5\ud83c\uddf0\tFlag \ud83c\uddf5\ud83c\uddf0\tpk flag flag: pakistan\n\ud83c\uddf5\ud83c\uddf1\tFlag \ud83c\uddf5\ud83c\uddf1\tpl flag flag: poland\n\ud83c\uddf5\ud83c\uddf2\tFlag \ud83c\uddf5\ud83c\uddf2\tpm flag flag: st. pierre & miquelon\n\ud83c\uddf5\ud83c\uddf3\tFlag \ud83c\uddf5\ud83c\uddf3\tpn flag flag: pitcairn islands\n\ud83c\uddf5\ud83c\uddf7\tFlag \ud83c\uddf5\ud83c\uddf7\tpr flag flag: puerto rico\n\ud83c\uddf5\ud83c\uddf8\tFlag \ud83c\uddf5\ud83c\uddf8\tps flag flag: palestinian territories\n\ud83c\uddf5\ud83c\uddf9\tFlag \ud83c\uddf5\ud83c\uddf9\tpt flag flag: portugal\n\ud83c\uddf5\ud83c\uddfc\tFlag \ud83c\uddf5\ud83c\uddfc\tpw flag flag: palau\n\ud83c\uddf5\ud83c\uddfe\tFlag \ud83c\uddf5\ud83c\uddfe\tpy flag flag: paraguay\n\ud83c\uddf6\ud83c\udde6\tFlag \ud83c\uddf6\ud83c\udde6\tqa flag flag: qatar\n\ud83c\uddf7\ud83c\uddea\tFlag \ud83c\uddf7\ud83c\uddea\tre flag flag: r\u00e9union\n\ud83c\uddf7\ud83c\uddf4\tFlag \ud83c\uddf7\ud83c\uddf4\tro flag flag: romania\n\ud83c\uddf7\ud83c\uddf8\tFlag \ud83c\uddf7\ud83c\uddf8\trs flag flag: serbia\n\ud83c\uddf7\ud83c\uddfa\tFlag \ud83c\uddf7\ud83c\uddfa\tru flag flag: russia\n\ud83c\uddf7\ud83c\uddfc\tFlag \ud83c\uddf7\ud83c\uddfc\trw flag flag: rwanda\n\ud83c\uddf8\ud83c\udde6\tFlag \ud83c\uddf8\ud83c\udde6\tsa flag flag: saudi arabia\n\ud83c\uddf8\ud83c\udde7\tFlag \ud83c\uddf8\ud83c\udde7\tsb flag flag: solomon islands\n\ud83c\uddf8\ud83c\udde8\tFlag \ud83c\uddf8\ud83c\udde8\tsc flag flag: seychelles\n\ud83c\uddf8\ud83c\udde9\tFlag \ud83c\uddf8\ud83c\udde9\tsd flag flag: sudan\n\ud83c\uddf8\ud83c\uddea\tFlag \ud83c\uddf8\ud83c\uddea\tse flag flag: sweden\n\ud83c\uddf8\ud83c\uddec\tFlag \ud83c\uddf8\ud83c\uddec\tsg flag flag: singapore\n\ud83c\uddf8\ud83c\udded\tFlag \ud83c\uddf8\ud83c\udded\tsh flag flag: st. helena\n\ud83c\uddf8\ud83c\uddee\tFlag \ud83c\uddf8\ud83c\uddee\tsi flag flag: slovenia\n\ud83c\uddf8\ud83c\uddef\tFlag \ud83c\uddf8\ud83c\uddef\tsj flag flag: svalbard & jan mayen\n\ud83c\uddf8\ud83c\uddf0\tFlag \ud83c\uddf8\ud83c\uddf0\tsk flag flag: slovakia\n\ud83c\uddf8\ud83c\uddf1\tFlag \ud83c\uddf8\ud83c\uddf1\tsl flag flag: sierra leone\n\ud83c\uddf8\ud83c\uddf2\tFlag \ud83c\uddf8\ud83c\uddf2\tsm flag flag: san marino\n\ud83c\uddf8\ud83c\uddf3\tFlag \ud83c\uddf8\ud83c\uddf3\tsn flag flag: senegal\n\ud83c\uddf8\ud83c\uddf4\tFlag \ud83c\uddf8\ud83c\uddf4\tso flag flag: somalia\n\ud83c\uddf8\ud83c\uddf7\tFlag \ud83c\uddf8\ud83c\uddf7\tsr flag flag: suriname\n\ud83c\uddf8\ud83c\uddf8\tFlag \ud83c\uddf8\ud83c\uddf8\tss flag flag: south sudan\n\ud83c\uddf8\ud83c\uddf9\tFlag \ud83c\uddf8\ud83c\uddf9\tst flag flag: s\u00e3o tom\u00e9 & pr\u00edncipe\n\ud83c\uddf8\ud83c\uddfb\tFlag \ud83c\uddf8\ud83c\uddfb\tsv flag flag: el salvador\n\ud83c\uddf8\ud83c\uddfd\tFlag \ud83c\uddf8\ud83c\uddfd\tsx flag flag: sint maarten\n\ud83c\uddf8\ud83c\uddfe\tFlag \ud83c\uddf8\ud83c\uddfe\tsy flag flag: syria\n\ud83c\uddf8\ud83c\uddff\tFlag \ud83c\uddf8\ud83c\uddff\tsz flag flag: eswatini\n\ud83c\uddf9\ud83c\udde6\tFlag \ud83c\uddf9\ud83c\udde6\tta flag flag: tristan da cunha\n\ud83c\uddf9\ud83c\udde8\tFlag \ud83c\uddf9\ud83c\udde8\ttc flag flag: turks & caicos islands\n\ud83c\uddf9\ud83c\udde9\tFlag \ud83c\uddf9\ud83c\udde9\ttd flag flag: chad\n\ud83c\uddf9\ud83c\uddeb\tFlag \ud83c\uddf9\ud83c\uddeb\ttf flag flag: french southern territories\n\ud83c\uddf9\ud83c\uddec\tFlag \ud83c\uddf9\ud83c\uddec\ttg flag flag: togo\n\ud83c\uddf9\ud83c\udded\tFlag \ud83c\uddf9\ud83c\udded\tth flag flag: thailand\n\ud83c\uddf9\ud83c\uddef\tFlag \ud83c\uddf9\ud83c\uddef\ttj flag flag: tajikistan\n\ud83c\uddf9\ud83c\uddf0\tFlag \ud83c\uddf9\ud83c\uddf0\ttk flag flag: tokelau\n\ud83c\uddf9\ud83c\uddf1\tFlag \ud83c\uddf9\ud83c\uddf1\ttl flag flag: timor leste\n\ud83c\uddf9\ud83c\uddf2\tFlag \ud83c\uddf9\ud83c\uddf2\ttm flag flag: turkmenistan\n\ud83c\uddf9\ud83c\uddf3\tFlag \ud83c\uddf9\ud83c\uddf3\ttn flag flag: tunisia\n\ud83c\uddf9\ud83c\uddf4\tFlag \ud83c\uddf9\ud83c\uddf4\tto flag flag: tonga\n\ud83c\uddf9\ud83c\uddf7\tFlag \ud83c\uddf9\ud83c\uddf7\ttr flag flag: t\u00fcrkiye\n\ud83c\uddf9\ud83c\uddf9\tFlag \ud83c\uddf9\ud83c\uddf9\ttt flag flag: trinidad & tobago\n\ud83c\uddf9\ud83c\uddfb\tFlag \ud83c\uddf9\ud83c\uddfb\ttv flag flag: tuvalu\n\ud83c\uddf9\ud83c\uddfc\tFlag \ud83c\uddf9\ud83c\uddfc\ttw flag flag: taiwan\n\ud83c\uddf9\ud83c\uddff\tFlag \ud83c\uddf9\ud83c\uddff\ttz flag flag: tanzania\n\ud83c\uddfa\ud83c\udde6\tFlag \ud83c\uddfa\ud83c\udde6\tua flag flag: ukraine\n\ud83c\uddfa\ud83c\uddec\tFlag \ud83c\uddfa\ud83c\uddec\tug flag flag: uganda\n\ud83c\uddfa\ud83c\uddf2\tFlag \ud83c\uddfa\ud83c\uddf2\tum flag flag: u.s. outlying islands\n\ud83c\uddfa\ud83c\uddf3\tFlag \ud83c\uddfa\ud83c\uddf3\tun flag flag: united nations\n\ud83c\uddfa\ud83c\uddf8\tFlag \ud83c\uddfa\ud83c\uddf8\tus flag flag: united states\n\ud83c\uddfa\ud83c\uddfe\tFlag \ud83c\uddfa\ud83c\uddfe\tuy flag flag: uruguay\n\ud83c\uddfa\ud83c\uddff\tFlag \ud83c\uddfa\ud83c\uddff\tuz flag flag: uzbekistan\n\ud83c\uddfb\ud83c\udde6\tFlag \ud83c\uddfb\ud83c\udde6\tva flag flag: vatican city\n\ud83c\uddfb\ud83c\udde8\tFlag \ud83c\uddfb\ud83c\udde8\tvc flag flag: st. vincent & grenadines\n\ud83c\uddfb\ud83c\uddea\tFlag \ud83c\uddfb\ud83c\uddea\tve flag flag: venezuela\n\ud83c\uddfb\ud83c\uddec\tFlag \ud83c\uddfb\ud83c\uddec\tvg flag flag: british virgin islands\n\ud83c\uddfb\ud83c\uddee\tFlag \ud83c\uddfb\ud83c\uddee\tvi flag flag: u.s. virgin islands\n\ud83c\uddfb\ud83c\uddf3\tFlag \ud83c\uddfb\ud83c\uddf3\tvn flag flag: vietnam\n\ud83c\uddfb\ud83c\uddfa\tFlag \ud83c\uddfb\ud83c\uddfa\tvu flag flag: vanuatu\n\ud83c\uddfc\ud83c\uddeb\tFlag \ud83c\uddfc\ud83c\uddeb\twf flag flag: wallis & futuna\n\ud83c\uddfc\ud83c\uddf8\tFlag \ud83c\uddfc\ud83c\uddf8\tws flag flag: samoa\n\ud83c\uddfd\ud83c\uddf0\tFlag \ud83c\uddfd\ud83c\uddf0\txk flag flag: kosovo\n\ud83c\uddfe\ud83c\uddea\tFlag \ud83c\uddfe\ud83c\uddea\tye flag flag: yemen\n\ud83c\uddfe\ud83c\uddf9\tFlag \ud83c\uddfe\ud83c\uddf9\tyt flag flag: mayotte\n\ud83c\uddff\ud83c\udde6\tFlag \ud83c\uddff\ud83c\udde6\tza flag flag: south africa\n\ud83c\uddff\ud83c\uddf2\tFlag \ud83c\uddff\ud83c\uddf2\tzm flag flag: zambia\n\ud83c\uddff\ud83c\uddfc\tFlag \ud83c\uddff\ud83c\uddfc\tzw flag flag: zimbabwe\n\ud83c\udff4\udb40\udc67\udb40\udc62\udb40\udc65\udb40\udc6e\udb40\udc67\udb40\udc7f\tFlag: England\tflag gbeng flag: england england\n\ud83c\udff4\udb40\udc67\udb40\udc62\udb40\udc73\udb40\udc63\udb40\udc74\udb40\udc7f\tFlag: Scotland\tflag gbsct flag: scotland scotland\n\ud83c\udff4\udb40\udc67\udb40\udc62\udb40\udc77\udb40\udc6c\udb40\udc73\udb40\udc7f\tFlag: Wales\tflag gbwls flag: wales wales"]]
const EMOJI_GROUPS = EMOJI_SOURCE.map(([id, label, rows]) => ({
  id,
  label,
  items: rows.split('\n').map((row) => {
    const [glyph, name, keywords] = row.split('\t')
    return { glyph, name, keywords }
  }),
}))

const EMOJI_BY_GLYPH = new Map(
  EMOJI_GROUPS.flatMap((group) => group.items.map((item) => [item.glyph, item])),
)
const COLORS = [
  { id: 'sun', name: 'Sun', v: 'var(--accent)', h: 78, hex: '#f8b956' },
  { id: 'ember', name: 'Ember', v: 'oklch(72% 0.16 42)', h: 42, hex: '#ec8b55' },
  { id: 'lime', name: 'Lime', v: 'oklch(85% 0.17 128)', h: 128, hex: '#cfe36f' },
  { id: 'mint', name: 'Mint', v: 'oklch(84% 0.13 175)', h: 175, hex: '#8adfc6' },
  { id: 'sky', name: 'Sky', v: 'oklch(80% 0.13 240)', h: 240, hex: '#8db6ed' },
  { id: 'orchid', name: 'Orchid', v: 'oklch(78% 0.15 310)', h: 310, hex: '#d59aeb' },
]

/**
 * The one colour a hero card is tinted with, derived from a name.
 *
 * The same hash `EntityCreateDialog.markForName` uses (`hash * 33 ^ char`, then
 * `>>> 7`) against the ladder above, so a name keeps its colour across visits
 * and two pages that open the same connector or server look related instead of
 * arbitrary. Two kinds of page derive it here rather than each keeping a copy.
 */
function heroColorFor(name) {
  let hash = 5381
  for (const char of String(name || '')) hash = ((hash * 33) ^ char.charCodeAt(0)) >>> 0
  return COLORS[(hash >>> 7) % COLORS.length].hex
}

const clamp = (n, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n))
const hex2 = (n) => Math.round(clamp(n) * 255).toString(16).padStart(2, '0')

/** HSL → #rrggbb. The wheel uses this; CSS custom properties accept either. */
function hslToHex(h, s, l) {
  const hue = ((Number(h) % 360) + 360) % 360
  const sat = clamp(Number(s))
  const light = clamp(Number(l))
  const c = (1 - Math.abs(2 * light - 1)) * sat
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = light - c / 2
  let r = 0
  let g = 0
  let b = 0
  if (hue < 60) [r, g, b] = [c, x, 0]
  else if (hue < 120) [r, g, b] = [x, c, 0]
  else if (hue < 180) [r, g, b] = [0, c, x]
  else if (hue < 240) [r, g, b] = [0, x, c]
  else if (hue < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  return `#${hex2(r + m)}${hex2(g + m)}${hex2(b + m)}`
}

/** The reverse, used only to place the wheel marker on an existing colour. */
function hexToHsl(hex) {
  const value = String(hex || '').replace('#', '')
  if (!/^[0-9a-f]{6}$/i.test(value)) return { h: 78, s: 0.72, l: 0.62 }
  const r = parseInt(value.slice(0, 2), 16) / 255
  const g = parseInt(value.slice(2, 4), 16) / 255
  const b = parseInt(value.slice(4, 6), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  const l = (max + min) / 2
  let h = 0
  if (d) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0
  return { h, s, l }
}

const STORE_KEY = 'entity.mark'

const markSettings = reactive({ mood: 'none', color: 'sun', shape: DEFAULT_SHAPE, custom: '' })

try {
  const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null')
  if (saved?.mood) markSettings.mood = saved.mood
  if (saved?.color) markSettings.color = saved.color
  if (saved?.shape) markSettings.shape = shapeById(saved.shape).id
  if (/^#[0-9a-f]{6}$/i.test(String(saved?.custom || ''))) markSettings.custom = saved.custom
} catch {
  /* a bad stored value just means the defaults */
}

function moodById(id) {
  if (!id || id === 'none') return MOODS[0]
  const mood = MOODS.find((m) => m.id === id)
  if (mood) return mood
  const emoji = EMOJI_BY_GLYPH.get(id)
  return { id, name: emoji?.name || 'Custom', glyph: id }
}
const moodGlyph = (id) => moodById(id).glyph
const colorById = (id, custom = '') => {
  if (id === 'custom' && /^#[0-9a-f]{6}$/i.test(String(custom || ''))) {
    return { id: 'custom', name: 'Custom', v: custom, h: hexToHsl(custom).h, hex: custom }
  }
  return COLORS.find((c) => c.id === id) || COLORS[0]
}

function applyColor() {
  const c = colorById(markSettings.color, markSettings.custom)
  const root = document.documentElement
  root.style.setProperty('--mk', c.v)
  root.style.setProperty('--mk-h', String(c.h))
}
applyColor()

/* ── per-entity marks ─────────────────────────────────────────────
   A mood belongs to the entity it was picked for, not to the hub. Marks are
   cached by `workspace::entity` so every instance of the same entity (table,
   run journal, chat header) shares one reactive record, while a different
   entity reads its own record — and its own localStorage key. */
const ENTITY_MARK_PREFIX = 'entity.mark:'
const entityMarks = new Map()

const entityKey = (workspace, entity) => `${workspace || '_'}::${entity}`
const entityStoreKey = (workspace, entity) =>
  `${ENTITY_MARK_PREFIX}${workspace || '_'}:${entity}`

/** The mark record for one entity, or the hub's own mark when there is none.
 *  `fallback` lets a seeded entity carry its first shape/colour/mood in its own
 *  frontmatter; once the picker writes a localStorage record, that wins. */
function markFor(workspace, entity, fallback = null) {
  if (!entity) return markSettings
  const key = entityKey(workspace, entity)
  let mark = entityMarks.get(key)
  if (!mark) {
    let saved = null
    try {
      saved = JSON.parse(localStorage.getItem(entityStoreKey(workspace, entity)) || 'null')
    } catch {
      /* a bad stored value just means the defaults */
    }
    mark = reactive({
      mood: saved?.mood || fallback?.mood || 'none',
      color: saved?.color || fallback?.color || 'sun',
      shape: shapeById(saved?.shape || fallback?.shape).id,
      custom: /^#[0-9a-f]{6}$/i.test(String(saved?.custom || '')) ? saved.custom : '',
      /* `picked` separates "the defaults, because nothing said otherwise yet"
         from "the person chose what is there now". A record built before the
         entity list loaded has no fallback to read, and without this it would
         keep `mood: none` for the life of the page — the badge is `:empty`-hidden,
         so the emoji simply never appeared. */
      picked: Boolean(saved),
    })
    entityMarks.set(key, mark)
  }
  /* a record that was only ever a default adopts the entity's own look once its
     file (or the roster) is readable; a value somebody picked is never rewritten */
  if (!mark.picked && fallback) {
    if (mark.mood === 'none' && fallback.mood) mark.mood = fallback.mood
    if (fallback.color && mark.color === 'sun') mark.color = fallback.color
    if (fallback.shape) {
      const shaped = shapeById(fallback.shape).id
      if (mark.shape === DEFAULT_SHAPE) mark.shape = shaped
    }
  }
  return mark
}

/** Forget a deleted entity's mark so a later file with the same name starts clean. */
function forgetMark(workspace, entity) {
  if (!entity) return
  entityMarks.delete(entityKey(workspace, entity))
  try {
    localStorage.removeItem(entityStoreKey(workspace, entity))
  } catch {
    /* private mode — nothing stored */
  }
}

/** Colour and badge are element-local, so two entities never share a colour. */
function applyMark(el, mark) {
  const c = colorById(mark.color, mark.custom)
  el.style.setProperty('--mk', c.v)
  el.style.setProperty('--mk-h', String(c.h))
  const badge = el.querySelector('.mood')
  if (badge) badge.textContent = moodGlyph(mark.mood)
}

/* Parsing one SVG string per mark was the expensive part of mounting a list
   of avatars. The markup depends only on the silhouette, so each shape is
   parsed once into a template and cloned from there. */
const shapeTemplates = new Map()

function shapeTemplate(shapeId) {
  let template = shapeTemplates.get(shapeId)
  if (!template) {
    template = document.createElement('template')
    template.innerHTML = svgFor(shapeId)
    shapeTemplates.set(shapeId, template)
  }
  return template
}

const reduced =
  typeof window !== 'undefined' &&
  window.matchMedia &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

const marks = []
/* `mini` marks are too small to read a blink or a gaze, and a history list can
   mount hundreds of them. They are painted once and left out of the frame loop;
   only the marks where motion is legible animate. */
const statics = []
let seq = 0
let seed = 20241111
let raf = 0
let frame = 0

const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 4294967296
}

/** Paint every live mark from its own record — one write per mark, no re-render. */
function syncMarkBadges() {
  for (const p of marks) applyMark(p.el, p.mark)
  for (const p of statics) applyMark(p.el, p.mark)
}

/**
 * Set the mark for one entity. Omitting `entity` edits the hub's brand mark.
 * Other entities are untouched: their mood and colour live in their own record.
 */
function setMark({
  mood,
  color,
  shape,
  custom,
  workspace = '',
  entity = '',
  persist = true,
} = {}) {
  const target = entity ? markFor(workspace, entity) : markSettings
  /* from here on the record is the person's, not a default waiting for a file */
  if (entity) target.picked = true
  if (mood !== undefined) target.mood = mood
  if (color) target.color = color
  if (shape !== undefined) target.shape = shapeById(shape).id
  if (custom !== undefined) target.custom = custom

  if (entity) {
    if (persist) {
      try {
        localStorage.setItem(
          entityStoreKey(workspace, entity),
          JSON.stringify({
            mood: target.mood,
            color: target.color,
            shape: target.shape,
            custom: target.custom,
          }),
        )
      } catch {
        /* private mode — the setting still holds for this session */
      }
    }
  } else {
    applyColor()
    if (persist) {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(markSettings))
      } catch {
        /* private mode — the setting still holds for this session */
      }
    }
  }
  syncMarkBadges()
}

function hopCurve(u) {
  const K = [
    [0.0, 0.0, 1.0, 1.0],
    [0.12, 0.0, 0.9, 1.08],
    [0.34, -0.34, 1.05, 0.97],
    [0.54, -0.36, 1.02, 0.99],
    [0.68, 0.0, 0.9, 1.07],
    [0.82, -0.05, 1.04, 0.96],
    [1.0, 0.0, 1.0, 1.0],
  ]
  for (let j = 1; j < K.length; j++) {
    if (u <= K[j][0]) {
      const a = K[j - 1]
      const b = K[j]
      let f = (u - a[0]) / (b[0] - a[0])
      f = f * f * (3 - 2 * f)
      return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f]
    }
  }
  return [0, 1, 1]
}

/* ── reactions ────────────────────────────────────────────────────
   The reference's seventeen reaction states, reduced to the channels this
   pixel character already has: lift, squash, roll, gaze, head tilt and lids.
   No silhouette morphing — the shape stays the same before, during and after. */
const TAU = Math.PI * 2
const clamp01 = (u) => Math.min(1, Math.max(0, u))
const pulseAt = (u) => Math.sin(Math.PI * clamp01(u))
const bounceAt = (u, n = 1) => Math.abs(Math.sin(Math.PI * clamp01(u) * n))
const easeAt = (u) => {
  const x = clamp01(u)
  return x * x * (3 - 2 * x)
}

const REACTIONS = [
  {
    id: 'happy',
    label: 'Happy',
    duration: 1.15,
    frame: (u) => {
      const b = bounceAt(u, 2) * (1 - u * 0.18)
      return {
        lift: -8 * b,
        sx: 1 - 0.035 * b,
        sy: 1 + 0.055 * b,
        tilt: 2.4 * Math.sin(TAU * 2 * u),
        lida: 0.55,
        lidb: 0.55,
        ey: -0.7,
      }
    },
  },
  {
    id: 'excited',
    label: 'Excited',
    duration: 1.35,
    frame: (u) => {
      const b = bounceAt(u, 3) * (1 - u * 0.12)
      return {
        lift: -15 * b,
        sx: 1 - 0.06 * b,
        sy: 1 + 0.09 * b,
        roll: 3 * Math.sin(TAU * 4 * u),
        tilt: 4 * Math.sin(TAU * 3 * u),
        ex: 1.5 * Math.sin(TAU * 2 * u),
        ey: -1,
      }
    },
  },
  {
    id: 'laughing',
    label: 'Laughing',
    duration: 1.3,
    frame: (u) => {
      const b = bounceAt(u, 4) * (1 - u * 0.1)
      return {
        lift: -5 * b,
        sx: 1 + 0.018 * b,
        sy: 1 - 0.018 * b,
        mx: 2.2 * Math.sin(TAU * 6 * u),
        tilt: 6 * Math.sin(TAU * 5 * u),
        lida: 0.86,
        lidb: 0.86,
        ey: -0.4,
      }
    },
  },
  {
    id: 'proud',
    label: 'Proud',
    duration: 1.45,
    frame: (u) => {
      const p = pulseAt(u)
      return {
        lift: -1.5 * p,
        sx: 1 + 0.045 * p,
        sy: 1 + 0.06 * p,
        tilt: -3 * p,
        ey: -1.4,
        lida: 0.12,
        lidb: 0.12,
      }
    },
  },
  {
    id: 'curious',
    label: 'Curious',
    duration: 1.3,
    frame: (u) => {
      const p = pulseAt(u)
      return {
        tilt: 10 * p,
        roll: 2 * p,
        ex: 3.5 * p,
        ey: -1.8 * p,
        lida: 0.12,
        lidb: 0.46,
        sy: 1 + 0.02 * p,
      }
    },
  },
  {
    id: 'playful',
    label: 'Playful',
    duration: 1.35,
    frame: (u) => ({
      lift: -6 * bounceAt(u, 3),
      mx: 3 * Math.sin(TAU * 3 * u),
      roll: 8 * Math.sin(TAU * 2 * u),
      tilt: 4 * Math.sin(TAU * 3 * u),
      lida: 0.35,
      lidb: 0.15,
    }),
  },
  {
    id: 'shy',
    label: 'Shy',
    duration: 1.4,
    frame: (u) => {
      const p = pulseAt(u)
      return {
        sx: 0.94 + 0.02 * p,
        sy: 0.9 + 0.03 * p,
        tilt: -8 * p,
        mx: -2 * p,
        ex: -2.6 * p,
        ey: 1.8 * p,
        lida: 0.45,
        lidb: 0.45,
      }
    },
  },
  {
    id: 'surprised',
    label: 'Surprised',
    duration: 1.05,
    frame: (u) => {
      const p = pulseAt(u)
      const jump = Math.sin(Math.PI * clamp01(u * 1.6))
      return {
        lift: -19 * jump,
        sx: 1 - 0.07 * p,
        sy: 1 + 0.1 * p,
        tilt: -2 * p,
        ey: -1.2,
        ex: 0,
        lida: 0,
        lidb: 0,
      }
    },
  },
  {
    id: 'suspicious',
    label: 'Suspicious',
    duration: 1.5,
    frame: (u) => {
      const p = pulseAt(u)
      return {
        tilt: 7 * p,
        ex: 3 * p,
        ey: 0.4,
        lida: 0.7,
        lidb: 0.18,
        sx: 1 + 0.01 * p,
      }
    },
  },
  {
    id: 'angry',
    label: 'Angry',
    duration: 1.15,
    frame: (u) => {
      const shake = Math.sin(TAU * 10 * u) * (1 - u * 0.2)
      return {
        mx: 3.2 * shake,
        lift: -2 * bounceAt(u, 5),
        sx: 1.035,
        sy: 1.015,
        tilt: -2,
        ey: 1,
        lida: 0.66,
        lidb: 0.66,
      }
    },
  },
  {
    id: 'confused',
    label: 'Confused',
    duration: 1.55,
    frame: (u) => {
      const sway = Math.sin(TAU * 1.5 * u)
      return {
        tilt: 8 * sway,
        ex: 2.2 * sway,
        ey: -1,
        lida: 0.7,
        lidb: 0.18,
      }
    },
  },
  {
    id: 'sad',
    label: 'Sad',
    duration: 1.6,
    frame: (u) => {
      const p = pulseAt(u)
      return {
        lift: 3 * p,
        sx: 0.96,
        sy: 0.93,
        tilt: -4 * p,
        ey: 2.1 * p,
        lida: 0.55,
        lidb: 0.55,
      }
    },
  },
  {
    id: 'drowsy',
    label: 'Drowsy',
    duration: 1.9,
    frame: (u) => ({
      lift: 2 * pulseAt(u),
      sy: 0.96,
      tilt: 3 * Math.sin(Math.PI * u),
      ey: 1.6,
      lida: 0.8,
      lidb: 0.8,
    }),
  },
  {
    id: 'bored',
    label: 'Bored',
    duration: 1.7,
    frame: (u) => {
      const p = pulseAt(u)
      return {
        ex: 3.2 * p,
        ey: 1.1 * p,
        tilt: 2.4 * p,
        sy: 0.975,
        lida: 0.62,
        lidb: 0.62,
      }
    },
  },
  {
    id: 'scared',
    label: 'Scared',
    duration: 1.25,
    frame: (u) => {
      const shake = Math.sin(TAU * 12 * u) * (1 - u * 0.15)
      return {
        mx: 2.8 * shake,
        lift: -6 * bounceAt(u, 4),
        roll: 2 * shake,
        sx: 0.94,
        sy: 0.9,
        ey: -1,
        lida: 0,
        lidb: 0,
      }
    },
  },
  {
    id: 'celebrate',
    label: 'Celebrate',
    duration: 1.8,
    frame: (u) => {
      const b = Math.sin(Math.PI * clamp01(u))
      return {
        lift: -22 * b,
        roll: 360 * easeAt(u),
        sx: 1 - 0.05 * b,
        sy: 1 + 0.08 * b,
        lida: 0.35,
        lidb: 0.35,
      }
    },
  },
  {
    id: 'approving',
    label: 'Approving',
    duration: 1.2,
    frame: (u) => {
      const nod = Math.sin(Math.PI * clamp01(u * 1.4))
      return {
        lift: 3.5 * nod,
        tilt: -2 * nod,
        ey: -0.6 * nod,
        lida: 0,
        lidb: 1,
      }
    },
  },
]

const REACTION_BY_ID = new Map(REACTIONS.map((entry) => [entry.id, entry]))

function reactionDefaults() {
  return { lift: 0, sx: 1, sy: 1, mx: 0, roll: 0, tilt: 0, ex: 0, ey: 0, lida: 0, lidb: 0 }
}

function reactionFrameFor(p) {
  if (!p.reaction) return null
  const raw = p.reaction.frame(Math.min(1, p.reactionT / p.reaction.duration))
  const amp = p.mini ? 0.5 : 1
  return {
    ...reactionDefaults(),
    ...raw,
    lift: (raw.lift || 0) * amp,
    mx: (raw.mx || 0) * amp,
    roll: (raw.roll || 0) * amp,
    tilt: (raw.tilt || 0) * amp,
    sx: 1 + ((raw.sx ?? 1) - 1) * amp,
    sy: 1 + ((raw.sy ?? 1) - 1) * amp,
    lida: Math.min(1, Math.max(0, raw.lida ?? 0)),
    lidb: Math.min(1, Math.max(0, raw.lidb ?? 0)),
  }
}

function startReaction(p, id = 'random') {
  let entry = id === 'random' ? null : REACTION_BY_ID.get(id)
  if (!entry) {
    const pool = REACTIONS.filter((item) => item.id !== p.lastReaction)
    entry = pool[Math.floor(rnd() * pool.length)]
  }
  if (!entry) return false
  p.reaction = entry
  p.reactionT = 0
  p.lastReaction = entry.id
  return true
}

/** Trigger one of the seventeen reactions on every mark for an entity. */
function playReaction(workspace, entity, id = 'random') {
  if (!entity) return false
  let played = false
  for (const p of marks) {
    if (p.entity !== entity) continue
    if (workspace && p.workspace !== workspace) continue
    if (startReaction(p, id)) played = true
  }
  return played
}

function tick(now) {
  /* A hidden window has no frames to show; keep the loop alive but write
     nothing until it is visible again. */
  if (document.hidden) {
    raf = requestAnimationFrame(tick)
    return
  }

  /* Mini marks are 20–28px tall. Half the frame rate is invisible at that size
     and halves the style writes on a list of them. Reactions still run at full
     speed, because those are the ones a person is meant to notice. */
  frame += 1
  const half = frame % 2 === 0

  for (let q = marks.length - 1; q >= 0; q--) {
    if (marks[q].el.isConnected === false) {
      marks.splice(q, 1)
      continue
    }
    const p = marks[q]
    if (p.mini && !p.reaction && !half) continue
    const el = p.el
    const dtms = p.prev ? Math.min(48, now - p.prev) : 16.7
    p.prev = now
    const t = now + p.phase
    const dt = dtms / 16.667
    const k = 0.11 * dt
    const dmp = Math.pow(0.85, dt)
    const pn = BASE
    const base = pn.lid

    /* Reactions are random punctuation for the large entity marks; forced
       reactions (chat events, the picker) may also play on a mini mark. */
    let rx = null
    if (p.reactions) {
      if (!p.reaction && !p.mini && t > p.nextReaction) startReaction(p)
      if (p.reaction) {
        p.reactionT += dtms / 1000
        if (p.reactionT >= p.reaction.duration) {
          p.reaction = null
          p.nextReaction = t + 3000 + rnd() * 4200
          el.dataset.reaction = ''
        } else {
          rx = reactionFrameFor(p)
          el.dataset.reaction = p.reaction.id
        }
      }
    }

    /* where to look next — the xs tier holds the gaze dead centre */
    if (t > p.lookAt) {
      p.lookAt = t + pn.gazeEvery[0] + rnd() * pn.gazeEvery[1]
      if (p.mini) {
        p.tx = 0
        p.ty = 0
        p.tt = 0
      } else {
        p.tx = (rnd() * 2 - 1) * pn.gaze
        p.ty = (rnd() * 2 - 1) * (pn.gaze * 0.47)
        p.tt = p.tx * 0.55
      }
    }
    p.ex.v = (p.ex.v + (p.tx - p.ex.x) * k) * dmp
    p.ex.x += p.ex.v
    p.ey.v = (p.ey.v + (p.ty - p.ey.x) * k) * dmp
    p.ey.x += p.ey.v
    p.tilt.v = (p.tilt.v + (p.tt - p.tilt.x) * k) * dmp
    p.tilt.x += p.tilt.v

    /* A reaction owns the eyelids; otherwise idle blinks continue. */
    if (rx) {
      p.lida = rx.lida
      p.lidb = rx.lidb
    } else {
      /* blink: 0.26s, closes in two hard steps, sometimes one eye only */
      if (p.blinkNow < 0 && t > p.blinkAt) {
        p.blinkNow = 0
        p.wink = rnd() < pn.wink
        p.blinkAt = t + pn.blinkEvery[0] + rnd() * pn.blinkEvery[1]
      }
      if (p.blinkNow >= 0) {
        p.blinkNow += dtms / 1000
        const bu = p.blinkNow / 0.26
        if (bu >= 1) {
          p.blinkNow = -1
          p.lida = base
          p.lidb = base
        } else {
          let bv = bu < 0.44 ? bu / 0.44 : bu < 0.56 ? 1 : 1 - (bu - 0.56) / 0.44
          bv = Math.min(1, Math.round(bv * 2) / 2)
          /* a resting lid sits under the blink, so the eye never opens wider
             than the preset allows */
          p.lidb = Math.max(base, bv)
          p.lida = p.wink ? base : Math.max(base, bv)
        }
      } else {
        p.lida = base
        p.lidb = base
      }
    }

    /* hop — only where the mark is the whole statement */
    if (p.hop) {
      if (p.hopNow < 0 && t > p.hopAt) {
        p.hopNow = 0
        p.hopAt = t + 3800 + rnd() * 3000
      }
      if (p.hopNow >= 0) {
        p.hopNow += dtms / 1000
        const hu = p.hopNow
        if (hu >= 1) {
          p.hopNow = -1
          p.lift = 0
          p.syf = 1
          p.sxf = 1
        } else {
          const hc = hopCurve(hu)
          p.lift = hc[0]
          p.syf = hc[1]
          p.sxf = hc[2]
        }
      }
    }

    const br = Math.sin(t / pn.breathe)
    const ex = rx ? rx.ex : p.ex.x
    const ey = rx ? rx.ey : p.ey.x
    const tilt = rx ? rx.tilt : p.tilt.x
    const sy = rx ? 1 : 1 + 0.022 * br
    const sx = rx ? 1 : 1 - 0.015 * br

    el.style.setProperty('--ex', ex.toFixed(2) + 'px')
    el.style.setProperty('--ey', ey.toFixed(2) + 'px')
    el.style.setProperty('--tilt', tilt.toFixed(2) + 'deg')
    el.style.setProperty('--lida', rx ? rx.lida : p.lida)
    el.style.setProperty('--lidb', rx ? rx.lidb : p.lidb)
    el.style.setProperty('--sy', sy.toFixed(4))
    el.style.setProperty('--sx', sx.toFixed(4))
    if (p.hop) {
      el.style.setProperty('--lift', (p.lift * 100).toFixed(2) + '%')
      el.style.setProperty('--syf', p.syf.toFixed(3))
      el.style.setProperty('--sxf', p.sxf.toFixed(3))
    }
    if (p.reactions) {
      const rv = rx || reactionDefaults()
      el.style.setProperty('--lift', rv.lift.toFixed(2) + '%')
      el.style.setProperty('--mx', rv.mx.toFixed(2) + 'px')
      el.style.setProperty('--roll', rv.roll.toFixed(2) + 'deg')
      el.style.setProperty('--sxf', rv.sx.toFixed(3))
      el.style.setProperty('--syf', rv.sy.toFixed(3))
    }
  }

  /* nothing on screen: stop the loop and let the next mount restart it */
  if (!marks.length) {
    raf = 0
    return
  }
  raf = requestAnimationFrame(tick)
}

function start() {
  if (raf || reduced) return
  raf = requestAnimationFrame(tick)
}

/**
 * Mount a mark into an element. Safe to call twice on the same element.
 * `badge` is off for the brand mark: the logo is a character, not an emoji.
 */
function hydrateMark(
  el,
  {
    mini = false,
    hop = false,
    animate = false,
    mark = markSettings,
    shape = '',
    badge = true,
    reactions = false,
    entity = '',
    workspace = '',
  } = {},
) {
  if (!el || el.dataset.ready === '1') return
  el.dataset.ready = '1'
  el.replaceChildren(shapeTemplate(shape || mark.shape || DEFAULT_SHAPE).content.cloneNode(true))
  if (badge) {
    const pin = document.createElement('span')
    pin.className = 'mood'
    pin.setAttribute('aria-hidden', 'true')
    el.appendChild(pin)
  }
  applyMark(el, mark)

  if (mini && !hop && !animate) {
    statics.push({ el, mark })
    return
  }

  const idx = seq++
  marks.push({
    el,
    mini,
    hop,
    mark,
    reactions,
    entity,
    workspace,
    reaction: null,
    reactionT: 0,
    lastReaction: '',
    nextReaction: 2200 + rnd() * 2800,
    phase: idx * 431,
    prev: 0,
    ex: { x: 0, v: 0 },
    tx: 0,
    ey: { x: 0, v: 0 },
    ty: 0,
    tilt: { x: 0, v: 0 },
    tt: 0,
    lookAt: 700 + rnd() * 1900,
    blinkAt: 700 + rnd() * 2600,
    blinkNow: -1,
    wink: false,
    lida: 0,
    lidb: 0,
    hopAt: 2200 + rnd() * 3200,
    hopNow: -1,
    lift: 0,
    syf: 1,
    sxf: 1,
  })
  start()
}

function releaseMark(el) {
  const i = marks.findIndex((p) => p.el === el)
  if (i > -1) marks.splice(i, 1)
  const j = statics.findIndex((p) => p.el === el)
  if (j > -1) statics.splice(j, 1)
}


  window.EntityMark = {
    hydrateMark, releaseMark, markFor, setMark, shapeById, SHAPES, MOODS, COLORS,
    syncMarkBadges, heroColorFor, playReaction,
  }
})()
