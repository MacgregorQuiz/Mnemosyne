import type { Book, Note } from './db'

export type Passage = {
  id: string
  kind: 'quote' | 'page' | 'thought'
  excerpt: string
  shortened: boolean
  context: string
  date: string
  anniversary: boolean
  linkedTo?: string
}
export type Schedule = { time: string; zone: string; sources: string[] }
export type Preferences = Partial<Schedule> & {
  status: 'off' | 'active' | 'paused'
  outcome?: { day: string; result: string; code?: number }
  autoPaused?: boolean
  revision: string
  recent: string[]
}


export function calendar(zone: string): (at: number) => string
export function displayDate(day: string): string
export function passages(notes: Note[], books: Book[], at: number, zone: string, sources: string[], recent?: string[]): Passage[]
export function reflection(items: Passage[], day: string): { prompt: string; pair?: number[]; label?: string }
export function caption(p: Passage): string
export function original(p: Passage): string
export function choiceStamp(n: Partial<Note>): string
export function mergeNote(a: Note, b: Note): Note
export function inheritChoice(n: Note): Partial<Note>
