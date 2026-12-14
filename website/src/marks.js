/* The app's six colours and six moods, the same values `src/composables/entityMark.js`
   holds; that module reaches for `document` at import time, so the site keeps
   its own copy of this vocabulary rather than dragging the app's runtime in.
   Ids are the app's; `hex` is what the drawing is painted with. */
export const COLORS = [
  { id: 'sun', name: 'Sun', hex: '#f8b956' },
  { id: 'ember', name: 'Ember', hex: '#ec8b55' },
  { id: 'lime', name: 'Lime', hex: '#cfe36f' },
  { id: 'mint', name: 'Mint', hex: '#8adfc6' },
  { id: 'sky', name: 'Sky', hex: '#8db6ed' },
  { id: 'orchid', name: 'Orchid', hex: '#d59aeb' },
]

export const MOODS = [
  { id: '', name: 'Default' },
  { id: '😄', name: 'Happy' },
  { id: '😎', name: 'Cool' },
  { id: '🧠', name: 'Focused' },
  { id: '😴', name: 'Sleepy' },
  { id: '🤩', name: 'Excited' },
]

export const colorById = (id) => COLORS.find((c) => c.id === id) || COLORS[0]
export const moodById = (id) => MOODS.find((m) => m.id === id) || MOODS[0]
