// The shared library. One document holds every note, book and sitting; recordings and photos are files beside it.
// `io` is the storage underneath: Vercel Blob when deployed, memory in the tests.
export const TYPES = new Set(['books', 'notes', 'sessions', 'clips', 'settings', 'media'])
const ID = /^[\w:.-]{1,80}$/, MAX_RECORD = 1.5e6, MAX_REPLY = 3e6
const MAIN = 'library.json'
export class Bad extends Error {}

const blank = () => ({ lib: crypto.randomUUID(), seq: 0, items: {} })
/** Everything newer than the reader's place, oldest first, in replies small enough to send. */
function since(state, cursor) {
  const rows = Object.entries(state.items).filter(([, v]) => v.s > cursor).sort((a, b) => a[1].s - b[1].s), out = []; let size = 0, seq = state.seq, more = false
  for (const [k, v] of rows) { const n = JSON.stringify(v.r).length; if (out.length && size + n > MAX_REPLY) { more = true; seq = out.at(-1).s; break } size += n; out.push({ t: k.slice(0, k.indexOf('/')), s: v.s, r: v.r }) }
  return { lib: state.lib, seq, more, items: out }
}
export async function pull(io, { cursor = 0, etag, lib } = {}) {
  const got = await io.read(MAIN, etag); if (got === 'same') return { same: true }
  if (!got) return { lib: '', seq: 0, more: false, items: [] }
  const state = JSON.parse(got.text); return { ...since(state, lib === state.lib ? cursor : 0), etag: got.etag }
}
/** The newer copy of each item wins. Two devices saving at once are both kept: the slower one reads again and retries. */
export async function push(io, list, today) {
  if (!Array.isArray(list) || !list.length || list.length > 5000) throw new Bad('Nothing to save')
  for (const x of list) if (!x || !TYPES.has(x.t) || !x.r || typeof x.r !== 'object' || !ID.test(x.r.id) || !Number.isFinite(x.r.updatedAt) || JSON.stringify(x.r).length > MAX_RECORD) throw new Bad('An item could not be saved')
  for (let n = 0; n < 8; n++) {
    const got = await io.read(MAIN), state = got ? JSON.parse(got.text) : blank(), was = state.seq
    for (const { t, r } of list) { const k = t + '/' + r.id, have = state.items[k]; if (!have || r.updatedAt > have.r.updatedAt) state.items[k] = { s: ++state.seq, r } }
    if (state.seq === was) return { lib: state.lib, was, seq: was, etag: got?.etag }
    // The first change of each day leaves yesterday's library behind, so a mistake can be undone.
    if (got && state.day !== today) { await io.keep(`snapshots/${today}.json`, got.text); state.day = today }
    const etag = await io.write(MAIN, JSON.stringify(state), got?.etag); if (etag) return { lib: state.lib, was, seq: state.seq, etag }
    await new Promise(ok => setTimeout(ok, 60 * (n + 1) + Math.random() * 120))
  }
  throw new Error('Too busy')
}
export const mediaPath = (id, part) => { if (!/^[\w-]{8,60}$/.test(id ?? '') || !/^\d{1,3}$/.test(part ?? '')) throw new Bad('No such file'); return `media/${id}.${part}` }

/** Pages on other sites cannot send this header, so they cannot read or change the library through a visitor's browser. */
export const ours = req => req.headers.get('x-mnemosyne') === '1'
export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
export async function guard(req, run) { if (!ours(req)) return json({ error: 'Not allowed' }, 403); try { return await run() } catch (e) { if (e instanceof Bad || e instanceof SyntaxError) return json({ error: e.message }, 400); console.error(e); return json({ error: 'The library could not be reached' }, 503) } }
export const syncRoute = (io, req) => guard(req, async () => { const b = await req.json(); return json(b.push ? await push(io, b.push, new Date().toISOString().slice(0, 10)) : await pull(io, b)) })
export const mediaRoute = (io, req) => guard(req, async () => {
  const q = new URL(req.url).searchParams, path = mediaPath(q.get('id'), q.get('part'))
  if (req.method === 'PUT') { const data = await req.arrayBuffer(); if (!data.byteLength || data.byteLength > 4.2e6) throw new Bad('That file is too large'); await io.keep(path, data); return json({ ok: true }) }
  const data = await io.bytes(path); return data ? new Response(data, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } }) : json({ error: 'No such file' }, 404)
})
