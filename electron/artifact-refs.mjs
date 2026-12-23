/**
 * `artifact://` references as harnesses write them — including the markdown
 * wrappers a model puts around a path (`**...**`, backticks, quotes, links) and
 * trailing sentence punctuation. One normalizer for the runner, remote pull,
 * renderer derivation and mention hand-off, so a path cannot mean one file in
 * the journal and another on the shelf.
 */

const REF = /artifact:\/\/([^\s)\]"'<>\x60*]+)/g

/** Normalize one captured reference to a shelf id, or `''` when it names none. */
export function normaliseArtifactRef(value) {
  let id = String(value || '').trim()
  if (!id) return ''
  id = id.replace(/^[`'"<(\[*_~]+/, '')
  id = id.replace(/[`'"<>)\]*_~.,;:!?]+$/, '')
  try {
    id = decodeURIComponent(id)
  } catch {
    /* an unescaped reference is still a path */
  }
  id = id.replace(/^artifact:\/\//i, '')
  id = id.split(/[?#]/)[0]
  id = id.replace(/\\/g, '/').replace(/^\/+/, '')
  const marker = '/artifacts/'
  const at = id.indexOf(marker)
  if (at >= 0) id = id.slice(at + marker.length)
  else if (id.startsWith('artifacts/')) id = id.slice('artifacts/'.length)
  if (!id || id.endsWith('/')) return ''
  const parts = id.split('/').filter(Boolean)
  if (!parts.length || parts.some((part) => part === '.' || part === '..')) return ''
  return parts.join('/')
}

/** Every distinct shelf id a piece of prose points at, in first-seen order. */
export function artifactRefsIn(value) {
  const refs = new Set()
  for (const match of String(value || '').matchAll(REF)) {
    const id = normaliseArtifactRef(match[1])
    if (id) refs.add(id)
  }
  return [...refs]
}
