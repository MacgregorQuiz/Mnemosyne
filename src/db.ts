import Dexie, { type Table } from 'dexie'

export const KINDS = { page: 'Page', quote: 'Quote', thought: 'My thought', business: 'Business idea', investment: 'Investment insight', model: 'Mental model', observation: 'Observation', principle: 'Principle', question: 'Question', prediction: 'Prediction', action: 'Action item' } as const
export type Kind = keyof typeof KINDS
export type Status = 'reading' | 'finished' | 'next'
export interface Book { id: string; title: string; author: string; status: Status; percent: number; year?: number; description?: string; art: string; coverId?: string; rating?: number; startedAt?: number; finishedAt?: number; createdAt: number; updatedAt: number; deleted?: 1 }
export interface Note {
  id: string; bookId?: string; kind: Kind; text: string; loc?: string; chapter?: string
  tags: string[]; autoTags: string[]; stars: number; fav: 0 | 1; archived: 0 | 1; inbox: 0 | 1
  audioId?: string; photoId?: string; parentId?: string; links: string[]; sessionId?: string
  /** waiting: audio is saved, words are still to come */
  speech?: 'waiting' | 'failed' | 'done'; device?: string; origin: 'voice' | 'scan' | 'typed' | 'kindle'
  /** Written pages: the document as edited. `text` always holds its plain words, so search and tags need nothing else. */
  title?: string; doc?: any
  /** Exclude or snooze only in the notebook email. */
  noLetter?: boolean; letterAfter?: number; letterAt?: number; snoozedAt?: number
  memory?: import('./spacing').Memory; important?: boolean; importantAt?: number
  due?: number; seenAt?: number; createdAt: number; updatedAt: number; deleted?: 1
}
export interface Session { id: string; bookId: string; startedAt: number; pausedMs: number; pausedAt?: number; endedAt?: number; from: number; to: number; updatedAt: number; deleted?: 1 }
export interface Media { id: string; type: string; data: ArrayBuffer; createdAt: number }
export interface Draft { id: string; type: string; chunks: ArrayBuffer[]; bookId?: string; kind: Kind; parentId?: string; sessionId?: string; startedAt: number; pageId?: string }
/** A stretch of speech inside a page. Its marker sits in the document until the words take its place. */
export interface Clip { id: string; pageId: string; audioId: string; status: 'waiting' | 'ready' | 'failed' | 'placed'; text: string; createdAt: number; updatedAt: number; device?: string }
export interface Setting { key: string; value: any; updatedAt?: number }
/** What the shared library holds of this item, by the time it was last changed. `merged` is the choice stamp a merging
 * server confirmed. An earlier build kept unproved stamps in `choice`. Those are ignored, so its choices are sent again. */
export interface Synced { key: string; at: number; merged?: string }
export interface Cloud { id: string; type: string; parts: number; createdAt: number; updatedAt: number }
/** Speech is written down by the device that heard it. */
export const ME = (() => { try { let v = localStorage.getItem('device'); if (!v) localStorage.setItem('device', v = crypto.randomUUID()); return v } catch { return 'this' } })()

class DB extends Dexie {
  books!: Table<Book, string>; notes!: Table<Note, string>; sessions!: Table<Session, string>
  media!: Table<Media, string>; drafts!: Table<Draft, string>; settings!: Table<Setting, string>; clips!: Table<Clip, string>; synced!: Table<Synced, string>; cloud!: Table<Cloud, string>
  constructor() {
    super('mnemosyne')
    this.version(1).stores({ books: 'id, status, updatedAt', notes: 'id, bookId, kind, inbox, speech, createdAt, parentId, due', sessions: 'id, bookId, startedAt', media: 'id', drafts: 'id', settings: 'key' })
    this.version(2).stores({ clips: 'id, pageId, status' })
    this.version(3).stores({ synced: 'key', cloud: 'id' })
  }
}
export const db = new DB()
export const uid = () => crypto.randomUUID()
export const now = () => Date.now()
export const DAY = 864e5
export const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export const getSetting = async <T,>(key: string, fallback: T): Promise<T> => ((await db.settings.get(key))?.value ?? fallback) as T
export const setSetting = (key: string, value: any) => db.settings.put({ key, value, updatedAt: now() })

export async function addNote(n: Partial<Note> & Pick<Note, 'kind' | 'origin'>) {
  const t = now()
  const note: Note = { id: uid(), text: '', tags: [], autoTags: [], stars: 0, fav: 0, archived: 0, inbox: 0, links: [], createdAt: t, updatedAt: t, ...n }
  await db.notes.add(note); return note
}
export const editNote = (id: string, patch: Partial<Note>) => db.notes.update(id, { ...patch, updatedAt: now() })
export function chooseEmail(id: string, choice: 'exclude' | 'snooze' | 'restore') {
  return db.transaction('rw', db.notes, async () => {
    const note = await db.notes.get(id)
    if (!note || note.deleted) throw new Error('Entry unavailable')
    const at = Math.max(now(), (note.letterAt ?? 0) + 1, (note.snoozedAt ?? 0) + 1)
    await db.notes.update(id, {
      ...(choice !== 'snooze' && { noLetter: choice === 'exclude', letterAt: at }),
      ...(choice !== 'exclude' && { letterAfter: choice === 'snooze' ? now() + 30 * DAY : 0, snoozedAt: at })
    })
  })
}
export const editBook = (id: string, patch: Partial<Book>) => db.books.update(id, { ...patch, updatedAt: now() })
export async function linkNotes(a: string, b: string, on = true) {
  await db.transaction('rw', db.notes, async () => {
    for (const [x, y] of [[a, b], [b, a]]) { const n = await db.notes.get(x); if (n) await editNote(x, { links: on ? [...new Set([...n.links, y])] : n.links.filter(l => l !== y) }) }
  })
}
export async function saveMedia(blob: Blob) { const id = uid(); await db.media.add({ id, type: blob.type, data: await blob.arrayBuffer(), createdAt: now() }); return id }
/** The file from this device, or fetched once from the shared library and kept. */
export async function ensureMedia(id: string): Promise<Media | undefined> {
  const have = await db.media.get(id); if (have) return have
  const c = await db.cloud.get(id); if (!c) return
  try {
    const lib = await getSetting('libraryBinding', ''); if (!lib) return
    const parts: ArrayBuffer[] = []; for (let i = 0; i < c.parts; i++) { const r = await fetch(`./api/media?id=${id}&part=${i}`, { redirect: 'error', headers: { 'x-mnemosyne': '1', 'x-library': lib } }); if (!r.ok || !r.headers.get('content-type')?.includes('application/octet-stream')) return; parts.push(await r.arrayBuffer()) }
    const m: Media = { id, type: c.type, createdAt: c.createdAt, data: await new Blob(parts).arrayBuffer() }; await db.media.put(m); return m
  } catch { return }
}
export async function mediaURL(id: string) { const m = await ensureMedia(id); return m ? URL.createObjectURL(new Blob([m.data], { type: m.type })) : null }

export const sessionMs = (s: Session, t = Date.now()) => Math.max(0, (s.endedAt ?? s.pausedAt ?? t) - s.startedAt - s.pausedMs)
export const activeSession = async () => (await db.sessions.toArray()).filter(s => !s.endedAt && !s.deleted).sort((a, b) => b.startedAt - a.startedAt)[0] as Session | undefined
export async function startSession(book: Book) {
  const open = await activeSession()
  if (open?.bookId === book.id) return open
  if (open) await endSession(open)
  const s: Session = { id: uid(), bookId: book.id, startedAt: now(), pausedMs: 0, from: book.percent, to: book.percent, updatedAt: now() }
  await db.sessions.add(s); await editBook(book.id, { status: 'reading', startedAt: book.startedAt ?? now() }); return s
}
export async function endSession(s: Session) {
  if (sessionMs(s) < 5000) { await db.sessions.update(s.id, { deleted: 1, endedAt: now(), updatedAt: now() }); return }
  await db.sessions.update(s.id, { endedAt: s.pausedAt ?? now(), pausedAt: undefined, updatedAt: now() })
}
