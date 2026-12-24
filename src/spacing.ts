import { createEmptyCard, fsrs, Rating, type Card, type CardInput } from 'ts-fsrs'
import type { Note } from './db'

export type Feedback = 'Remembered' | 'Forgotten'
export interface Memory {
  card?: CardInput
  feedback?: Feedback
}
const engine = fsrs({ enable_short_term: false, enable_fuzz: false })
/** Cards are due by local calendar day, from its first moment, because the daily deck is chosen once a day. */
export const dueDay = (at: number, days: number) => { const d = new Date(at); return +new Date(d.getFullYear(), d.getMonth(), d.getDate() + days) }
// The engine counts UTC dates. Hand it local dates, so an evening review and the next morning are one day apart.
const local = (at: number) => { const d = new Date(at); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12) }
export function schedule(n: Note, answer: Feedback | number, at: number) {
  const memory = { ...n.memory }
  let due: number
  if (typeof answer === 'number') {
    due = dueDay(at, answer)
    delete memory.feedback
  } else {
    const previous = memory.card ? { ...memory.card, last_review: memory.card.last_review && local(+new Date(memory.card.last_review)) } : createEmptyCard<Card>(local(at))
    const { card } = engine.next(previous, local(at), answer === 'Forgotten' ? Rating.Again : Rating.Good)
    due = dueDay(at, Math.max(1, card.scheduled_days))
    memory.card = { ...card, due, last_review: at }
    memory.feedback = answer
  }
  return { memory, seenAt: at, due }
}
