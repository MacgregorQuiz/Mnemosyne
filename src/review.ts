import { db, dayKey, getSetting, setSetting, type Note } from './db'
import type { Daily } from './smart'
import type { Feedback } from './spacing'

export type Deck = { day: string; items: Daily[]; done: number }
/** Older entries can be due at an hour, not a day. Treat them alike, but never twice on the day they were reviewed. */
export const isDue = (n: Pick<Note, 'due' | 'seenAt'>, at: number) => !n.due || n.due <= at ||
  dayKey(n.due) === dayKey(at) && (!n.seenAt || dayKey(n.seenAt) !== dayKey(at))
export const reviewable = (n: Note, at: number) => n.kind !== 'page' && !!n.text.trim() && !n.deleted && !n.archived &&
  !n.inbox && (!n.speech || n.speech === 'done') && isDue(n, at)

export async function advance(deck: Deck, answer: Feedback | number | 'archive' | 'skip') {
  const { schedule } = await import('./spacing')
  return db.transaction('rw', db.notes, db.settings, async () => {
    const current = await getSetting<Deck | null>('daily', null)
    const at = Date.now(), item = deck.items[deck.done]
    if (!current || current.day !== dayKey(at) || JSON.stringify(current) !== JSON.stringify(deck)) return
    let earliest = Infinity
    for (const id of item.ids) {
      const n = await db.notes.get(id)
      if (!n || !reviewable(n, at) || answer === 'skip') continue
      if (answer === 'archive') {
        await db.notes.update(id, { archived: 1, updatedAt: at })
        continue
      }
      const patch = schedule(n, answer, at)
      earliest = Math.min(earliest, patch.due)
      await db.notes.update(id, patch)
    }
    const next = { ...deck, done: deck.done + 1 }
    await setSetting('daily', next)
    const seen = await getSetting<string[]>('reviewed', [])
    if (!seen.includes(deck.day)) await setSetting('reviewed', [...seen, deck.day])
    return { next, earliest }
  })
}
