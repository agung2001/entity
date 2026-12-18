/**
 * The calendar's six data hues — one per automation, derived from its id so a
 * record keeps its colour in the list, the rail and the grid without storing a
 * seventh field on disk. The values live in `tokens.css` (`--hue-1` … `--hue-6`).
 */
export const HUE_COUNT = 6

export function hueOf(record) {
  const key = String(record?.id || record?.name || '')
  let hash = 0
  for (let i = 0; i < key.length; i += 1) hash = (Math.imul(hash, 31) + key.charCodeAt(i)) >>> 0
  return (hash % HUE_COUNT) + 1
}

export function hueStyle(record) {
  return { '--ah': `var(--hue-${hueOf(record)})` }
}
