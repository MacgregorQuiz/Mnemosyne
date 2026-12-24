import { afterEach, expect, test, vi } from 'vitest'
import { io } from '../api/_blob.js'
import { POST as sync } from '../api/sync.js'
import { GET as readMedia, PUT as writeMedia } from '../api/media.js'
import { GET as key, POST as subscribe, DELETE as unsubscribe } from '../api/reminders.js'
import { GET as remind } from '../api/remind.js'
import { GET as send, POST as manage } from '../api/letter.js'
import { GET as form, POST as login } from '../api/login.js'
import { login as signIn } from '../api/_access.js'
import { letterRoute } from '../api/_letter.js'

// Exercise the actual entry points without credentials or access to storage.
vi.mock('../api/_blob.js', () => ({ io: { read: vi.fn(), write: vi.fn() } }))
const origin = 'https://library.example.test'
const settings = {
  LIBRARY_ID: 'one', LIBRARY_ACCESS_KEY: 'a'.repeat(40), LIBRARY_ORIGIN: origin,
  CRON_SECRET: 'c'.repeat(40), LETTER_OWNER_KEY: 'm'.repeat(40), RESEND_API_KEY: '', LETTER_ENABLED: ''
}
function setup() {
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value)
}
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

test('no public API grants notebook access, including through an alias or a public app header', async () => {
  setup()
  for (const [method, run] of [['POST', sync], ['GET', readMedia], ['PUT', writeMedia],
    ['GET', key], ['POST', subscribe], ['DELETE', unsubscribe], ['GET', remind], ['GET', send], ['POST', manage]]) {
    const r = await run(new Request(origin, { method, headers: { origin, 'x-mnemosyne': '1', 'x-library': 'one' },
      ...(method === 'POST' ? { body: '{}' } : {}) }))
    expect([401, 403]).toContain(r.status)
  }
  expect((await form(new Request('https://alias.example.test/api/login'))).status).toBe(403)
  const cron = new Request(origin + '/api/letter', { headers: { authorization: 'Bearer ' + settings.CRON_SECRET } })
  expect(await (await send(cron)).json()).toEqual({ enabled: false })
  vi.stubEnv('LIBRARY_ACCESS_KEY', '')
  expect((await sync(new Request(origin, { method: 'POST' }))).status).toBe(503)
  expect(io.read).not.toHaveBeenCalled()
  expect(io.write).not.toHaveBeenCalled()
})

test('login uses a same-origin form, rotating the key expires sessions, sign-out revokes them', async () => {
  setup()
  const files = new Map()
  io.write.mockImplementation(async (path, text) => { files.set(path, { text, etag: 'version' }); return 'version' })
  io.read.mockImplementation(async path => files.get(path))
  const url = origin + '/api/login'
  const screen = await form(new Request(url))
  expect(screen.headers.get('referrer-policy')).toBe('same-origin')
  expect(screen.headers.get('cache-control')).toContain('no-store')
  const submit = (fields, cookie = '') => login(new Request(url, { method: 'POST', headers: { origin, cookie }, body: new URLSearchParams(fields) }))
  const response = await submit({ key: settings.LIBRARY_ACCESS_KEY })
  expect(response.status).toBe(303)
  const cookie = response.headers.get('set-cookie').split(';')[0]
  const check = () => manage(new Request(origin, { method: 'POST', headers: { cookie, origin, 'x-mnemosyne': '1' },
    body: JSON.stringify({ action: 'available' }) }))
  expect((await check()).status).toBe(200)
  vi.stubEnv('LIBRARY_ACCESS_KEY', 'b'.repeat(40))
  expect((await check()).status).toBe(401)
  vi.stubEnv('LIBRARY_ACCESS_KEY', settings.LIBRARY_ACCESS_KEY)
  expect((await submit({ logout: '1' }, cookie)).headers.get('set-cookie')).toContain('Max-Age=0')
  expect((await check()).status).toBe(401)
})

test.each([
  ['only the shared storage credential', { BLOB_READ_WRITE_TOKEN: 'synthetic', BLOB_STORE_ID: 'synthetic' }],
  ['every production setting copied by mistake', { ...settings, BLOB_READ_WRITE_TOKEN: 'synthetic', LIBRARY_PROTECTED: 'true',
    LETTER_ENABLED: 'true', LETTER_LIBRARY: 'one', LETTER_ORIGIN: origin, LETTER_TO: 'to@example.test', LETTER_FROM: 'from@example.test', RESEND_API_KEY: 'synthetic' }]
])('a branch preview with %s reads no storage and sends nothing', async (_, patch) => {
  for (const name of Object.keys(settings)) vi.stubEnv(name, '')
  for (const [name, value] of Object.entries({ ...patch, VERCEL_ENV: 'preview' })) vi.stubEnv(name, value)
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  try {
    const preview = 'https://branch-preview.example.test'
    for (const auth of [{}, { authorization: 'Bearer ' + settings.CRON_SECRET }]) {
      for (const [method, run, body] of [['POST', sync, '{}'], ['GET', readMedia], ['PUT', writeMedia, 'x'], ['GET', key],
        ['POST', subscribe, '{}'], ['DELETE', unsubscribe, '{}'], ['GET', remind], ['GET', send],
        ['POST', manage, '{"action":"read"}'], ['POST', manage, '{"action":"unsubscribe","token":"x"}'], ['GET', form],
        ['POST', login, new URLSearchParams({ key: settings.LIBRARY_ACCESS_KEY })]]) {
        const r = await run(new Request(preview + '/api/x?id=synthetic1&part=0', { method, body, headers: { origin: preview, 'x-mnemosyne': '1',
          'x-library': 'one', 'x-letter-owner': settings.LETTER_OWNER_KEY, cookie: '__Host-mnemosyne=' + 'a'.repeat(64), ...auth } }))
        if (r.status === 200) expect(await r.json()).toEqual({ enabled: false })
        else expect([401, 403, 503]).toContain(r.status)
      }
    }
    expect(io.read).not.toHaveBeenCalled()
    expect(io.write).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
  } finally { vi.unstubAllGlobals() }
})

const live = 'mnemosyne-abc123-team.vercel.app'
const cron = (host, { authorization = 'Bearer ' + settings.CRON_SECRET, method = 'GET', ...headers } = {}) =>
  new Request('https://' + host + '/api/x', { method, headers: { ...(authorization && { authorization }), ...headers } })

test('scheduled jobs run on the exact live deployment hostname, with the secret, in production only', async () => {
  setup()
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('VERCEL_URL', live)
  io.read.mockResolvedValue(null)
  for (const host of [live, 'library.example.test']) {
    expect(await (await send(cron(host))).json()).toEqual({ enabled: false })
    expect(await (await remind(cron(host))).json()).toEqual({ sent: 0 })
  }
  io.read.mockClear()
  const refused = async request => { for (const job of [send, remind]) expect((await job(request())).status).toBe(403) }
  for (const headers of [{ authorization: '' }, { authorization: 'Bearer wrong' }, { authorization: 'Bearer ' + 'x'.repeat(40) },
    { authorization: 'Bearer ' + settings.LETTER_OWNER_KEY }, { origin: 'https://' + live }, { origin: 'https://evil.example.test' }]) await refused(() => cron(live, headers))
  // Near misses, and hosts claimed only through a header.
  for (const host of ['mnemosyne-abc124-team.vercel.app', 'x.' + live, live + '.evil.example.test', 'evil-' + live, 'other.vercel.app', live + ':8443']) await refused(() => cron(host))
  await refused(() => cron('other.vercel.app', { 'x-forwarded-host': live, 'x-vercel-deployment-url': live, 'user-agent': 'vercel-cron/1.0' }))
  await refused(() => new Request('http://' + live + '/api/x', { headers: { authorization: 'Bearer ' + settings.CRON_SECRET } }))
  for (const [name, value] of [['VERCEL_ENV', 'preview'], ['VERCEL_ENV', ''], ['VERCEL_URL', ''], ['VERCEL_URL', 'https://' + live], ['VERCEL_URL', live + '/x'],
    ['CRON_SECRET', 'short'], ['LIBRARY_ID', ''], ['LIBRARY_ORIGIN', ''], ['LIBRARY_ACCESS_KEY', '']]) {
    vi.stubEnv(name, value)
    const request = () => cron(live, name === 'CRON_SECRET' ? { authorization: 'Bearer short' } : {})
    expect((await remind(request())).status).toBe(403)
    const r = await send(request())
    if (r.status === 200) { expect(name.startsWith('LIBRARY_')).toBe(true); expect(await r.json()).toEqual({ enabled: false }) } else expect(r.status).toBe(403)
    vi.stubEnv(name, { ...settings, VERCEL_ENV: 'production', VERCEL_URL: live }[name])
  }
  expect(io.read).not.toHaveBeenCalled()
  expect(io.write).not.toHaveBeenCalled()
})

test('browser routes stay closed on the deployment hostname, even with a valid session and the scheduler secret', async () => {
  setup()
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('VERCEL_URL', live)
  const files = new Map()
  io.write.mockImplementation(async (path, text) => { files.set(path, { text, etag: 'v' }); return 'v' })
  io.read.mockImplementation(async path => files.get(path))
  const signed = await login(new Request(origin + '/api/login', { method: 'POST', headers: { origin }, body: new URLSearchParams({ key: settings.LIBRARY_ACCESS_KEY }) }))
  const cookie = signed.headers.get('set-cookie').split(';')[0]
  files.set('library.json', { text: JSON.stringify({ lib: 'one', seq: 0, items: {} }), etag: 'l' })
  const at = (site, method, body) => new Request(site + '/api/x?id=synthetic1&part=0', { method, body, headers: { origin: site, cookie, 'x-mnemosyne': '1',
    'x-library': 'one', 'x-letter-owner': settings.LETTER_OWNER_KEY, authorization: 'Bearer ' + settings.CRON_SECRET } })
  expect((await sync(at(origin, 'POST', '{"lib":"one"}'))).status).toBe(200)
  io.read.mockClear()
  for (const [method, run, body] of [['POST', sync, '{"lib":"one"}'], ['GET', readMedia], ['PUT', writeMedia, 'x'], ['GET', key], ['POST', subscribe, '{}'],
    ['DELETE', unsubscribe, '{}'], ['POST', manage, '{"action":"read"}'], ['GET', form], ['POST', login, new URLSearchParams({ key: settings.LIBRARY_ACCESS_KEY })]]) {
    expect([401, 403]).toContain((await run(at('https://' + live, method, body))).status)
  }
  expect(io.read).not.toHaveBeenCalled()
})

test('a run on the deployment hostname mails one fixed recipient with canonical links, and only once enabled', async () => {
  const day = 864e5, now = Date.parse('2026-12-24T13:00Z')
  const env = { ...settings, VERCEL_ENV: 'production', VERCEL_URL: live, LIBRARY_PROTECTED: 'true', LETTER_ENABLED: 'true', LETTER_LIBRARY: 'one', LETTER_ORIGIN: origin,
    LETTER_FROM: 'onboarding@resend.dev', LETTER_TO: 'owner@example.test', RESEND_API_KEY: 'synthetic' }
  const files = new Map([['library.json', { etag: 'l', text: JSON.stringify({ lib: 'one', seq: 0, items: Object.fromEntries(Array.from({ length: 12 }, (_, i) =>
    ['notes/n' + i, { s: i, r: { id: 'n' + i, kind: 'quote', text: 'Synthetic ' + i, archived: 0, inbox: 0, links: [], createdAt: now - 40 * day, updatedAt: now - 40 * day } }])) }) }]])
  const store = { read: async (f, etag) => files.get(f)?.etag === etag && etag ? 'same' : files.get(f) ?? null,
    write: async (f, text, etag) => { if (files.get(f)?.etag !== etag) return null; const v = crypto.randomUUID(); files.set(f, { text, etag: v }); return v } }
  const sent = [], transport = async (url, options) => { sent.push({ url, ...JSON.parse(options.body) }); return Response.json({ id: 'mock' }) }
  const headers = { origin, 'x-mnemosyne': '1', 'x-letter-owner': env.LETTER_OWNER_KEY }
  const signed = await signIn(store, new Request(origin + '/api/login', { method: 'POST', headers, body: new URLSearchParams({ key: env.LIBRARY_ACCESS_KEY }) }), env, now)
  headers.cookie = signed.headers.get('set-cookie').split(';')[0]
  const post = async body => (await letterRoute(store, new Request(origin + '/api/letter', { method: 'POST', headers, body: JSON.stringify(body) }), env, now, transport)).json()
  const run = async (at, patch = {}) => (await letterRoute(store, cron(live), { ...env, ...patch }, at, transport)).json()
  expect(await run(now)).toEqual({ accepted: false }) // configured, but the owner has not opted in
  const { revision } = await post({ action: 'read' })
  expect((await post({ action: 'enable', consent: true, library: 'one', time: '08:00', zone: 'America/Toronto', sources: [''], revision, to: 'other@example.test' })).status).toBe('active')
  expect(await run(now, { LETTER_ENABLED: '' })).toEqual({ enabled: false })
  expect(sent).toHaveLength(0)
  expect(await run(now)).toEqual({ accepted: true })
  expect(await run(now + 15 * 60000)).toEqual({ accepted: false })
  expect(await (await letterRoute(store, cron('library.example.test'), env, now + 15 * 60000, transport)).json()).toEqual({ accepted: false })
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({ url: 'https://api.resend.com/emails', from: 'onboarding@resend.dev', to: ['owner@example.test'] })
  expect(sent[0].text + sent[0].html).toContain(origin + '/#/original/')
  expect(sent[0].text + sent[0].html).toContain(origin + '/#/unsubscribe/')
  expect(JSON.stringify(sent[0])).not.toContain(live)
})
