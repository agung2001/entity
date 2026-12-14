/* The site's own sounds: a handful of chiptune blips, synthesised in the
   browser — no audio file, no CDN, no dependency. The context is built lazily
   inside the first gesture (autoplay rules), and the speaker button in the bar
   remembers whether you want sound at all. */
const KEY = 'entity-site-sfx'

let ctx = null
let on = stored()

function stored() {
  try {
    return localStorage.getItem(KEY) !== 'off'
  } catch (e) {
    return true // private mode: sound on, nothing remembered
  }
}

function context() {
  const Audio = window.AudioContext || window.webkitAudioContext
  if (!on || !Audio) return null
  if (!ctx) ctx = new Audio()
  if (ctx.state === 'suspended') ctx.resume()
  return ctx
}

/* One note: a square or triangle with a fast attack and a short decay, so it
   reads as a pixel blip rather than a beep. */
function tone(freq, dur, delay = 0, type = 'square', gain = 0.035, to = 0) {
  const ac = context()
  if (!ac) return
  try {
    play(ac, freq, dur, delay, type, gain, to)
  } catch (e) {
    /* a browser refusing audio must never cost the page a spark or a hop */
  }
}

function play(ac, freq, dur, delay, type, gain, to) {
  const at = ac.currentTime + delay
  const osc = ac.createOscillator()
  const amp = ac.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, at)
  if (to) osc.frequency.exponentialRampToValueAtTime(to, at + dur)
  amp.gain.setValueAtTime(0.0001, at)
  amp.gain.exponentialRampToValueAtTime(gain, at + 0.01)
  amp.gain.exponentialRampToValueAtTime(0.0001, at + dur)
  osc.connect(amp)
  amp.connect(ac.destination)
  osc.start(at)
  osc.stop(at + dur + 0.03)
}

export const sfx = {
  get on() {
    return on
  },
  set(value) {
    on = value
    try {
      localStorage.setItem(KEY, value ? 'on' : 'off')
    } catch (e) {
      /* private mode */
    }
  },
  /* a character was clicked: it hops, and the note hops with it */
  pop() {
    tone(520, 0.07, 0, 'triangle', 0.05, 980)
    tone(1040, 0.05, 0.06, 'square', 0.022)
  },
  /* a control was pressed */
  tick() {
    tone(880, 0.035, 0, 'square', 0.028)
  },
  /* the dice: four notes up */
  roll() {
    ;[523, 659, 784, 1046].forEach((f, i) => tone(f, 0.08, i * 0.055, 'triangle', 0.04))
  },
}
