import type { Audit, Note } from './types'

export type NoteFilters = { text: string; author: string; tag: string }
export const clearNoteFilters: NoteFilters = { text: '', author: '', tag: '' }
export const noteAuthor = (note: Note) => note.author || 'Unknown author'
export const noteTag = (tag: string) => (tag === 'eWheel' ? 'E-Wheel' : tag || 'Untagged')

export function filterNotes(notes: Note[], { text, author, tag }: NoteFilters) {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return notes.filter((n) => {
    if (tag && tag !== noteTag(n.tag)) return false
    if (author && author !== noteAuthor(n)) return false
    if (!words.length) return true
    const body = n.text.toLowerCase()
    return words.every((w) => body.includes(w))
  })
}

export function noteRevisions(note: Note, events: Audit[]) {
  return events
    .filter(
      (e) =>
        e.source === 'server' && e.entity === 'note' && e.entityId === note.id && e.bondId === note.bondId,
    )
    .map(({ id, action, actor, at, changes }) => {
      const { text, pinned, tag } = changes
      return {
        id,
        action,
        actor,
        at,
        text: text as [string | null, string] | undefined,
        tag: tag as [string | null, string] | undefined,
        pinned: pinned as [boolean | null, boolean] | undefined,
      }
    })
    .filter((e) => e.text || e.tag || e.pinned)
    .sort((a, b) => b.id - a.id)
}
