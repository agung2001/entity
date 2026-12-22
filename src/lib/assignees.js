/**
 * Workspace automation assignment identities.
 *
 * The store keeps assignees as `{ name, email }` entries and deduplicates them by
 * lowercased email, falling back to the name when an old row has no email. Every
 * surface (the list row, the record hero, the Workspace filter) reads those same
 * rules here so a member is one person everywhere.
 */
export function assigneeKey(entry) {
  const email = String(entry?.email || '').trim().toLowerCase()
  if (email) return email
  return String(entry?.name || '').trim().toLowerCase()
}

export function assigneeLabel(entry) {
  return String(entry?.name || '').trim() || String(entry?.email || '').trim()
}

export function assigneeKeys(row) {
  const seen = new Set()
  for (const entry of row?.assignees || []) {
    const key = assigneeKey(entry)
    if (key) seen.add(key)
  }
  return [...seen]
}

/** Assignee display names, deduplicated, falling back to an email with no name. */
export function assigneeNames(row) {
  const seen = new Set()
  const out = []
  for (const entry of row?.assignees || []) {
    const key = assigneeKey(entry)
    if (!key || seen.has(key)) continue
    seen.add(key)
    const label = assigneeLabel(entry)
    if (label) out.push(label)
  }
  return out
}

/** Whether `actor` is one of the row's assignees, by the same email/name rule. */
export function isAssignedTo(row, actor) {
  const ownEmail = String(actor?.email || '').trim().toLowerCase()
  const ownName = String(actor?.name || '').trim().toLowerCase()
  if (!ownEmail && !ownName) return false
  return (row?.assignees || []).some((entry) => {
    const entryEmail = String(entry?.email || '').trim().toLowerCase()
    const entryName = String(entry?.name || '').trim().toLowerCase()
    return (
      (ownEmail && entryEmail && ownEmail === entryEmail) ||
      ((!ownEmail || !entryEmail) && ownName && entryName && ownName === entryName)
    )
  })
}
