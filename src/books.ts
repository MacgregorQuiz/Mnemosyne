import { db, uid, now, saveMedia, editBook, addNote, type Book, type Status } from './db'
import { fingerprint, suggestTags } from './smart'
import type { Clip } from './kindle'
export const ART = ['meditations', 'republic', 'seneca', 'iliad', 'prince', 'ethics', 'apology', 'aeneid', 'athena', 'campagna', 'parthenon']
const KNOWN: [RegExp, string][] = [[/aurelius|meditations/i, 'meditations'], [/plato|republic/i, 'republic'], [/seneca/i, 'seneca'], [/homer|iliad|odyssey/i, 'iliad'], [/machiavelli/i, 'prince'], [/aristotle|ethics/i, 'ethics'], [/apology|socrates/i, 'apology'], [/virgil|aeneid/i, 'aeneid']]
export const artFor = (s: string) => KNOWN.find(([r]) => r.test(s))?.[1] ?? ART[[...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % ART.length]
export interface Hit { title: string; author: string; year?: number; cover?: number }
export async function lookUp(q: string, signal?: AbortSignal): Promise<Hit[]> {
  const r = await fetch(`https://openlibrary.org/search.json?limit=8&fields=title,author_name,first_publish_year,cover_i&q=${encodeURIComponent(q)}`, { signal }); if (!r.ok) throw new Error('Open Library did not answer')
  return ((await r.json()).docs ?? []).map((d: any) => ({ title: d.title, author: d.author_name?.[0] ?? '', year: d.first_publish_year, cover: d.cover_i }))
}
export async function fetchCover(id: string, cover: number) { try { const r = await fetch(`https://covers.openlibrary.org/b/id/${cover}-L.jpg?default=false`); if (!r.ok) return; const b = await r.blob(); if (b.size > 1500 && /^image\//.test(b.type)) await editBook(id, { coverId: await saveMedia(b) }) } catch { /* the artwork stays */ } }
export async function addBook(h: Hit, status: Status = 'reading') {
  const same = (await db.books.toArray()).find(b => !b.deleted && fingerprint(b.title) === fingerprint(h.title) && (!h.author || !b.author || fingerprint(b.author) === fingerprint(h.author))); if (same) return same
  const b: Book = { id: uid(), title: h.title.trim(), author: h.author.trim(), status, percent: 0, year: h.year, art: artFor(h.title + ' ' + h.author), createdAt: now(), updatedAt: now() }
  await db.books.add(b); if (h.cover) void fetchCover(b.id, h.cover); return b
}
export async function importClips(clips: Clip[]) {
  const all = await db.notes.toArray(), seen = new Set(all.map(n => n.bookId + fingerprint(n.text))), known = [...new Set(all.flatMap(n => n.tags))]; let added = 0, skipped = 0; const books = new Set<string>(), last = new Map<string, string>()
  for (const c of clips) {
    const b = await addBook({ title: c.title, author: c.author }); books.add(b.id); const key = b.id + fingerprint(c.text); if (seen.has(key)) { skipped++; continue } seen.add(key)
    const tags = suggestTags(c.text, known), spot = b.id + c.loc, n = await addNote({ kind: c.kind, origin: 'kindle', bookId: b.id, text: c.text, loc: c.loc, chapter: c.chapter, tags, autoTags: tags, parentId: c.kind === 'thought' ? last.get(spot) : undefined, createdAt: c.at ?? now() + added }); if (c.kind === 'quote') last.set(spot, n.id); added++
  }
  return { added, skipped, books: books.size }
}
