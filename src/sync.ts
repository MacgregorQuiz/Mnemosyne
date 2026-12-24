import Dexie from 'dexie'
import { db, ME, getSetting, setSetting, now, uid, editNote, type Note, type Book } from './db'
import { fingerprint } from './smart'
import { openPages, recordingPages, pageTitle } from './page-doc'

/** One library behind the address. Everything is written here first, so the app never waits for the network, then shared. */
const TABLES = ['books', 'notes', 'sessions', 'clips', 'settings'] as const
const SHARED_SETTINGS = new Set(['rejected', 'daily', 'reviewed', 'lastBook', 'goal'])
const PART = 3.5e6, HEAD = { 'x-mnemosyne': '1', 'content-type': 'application/json' }
type Item = { t: string; r: any }
export type SyncState = 'starting' | 'ok' | 'saving' | 'offline' | 'failed' | 'none'
export const sync = { state: 'starting' as SyncState, at: 0, subs: new Set<() => void>(), set(s: SyncState) { if (s === 'ok') this.at = now(); if (s !== this.state || s === 'ok') { this.state = s; this.subs.forEach(f => f()) } } }
let arrived: () => void; const first = new Promise<void>(ok => arrived = ok)
/** Settles once the shared library has been read, or after a few seconds without it. */
export const whenLoaded = () => Promise.race([first, new Promise<void>(ok => setTimeout(ok, 5000))])

const place = { get: () => { try { return JSON.parse(localStorage.getItem('sync') ?? '{}') } catch { return {} } }, set: (v: any) => { try { localStorage.setItem('sync', JSON.stringify(v)) } catch { /* read it all again next time */ } } }
class Status extends Error { constructor(public code: number) { super('HTTP ' + code) } }
async function call(body: any) { const r = await fetch('./api/sync', { method: 'POST', headers: HEAD, body: JSON.stringify(body) }); if (!r.ok) throw new Status(r.status); if (!/json/.test(r.headers.get('content-type') ?? '')) throw new Status(404); return r.json() }

const idOf = (t: string, r: any) => t === 'settings' ? r.key ?? r.id : r.id
const out = (t: string, r: any) => t === 'settings' ? { id: r.key, value: r.value, updatedAt: r.updatedAt } : r
const back = (t: string, r: any) => t === 'settings' ? { key: r.id, value: r.value, updatedAt: r.updatedAt } : r

async function pullAll() {
  for (;;) {
    const p = place.get(), r = await call({ cursor: p.seq ?? 0, etag: p.more ? undefined : p.etag, lib: p.lib }); if (r.same) return
    // A different or empty shared library: send everything this device has.
    if ((p.lib ?? '') !== r.lib) await db.synced.clear()
    if (r.items.length) await apply(r.items)
    place.set({ lib: r.lib, seq: r.seq, etag: r.etag, more: r.more }); if (!r.more) return
  }
}
async function apply(items: Item[]) {
  let books = false
  await db.transaction('rw', [db.books, db.notes, db.sessions, db.clips, db.settings, db.cloud, db.synced], async () => {
    for (const { t, r } of items) {
      const key = t + '/' + r.id
      if (t === 'media') { await db.cloud.put(r); await db.synced.put({ key, at: r.updatedAt }); continue }
      if (!(TABLES as readonly string[]).includes(t) || (t === 'settings' && !SHARED_SETTINGS.has(r.id))) continue
      const table = (db as any)[t], mine = await table.get(r.id), seen = await db.synced.get(key), changedHere = !!mine && !!seen && seen.at !== mine.updatedAt && mine.updatedAt !== r.updatedAt, wins = !mine || r.updatedAt > (mine.updatedAt ?? 0)
      // The same page was changed in two places. The newer one stays, and the other is kept beside it rather than lost.
      if (t === 'notes' && changedHere && mine.kind === 'page') { const [keep, lose]: Note[] = wins ? [r, mine] : [mine, r]; if (lose.text?.trim() && !lose.deleted && !keep.text?.includes(lose.text.trim())) await db.notes.add({ ...lose, id: uid(), title: pageTitle(lose) + ' (other copy)', createdAt: now(), updatedAt: now() }) }
      if (wins) { await table.put(back(t, r)); if (t === 'books') books = true }
      await db.synced.put({ key, at: r.updatedAt })
    }
  })
  if (books) await joinTwins()
}
/** Both devices may have added the same book before they knew of each other. Every device picks the same one to keep. */
async function joinTwins() {
  const groups = new Map<string, Book[]>(); for (const b of await db.books.filter(b => !b.deleted).toArray()) { const k = fingerprint(b.title) + '|' + fingerprint(b.author); groups.set(k, [...groups.get(k) ?? [], b]) }
  for (const g of groups.values()) if (g.length > 1) await db.transaction('rw', [db.books, db.notes, db.sessions], async () => {
    const [keep, ...rest] = g.sort((a, b) => a.id < b.id ? -1 : 1), t = now()
    for (const b of rest) { await db.notes.where('bookId').equals(b.id).modify({ bookId: keep.id, updatedAt: t }); await db.sessions.where('bookId').equals(b.id).modify({ bookId: keep.id, updatedAt: t }); await db.books.update(b.id, { deleted: 1, updatedAt: t }) }
    await db.books.update(keep.id, { percent: Math.max(...g.map(b => b.percent)), coverId: keep.coverId ?? rest.find(b => b.coverId)?.coverId, updatedAt: t })
    const seen = new Set<string>(); for (const n of (await db.notes.where('bookId').equals(keep.id).toArray()).filter(n => n.origin === 'kindle' && !n.deleted).sort((a, b) => a.id < b.id ? -1 : 1)) { const k = n.kind + fingerprint(n.text); if (seen.has(k)) await db.notes.update(n.id, { deleted: 1, updatedAt: t }); seen.add(k) }
  })
}
async function waiting() {
  const seen = new Map((await db.synced.toArray()).map(s => [s.key, s.at])), list: Item[] = []
  for (const t of TABLES) for (const r of await (db as any)[t].toArray()) {
    if (t === 'settings' && !SHARED_SETTINGS.has(r.key)) continue
    if (seen.get(t + '/' + idOf(t, r)) === (r.updatedAt ?? 1)) continue
    if (t === 'notes' && (recordingPages.has(r.id) || (!seen.has('notes/' + r.id) && r.kind === 'page' && !r.text?.trim() && !r.title?.trim()))) continue // still being spoken into, or still blank
    if (t === 'clips' && r.status === 'ready') continue // about to be placed in its page
    list.push({ t, r: out(t, r.updatedAt ? r : { ...r, updatedAt: 1 }) })
  }
  return list
}
async function pushAll() {
  const list = await waiting(); if (list.length) sync.set('saving')
  while (list.length) {
    const batch: Item[] = []; let size = 0; while (list.length && batch.length < 2000) { const n = JSON.stringify(list[0].r).length; if (batch.length && size + n > 2e6) break; size += n; batch.push(list.shift()!) }
    const r = await call({ push: batch }); await db.synced.bulkPut(batch.map(({ t, r }) => ({ key: t + '/' + r.id, at: r.updatedAt })))
    const p = place.get(); if (p.lib === r.lib && p.seq === r.was) place.set({ lib: r.lib, seq: r.seq, etag: r.etag }) // nothing else happened in between, so there is nothing to read back
  }
}
async function pushMedia() {
  const [notes, books, clips] = await Promise.all([db.notes.filter(n => !n.deleted).toArray(), db.books.filter(b => !b.deleted).toArray(), db.clips.toArray()]), used = new Set([...notes.flatMap(n => [n.audioId, n.photoId]), ...books.map(b => b.coverId), ...clips.map(c => c.audioId)])
  for (const id of await db.media.toCollection().primaryKeys()) {
    if (!used.has(id) || await db.synced.get('media/' + id)) continue; const m = (await db.media.get(id))!, parts = Math.max(1, Math.ceil(m.data.byteLength / PART)); sync.set('saving')
    for (let i = 0; i < parts; i++) { const r = await fetch(`./api/media?id=${id}&part=${i}`, { method: 'PUT', headers: { 'x-mnemosyne': '1', 'content-type': 'application/octet-stream' }, body: m.data.slice(i * PART, (i + 1) * PART) }); if (!r.ok) throw new Status(r.status) }
    const row = { id, type: m.type, parts, createdAt: m.createdAt, updatedAt: m.createdAt || 1 }; await call({ push: [{ t: 'media', r: row }] }); await db.cloud.put(row); await db.synced.put({ key: 'media/' + id, at: row.updatedAt })
  }
}
let running: Promise<void> | null = null, again = false, timer: any = 0, asked = 0
export function syncNow(): Promise<void> {
  if (running) { again = true; return running }
  running = (async () => {
    try { await pullAll(); arrived(); await pushAll(); await pushMedia(); sync.set('ok') }
    catch (e) { sync.set(e instanceof Status ? (e.code === 404 || e.code === 405 ? 'none' : 'failed') : 'offline'); if (e instanceof Status) console.warn('sync', e.message); arrived() }
    finally { running = null; if (again && sync.state !== 'none') { again = false; soon() } }
  })(); return running
}
/** Shortly after the last change, and never more than a few seconds late while you keep typing. */
function soon() { if (sync.state === 'none') return; const t = now(); asked ||= t; clearTimeout(timer); timer = setTimeout(() => { asked = 0; void syncNow() }, Math.max(0, Math.min(1500, asked + 6000 - t))) }
export function startSync() {
  void syncNow(); Dexie.on('storagemutated', (parts: any) => { if (Object.keys(parts).some(k => /mnemosyne\/(books|notes|sessions|clips|settings|media)\//.test(k))) soon() })
  setInterval(() => { if (document.visibilityState === 'visible' && navigator.onLine && sync.state !== 'none') void syncNow() }, 20000)
  document.addEventListener('visibilitychange', () => { if (sync.state !== 'none') void syncNow() }); addEventListener('online', () => void syncNow())
  addEventListener('hashchange', () => { if (sync.state !== 'none' && navigator.onLine && now() - sync.at > 2500) void syncNow() })
}
export { ME, openPages, getSetting, setSetting, editNote }
