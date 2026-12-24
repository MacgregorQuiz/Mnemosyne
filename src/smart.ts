import { type Note, type Book } from './db'

/** Topic rules run on the phone with no model. Each entry: tag, then the word stems that suggest it. */
const RULES: [string, string][] = [
  ['Obstacles', 'obstacle hindrance adversity setback impediment'], ['Stoicism', 'stoic stoicism marcus seneca epictetus indifferent'], ['Resilience', 'resilien endure endurance persever bounce'],
  ['Fear', 'fear afraid dread anxiety anxious worry frighten'], ['Self-command', 'self-control discipline temperance restraint willpower habit'], ['Fortune', 'fortune luck chance randomness fate'],
  ['Strategy', 'strategy strategic moat competitive competition advantage rival'], ['Business', 'business company startup founder customer market product revenue'], ['Investing', 'invest investor stock portfolio valuation dividend compounding capital equity return'],
  ['Money', 'money wealth rich income debt'], ['Risk', 'risk downside ruin hedge uncertainty volatility'], ['Decisions', 'decision decide choice choose tradeoff trade-off judgment judgement'],
  ['Thinking', 'bias reasoning logic rational inversion first-principles heuristic mental'], ['Learning', 'learn learning study teach knowledge curiosity memory'], ['Creativity', 'creative creativity imagination invent original design'],
  ['Constraints', 'constraint limit limits scarcity budget'], ['Leadership', 'leader leadership team manage manager hire prince ruler'], ['Power', 'power influence authority politics political'],
  ['Relationships', 'friend friendship love marriage family'], ['Time', 'time mortality death urgency procrastinat patience'], ['Happiness', 'happiness happy joy content contentment pleasure'], ['Meaning', 'meaning purpose virtue soul good'],
  ['Focus', 'focus attention distraction deep work'], ['Health', 'health sleep exercise body diet'], ['Technology', 'technology software computer algorithm machine artificial'], ['Justice', 'justice just unjust law fairness'], ['Change', 'change transform transformation adapt growth'], ['Writing', 'writing write writer prose essay'],
]
const STOP = new Set('the a an and or but if then than that this these those is are was were be been being to of in on at by for from with as it its i you he she we they them his her our your my me us not no nor so do does did have has had will would can could should may might must shall very more most much many some any all one own just only also into out up down over under about which who whom what when where why how there here'.split(' '))
export const stem = (w: string) => w.replace(/(ingly|edly|ings|ing|ied|ies|ers|ed|es|s)$/, m => (m === 'ies' || m === 'ied' ? 'y' : ''))
export const words = (s: string) => (s.toLowerCase().normalize('NFKD').match(/[a-z][a-z'-]+/g) ?? []) as string[]
export const terms = (s: string) => words(s).filter(w => w.length > 2 && !STOP.has(w)).map(w => (w.length > 5 ? stem(w) : w))

const hit = (text: string[], key: string) => text.filter(w => w === key || (key.length > 3 && w.startsWith(key))).length

/** rejected: how often the reader has dropped each tag. Twice means stop offering it. */
export function suggestTags(text: string, known: string[] = [], rejected: Record<string, number> = {}, max = 4): string[] {
  const w = words(text), score = new Map<string, number>()
  for (const [tag, keys] of RULES) { const n = keys.split(' ').reduce((a, k) => a + hit(w, k), 0); if (n) score.set(tag, n) }
  for (const tag of known) { const parts = words(tag); if (parts.length && parts.every(p => hit(w, p) || w.includes(stem(p)))) score.set(tag, (score.get(tag) ?? 0) + 2) }
  return [...score].filter(([t]) => (rejected[t] ?? 0) < 2).sort((a, b) => b[1] - a[1]).slice(0, max).map(([t]) => t)
}

/** Whisper leaves filler and stray spacing. This only removes noise; it never rewords. `loose` also drops "you know" and "like" where they stand alone between pauses. */
export function tidySpeech(s: string, loose = false) {
  if (loose) s = s.replace(/(^|[.!?]\s+)(?:(?:and |so |but )?(?:you know|i mean|yeah|like),\s+)+(\w)/gi, (_, a, c) => a + c.toUpperCase()).replace(/,\s+(?:(?:you know|i mean|like|yeah),\s+)+/gi, ' ').replace(/,\s+(?:you know|yeah)(?=[.!?])/gi, '')
  let t = s.replace(/\[[^\]]*\]|\((?:music|silence|applause|inaudible)[^)]*\)/gi, ' ').replace(/\b(?:um+|uh+|erm+)\b[,.]?\s*/gi, ' ').replace(/\b(\w+)(?:\s+\1\b)+/gi, (m, w) => (/^(that|had|very|so|no)$/i.test(w) ? m : w)).replace(/\s+([,.;:!?])/g, '$1').replace(/\s+/g, ' ').trim()
  return t && t[0].toUpperCase() + t.slice(1)
}

export type Vec = Map<string, number>
export function vectors(notes: Pick<Note, 'id' | 'text' | 'tags'>[]) {
  const df = new Map<string, number>(), raw = notes.map(n => ({ id: n.id, t: [...terms(n.text), ...n.tags.flatMap(t => ['#' + t, '#' + t])] }))
  for (const r of raw) for (const w of new Set(r.t)) df.set(w, (df.get(w) ?? 0) + 1)
  return new Map(raw.map(r => { const v: Vec = new Map(); for (const w of r.t) v.set(w, (v.get(w) ?? 0) + Math.log(1 + notes.length / df.get(w)!)); const l = Math.hypot(...v.values()) || 1; for (const [k, x] of v) v.set(k, x / l); return [r.id, v] as const }))
}
export const cosine = (a: Vec, b: Vec) => { if (a.size > b.size) [a, b] = [b, a]; let s = 0; for (const [k, x] of a) s += x * (b.get(k) ?? 0); return s }
export function related(note: Note, all: Note[], n = 3, min = 0.12) {
  const pool = all.filter(x => x.text && !x.deleted), v = vectors(pool.some(x => x.id === note.id) ? pool : [...pool, note]), me = v.get(note.id)
  if (!me) return []
  return pool.filter(x => x.id !== note.id && x.id !== note.parentId && x.parentId !== note.id && !note.links.includes(x.id)).map(x => ({ note: x, score: cosine(me, v.get(x.id)!) })).filter(x => x.score >= min).sort((a, b) => b.score - a.score).slice(0, n)
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export const fingerprint = (s: string) => norm(s).replace(/ /g, '').slice(0, 160)
export function search(q: string, notes: Note[], books: Map<string, Book>) {
  const parts = norm(q).split(' ').filter(Boolean); if (!parts.length) return []
  return notes.map(n => { const b = n.bookId ? books.get(n.bookId) : undefined, text = norm(n.text), meta = norm([b?.title, b?.author, n.title, n.tags.join(' '), n.loc, n.chapter, n.kind].join(' ')); let s = 0
    for (const p of parts) { const i = text.indexOf(p), j = meta.indexOf(p); if (i < 0 && j < 0) return null; s += (i >= 0 ? 2 : 0) + (j >= 0 ? 1 : 0) + ((' ' + text).includes(' ' + p) ? 1 : 0) }
    if (text.includes(norm(q))) s += 5; return { n, s: s + n.stars * .3 } }).filter(x => x !== null).sort((a, b) => b.s - a.s || b.n.createdAt - a.n.createdAt).map(x => x.n)
}

export interface Daily { kind: string; ids: string[]; text?: string }
/** The daily nine: 3 quotes, 2 thoughts, 1 model, 1 forgotten idea, 1 connection, 1 question. Shorter when the library is small. */
export function dailyNine(all: Note[], today = Date.now(), rand: () => number = Math.random): Daily[] {
  const live = all.filter(n => n.kind !== 'page' && n.text && !n.deleted && !n.archived && (!n.due || n.due <= today)), used = new Set<string>(), out: Daily[] = []
  const weight = (n: Note) => (1 + n.stars + n.fav * 2) * (n.due ? 6 : 1) * (1 + Math.min(12, (today - (n.seenAt ?? n.createdAt)) / 6048e5))
  const take = (pool: Note[], k: number, kind: string) => { for (; k > 0; k--) { const p = pool.filter(n => !used.has(n.id)); if (!p.length) return; let r = rand() * p.reduce((a, n) => a + weight(n), 0); const n = p.find(x => (r -= weight(x)) <= 0) ?? p[p.length - 1]; used.add(n.id); out.push({ kind, ids: [n.id] }) } }
  take(live.filter(n => n.kind === 'quote'), 3, 'Quote')
  take(live.filter(n => !['quote', 'model', 'question', 'page'].includes(n.kind)), 2, 'Your insight')
  take(live.filter(n => n.kind === 'model' || n.kind === 'principle'), 1, 'Mental model')
  const old = live.filter(n => !used.has(n.id) && today - (n.seenAt ?? n.createdAt) > 30 * 864e5).sort((a, b) => (a.seenAt ?? a.createdAt) - (b.seenAt ?? b.createdAt))[0]
  if (old) { used.add(old.id); out.push({ kind: 'Forgotten idea', ids: [old.id] }) }
  const v = vectors(live.slice(0, 600)); let best: [number, Note, Note] | null = null
  const ns = live.filter(n => n.bookId && v.has(n.id))
  for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) if (ns[i].bookId !== ns[j].bookId && !ns[i].links.includes(ns[j].id)) { const s = cosine(v.get(ns[i].id)!, v.get(ns[j].id)!); if (s > .12 && (!best || s > best[0])) best = [s, ns[i], ns[j]] }
  if (best) out.push({ kind: 'Connection', ids: [best[1].id, best[2].id] })
  const q = live.filter(n => n.kind === 'question' && !used.has(n.id)); const tags = live.flatMap(n => n.tags)
  if (q.length) out.push({ kind: 'Question', ids: [q[Math.floor(rand() * q.length)].id] })
  else if (tags.length) { const t = tags[Math.floor(rand() * tags.length)]; out.push({ kind: 'Question', ids: [], text: `Where did ${t.toLowerCase()} show up in your week, and what did you do about it?` }) }
  return out
}
