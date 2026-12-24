import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { json, ours } from './_store.js'

export const digest = s => createHash('sha256').update(s).digest('hex')
export const secret = (a, b) => !!a && !!b && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const cookie = '__Host-mnemosyne'
const lifetime = 7 * 86400

// The whole installation belongs to one library. There is no open fallback
// for an unconfigured deployment or a preview pointing at production storage.
export function installation(env) {
  const { LIBRARY_ORIGIN: origin, LIBRARY_ID: lib, LIBRARY_ACCESS_KEY: key } = env
  if (!/^https:\/\/[a-z0-9.-]+$/.test(origin ?? '') || !/^[\w-]{1,80}$/.test(lib ?? '') ||
    !/^[\x21-\x7e]{32,256}$/.test(key ?? '') || [env.LETTER_OWNER_KEY, env.CRON_SECRET, env.RESEND_API_KEY].includes(key)) return
  return { origin, lib, key, scope: digest(JSON.stringify([origin, lib, key])) }
}

export function sameSite(req, site) {
  return !!site && new URL(req.url).origin === site.origin &&
    (req.method === 'GET' ? !req.headers.has('origin') || req.headers.get('origin') === site.origin : req.headers.get('origin') === site.origin)
}

// Vercel calls scheduled jobs on the generated hostname of the live deployment, not on the canonical origin. Accept that one
// exact name, as the platform reports it, for scheduled jobs only. Browser routes and every link stay on the canonical origin.
function deployment(req, env) {
  return env.VERCEL_ENV === 'production' && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(env.VERCEL_URL ?? '') &&
    new URL(req.url).origin === 'https://' + env.VERCEL_URL && !req.headers.has('origin')
}
export function scheduled(req, env) {
  const site = installation(env)
  return req.method === 'GET' && !!site && env.CRON_SECRET?.length >= 32 &&
    secret(req.headers.get('authorization'), 'Bearer ' + env.CRON_SECRET) && (sameSite(req, site) || deployment(req, env))
}

const sessionPath = token => 'sessions/' + digest(token) + '.json'
const tokenOf = req => req.headers.get('cookie')?.match(/(?:^|;\s*)__Host-mnemosyne=([a-f0-9]{64})(?:;|$)/)?.[1]

export async function signedIn(io, req, site, at = Date.now()) {
  const token = tokenOf(req)
  if (!token || !ours(req) || !sameSite(req, site)) return false
  const record = await io.read(sessionPath(token))
  if (!record) return false
  const session = JSON.parse(record.text)
  return session.scope === site.scope && session.expires > at
}

export async function authorized(io, req, env, run, requireLibrary = true) {
  const site = installation(env)
  if (!site) return json({ error: 'Shared access is not configured' }, 503)
  try {
    if (!await signedIn(io, req, site)) return json({ error: 'Sign in again' }, 401)
    if (requireLibrary && req.headers.get('x-library') !== site.lib) return json({ error: 'Library changed' }, 409)
    return await run(site)
  } catch { return json({ error: 'Shared library unavailable' }, 503) }
}

const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff' }

function form(message = '', status = 200) {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign in · Mnemosyne</title><style>body{font:17px/1.5 system-ui;background:#eceef1;color:#161d3a;margin:5vh auto;padding:18px;max-width:440px}
main{background:white;border-radius:22px;padding:24px}h1{font:32px Georgia,serif}input,button{font:inherit;padding:12px;width:100%;box-sizing:border-box;border-radius:12px;margin:8px 0 16px}button{background:#27408f;color:white;border:0}a{color:#27408f}</style>
<main><h1>Sign in to Mnemosyne</h1><p>Use the library access key on a trusted device. This device will keep an offline copy even after you sign out.</p>
<p role="alert">${message}</p><form method="post" action="/api/login"><label>Library access key<input type="password" name="key" required autocomplete="current-password" maxlength="256"></label>
<button>Sign in</button></form><a href="/#/settings">Return to offline notes</a></main></html>`, { status, headers })
}

function redirect(token) {
  return new Response(null, { status: 303, headers: { ...headers, Location: '/#/settings',
    'Set-Cookie': cookie + '=' + token + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + (token ? lifetime : 0) } })
}

export async function login(io, req, env, at = Date.now()) {
  const site = installation(env)
  if (!sameSite(req, site)) return json({ error: 'Shared access unavailable here' }, 403)
  if (req.method === 'GET') return form()
  if (req.method !== 'POST' || !req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) return json({}, 400)
  try {
    const fields = new URLSearchParams(await req.text())
    if (fields.has('logout')) {
      const token = tokenOf(req)
      if (token) {
        const path = sessionPath(token), current = await io.read(path)
        if (current && !await io.write(path, '{}', current.etag)) throw new Error()
      }
      return redirect('')
    }
    if (!secret(fields.get('key'), site.key)) return form('Check the access key and try again.', 401)
    const token = randomBytes(32).toString('hex')
    if (!await io.write(sessionPath(token), JSON.stringify({ scope: site.scope, expires: at + lifetime * 1000 }))) throw new Error()
    return redirect(token)
  } catch { return form('Could not change your session. Your local edits are safe. Try again.', 503) }
}
