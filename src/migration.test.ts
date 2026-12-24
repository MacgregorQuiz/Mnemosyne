import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Note } from './db'
import { choiceStamp, mergeNote, passages } from './letter'
import { schedule } from './spacing'
// @ts-expect-error plain JavaScript, shared with the server
import { pull, push, syncRoute } from '../api/_store.js'
// @ts-expect-error plain JavaScript, shared with the server
import { login } from '../api/_access.js'
// @ts-expect-error plain JavaScript, shared with the server
import { letterRoute } from '../api/_letter.js'

// The real client sync against the released server (ebba462), then the current one. Only storage is replaced.
type Row = Record<string, any>
const tables = vi.hoisted(() => {
  const table = (key: string) => {
    const rows = new Map<string, Row>(), copy = <T,>(x: T): T => structuredClone(x)
    const api = {
      rows, get: async (id: string) => copy(rows.get(id)), put: async (r: Row) => { rows.set(r[key], copy(r)) },
      add: async (r: Row) => { rows.set(r[key], copy(r)) }, bulkGet: async (ids: string[]) => ids.map(id => copy(rows.get(id))),
      bulkPut: async (list: Row[]) => { for (const r of list) rows.set(r[key], copy(r)) },
      count: async () => rows.size, toArray: async () => copy([...rows.values()]),
      filter: (f: (r: Row) => boolean) => ({ toArray: async () => copy([...rows.values()].filter(f)) }),
      toCollection: () => ({ primaryKeys: async () => [...rows.keys()] })
    }
    return api
  }
  const db = { books: table('id'), notes: table('id'), sessions: table('id'), clips: table('id'), media: table('id'),
    drafts: table('id'), cloud: table('id'), settings: table('key'), synced: table('key'),
    transaction: async (...args: any[]) => args.at(-1)() }
  return db
})
vi.mock('./db', async original => ({ ...await original<object>(), db: tables,
  getSetting: async (key: string, fallback: any) => (await tables.settings.get(key))?.value ?? fallback,
  setSetting: async (key: string, value: any) => tables.settings.put({ key, value, updatedAt: Date.now() }) }))

const day = 864e5, at = Date.now()
const note = (id: string, patch: Partial<Note> = {}): Note => ({ id, kind: 'quote', origin: 'typed', text: 'Passage ' + id,
  archived: 0, inbox: 0, fav: 0, stars: 0, links: [], tags: [], autoTags: [], createdAt: at - 60 * day, updatedAt: at - 60 * day, ...patch })
let files: Map<string, { text: string; etag: string }>, server: 'old' | 'new' | 'locked', pushes: number
const io = {
  read: async (f: string, etag?: string) => files.get(f)?.etag === etag && etag ? 'same' : files.get(f) ?? null,
  write: async (f: string, text: string, etag?: string) => { if (files.get(f)?.etag !== etag) return null; const v = crypto.randomUUID(); files.set(f, { text, etag: v }); return v },
  keep: async () => {}
}
const items = () => JSON.parse(files.get('library.json')!.text).items as Record<string, { s: number; r: Row }>
/** ebba462: the newest whole record wins. Anything else is dropped with an ordinary reply. */
async function released(body: any) {
  if (!body.push) return Response.json(await pull(io, body))
  const state = JSON.parse(files.get('library.json')!.text), was = state.seq
  for (const { t, r } of body.push) { const k = t + '/' + r.id, have = state.items[k]; if (!have || r.updatedAt > have.r.updatedAt) state.items[k] = { s: ++state.seq, r } }
  const etag = state.seq === was ? files.get('library.json')!.etag : await io.write('library.json', JSON.stringify(state), files.get('library.json')!.etag)
  return Response.json({ lib: state.lib, was, seq: state.seq, etag })
}
async function device(rows: Row[], paired = true) {
  for (const t of Object.values(tables)) if (typeof t === 'object') t.rows.clear()
  for (const r of rows) await tables.notes.put(r)
  const saved = new Map(paired ? [['sync', JSON.stringify({ lib: 'home', seq: 0 })]] : [])
  vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) })
  vi.resetModules()
  return import('./sync')
}
beforeEach(() => {
  server = 'new'; pushes = 0
  files = new Map([['library.json', { etag: 'start', text: JSON.stringify({ lib: 'home', seq: 0, items: {} }) }]])
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string)
    if (server === 'locked') return new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } })
    if (body.push) pushes++
    return server === 'old' ? released(body) : syncRoute(io, new Request('https://home.example.test/api/sync', { ...init, method: 'POST' }), 'home')
  })
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

test('choices dropped by the released server are held, then reach the new one and stay out of the email', async () => {
  const start = [note('hide'), note('later'), note('grade'), note('star'), note('plain')]
  await push(io, start.map(r => ({ t: 'notes', r })), 'today')
  server = 'old'
  const { sync, syncNow } = await device(start)
  await syncNow()
  expect([sync.state, sync.held]).toEqual(['ok', 0])
  await tables.notes.put({ ...start[0], noLetter: true, letterAt: at })
  await tables.notes.put({ ...start[1], letterAfter: at + 30 * day, snoozedAt: at })
  await tables.notes.put({ ...start[2], ...schedule(start[2], 'Forgotten', at) })
  await tables.notes.put({ ...start[3], important: true, importantAt: at })
  for (let i = 0; i < 3; i++) await syncNow()
  // Honest about what is waiting, and no endless resending to a server that cannot keep it.
  expect([sync.state, sync.held, pushes]).toEqual(['ok', 4, 0])
  // An ordinary edit still travels. Its choice stays unconfirmed even though that reply looks successful.
  await tables.notes.put({ ...(await tables.notes.get('hide')), text: 'Edited', updatedAt: at + 1 })
  await syncNow()
  expect(items()['notes/hide'].r.text).toBe('Edited')
  expect([pushes, sync.held]).toEqual([1, 4])
  // Another device on the released version then replaces the whole record.
  await released({ push: [{ t: 'notes', r: note('hide', { text: 'Edited elsewhere', updatedAt: at + 2 }) }] })
  expect(items()['notes/hide'].r.noLetter).toBeUndefined()

  server = 'new'
  await syncNow()
  expect([sync.state, sync.held]).toEqual(['ok', 0])
  expect(items()['notes/hide'].r).toMatchObject({ text: 'Edited elsewhere', noLetter: true, letterAt: at })
  expect(items()['notes/later'].r).toMatchObject({ letterAfter: at + 30 * day })
  expect(items()['notes/grade'].r.memory.feedback).toBe('Forgotten')
  expect(items()['notes/star'].r.important).toBe(true)
  const mailed = passages(Object.values(items()).map(x => x.r) as Note[], [], at, 'UTC', ['']).map(p => p.id)
  expect(mailed).not.toContain('hide')
  expect(mailed).not.toContain('later')
  const settled = pushes
  await syncNow()
  expect(pushes).toBe(settled)
})

test('support appears even when the library itself has not changed, and is not assumed after a rollback', async () => {
  const n = note('a')
  await push(io, [{ t: 'notes', r: n }], 'today')
  const { sync, syncNow } = await device([n])
  await syncNow()
  server = 'old'
  await syncNow()
  await tables.notes.put({ ...n, noLetter: true, letterAt: at })
  await syncNow()
  expect(sync.held).toBe(1)
  server = 'new'
  await syncNow()
  expect(items()['notes/a'].r.noLetter).toBe(true)
  expect(sync.held).toBe(0)
})

test('an empty daily deck neither blocks a new device nor replaces the shared one', async () => {
  const deck = { day: 'today', items: [{ kind: 'Quote', ids: ['a'] }], done: 1 }
  await push(io, [{ t: 'notes', r: note('a') }, { t: 'settings', r: { id: 'daily', value: deck, updatedAt: at } }], 'today')
  const { sync, syncNow } = await device([], false)
  await tables.settings.put({ key: 'daily', value: { day: 'today', items: [], done: 0 }, updatedAt: at + 5 })
  await tables.settings.put({ key: 'reviewed', value: [], updatedAt: at + 5 })
  await syncNow()
  expect(sync.state).toBe('ok')
  expect(await tables.notes.get('a')).toBeTruthy()
  expect((await tables.settings.get('daily'))!.value).toEqual(deck)
  expect(items()['settings/daily'].r.value).toEqual(deck)
  expect(pushes).toBe(0)
})

test.each([['a note', async () => { await tables.notes.put(note('mine')) }],
  ['a reading goal', async () => { await tables.settings.put({ key: 'goal', value: { minutes: 10, days: 4 }, updatedAt: at }) }],
  ['a review history', async () => { await tables.settings.put({ key: 'reviewed', value: ['2026-12-01'], updatedAt: at }) }]
])('an unpaired device holding %s still needs an explicit choice', async (_, fill) => {
  const { sync, syncNow } = await device([], false)
  await fill()
  await syncNow()
  expect([sync.state, pushes]).toEqual(['different', 0])
})

test('cards return from the start of their local due day, morning or evening, across clock changes', () => {
  vi.stubEnv('TZ', 'America/Toronto')
  const when = (m: number, d: number, h: number, min = 0) => +new Date(2026, m - 1, d, h, min)
  expect(new Date(when(7, 1, 0)).getTimezoneOffset()).toBe(240)
  for (const time of [when(12, 24, 0, 30), when(12, 24, 8, 5), when(12, 24, 21), when(12, 24, 23, 59)]) {
    for (const answer of ['Forgotten', 1] as const) {
      const { due } = schedule(note('a'), answer, time)
      expect(due).toBe(when(12, 25, 0))
      expect(due).toBeGreaterThan(time)
    }
    expect(schedule(note('a'), 7, time).due).toBe(when(12, 31, 0))
  }
  // 1 November has 25 hours and 8 March has 23. Neither may shift the day.
  expect(schedule(note('a'), 1, when(11, 1, 0, 30)).due).toBe(when(11, 2, 0))
  expect(schedule(note('a'), 'Forgotten', when(10, 31, 21)).due).toBe(when(11, 1, 0))
  expect(schedule(note('a'), 1, when(3, 7, 23, 30)).due).toBe(when(3, 8, 0))
  expect(schedule(note('a'), 7, when(3, 5, 21)).due).toBe(when(3, 12, 0))
})

test('reviewing on the due morning counts the full interval, whatever hour the last review was', () => {
  vi.stubEnv('TZ', 'America/Toronto')
  const next = (hour: number) => {
    const first = schedule(note('a'), 'Remembered', +new Date(2026, 11, 1, hour))
    const saved = JSON.parse(JSON.stringify(first))
    return schedule({ ...note('a'), ...saved }, 'Remembered', +new Date(first.due + 8 * 36e5)).due
  }
  expect(next(21)).toBe(next(8))
  expect(mergeNote(note('a'), { ...note('a'), ...schedule(note('a'), 30, at) }).due).toBe(schedule(note('a'), 30, at).due)
})

/** One mock delivery from the synced library. Returns what a provider would have received, without calling one. */
async function mail() {
  const origin = 'https://home.example.test', headers = { origin, 'x-mnemosyne': '1', 'x-letter-owner': 'o'.repeat(32) }
  const env = { LIBRARY_ORIGIN: origin, LIBRARY_ID: 'home', LIBRARY_ACCESS_KEY: 'k'.repeat(32), LIBRARY_PROTECTED: 'true', VERCEL_ENV: 'production',
    LETTER_ENABLED: 'true', LETTER_ORIGIN: origin, LETTER_LIBRARY: 'home', LETTER_TO: 'to@example.test', LETTER_FROM: 'from@example.test',
    LETTER_OWNER_KEY: 'o'.repeat(32), CRON_SECRET: 'c'.repeat(32), RESEND_API_KEY: 'synthetic' }
  files.delete('letter.json')
  const signed = await login(io, new Request(origin, { method: 'POST', headers, body: new URLSearchParams({ key: env.LIBRARY_ACCESS_KEY }) }), env, at)
  const post = async (body: object) => (await letterRoute(io, new Request(origin, { method: 'POST', body: JSON.stringify(body),
    headers: { ...headers, cookie: signed.headers.get('set-cookie').split(';')[0] } }), env, at)).json()
  const { revision } = await post({ action: 'read' })
  await post({ action: 'enable', consent: true, library: 'home', time: new Date(at).toISOString().slice(11, 16), zone: 'UTC', sources: [''], revision })
  const sent: string[] = []
  await letterRoute(io, new Request(origin, { headers: { authorization: 'Bearer ' + env.CRON_SECRET } }), env, at,
    async (_: string, options: RequestInit) => { sent.push(String(options.body)); return Response.json({ id: 'mock' }) })
  return sent
}

test('choices an earlier build wrongly marked as delivered are sent again, once', async () => {
  const start = ['hide', 'later', 'back', 'grade', 'star', 'open'].map(id => note(id))
  await push(io, start.map(r => ({ t: 'notes', r })), 'today')
  const mine = [{ ...start[0], noLetter: true, letterAt: at }, { ...start[1], letterAfter: at + 30 * day, snoozedAt: at },
    { ...start[2], noLetter: false, letterAt: at, letterAfter: 0, snoozedAt: at }, { ...start[3], ...schedule(start[3], 'Forgotten', at - 8 * day) },
    { ...start[4], important: true, importantAt: at }, start[5]]
  // Another device had excluded "back" earlier. This one restored it later.
  await push(io, [{ t: 'notes', r: { ...start[2], noLetter: true, letterAt: at - 9 } }], 'today')
  const { sync, syncNow } = await device(mine)
  localStorage.setItem('sync', JSON.stringify({ lib: 'home', seq: 99, etag: files.get('library.json')!.etag }))
  for (const n of mine) await tables.synced.put({ key: 'notes/' + n.id, at: n.updatedAt, choice: choiceStamp(n) })
  expect(JSON.stringify(await mail())).toContain('Passage')
  await syncNow()
  expect([sync.state, sync.held, pushes]).toEqual(['ok', 0, 1])
  expect(items()['notes/hide'].r.noLetter).toBe(true)
  expect(items()['notes/later'].r.letterAfter).toBe(at + 30 * day)
  expect(items()['notes/back'].r).toMatchObject({ noLetter: false, letterAt: at })
  expect(items()['notes/grade'].r.memory.feedback).toBe('Forgotten')
  expect(items()['notes/star'].r.important).toBe(true)
  const sent = await mail()
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('Passage grade')
  expect(sent[0]).not.toMatch(/Passage (hide|later)/)
  await syncNow()
  expect(pushes).toBe(1)
})

test('offline edits and choices survive the sign-in wall and merge with a newer edit elsewhere', async () => {
  const start = [note('a'), note('b'), note('c')]
  await push(io, start.map(r => ({ t: 'notes', r })), 'today')
  server = 'old'
  const { sync, syncNow } = await device(start)
  await syncNow()
  await tables.notes.put({ ...start[0], noLetter: true, letterAt: at, text: 'Offline edit', updatedAt: at })
  await tables.notes.put({ ...start[1], noLetter: true, letterAt: at })
  await tables.notes.put({ ...start[2], noLetter: true, letterAt: at - 5 })
  server = 'locked'
  for (let i = 0; i < 2; i++) await syncNow()
  expect([sync.state, pushes]).toEqual(['login', 0])
  expect((await tables.notes.get('a'))!.text).toBe('Offline edit')
  server = 'new'
  // Meanwhile another signed-in device edited "b" and restored "c" more recently.
  await push(io, [{ t: 'notes', r: { ...start[1], text: 'Edited elsewhere', updatedAt: at + 1 } }, { t: 'notes', r: { ...start[2], noLetter: false, letterAt: at } }], 'today')
  await syncNow()
  expect(sync.state).toBe('ok')
  expect(items()['notes/a'].r).toMatchObject({ text: 'Offline edit', noLetter: true })
  expect(items()['notes/b'].r).toMatchObject({ text: 'Edited elsewhere', noLetter: true })
  expect(items()['notes/c'].r.noLetter).toBe(false)
  expect((await tables.notes.get('c'))!.noLetter).toBe(false)
  const sent = await mail()
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('Passage c')
  expect(sent[0]).not.toMatch(/Offline edit|Edited elsewhere/)
})
