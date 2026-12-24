import { DAY, dayKey, sessionMs, type Note, type Session } from './db'
import { midnight } from './period'
export interface Goal { minutes: number; days: number }
export const GOAL: Goal = { minutes: 10, days: 5 }
export interface ReadDay { at: number; ms: number; notes: number }
const plus = (t: number, d: number) => { const x = new Date(t); return new Date(x.getFullYear(), x.getMonth(), x.getDate() + d).getTime() }
const apart = (a: number, b: number) => Math.round((midnight(b) - midnight(a)) / DAY)
/** Kindle dates a highlight to the second. One without a date carries the moment it was brought in, which says nothing about when it was read. */
export const dated = (n: Pick<Note, 'origin' | 'createdAt'>) => n.origin !== 'kindle' || n.createdAt % 1000 === 0
/** A day counts when some reading was timed, or when a quote was saved from a book. Old Kindle highlights therefore show reading from before the timer. */
export function readDays(sessions: Session[], notes: Note[], now = Date.now()) {
  const m = new Map<string, ReadDay>(), at = (t: number) => { const k = dayKey(t); let d = m.get(k); if (!d) m.set(k, d = { at: midnight(t), ms: 0, notes: 0 }); return d }
  for (const s of sessions) if (!s.deleted && sessionMs(s, now) >= 3e4) at(s.startedAt).ms += sessionMs(s, now)
  for (const n of notes) if (n.kind === 'quote' && n.bookId && !n.deleted && dated(n) && n.createdAt <= now) at(n.createdAt).notes++
  return m
}
export function progress(days: Map<string, ReadDay>, goal: Goal, now = Date.now()) {
  const need = goal.minutes * 6e4, start = plus(now, -new Date(now).getDay()), met = (t: number) => (days.get(dayKey(t))?.ms ?? 0) >= need, count = (w: number) => Array.from({ length: 7 }, (_, i) => met(plus(w, i))).filter(Boolean).length
  const week = Array.from({ length: 7 }, (_, i) => { const t = plus(start, i); return { at: t, ms: days.get(dayKey(t))?.ms ?? 0, met: met(t), today: dayKey(t) === dayKey(now), later: t > now } }), done = week.filter(d => d.met).length
  // A week still under way cannot break the run.
  let run = done >= goal.days ? 1 : 0; for (let w = plus(start, -7), i = 0; i < 520 && count(w) >= goal.days; w = plus(w, -7), i++) run++
  const last = Math.max(0, ...[...days.values()].map(d => d.at)); return { week, done, run, today: days.get(dayKey(now))?.ms ?? 0, away: last ? apart(last, now) : -1 }
}
export interface Spell { on: boolean; from: number; to: number; days: number; ms: number }
/** Reading comes in stretches. More than a week without any ends one. Newest first, with the quiet times between them. */
export function spells(days: Map<string, ReadDay>, now = Date.now()): Spell[] {
  const out: Spell[] = [], list = [...days.values()].sort((a, b) => a.at - b.at), quiet = (a: number, b: number) => out.push({ on: false, from: plus(a, 1), to: plus(b, -1), days: apart(a, b) - 1, ms: 0 })
  for (const d of list) { const s = out.at(-1); if (s && apart(s.to, d.at) <= 8) { s.to = d.at; s.days++; s.ms += d.ms } else { if (s) quiet(s.to, d.at); out.push({ on: true, from: d.at, to: d.at, days: 1, ms: d.ms }) } }
  const s = out.at(-1); if (s && apart(s.to, now) > 8) quiet(s.to, plus(now, 1)); return out.reverse()
}
/** Minutes a week over the last four weeks, against the four before. */
export function pace(days: Map<string, ReadDay>, now = Date.now()) {
  const sum = (a: number, b: number) => [...days.values()].filter(d => { const n = apart(d.at, now); return n >= a && n < b }).reduce((x, d) => x + d.ms, 0) / 4; return { now: sum(0, 28), before: sum(28, 56) }
}
const place = (n: Note) => { const m = n.loc?.match(/(page|location)?\s*(\d+)/i); return m ? [/loc/i.test(m[1] ?? '') ? 1 : 0, +m[2]] : null }
/** One document's worth of notes. A thought stays under the quote it answers. */
export function inOrder(notes: Note[], by: 'place' | 'date') {
  const ids = new Set(notes.map(n => n.id)), roots = notes.filter(n => !n.parentId || !ids.has(n.parentId)), kids = (id: string): Note[] => notes.filter(n => n.parentId === id).sort((a, b) => a.createdAt - b.createdAt).flatMap(n => [n, ...kids(n.id)])
  const when = (a: Note, b: Note) => a.createdAt - b.createdAt
  return roots.sort((a, b) => { if (by === 'date') return when(a, b); const x = place(a), y = place(b); return x && y ? x[0] - y[0] || x[1] - y[1] || when(a, b) : x ? -1 : y ? 1 : when(a, b) }).flatMap(n => [n, ...kids(n.id)])
}
