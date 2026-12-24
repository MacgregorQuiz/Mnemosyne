// Reminders. Each device keeps its own time; the library says whether they are needed that day.
import { Bad, guard, json } from './_store.js'
const FILE = 'reminders.json', HOSTS = [/\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/], DAY = 864e5
const load = async io => { const g = await io.read(FILE); return { etag: g?.etag, v: g ? JSON.parse(g.text) : { keys: null, subs: {} } } }
/** Reads, changes and writes back, again if another device was quicker. `change` returns false when there is nothing to save. */
async function edit(io, change) {
  for (let n = 0; n < 6; n++) { const { etag, v } = await load(io); if (await change(v) === false) return v; if (await io.write(FILE, JSON.stringify(v), etag)) return v; await new Promise(ok => setTimeout(ok, 60 * (n + 1))) }
  throw new Error('Too busy')
}
const keys = async (io, push) => (await edit(io, v => { if (v.keys) return false; v.keys = push.newKeys() })).keys
export const pushRoute = (io, push, req, library) => guard(req, async () => {
  if (req.method === 'GET') return json({ key: (await keys(io, push)).publicKey })
  const b = await req.json(), id = String(b.device ?? ''); if (!/^[\w-]{4,60}$/.test(id)) throw new Bad('Unknown device')
  if (req.method === 'DELETE') { await edit(io, v => { if (!v.subs[id]) return false; delete v.subs[id] }); return json({ ok: true }) }
  if (b.test) { const { v } = await load(io), s = v.subs[id]; if (!s) throw new Bad('Reminders are off on this device'); return json({ ok: await push.send(s.sub, { title: 'Reminders are on', body: 'You will hear from Mnemosyne only on days you have not read yet.', url: '#/' }, v.keys) === 'ok' }) }
  let host = ''; try { const u = new URL(b.sub.endpoint); if (u.protocol === 'https:') host = u.hostname } catch { /* refused below */ }
  if (!HOSTS.some(h => h.test(host)) || b.sub.endpoint.length > 1000 || typeof b.sub.keys?.p256dh !== 'string' || typeof b.sub.keys?.auth !== 'string') throw new Bad('That address cannot take reminders')
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time ?? '')) throw new Bad('Choose a time'); try { new Intl.DateTimeFormat('en', { timeZone: b.tz }) } catch { throw new Bad('Unknown time zone') }
  await edit(io, v => { if (!v.subs[id] && Object.keys(v.subs).length >= 12) throw new Bad('Too many devices'); v.keys ??= push.newKeys(); v.subs[id] = { library, sub: { endpoint: b.sub.endpoint, keys: { p256dh: b.sub.keys.p256dh, auth: b.sub.keys.auth } }, time: b.time, tz: b.tz, sent: v.subs[id]?.time === b.time ? v.subs[id].sent : undefined } })
  return json({ ok: true })
})

/** The day as the reader's own calendar has it, with the minute and weekday. */
export function local(t, tz) { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(new Date(t)).map(x => [x.type, x.value])); return { day: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute, sunday: p.weekday === 'Sun' } }
// A late-night slot can first be reached on the next quarter-hour, after midnight.
export function scheduledDay(now, zone, time) {
  const here = local(now, zone), target = +time.slice(0, 2) * 60 + +time.slice(3)
  const delay = (here.min - target + 1440) % 1440
  if (delay > 90) return
  const at = here.min < target ? now - delay * 60000 : now
  return { day: local(at, zone).day, at }
}
const length = (s, now) => Math.max(0, (s.endedAt ?? s.pausedAt ?? now) - s.startedAt - (s.pausedMs ?? 0))
const dur = ms => { const m = Math.round(ms / 6e4); return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min` }, pile = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
/** What to say today, or null when they have read already. Sundays look back on the week instead. */
export function message(items, tz, now) {
  const of = t => Object.entries(items).filter(([k, v]) => k.startsWith(t + '/') && !v.r.deleted).map(([, v]) => v.r), here = local(now, tz), noon = Date.parse(here.day + 'T12:00Z'), ago = t => Math.round((noon - Date.parse(local(t, tz).day + 'T12:00Z')) / DAY)
  const read = of('sessions').filter(s => length(s, now) >= 3e4).map(s => ({ ...s, ago: ago(s.startedAt), ms: length(s, now) })), sum = (a, b) => read.filter(s => s.ago >= a && s.ago < b), total = l => l.reduce((x, s) => x + s.ms, 0), week = sum(0, 7), before = total(sum(7, 14))
  if (here.sunday && week.length) { const notes = of('notes').filter(n => ago(n.createdAt) < 7 && ago(n.createdAt) >= 0).length; return { title: `Your week: ${dur(total(week))}`, body: `${pile(new Set(week.map(s => s.ago)).size, 'day')} of reading and ${pile(notes, 'note')}.${before ? ` The week before was ${dur(before)}.` : ''}`, url: '#/story' } }
  if (read.some(s => s.ago === 0)) return null
  const minutes = items['settings/goal']?.r.value?.minutes ?? 10, last = [...read].sort((a, b) => b.startedAt - a.startedAt)[0], books = of('books'), book = books.find(b => b.id === (items['settings/lastBook']?.r.value ?? last?.bookId)) ?? books.find(b => b.status === 'reading'), url = book ? '#/book/' + book.id : '#/'
  if (last && last.ago >= 3) return { title: book ? `Back to ${book.title}?` : 'Back to your book?', body: `It has been ${last.ago} days. ${minutes} minutes is enough to start again.`, url }
  return { title: book ? `${minutes} minutes with ${book.title}?` : `${minutes} minutes of reading?`, body: week.length ? `You have read on ${pile(new Set(week.map(s => s.ago)).size, 'day')} in the last week.` : 'A small start counts.', url }
}
/** Runs every quarter of an hour. A day is marked as sent before anything goes out, so nobody is told twice. */
export async function remind(io, push, now = Date.now(), library) {
  const { v } = await load(io); if (!Object.keys(v.subs).length) return { sent: 0 }
  const got = await io.read('library.json'), snapshot = got && JSON.parse(got.text), items = snapshot?.items ?? {}
  if (library && snapshot?.lib !== library) return { sent: 0 }
  const open = Object.entries(items).filter(([k, x]) => k.startsWith('sessions/') && !x.r.deleted && !x.r.endedAt && !x.r.pausedAt).map(([, x]) => x.r).sort((a, b) => b.startedAt - a.startedAt)[0], stuck = open && length(open, now) > 3 * 36e5 ? open : null
  let jobs = []
  await edit(io, x => {
    jobs = []; let changed = false
    for (const [id, s] of Object.entries(x.subs)) {
      if (library && s.library !== library) continue
      if (stuck && s.nudged !== stuck.id) { s.nudged = stuck.id; changed = true; jobs.push([id, s.sub, { title: 'Still reading?', body: `The timer has been running for ${dur(length(stuck, now))}. Tap to set the real time.`, url: '#/timer' }]) }
      const due = scheduledDay(now, s.tz, s.time)
      if (!due || s.sent === due.day) continue
      s.sent = due.day; changed = true; const m = message(items, s.tz, due.at); if (m) jobs.push([id, s.sub, m])
    }
    return changed
  })
  const gone = []; let sent = 0; for (const [id, sub, m] of jobs) { const r = await push.send(sub, m, v.keys); if (r === 'gone') gone.push([id, sub.endpoint]); else if (r === 'ok') sent++ }
  if (gone.length) await edit(io, x => { for (const [id, e] of gone) if (x.subs[id]?.sub.endpoint === e) delete x.subs[id] })
  return { sent }
}
