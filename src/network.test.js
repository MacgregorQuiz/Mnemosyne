import { expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { authorized, login } from '../api/_access.js'
import { syncRoute } from '../api/_store.js'
import { letterRoute } from '../api/_letter.js'

// Reserved test hosts only. The transport rewrites the destination even if interception fails.
test('auth, interrupted sync, retry, private rejection and next-day delivery over intercepted HTTP', async () => {
  const origin = 'https://library.example.test', provider = 'https://mail.example.test/emails'
  const env = {
    LIBRARY_ORIGIN: origin, LIBRARY_ID: 'local', LIBRARY_ACCESS_KEY: 'a'.repeat(32),
    LETTER_ORIGIN: origin, LETTER_LIBRARY: 'local', LETTER_OWNER_KEY: 'b'.repeat(32),
    LIBRARY_PROTECTED: 'true', LETTER_ENABLED: 'true', VERCEL_ENV: 'production',
    LETTER_TO: 'to@example.test', LETTER_FROM: 'from@example.test', RESEND_API_KEY: 'test', CRON_SECRET: 'c'.repeat(32)
  }
  const day = 864e5
  let time = Date.now(), interrupt = true
  const date = offset => new Date(time + offset * day).toISOString().slice(0, 10)
  const keysDue = [0, 1].map(n => 'letter/local/' + date(n))
  const files = new Map([['library.json', { text: JSON.stringify({ lib: 'local', seq: 0, items: {} }), etag: '0' }]])
  const io = {
    read: async (file, etag) => files.has(file) && files.get(file).etag === etag ? 'same' : files.get(file),
    write: async (file, text, etag) => {
      if (files.get(file)?.etag !== etag) return null
      const version = crypto.randomUUID()
      files.set(file, { text, etag: version })
      return version
    },
    keep: async () => {}
  }
  const keys = []
  const transport = (_, options) => fetch(provider, options)
  const server = setupServer(
    http.post(origin + '/login', ({ request }) => login(io, request, env, time)),
    http.post(origin + '/sync', ({ request }) => {
      if (interrupt && request.headers.has('cookie')) { interrupt = false; return HttpResponse.error() }
      return authorized(io, request, env, site => syncRoute(io, request, site.lib), false)
    }),
    http.all(origin + '/letter', ({ request }) => letterRoute(io, request, env, time, transport)),
    http.post(provider, ({ request }) => {
      keys.push(request.headers.get('idempotency-key'))
      return keys.length === 1 ? HttpResponse.json({ message: 'private failure' }, { status: 429 }) : HttpResponse.json({ id: 'dry' })
    })
  )
  server.listen({ onUnhandledRequest: 'error' })
  try {
    const headers = { origin, 'x-mnemosyne': '1', 'x-letter-owner': env.LETTER_OWNER_KEY }
    const sign = key => fetch(origin + '/login', { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams({ key }) })
    const post = (path, body) => fetch(origin + path, { method: 'POST', headers, body: JSON.stringify(body) })
    const sync = () => post('/sync', { lib: 'local', push: [{ t: 'notes', r: {
      id: 'one', kind: 'thought', text: 'An offline edit', archived: 0, inbox: 0, createdAt: time - 30 * day, updatedAt: time
    } }] })
    expect((await sync()).status).toBe(401)
    expect((await sign('wrong')).ok).toBe(false)
    headers.cookie = (await sign(env.LIBRARY_ACCESS_KEY)).headers.get('set-cookie').split(';')[0]
    await expect(sync()).rejects.toThrow()
    expect((await sync()).ok).toBe(true)
    expect((await (await sync()).json()).seq).toBe(1)
    const read = async () => (await post('/letter', { action: 'read' })).json()
    const revision = (await read()).revision
    const result = await post('/letter', { action: 'enable', consent: true, library: 'local', time: new Date(time).toISOString().slice(11, 16), zone: 'UTC', sources: [''], revision })
    expect(result.ok).toBe(true)
    const run = () => fetch(origin + '/letter', { headers: { authorization: 'Bearer ' + env.CRON_SECRET } })
    expect((await run()).status).toBe(503)
    expect((await (await run()).json()).accepted).toBe(false)
    const outcome = await read()
    expect(outcome.outcome).toMatchObject({ result: 'rejected', code: 429 })
    expect(JSON.stringify(outcome)).not.toMatch(/private failure|@|offline edit/)
    time += day
    expect((await (await run()).json()).accepted).toBe(true)
    expect(keys).toEqual(keysDue)
  } finally { server.close() }
})
