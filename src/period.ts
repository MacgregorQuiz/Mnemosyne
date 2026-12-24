import { DAY, dayKey, sessionMs, type Session } from './db'
export type Span = 'week' | 'month' | 'year' | 'all' | 'custom'
export const midnight = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }
const shift = (t: number, y: number, m: number, d: number) => { const x = new Date(t); return new Date(x.getFullYear() + y, x.getMonth() + m, x.getDate() + d).getTime() }
/** From midnight to midnight, end not included. `back` counts whole periods into the past. */
export function range(span: Span, back: number, today: number, first: number, custom?: [string, string]): [number, number] {
  const t = midnight(today), d = new Date(t)
  if (span === 'week') { const s = shift(t, 0, 0, -d.getDay() - 7 * back); return [s, shift(s, 0, 0, 7)] }
  if (span === 'month') return [new Date(d.getFullYear(), d.getMonth() - back, 1).getTime(), new Date(d.getFullYear(), d.getMonth() - back + 1, 1).getTime()]
  if (span === 'year') return [new Date(d.getFullYear() - back, 0, 1).getTime(), new Date(d.getFullYear() - back + 1, 0, 1).getTime()]
  if (span === 'custom' && custom?.[0] && custom[1]) { const [a, b] = custom.map(x => new Date(x + 'T00:00').getTime()).sort((x, y) => x - y); return [a, shift(b, 0, 0, 1)] }
  return [midnight(Math.min(first, today)), shift(t, 0, 0, 1)]
}
export interface Bar { at: number; label: string; name: string; ms: number }
export function bars(list: Session[], [a, b]: [number, number], now = Date.now()): Bar[] {
  const days = Math.round((b - a) / DAY), unit = days <= 31 ? 'd' : days <= 800 ? 'm' : 'y', key = (t: number) => unit === 'd' ? dayKey(t) : dayKey(t).slice(0, unit === 'm' ? 7 : 4), sum = new Map<string, number>(), out: Bar[] = []
  for (const s of list) sum.set(key(s.startedAt), (sum.get(key(s.startedAt)) ?? 0) + sessionMs(s, now))
  const f = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleDateString(undefined, o)
  for (let t = unit === 'd' ? a : new Date(new Date(a).getFullYear(), unit === 'm' ? new Date(a).getMonth() : 0, 1).getTime(); t < b; t = shift(t, +(unit === 'y'), +(unit === 'm'), +(unit === 'd')))
    out.push({ at: t, ms: sum.get(key(t)) ?? 0, label: unit === 'd' ? days <= 7 ? f(t, { weekday: 'narrow' }) : String(new Date(t).getDate()) : unit === 'm' ? f(t, { month: 'narrow' }) : String(new Date(t).getFullYear()), name: f(t, unit === 'd' ? { weekday: 'short', day: 'numeric', month: 'short' } : unit === 'm' ? { month: 'long', year: 'numeric' } : { year: 'numeric' }) })
  return out
}
/** Nobody reads for three hours without touching the phone. Longer than this, ask. */
export const FORGOTTEN = 3 * 36e5
