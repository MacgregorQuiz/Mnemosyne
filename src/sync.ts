import Dexie from 'dexie'
import { db, ME, getSetting, setSetting, now, uid, editNote, type Note, type Book } from './db'
import { choiceStamp, inheritChoice, mergeNote } from './letter'
import { fingerprint } from './smart'
import { openPages, recordingPages, pageTitle } from './page-doc'

/** One library behind the address. Everything is written here first, so the app never waits for the network, then shared. */
const TABLES = ['books', 'notes', 'sessions', 'clips', 'settings'] as const
const SHARED_SETTINGS = new Set(['rejected', 'daily', 'reviewed', 'lastBook', 'goal'])
const PART = 3.5e6, HEAD = { 'x-mnemosyne': '1', 'content-type': 'application/json' }
type Item = { t: string; r: any }
export type SyncState = 'starting' | 'ok' | 'saving' | 'offline' | 'failed' | 'none' | 'login' | 'different'
export const sync = { state: 'starting' as SyncState, local: '', remote: '', at: 0, held: 0, subs: new Set<() => void>(), set(s: SyncState) { if (s === 'ok') this.at = now(); if (s !== this.state || s === 'ok' || s === 'different') { this.state = s; this.subs.forEach(f => f()) } } }
let arrived: () => void; const first = new Promise<void>(ok => arrived = ok)
/** Settles once the shared library has been read, or after a few seconds without it. */
export const whenLoaded = () => Promise.race([first, new Promise<void>(ok => setTimeout(ok, 5000))])

// Older servers accept a choice-only change, reply normally and drop it. Only a server that says it merges
// choices may confirm them. Checked on every reply, since a release can answer from either version.
let merges = false
const place = { get: () => { try { return JSON.parse(localStorage.getItem('sync') ?? '{}') } catch { return {} } }, set: (v: any) => { try { localStorage.setItem('sync', JSON.stringify(v)) } catch { /* read it all again next time */ } } }
class Status extends Error { constructor(public code: number) { super('HTTP ' + code) } }
function checkSyncReply(r: Response) {
  if (r.type === 'opaqueredirect' || r.redirected || r.status === 401 || r.status === 403 ||
      /text\/html/i.test(r.headers.get('content-type') ?? '') && ![404, 405].includes(r.status)) throw new Status(401)
  if (!r.ok) throw new Status(r.status)
}
async function call(body: any) {
  const r = await fetch('./api/sync', { method: 'POST', redirect: 'manual', headers: HEAD, body: JSON.stringify(body) })
  if (r.status === 409) sync.remote = (await r.clone().json().catch(() => ({}))).lib ?? ''
  checkSyncReply(r)
  if (!/json/.test(r.headers.get('content-type') ?? '')) throw new Status(401)
  const reply = await r.json()
  merges = reply.merges === true
  return reply
}

// A browser can lose localStorage while retaining IndexedDB. Anchor in the
// database too. Never reset sync marks or bind populated devices implicitly.
export async function connectLibrary(lib: string) {
  if (sync.state !== 'different' || !lib || sync.remote !== lib || sync.local) return
  await db.transaction('rw', db.settings, async () => {
    if (await getSetting('libraryBinding', '') || place.get().lib) return
    await setSetting('libraryBinding', lib)
  })
  await syncNow()
}
/** A setting with nothing in it, such as a daily deck chosen before there were any notes. */
const blank = (key: string, value: any) => value == null || value === '' ||
  (key === 'daily' ? !value.items?.length : typeof value === 'object' && !Object.keys(value).length)
async function hasEntries() {
  for (const t of [db.books, db.notes, db.sessions, db.media, db.drafts, db.clips, db.cloud, db.synced]) {
    if (await t.count()) return true
  }
  return (await db.settings.toArray()).some(s => SHARED_SETTINGS.has(s.key) && !blank(s.key, s.value))
}

const idOf = (t: string, r: any) => t === 'settings' ? r.key ?? r.id : r.id
const out = (t: string, r: any) => t === 'settings' ? { id: r.key, value: r.value, updatedAt: r.updatedAt } : r
const back = (t: string, r: any) => t === 'settings' ? { key: r.id, value: r.value, updatedAt: r.updatedAt } : r

async function pullAll(): Promise<string> {
  const bound = await getSetting('libraryBinding', ''), previous = place.get().lib || ''
  sync.local = bound || previous
  sync.remote = ''
  if (bound && previous && bound !== previous) { sync.remote = previous; throw new Status(409) }
  let lib = sync.local
  if (!lib) {
    const hello = await call({})
    sync.remote = hello.lib || ''
    if (!hello.identify || !hello.lib || await hasEntries()) throw new Status(409)
    lib = hello.lib
  }
  for (;;) {
    const p = place.get()
    if (p.lib && p.lib !== lib) { sync.remote = p.lib; throw new Status(409) }
    const r = await call({ cursor: p.lib ? p.seq ?? 0 : 0, etag: p.more || !p.lib ? undefined : p.etag, lib })
    if (!r.same && (r.lib !== lib || !Array.isArray(r.items))) { sync.remote = r.lib || ''; throw new Status(409) }
    if (!bound) {
      await db.transaction('rw', [db.settings, db.books, db.notes, db.sessions, db.media, db.drafts, db.clips, db.cloud, db.synced], async () => {
        const current = await getSetting('libraryBinding', '')
        if (current && current !== lib) throw new Status(409)
        if (!current && !previous && await hasEntries()) throw new Status(409)
        if (!current) await setSetting('libraryBinding', lib)
      })
    }
    sync.local = lib
    if (r.same) return lib
    if (r.items.length) await apply(r.items)
    place.set({ lib, seq: r.seq, etag: r.etag, more: r.more })
    if (!r.more) return lib
  }
}
async function apply(items: Item[]) {
  let books = false
  await db.transaction('rw', [db.books, db.notes, db.sessions, db.clips, db.settings, db.cloud, db.synced], async () => {
    for (const { t, r } of items) {
      const key = t + '/' + r.id
      if (t === 'media') { await db.cloud.put(r); await db.synced.put({ key, at: r.updatedAt }); continue }
      if (!(TABLES as readonly string[]).includes(t) || (t === 'settings' && !SHARED_SETTINGS.has(r.id))) continue
      const table = (db as any)[t], mine = await table.get(r.id), seen = await db.synced.get(key)
      const changedHere = !!mine && !!seen && seen.at !== mine.updatedAt && seen.at !== r.updatedAt && mine.updatedAt !== r.updatedAt
      const wins = !mine || (t === 'settings' && !seen && blank(r.id, mine.value)) || r.updatedAt > (mine.updatedAt ?? 0)
      const merged = t === 'notes' && mine ? mergeNote(mine, r) : wins ? r : mine
      // The same page was changed in two places. The newer one stays, and the other is kept beside it rather than lost.
      if (t === 'notes' && changedHere && mine.kind === 'page') { const [keep, lose]: Note[] = wins ? [r, mine] : [mine, r]; if (lose.text?.trim() && !lose.deleted && !keep.text?.includes(lose.text.trim())) await db.notes.add({ ...lose, ...inheritChoice(merged), id: uid(), title: pageTitle(lose) + ' (other copy)', createdAt: now(), updatedAt: now() }) }
      if (merged !== mine) { await table.put(back(t, merged)); if (t === 'books') books = true }
      await db.synced.put({ key, at: r.updatedAt, merged: t === 'notes' ? choiceStamp(r) : undefined })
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
  const seen = new Map((await db.synced.toArray()).map(s => [s.key, s])), list: Item[] = []
  let held = 0
  for (const t of TABLES) for (const r of await (db as any)[t].toArray()) {
    if (t === 'settings' && !SHARED_SETTINGS.has(r.key)) continue
    const saved = seen.get(t + '/' + idOf(t, r))
    if (t === 'settings' && !saved && blank(r.key, r.value)) continue // never replace another device's deck with an empty one
    const choice = t === 'notes' && (saved?.merged ?? choiceStamp({})) !== choiceStamp(r)
    if (choice && !merges) held++
    if (saved && saved.at === (r.updatedAt ?? 1) && !(choice && merges)) continue
    if (t === 'notes' && (recordingPages.has(r.id) || (!seen.has('notes/' + r.id) && r.kind === 'page' && !r.text?.trim() && !r.title?.trim()))) continue // still being spoken into, or still blank
    if (t === 'clips' && r.status === 'ready') continue // about to be placed in its page
    list.push({ t, r: out(t, r.updatedAt ? r : { ...r, updatedAt: 1 }) })
  }
  sync.held = held
  return list
}
async function pushAll(lib: string) {
  const list = await waiting(); if (list.length) sync.set('saving')
  while (list.length) {
    const batch: Item[] = []; let size = 0; while (list.length && batch.length < 2000) { const n = JSON.stringify(list[0].r).length; if (batch.length && size + n > 2e6) break; size += n; batch.push(list.shift()!) }
    const r = await call({ lib, push: batch })
    if (r.lib !== lib) throw new Status(409)
    const saved = await db.synced.bulkGet(batch.map(({ t, r }) => t + '/' + r.id))
    await db.synced.bulkPut(batch.map(({ t, r }, i) => ({ key: t + '/' + r.id, at: r.updatedAt, merged: t !== 'notes' ? undefined : merges ? choiceStamp(r) : saved[i]?.merged })))
    const p = place.get(); if (p.lib === r.lib && p.seq === r.was) place.set({ lib: r.lib, seq: r.seq, etag: r.etag }) // nothing else happened in between, so there is nothing to read back
  }
}
async function pushMedia(lib: string) {
  const [notes, books, clips] = await Promise.all([db.notes.filter(n => !n.deleted).toArray(), db.books.filter(b => !b.deleted).toArray(), db.clips.toArray()]), used = new Set([...notes.flatMap(n => [n.audioId, n.photoId]), ...books.map(b => b.coverId), ...clips.map(c => c.audioId)])
  for (const id of await db.media.toCollection().primaryKeys()) {
    if (!used.has(id) || await db.synced.get('media/' + id)) continue; const m = (await db.media.get(id))!, parts = Math.max(1, Math.ceil(m.data.byteLength / PART)); sync.set('saving')
    for (let i = 0; i < parts; i++) { const r = await fetch(`./api/media?id=${id}&part=${i}`, { method: 'PUT', redirect: 'manual', headers: { 'x-mnemosyne': '1', 'x-library': lib, 'content-type': 'application/octet-stream' }, body: m.data.slice(i * PART, (i + 1) * PART) }); checkSyncReply(r) }
    const row = { id, type: m.type, parts, createdAt: m.createdAt, updatedAt: m.createdAt || 1 }; await call({ lib, push: [{ t: 'media', r: row }] }); await db.cloud.put(row); await db.synced.put({ key: 'media/' + id, at: row.updatedAt })
  }
}
let running: Promise<void> | null = null, again = false, timer: any = 0, asked = 0
export function syncNow(): Promise<void> {
  if (running) { again = true; return running }
  running = (async () => {
    try { const lib = await pullAll(); arrived(); await pushAll(lib); await pushMedia(lib); sync.set('ok') }
    catch (e) {
      const code = e instanceof Status ? e.code : 0
      sync.set(code === 409 ? 'different' : code === 401 || code === 403 ? 'login' :
        (code === 404 || code === 405) && !sync.local ? 'none' : code ? 'failed' : 'offline')
      arrived()
    }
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
