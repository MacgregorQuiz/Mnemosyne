import { expect, test } from 'vitest'
import { inOrder, pace, progress, readDays, spells } from './habit'
import { layOut, parseSaid, saidPage } from './spoken'
import { tidySpeech } from './smart'
// @ts-expect-error plain JavaScript, shared with the server
import { message, pushRoute, remind } from '../api/_remind.js'
const T = new Date(2026, 11, 23, 20).getTime(), day = (d: number, h = 9) => new Date(2026, 11, 23 - d, h).getTime(), s = (d: number, m: number): any => ({ id: 's' + d, bookId: 'b', startedAt: day(d), endedAt: day(d) + m * 6e4, pausedMs: 0 }), q = (d: number, x: any = {}): any => ({ id: 'q' + d, kind: 'quote', origin: 'kindle', bookId: 'b', text: 'x', createdAt: day(d), ...x })
test('goal and weeks in a row', () => {
  const g = { minutes: 10, days: 3 }, d = readDays([s(0, 12), s(1, 4), ...[4, 5, 6, 11, 12, 13, 25].map(x => s(x, 15))], [], T), p = progress(d, g, T)
  expect(p.done).toBe(1); expect(p.today).toBe(12 * 6e4); expect(p.run).toBe(2); expect(p.away).toBe(0); expect(p.week[3].today).toBe(true); expect(progress(new Map(), g, T)).toMatchObject({ done: 0, run: 0, away: -1 })
})
test('stretches and gaps, with old highlights', () => {
  const d = readDays([s(1, 20), s(5, 20)], [q(40), q(43), q(3, { createdAt: day(3) + 7 })], T); expect(d.size).toBe(4)
  const l = spells(d, T); expect(l.map(x => [x.on, x.days])).toEqual([[true, 2], [false, 34], [true, 2]]); expect(spells(d, T + 20 * 864e5)[0]).toMatchObject({ on: false, days: 21 }); expect(spells(new Map(), T)).toEqual([]); expect(pace(d, T)).toEqual({ now: 6e5, before: 0 })
})
test('book order', () => { const n = (id: string, loc?: string, parentId?: string): any => ({ id, loc, parentId, createdAt: +id }); expect(inOrder([n('1', 'Page 90'), n('2', 'Page 9'), n('3', undefined, '1'), n('4')], 'place').map(x => x.id)).toEqual(['2', '1', '3', '4']) })
test('spoken layout', () => {
  expect(parseSaid('He says, quote, the obstacle is the way. End quote. New paragraph. I agree with that.')).toEqual([{ quote: false, text: 'He says' }, { quote: true, text: 'The obstacle is the way.' }, { quote: false, text: 'I agree with that.' }])
  expect(parseSaid('My favourite quote is long.')).toHaveLength(1)
  const v = { type: 'voice', attrs: { id: 'v' } }, w = (text: string) => ({ type: 'text', text }), p = { type: 'paragraph', content: [w('Before.'), v, w(' After.')] }
  const o = layOut(p, 'v', parseSaid('One. New paragraph, two.'))!; expect(o.map(x => x.content!.map(c => c.text).join(''))).toEqual(['Before. One.', 'Two.', 'After.']); expect(layOut(p, 'v', parseSaid('Only this.'))).toBeNull()
  expect(layOut({ type: 'paragraph', content: [v] }, 'v', parseSaid('Quote be brief end quote'))!.map(x => x.type)).toEqual(['blockquote', 'paragraph'])
  expect(saidPage('Page 42. The mind adapts.')).toEqual({ text: 'The mind adapts.', loc: 'Page 42' }); expect(saidPage('The mind adapts, page 42.')).toEqual({ text: 'The mind adapts.', loc: 'Page 42' }); expect(saidPage('A page 3 times.')).toEqual({ text: 'A page 3 times.' })
  expect(tidySpeech('And, you know, it was, like, really good, yeah. Yeah, I like it, you know.', true)).toBe('And it was really good. I like it.'); expect(tidySpeech('I like, you know, Seneca')).toContain('you know')
})
const mem = (lib: any) => { const f = new Map<string, any>([['library.json', { v: JSON.stringify({ items: lib }), e: 'l' }]]); let n = 0; return { f, read: async (p: string) => { const x = f.get(p); return x ? { text: x.v, etag: x.e } : null }, write: async (p: string, t: string, e?: string) => { if (f.get(p)?.e !== e) return null; f.set(p, { v: t, e: 'e' + ++n }); return 'e' + n } } }
const box = () => { const out: any[] = []; return { out, newKeys: () => ({ publicKey: 'pub', privateKey: 'SECRET' }), send: async (sub: any, m: any) => { out.push(m); return /gone/.test(sub.endpoint) ? 'gone' : 'ok' } } }
const req = (b: any, method = 'POST') => new Request('http://x/api/reminders', { method, headers: { 'x-mnemosyne': '1' }, body: method === 'GET' ? undefined : JSON.stringify(b) }), sub = (e = 'https://web.push.apple.com/x') => ({ device: 'dev-1', time: '20:00', tz: 'America/Toronto', sub: { endpoint: e, keys: { p256dh: 'a', auth: 'b' } } })
const at = (iso: string) => Date.parse(iso + '-05:00'), lib = (...ss: [string, number][]) => ({ 'books/b': { r: { id: 'b', title: 'Meditations', status: 'reading' } }, ...Object.fromEntries(ss.map(([d, m], i) => ['sessions/' + i, { r: { id: 'x' + i, bookId: 'b', startedAt: at(d), endedAt: at(d) + m * 6e4, pausedMs: 0 } }])) })
test('reminder goes out once, only when needed', async () => {
  const io = mem(lib(['2026-12-18T09:00', 20])), p = box(); expect((await pushRoute(io, p, req(sub()))).status).toBe(200)
  await remind(io, p, at('2026-12-23T19:45')); expect(p.out).toHaveLength(0); await Promise.all([remind(io, p, at('2026-12-23T20:00')), remind(io, p, at('2026-12-23T20:00'))]); await remind(io, p, at('2026-12-23T20:15')); expect(p.out).toHaveLength(1); expect(p.out[0]).toMatchObject({ title: 'Back to Meditations?', body: 'It has been 5 days. 10 minutes is enough to start again.' })
  await remind(io, p, at('2026-12-24T20:00')); expect(p.out).toHaveLength(2)
  const io2 = mem(lib(['2026-12-23T09:00', 20])), p2 = box(); await pushRoute(io2, p2, req(sub())); await remind(io2, p2, at('2026-12-23T20:00')); expect(p2.out).toHaveLength(0)
})
test('Sunday looks back; a stuck timer is mentioned once; dead addresses go', async () => {
  expect(message(lib(['2026-12-22T09:00', 60], ['2026-12-24T09:00', 45], ['2026-12-15T09:00', 30]), 'America/Toronto', at('2026-12-27T20:00'))).toMatchObject({ title: 'Your week: 1 h 45 min', body: '2 days of reading and 0 notes. The week before was 30 min.' })
  const io = mem({ 'sessions/o': { r: { id: 'o', bookId: 'b', startedAt: at('2026-12-23T08:00'), pausedMs: 0 } } }), p = box(); await pushRoute(io, p, req(sub('https://web.push.apple.com/gone'))); await remind(io, p, at('2026-12-23T12:00')); await remind(io, p, at('2026-12-23T12:15')); expect(p.out.map(x => x.title)).toEqual(['Still reading?']); expect(JSON.parse(io.f.get('reminders.json').v).subs).toEqual({})
})
test('reminder addresses are checked and the key stays put', async () => {
  const io = mem({}), p = box(); for (const e of ['http://web.push.apple.com/x', 'https://evil.example/x', 'https://push.apple.com.evil.example/x', 'https://127.0.0.1/']) expect((await pushRoute(io, p, req(sub(e)))).status).toBe(400)
  expect((await pushRoute(io, p, req({ ...sub(), tz: 'Nowhere/X' }))).status).toBe(400); const r = await (await pushRoute(io, p, req(null, 'GET'))).text(); expect(r).toBe('{"key":"pub"}')
})

test('a late reminder runs once after midnight for the scheduled day', async () => {
  const io = mem({}), p = box()
  await pushRoute(io, p, req({ ...sub(), time: '23:59' }))
  await remind(io, p, at('2026-12-23T23:45'))
  expect(p.out).toHaveLength(0)
  await remind(io, p, at('2026-12-24T00:00'))
  await remind(io, p, at('2026-12-24T00:15'))
  expect(p.out).toHaveLength(1)
  expect(JSON.parse(io.f.get('reminders.json').v).subs['dev-1'].sent).toBe('2026-12-23')
})
