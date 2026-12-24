import { afterEach, expect, test, vi } from 'vitest'
import { io } from '../api/_blob.js'
import { POST as sync } from '../api/sync.js'
import { GET as readMedia, PUT as writeMedia } from '../api/media.js'
import { GET as key, POST as subscribe, DELETE as unsubscribe } from '../api/reminders.js'
import { GET as remind } from '../api/remind.js'
import { GET as send, POST as manage } from '../api/letter.js'
import { GET as form, POST as login } from '../api/login.js'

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
