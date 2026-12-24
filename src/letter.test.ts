import { expect, test, vi } from 'vitest'
import type { Book, Note } from './db'
import { dailyNine } from './smart'
import { inheritChoice, mergeNote, passages } from './letter'
// @ts-expect-error plain JavaScript, shared with the server
import { login, authorized } from '../api/_access.js'
// @ts-expect-error plain JavaScript, shared with the server
import { push, pull, syncRoute } from '../api/_store.js'
// @ts-expect-error plain JavaScript, shared with the server
import { letterRoute, renderLetter } from '../api/_letter'

const day = 864e5, now = Date.parse('2026-12-24T13:00Z'), zone = 'America/Toronto'
const book = { id: 'b', title: 'Maps & <Places>', author: 'A. Reader' } as Book
const note = (id: string, patch: Partial<Note> = {}): Note => ({
  id, kind: 'quote', bookId: 'b', archived: 0, inbox: 0, text: 'Line ' + id, origin: 'typed',
  tags: [], links: [], autoTags: [], fav: 0, stars: 0, createdAt: now - 40 * day, updatedAt: now, ...patch
})
const select = (notes: Note[], recent: string[] = []) => passages(notes, [book], now, zone, ['b', ''], recent)

test('verbatim excerpts favor calendar anniversaries and mix sources and kinds', () => {
  const text = 'One  line.\nThen ' + 'a longer thought. '.repeat(40)
  const notes = [note('q', { fav: 1 }), note('p', { kind: 'page', text, title: 'First page', bookId: undefined }),
    note('t', { kind: 'thought' }), note('a', { createdAt: Date.parse('2025-12-25T01:00Z'), chapter: 'Summer', loc: 'p. 51' })]
  const result = select(notes)
  expect(result.map(p => p.id).sort()).toEqual(['a', 'p', 't'])
  expect(result[0]).toMatchObject({ date: '2025-12-24', anniversary: true, context: 'Maps & <Places> · A. Reader · Summer · p. 51' })
  const page = result.find(p => p.id === 'p')!
  expect(page.shortened).toBe(true)
  expect(page.excerpt.length).toBeLessThanOrEqual(420)
  expect(text.startsWith(page.excerpt)).toBe(true)
  expect(select([...notes].reverse())).toEqual(result)
  expect(passages(notes, [book], now, zone, ['']).map(p => p.id)).toEqual(['p'])
})

test('skip recent, hidden, unfinished, orphaned and unsupported entries and duplicate text', () => {
  const patches: Partial<Note>[] = [{ archived: 1 }, { deleted: 1 }, { inbox: 1 }, { text: '  ' }, { speech: 'failed' },
    { speech: 'waiting' }, { createdAt: now - day }, { createdAt: now + day }, { seenAt: now - day },
    { due: now + day }, { noLetter: true }, { letterAfter: now + 1 }, { bookId: 'missing' },
    { kind: 'action' }, { id: 'x" onclick="bad' }, { createdAt: NaN }]
  expect(select(patches.map((p, i) => note(String(i), p)))).toEqual([])
  expect(passages([note('q')], [{ ...book, deleted: 1 }], now, zone, ['b'])).toEqual([])
  const repeated = [note('a'), note('b', { text: ' LINE   a ' })]
  expect(select(repeated)).toHaveLength(1)
  expect(select(repeated, ['a'])).toEqual([])
  expect(select([note('a', { noLetter: true }), repeated[1]])).toEqual([])
  expect(select([note('a', { createdAt: now - 7 * day })])).toHaveLength(1)
})

test('offline previews are stable within a day and rotate equally rated entries', () => {
  const notes = Array.from({ length: 20 }, (_, i) => note('item' + i))
  expect(select(notes)).toEqual(passages(notes, [book], now + 1000, zone, ['b']))
  expect(select(notes)).not.toEqual(passages(notes, [book], now + day, zone, ['b']))
})

test('HTML escapes notebook data, text keeps it, links are canonical, empty renders fail', () => {
  const text = '<script>bad()</script> & "data"\nnext'
  const mail = renderLetter(select([note('q:1', { text, loc: "A's" })]), '2026-12-24', 'https://books.example', 'stop')
  expect(mail.html).not.toContain('<script>')
  expect(mail.html).toContain('&lt;script&gt;bad()&lt;/script&gt; &amp; &quot;data&quot;')
  expect(mail.html).toContain('Maps &amp; &lt;Places&gt;')
  expect(mail.html).toContain('A&#39;s')
  expect(mail.text).toContain(text)
  for (const body of [mail.html, mail.text]) {
    expect(body).toContain('https://books.example/#/original/q%3A1')
    expect(body).toContain('https://books.example/#/unsubscribe/stop')
  }
  expect(() => renderLetter([], '2026-12-24', '', '')).toThrow()
})

test('daily review does not use a quote twice for its connection', () => {
  const notes = Array.from({ length: 12 }, (_, i) => note(String(i), { text: 'overlapping themes in books', bookId: i % 2 ? 'a' : 'b' }))
  const ids = dailyNine(notes, now, () => 0).flatMap(x => x.ids)
  expect(new Set(ids).size).toBe(ids.length)
})

// Synthetic environment, private in-memory Blob and a recording transport. No real requests.
const env = {
  LIBRARY_ID: 'library', LIBRARY_ORIGIN: 'https://books.example', LIBRARY_ACCESS_KEY: 'k'.repeat(32),
  LIBRARY_PROTECTED: 'true', VERCEL_ENV: 'production',
  LETTER_ENABLED: 'true', LETTER_FROM: 'from@example.test', LETTER_TO: 'to@example.test',
  LETTER_LIBRARY: 'library', LETTER_ORIGIN: 'https://books.example',
  CRON_SECRET: 'c'.repeat(32), LETTER_OWNER_KEY: 'o'.repeat(32), RESEND_API_KEY: 'fake'
}
const schedule = { action: 'enable', consent: true, sources: ['b'], zone, time: '08:00', library: 'library' }
function fixture(notes = [note('q')]) {
  const files = new Map<string, { text: string; etag: string }>()
  const items = Object.fromEntries([['books/b', { r: book }], ...notes.map(r => ['notes/' + r.id, { r }])])
  files.set('library.json', { text: JSON.stringify({ items, seq: 0, lib: 'library' }), etag: '0' })
  let revision = 0
  const io = {
    keep: async () => {},
    read: async (file: string, etag?: string) => {
      const row = files.get(file)
      return !row ? null : row.etag === etag ? 'same' as const : { ...row }
    },
    write: async (file: string, text: string, etag?: string) => {
      if (files.get(file)?.etag !== etag) return null
      const version = String(++revision)
      files.set(file, { text, etag: version })
      return version
    }
  }
  const transport = vi.fn(async (_url: Parameters<typeof fetch>[0], _options?: RequestInit) => Response.json({ id: 'accepted' }))
  const cookie = login(io, new Request(env.LIBRARY_ORIGIN + '/api/login', { method: 'POST', headers: { origin: env.LIBRARY_ORIGIN },
    body: new URLSearchParams({ key: env.LIBRARY_ACCESS_KEY }) }), env, now).then((r: Response) => r.headers.get('set-cookie')!)
  const post = async (body: object, key = env.LETTER_OWNER_KEY, origin = env.LETTER_ORIGIN, config = env) =>
    letterRoute(io, new Request(origin, { method: 'POST', headers: { 'x-mnemosyne': '1', 'x-letter-owner': key, origin,
      cookie: key ? (await cookie).split(';')[0] : '' }, body: JSON.stringify(body) }), config, now, transport)
  const read = async () => (await post({ action: 'read' })).json()
  const enable = async (overrides = {}) => post({ ...schedule, revision: (await read()).revision, ...overrides })
  const run = async (at = now, patch = {}, auth = env.CRON_SECRET) => letterRoute(io, new Request(env.LETTER_ORIGIN,
    { headers: { authorization: 'Bearer ' + auth } }), { ...env, ...patch }, at, transport)
  return { io, files, transport, post, read, enable, run, cookie }
}

test('off by default, separate admin and scheduler permissions, validates time, zones, sources and consent', async () => {
  const { run, post, transport, enable, files } = fixture()
  await run()
  expect((await post({ action: 'read' }, 'wrong')).status).toBe(403)
  expect((await post({ action: 'read' }, env.LETTER_OWNER_KEY, 'https://elsewhere.test')).status).toBe(403)
  expect((await post({ action: 'available' }, '')).status).toBe(401)
  for (const patch of [{ time: '24:00' }, { zone: 'invalid' }, { sources: [] }, { consent: false }]) {
    expect((await enable(patch)).status).toBe(400)
  }
  expect(files.has('letter.json')).toBe(false)
  await enable()
  expect((await run(now, {}, env.LETTER_OWNER_KEY)).status).toBe(403)
  for (const patch of [{ LETTER_ENABLED: '' }, { LETTER_TO: 'other@example.test' }, { LETTER_ORIGIN: 'https://other.test' },
    { LIBRARY_PROTECTED: 'false' }, { VERCEL_ENV: 'preview' }, { LIBRARY_ACCESS_KEY: '' }, { LIBRARY_ID: 'other' },
    { RESEND_API_KEY: '' }, { LETTER_LIBRARY: 'other' }, { LETTER_TO: 'bad,email@example.test' }]) await run(now, patch)
  files.get('library.json')!.text = JSON.stringify({ lib: 'replaced', items: {} })
  await run()
  expect(transport).not.toHaveBeenCalled()
})

test('due window, concurrent claims, schedule edits and 30-day cooldown', async () => {
  const { enable, run, transport, files } = fixture([note('yes'), note('private', { bookId: undefined }), note('hidden', { noLetter: true })])
  await enable({ to: 'attacker@example.test' })
  await run(now - 1)
  await run(now + 91 * 60000)
  expect(transport).not.toHaveBeenCalled()
  await Promise.all([run(), run(), run()])
  await enable({ time: '08:15' })
  await run(now + 15 * 60000)
  await run(now + day + 15 * 60000)
  expect(transport).toHaveBeenCalledTimes(1)
  const [url, options] = transport.mock.calls[0]
  expect(url).toBe('https://api.resend.com/emails')
  expect(options?.headers).toMatchObject({ 'Idempotency-Key': 'letter/library/2026-12-24' })
  const mail = JSON.parse(String(options?.body))
  expect(mail.to).toEqual([env.LETTER_TO])
  expect(mail.text).toContain('Line yes')
  expect(mail.text).not.toMatch(/private|hidden/)
  expect(files.get('letter.json')!.text).not.toContain('Line yes')
  await run(now + 31 * day + 15 * 60000)
  expect(transport).toHaveBeenCalledTimes(2)
})

test('no empty sends, no false acceptance or retry on failure', async () => {
  const empty = fixture([])
  await empty.enable()
  await empty.run()
  expect(empty.transport).not.toHaveBeenCalled()
  const { enable, run, transport } = fixture()
  await enable()
  transport.mockRejectedValueOnce(new Error('private details'))
  const r = await run()
  expect(r.status).toBe(503)
  expect(await r.text()).not.toContain('private details')
  expect(await (await run()).json()).toEqual({ accepted: false })
  expect(transport).toHaveBeenCalledTimes(1)
})

test('pause, stale edits, token-only unsubscribe and resubscribe preserve daily claim', async () => {
  const { post, enable, run, transport, files } = fixture()
  const { revision } = await (await enable()).json()
  expect((await post({ action: 'pause', revision })).status).toBe(200)
  expect((await post({ ...schedule, revision })).status).toBe(409)
  await run()
  expect(transport).not.toHaveBeenCalled()
  await enable()
  await run()
  const token = JSON.parse(files.get('letter.json')!.text).subscription.stop
  expect((await post({ action: 'unsubscribe', token: 'x' }, '')).status).toBe(403)
  expect(await (await post({ action: 'unsubscribe', token }, '')).json()).toEqual({ status: 'off' })
  await run(now + day)
  await enable()
  expect((await post({ action: 'unsubscribe', token }, '')).status).toBe(403)
  await run()
  expect(transport).toHaveBeenCalledTimes(1)
})

test('spring gap catches up, autumn repeated hour runs once', async () => {
  const spring = fixture([note('q', { createdAt: Date.parse('2025-01-01') })])
  await spring.enable({ time: '02:30' })
  await spring.run(Date.parse('2026-03-08T07:00Z'))
  expect(spring.transport).toHaveBeenCalledTimes(1)
  const autumn = fixture([note('q', { createdAt: Date.parse('2025-01-01') })])
  await autumn.enable({ time: '01:30' })
  await autumn.run(Date.parse('2026-11-01T05:30Z'))
  await autumn.run(Date.parse('2026-11-01T06:30Z'))
  expect(autumn.transport).toHaveBeenCalledTimes(1)
})

test('an intervening edit to either file cancels the pending request', async () => {
  for (const file of ['library.json', 'letter.json']) {
    const { files, io, enable, run, transport, read } = fixture()
    await enable()
    const write = io.write
    io.write = async (...args) => {
      const v = await write(...args)
      files.get(file)!.etag = 'changed'
      return v
    }
    await run()
    expect(transport).not.toHaveBeenCalled()
    expect(await read()).toMatchObject({ outcome: { result: 'changed' }, recent: [] })
  }
})

test('exclusion, snooze and explicit restore merge independently of text in either write order', async () => {
  const edit = note('n', { text: 'new version', updatedAt: now + 500 })
  for (const hidden of [note('n', { noLetter: true, letterAt: 12 }), note('n', { letterAfter: now + day, snoozedAt: 12 })]) {
    for (const pair of [[hidden, edit], [edit, hidden]]) {
      const { io, enable, run, transport } = fixture([])
      const save = (r: Note) => push(io, [{ t: 'notes', r }], 'today', 'library')
      await save(pair[0]); await save(pair[1])
      const merged = mergeNote(pair[0], pair[1])
      expect(merged).toMatchObject({ text: 'new version', ...inheritChoice(hidden) })
      const stored = (await pull(io)).items.find((x: any) => x.t === 'notes').r
      expect(stored).toMatchObject(merged)
      await enable(); await run()
      expect(transport).not.toHaveBeenCalled()
      const restored = note('n', { letterAt: 13, snoozedAt: 13, noLetter: false, letterAfter: 0 })
      await save(restored); await save(hidden)
      const result = (await pull(io)).items.find((x: any) => x.t === 'notes').r
      expect(result).toMatchObject({ letterAt: 13, noLetter: false, text: 'new version', letterAfter: 0 })
      expect(mergeNote(merged, restored)).toEqual(result)
      await run(now + day)
      expect(transport).toHaveBeenCalledTimes(1)
    }
  }
  expect(mergeNote(note('n', { noLetter: true }), edit).noLetter).toBe(true)
  expect(mergeNote(note('n', { noLetter: true, letterAt: 15 }), note('n', { snoozedAt: 16, letterAfter: now + day })))
    .toMatchObject({ noLetter: true, letterAfter: now + day })
  expect(mergeNote(note('n', { letterAt: 10 }), note('n', { letterAt: 10, noLetter: true })).noLetter).toBe(true)
  expect(select([note('derived', inheritChoice(note('page', { kind: 'page', noLetter: true })))])).toEqual([])
  expect(select([note('source', { kind: 'page', noLetter: true }), note('older', { links: ['source'] })])).toEqual([])
})

test('all available anniversary slots take priority, and ordinary notes get a chance', () => {
  const anniversary = Array.from({ length: 3 }, (_, i) => note('a' + i, { createdAt: now - 365 * day }))
  expect(select([...anniversary, note('p', { kind: 'page' }), note('t', { kind: 'thought' })]).every(p => p.anniversary)).toBe(true)
  const pile = Array.from({ length: 240 }, (_, i) => note('n' + i, { fav: i < 120 ? 1 : 0 }))
  const ids = new Set<string>()
  const days: string[][] = []
  for (let i = 0; i < 365; i++) {
    const result = passages(pile, [book], now + i * day, zone, ['b'], days.slice(-30).flat())
    expect(result.some(p => Number(p.id.slice(1)) >= 120)).toBe(true)
    result.forEach(p => ids.add(p.id))
    days.push(result.map(p => p.id))
  }
  expect(ids.size).toBeGreaterThan(200)
})

test.each(['23:46', '23:50', '23:59'])('late slot %s belongs to yesterday at midnight', async time => {
  const { enable, run, transport } = fixture([note('one')])
  await enable({ time })
  await run(Date.parse('2026-12-25T04:45Z'))
  expect(transport).not.toHaveBeenCalled()
  await run(Date.parse('2026-12-25T05:00Z'))
  await run(Date.parse('2026-12-25T05:15Z'))
  expect(transport).toHaveBeenCalledTimes(1)
  expect(transport.mock.calls[0][1]?.headers).toMatchObject({ 'Idempotency-Key': 'letter/library/2026-12-24' })
})

test.each(['pause', 'unsubscribe'])('owner %s ignores a stale revision and retries a concurrent write', async action => {
  const { enable, run, post, io, read } = fixture()
  const { revision } = await (await enable()).json()
  await run()
  const write = io.write
  let conflicts = 2
  io.write = async (...args) => conflicts-- > 0 ? null : write(...args)
  expect((await post({ action, revision })).status).toBe(200)
  expect((await read()).status).toBe(action === 'pause' ? 'paused' : 'off')
  expect((await post({ ...schedule, revision })).status).toBe(409)
})

test('private outcomes release rejected picks, pause after three rejections and never leak a mailbox', async () => {
  const { run, enable, transport, read } = fixture()
  await enable()
  transport.mockImplementation(async () => new Response('mailbox details', { status: 403 }))
  for (let i = 0; i < 5; i++) await run(now + i * day)
  expect(transport).toHaveBeenCalledTimes(3)
  const status = await read()
  expect(status).toMatchObject({ status: 'paused', autoPaused: true, recent: [], outcome: { result: 'rejected', code: 403, day: '2026-12-26' } })
  expect(JSON.stringify(status)).not.toMatch(/mailbox details|@|Line q/)
})

test('unknown outcomes retain claims, changed and empty outcomes do not use up passages', async () => {
  for (const code of [408, 500, 200]) {
    const { enable, run, read, transport } = fixture()
    await enable()
    transport.mockResolvedValueOnce(new Response('invalid', { status: code }))
    await run(); await run()
    expect(transport).toHaveBeenCalledTimes(1)
    expect(await read()).toMatchObject({ recent: ['q'], outcome: { result: 'unknown', code } })
  }
  const empty = fixture([])
  await empty.enable(); await empty.run()
  expect(await empty.read()).toMatchObject({ recent: [], outcome: { result: 'empty' } })
  const sent = fixture()
  await sent.enable(); await sent.run()
  expect(await sent.read()).toMatchObject({ outcome: { result: 'accepted', code: 200 } })
  const token = JSON.parse(sent.files.get('letter.json')!.text).subscription.stop
  expect(await (await sent.post({ action: 'unsubscribe', token }, '', env.LIBRARY_ORIGIN, { ...env, LETTER_ENABLED: '' })).json()).toEqual({ status: 'off' })
})

test('shared endpoints require an unexpired host and library-bound session, even with the public app header', async () => {
  const { cookie, io, files } = fixture()
  const setCookie = await cookie
  expect(setCookie).toMatch(/^__Host-mnemosyne=.+; Path=\/; Secure; HttpOnly; SameSite=Strict/)
  const start = async (origin = env.LIBRARY_ORIGIN, key = env.LIBRARY_ACCESS_KEY) =>
    login(io, new Request(env.LIBRARY_ORIGIN + '/api/login', { method: 'POST', headers: { origin }, body: new URLSearchParams({ key }) }), env)
  expect((await start('https://elsewhere.example')).status).toBe(403)
  expect((await start(env.LIBRARY_ORIGIN, 'bad')).status).toBe(401)
  const live = (await start()).headers.get('set-cookie').split(';')[0]
  const guard = async (value: string, patch = {}, url = env.LIBRARY_ORIGIN, lib = env.LIBRARY_ID) => {
    const req = new Request(url + '/api/media', { headers: { 'x-mnemosyne': '1', 'x-library': lib, cookie: value } })
    return (await authorized(io, req, { ...env, ...patch }, () => new Response('ok'))).status
  }
  expect(await guard('')).toBe(401)
  expect(await guard(live)).toBe(200)
  expect(await guard(live, {}, 'https://other.example')).toBe(401)
  expect(await guard(live, { LIBRARY_ID: 'other' })).toBe(401)
  expect(await guard(live, { LIBRARY_ACCESS_KEY: '' })).toBe(503)
  expect(await guard(live, {}, env.LIBRARY_ORIGIN, 'other')).toBe(409)
  for (const [key, value] of files) if (key.startsWith('sessions/')) value.text = JSON.stringify({ ...JSON.parse(value.text), expires: 1 })
  expect(await guard(live)).toBe(401)
})

test('missing and replacement libraries never receive a stale push or disclose records', async () => {
  const { io, files } = fixture()
  const call = (body: object) => syncRoute(io, new Request('https://books.example/api/sync', {
    method: 'POST', headers: { 'x-mnemosyne': '1' }, body: JSON.stringify(body)
  }), 'library')
  const before = files.get('library.json')!.text
  expect(await (await call({})).json()).toEqual({ lib: 'library', identify: true })
  expect(await (await call({ lib: 'library' })).json()).toMatchObject({ merges: true })
  expect((await call({ lib: 'another' })).status).toBe(409)
  const list = [{ t: 'notes', r: note('local') }]
  expect((await call({ push: list })).status).toBe(409)
  expect(files.get('library.json')!.text).toBe(before)
  for (const missing of [false, true]) {
    if (missing) files.delete('library.json')
    else files.get('library.json')!.text = JSON.stringify({ lib: 'replacement', seq: 0, items: {} })
    expect((await call({ lib: 'library', push: list })).status).toBe(409)
    expect((await call({ lib: 'library' })).status).toBe(409)
    expect(files.has('library.json')).toBe(!missing)
  }
})

test.each([
  ['winter', '2027-01-15', ['2027-01-15T13:00', '2027-01-16T13:00', '2027-01-17T13:00']],
  ['spring change', '2027-03-13', ['2027-03-13T13:00', '2027-03-14T12:00', '2027-03-15T12:00']],
  ['autumn change', '2027-11-06', ['2027-11-06T12:00', '2027-11-07T13:00', '2027-11-08T13:00']]
])('08:00 in Toronto arrives once a day on the first quarter-hour check, %s', async (_, from, expected) => {
  const many = Array.from({ length: 12 }, (_, i) => note('n' + i, { text: 'Entry ' + i, createdAt: Date.parse('2025-02-02') }))
  const { enable, run, transport } = fixture(many)
  expect((await enable({ zone: 'America/Toronto', time: '08:00' })).status).toBe(200)
  const sent: string[] = [], start = Date.parse(from + 'T05:00Z')
  for (let at = start; at < start + 3 * day; at += 15 * 60000) {
    const before = transport.mock.calls.length
    await Promise.all([run(at + 20000), run(at + 20000)]) // the platform may deliver one tick twice
    if (transport.mock.calls.length > before) sent.push(new Date(at).toISOString().slice(0, 16))
  }
  expect(sent).toEqual(expected)
  expect(transport).toHaveBeenCalledTimes(3)
})

test('a card due later today is ready in the morning, by the calendar of the chosen zone', () => {
  const late = note('late', { due: Date.parse('2026-12-24T23:00Z'), seenAt: now - 9 * day })
  expect(select([late])).toHaveLength(1)
  expect(passages([late], [book], Date.parse('2026-12-24T04:00Z'), zone, ['b'])).toEqual([])
})
