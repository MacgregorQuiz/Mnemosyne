import { digest, installation, sameSite, scheduled, secret, signedIn } from './_access.js'
import { scheduledDay } from './_remind.js'
import { json, ours } from './_store.js'
import { calendar, caption, displayDate, original, passages, reflection, validId } from '../src/letter.js'

const file = 'letter.json'
const recent = (history, at) => history.filter(h => at - h.at < 30 * 864e5)
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')

export function renderLetter(items, day, origin, token) {
  if (!items.length) throw new Error('No passages')
  const stop = origin + '/#/unsubscribe/' + encodeURIComponent(token)
  const title = 'From your notebook', date = displayDate(day)
  const link = (p) => origin + '/' + original(p)
  const { prompt, pair, label } = reflection(items, day)
  const related = pair?.map(i => items[i]) ?? []
  const text = [title, date, ...items.map(p => [caption(p), p.excerpt, p.context, 'Open original ' + link(p)].join('\n')), ...(label ? [label, ...related.map(p => p.context + ' ' + link(p))] : []), 'For reflection', prompt, 'Pause or unsubscribe ' + stop].join('\n\n')
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;background:#eceef1;color:#161d3a;font:15px/1.5 Arial,sans-serif">
<div style="max-width:530px;margin:20px auto;background:#fff;padding:28px 6%;border-radius:18px;overflow-wrap:anywhere">
<div style="color:#7e5b10;letter-spacing:2px;font-weight:bold;font-size:12px">MNEMOSYNE</div>
<h1 style="font:34px Georgia,serif;margin:12px 0 4px">${title}</h1><div style="color:#4e5672;margin-bottom:24px">${date}</div>
${items.map(p => `<div style="border-top:1px solid #d3d7e0;padding:22px 0">
<div style="font-size:14px;color:#7e5b10;font-weight:bold">${escape(caption(p))}</div>
<p dir="auto" style="white-space:pre-wrap;margin:12px 0;font:${p.kind === 'quote' ? '23px/1.45 Georgia,serif' : '17px/1.55 Arial,sans-serif'}">${escape(p.excerpt)}</p>
<div style="color:#4e5672;margin-bottom:12px">${escape(p.context)}</div>
<a style="font-weight:bold;color:#27408f" href="${escape(link(p))}">Open original →</a></div>`).join('')}
<div style="border-radius:16px;background:#eef1fa;padding:18px;margin-bottom:22px">
<strong style="color:#27408f">${escape(label || 'For reflection')}</strong>
${related.map(p => `<div><a style="color:#27408f" href="${escape(link(p))}">${escape(caption(p) + ' · ' + p.context)}</a></div>`).join('')}
<p style="font:21px/1.35 Georgia,serif;margin:12px 0 0">${escape(prompt)}</p></div>
<div style="padding-top:18px;border-top:1px solid #d3d7e0;font-size:14px;color:#4e5672">You chose to receive this daily email. <a style="color:#27408f" href="${escape(stop)}">Pause or unsubscribe</a></div>
</div></body></html>`
  return { subject: title + ' · ' + date, text, html }
}


function configuration(env, site) {
  const { LETTER_ORIGIN: origin, LETTER_LIBRARY: lib, LETTER_TO: to, LETTER_FROM: from,
    LETTER_OWNER_KEY: owner, CRON_SECRET: cron, RESEND_API_KEY: key } = env
  const address = /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i
  if (!site || site.origin !== origin || site.lib !== lib || env.VERCEL_ENV !== 'production' ||
    env.LIBRARY_PROTECTED !== 'true' || env.LETTER_ENABLED !== 'true' ||
    !address.test(to ?? '') || !address.test(from ?? '') || !key ||
    !owner || owner.length < 32 || !cron || cron.length < 32 || new Set([owner, cron, key]).size !== 3) return
  return { origin, lib, to, from, owner, key, scope: digest(JSON.stringify([origin, lib, to, from])) }
}

async function load(io, library) {
  const stored = await io.read(file)
  const saved = stored && JSON.parse(stored.text)
  const state = saved?.library === library ? saved : { library, history: [] }
  return { state, etag: stored?.etag }
}

function preferences(state, config, etag, at) {
  const sub = state.subscription?.scope === config.scope ? state.subscription : undefined
  const last = sub && state.outcome
  return {
    status: !sub ? 'off' : sub.paused ? 'paused' : 'active',
    time: sub?.time, zone: sub?.zone, sources: sub?.sources,
    autoPaused: sub?.autoPaused, outcome: last && { day: last.day, result: last.result, code: last.code },
    recent: recent(state.history, at).flatMap(h => h.ids), revision: digest(config.scope + '/' + (etag ?? 'new'))
  }
}

// Update only this claim. Never overwrite a concurrent stop or a new subscription.
async function finish(io, config, claim, result, code) {
  for (let i = 0; i < 6; i++) {
    const { state, etag } = await load(io, config.lib)
    const row = state.history.find(h => h.claim === claim)
    if (!row) return
    if (result === 'rejected' || result === 'changed') row.ids = []
    if (state.outcome?.claim === claim) {
      state.outcome = { day: row.day, result, code }
      state.rejections = result === 'rejected' ? (state.rejections ?? 0) + 1 : 0
      if (state.rejections >= 3 && state.subscription?.scope === config.scope) {
        state.subscription.paused = true
        state.subscription.autoPaused = true
      }
    }
    if (await io.write(file, JSON.stringify(state), etag)) return
  }
  throw new Error()
}

async function deliver(io, config, at, request) {
  const { state, etag } = await load(io, config.lib), sub = state.subscription
  if (!sub || sub.scope !== config.scope || sub.paused) return false
  const due = scheduledDay(at, sub.zone, sub.time)
  if (!due || state.history.some(h => h.day === due.day)) return false
  const { day } = due
  const snapshot = await io.read('library.json')
  const library = snapshot && JSON.parse(snapshot.text)
  const history = recent(state.history, at)
  const rows = prefix => Object.keys(library.items).filter(k => k.startsWith(prefix + '/')).map(k => library.items[k].r)
  const matches = library?.lib === config.lib
  const picks = matches ? passages(rows('notes'), rows('books'), due.at, sub.zone, sub.sources, history.flatMap(h => h.ids)) : []
  if (!picks.length) {
    state.outcome = { day, result: matches ? 'empty' : 'changed' }
    state.history = [...history, { day, at, ids: [] }]
    await io.write(file, JSON.stringify(state), etag)
    return false
  }

  const mail = renderLetter(picks, day, config.origin, sub.stop)
  // If the process dies after claiming, retain the unknown result and never retry that date.
  const claim = crypto.randomUUID()
  state.history = [...history, { day, at, claim, ids: picks.map(p => p.id) }]
  state.outcome = { day, result: 'unknown', claim }
  const version = await io.write(file, JSON.stringify(state), etag)
  if (!version) return false
  if (await io.read('library.json', snapshot.etag) !== 'same' || await io.read(file, version) !== 'same') {
    await finish(io, config, claim, 'changed')
    return false
  }
  let result = 'unknown', code
  try {
    const response = await request('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + config.key, 'Content-Type': 'application/json', 'Idempotency-Key': 'letter/' + config.lib + '/' + day },
      body: JSON.stringify({ from: config.from, to: [config.to], ...mail })
    })
    code = response.status
    if (response.ok && (await response.json())?.id) result = 'accepted'
    else if (code >= 400 && code < 500 && ![408, 409, 425].includes(code)) result = 'rejected'
  } catch { /* A timeout may mean acceptance. Do not record the error body. */ }
  await finish(io, config, claim, result, code)
  if (result !== 'accepted') throw new Error()
  return true
}

function schedule(b) {
  if (typeof b.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time) ||
    typeof b.zone !== 'string' || !b.zone || !Array.isArray(b.sources) || !b.sources.length ||
    b.sources.length > 5000 || b.sources.some(s => s !== '' && !validId(s))) return
  try { calendar(b.zone) } catch { return }
  return { time: b.time, zone: b.zone, sources: [...new Set(b.sources)] }
}

const denied = () => json({ error: 'Access denied' }, 403)
const conflict = () => json({ error: 'Settings changed. Reload and try again.' }, 409)

// Stop capabilities cannot read settings. They still work when sending is disabled.
async function stop(io, site, config, b, at, byToken) {
  for (let i = 0; i < 6; i++) {
    const { state, etag } = await load(io, site.lib)
    const sub = state.subscription
    if (byToken && !secret(b.token, sub?.stop)) return denied()
    if (!sub || b.action === 'unsubscribe') {
      delete state.subscription
      delete state.outcome
      delete state.rejections
    } else sub.paused = true
    state.history = recent(state.history, at)
    const version = await io.write(file, JSON.stringify(state), etag)
    if (version) return json(byToken || !config ? { status: state.subscription ? 'paused' : 'off' } : preferences(state, config, version, at))
  }
  return conflict()
}

export async function letterRoute(io, req, env, at = Date.now(), request = fetch) {
  const site = installation(env), config = configuration(env, site)
  try {
    if (req.method === 'GET') {
      if (!site) return json({ enabled: false })
      if (!scheduled(req, env)) return denied()
      if (!config) return json({ enabled: false })
      return json({ accepted: await deliver(io, config, at, request) })
    }
    if (req.method !== 'POST' || !ours(req) || !sameSite(req, site)) return denied()
    const b = await req.json()
    const stopping = b.action === 'pause' || b.action === 'unsubscribe'
    if (stopping && typeof b.token === 'string') return await stop(io, site, config, b, at, true)
    if (!await signedIn(io, req, site, at)) return json({ error: 'Sign in again' }, 401)
    if (b.action === 'available') return json({ enabled: !!config })
    if (!secret(req.headers.get('x-letter-owner'), env.LETTER_OWNER_KEY) || env.LETTER_OWNER_KEY.length < 32) return denied()
    if (stopping) return await stop(io, site, config, b, at, false)
    if (!config) return denied()
    const { state, etag } = await load(io, config.lib)
    const current = preferences(state, config, etag, at)
    if (b.action === 'read') return json(current)
    if (b.action !== 'enable' || b.consent !== true) return json({ error: 'Invalid action' }, 400)
    if (b.revision !== current.revision || b.library !== config.lib) return conflict()
    const selected = schedule(b)
    if (!selected) return json({ error: 'Choose a time, time zone and sources.' }, 400)
    const snapshot = await io.read('library.json')
    const library = snapshot && JSON.parse(snapshot.text)
    if (library?.lib !== config.lib || selected.sources.some(id => id && (!library.items['books/' + id] || library.items['books/' + id].r.deleted))) return conflict()
    const same = state.subscription?.scope === config.scope
    if (!same) delete state.outcome
    state.rejections = 0
    state.history = recent(state.history, at)
    state.subscription = { ...selected, scope: config.scope, paused: false, stop: same ? state.subscription.stop : crypto.randomUUID() }
    const version = await io.write(file, JSON.stringify(state), etag)
    return version ? json(preferences(state, config, version, at)) : conflict()
  } catch { return json({ error: 'Email service unavailable' }, 503) }
}
