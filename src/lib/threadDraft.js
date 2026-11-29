/**
 * A carried first message for a thread that is about to be created.
 *
 * The New-thread dialog asks for four choices and a message, then the chat page
 * is the only surface that owns a turn: it has the composer, the live fold and
 * the Stop control. Rather than duplicating that in a dialog (and losing the
 * events between two routes), the dialog hands the message over and ChatView
 * sends it once the thread is open. The map is per-window and one-shot: a
 * message that was taken cannot be sent twice by a remount.
 */
const carried = new Map()

export function carryFirstMessage(threadId, text) {
  const id = String(threadId || '')
  const message = String(text || '').trim()
  if (!id || !message) return
  carried.set(id, message)
}

export function takeFirstMessage(threadId) {
  const id = String(threadId || '')
  const message = carried.get(id) || ''
  if (message) carried.delete(id)
  return message
}
