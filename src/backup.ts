import { zip, unzip, strToU8, strFromU8 } from 'fflate'
import { db, ensureMedia, KINDS, setSetting, now, dayKey, type Book, type Note, type Session, type Clip } from './db'
import { mergeNote } from './letter'
import { pageTitle, toMarkdown } from './page-doc'
const ext = (t: string) => /png/.test(t) ? 'png' : /jpe?g/.test(t) ? 'jpg' : /webm/.test(t) ? 'webm' : /mp4|m4a|aac/.test(t) ? 'm4a' : 'bin'
const safe = (s: string) => s.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'Untitled'
const cell = (s: any) => { let v = String(s ?? ''); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v }
export async function makeBackup() {
  for (const id of await db.cloud.toCollection().primaryKeys()) await ensureMedia(id)
  const [clips, books, notes, sessions, media, settings] = await Promise.all([db.clips.toArray(), db.books.toArray(), db.notes.toArray(), db.sessions.toArray(), db.media.toArray(), db.settings.toArray()])
  const files: Record<string, any> = {}, name = new Map(media.map(m => [m.id, `media/${m.id}.${ext(m.type)}`]))
  files['data.json'] = strToU8(JSON.stringify({ app: 'mnemosyne', v: 1, exportedAt: now(), books, notes, sessions, clips, media: media.map(({ data, ...m }) => ({ ...m, file: name.get(m.id) })), settings: settings.filter(s => ['rejected', 'model', 'goal'].includes(s.key)) }, null, 1))
  for (const m of media) files[name.get(m.id)!] = [new Uint8Array(m.data), { level: 0 }]
  const live = notes.filter(n => !n.deleted), title = new Map(books.map(b => [b.id, b])), used = new Set<string>()
  for (const b of [...books.filter(b => !b.deleted), null]) {
    const mine = live.filter(n => b ? n.bookId === b.id : !n.bookId || !title.has(n.bookId)).sort((x, y) => x.createdAt - y.createdAt); if (!b && !mine.length) continue
    let f = b ? safe(b.title) : 'Not in a book'; while (used.has(f.toLowerCase())) f += ' 2'; used.add(f.toLowerCase())
    files[`markdown/${f}.md`] = strToU8([`# ${b?.title ?? 'Not in a book'}`, b?.author ? `*${b.author}*` : '', ...mine.map(n => [n.doc ? `## ${pageTitle(n)}\n\n${toMarkdown(n.doc)}` : n.kind === 'quote' ? n.text.split('\n').map(l => '> ' + l).join('\n') : n.text || '*(recording, not written down yet)*', '', `${KINDS[n.kind]}${n.loc ? ', ' + n.loc : ''}, ${dayKey(n.createdAt)}${n.tags.length ? '  \n' + n.tags.map(t => '#' + t.replace(/\s+/g, '-')).join(' ') : ''}`, ...[n.audioId, n.photoId, ...clips.filter(c => c.pageId === n.id).map(c => c.audioId)].filter(Boolean).map(i => `[${i === n.photoId ? 'Photo' : 'Recording'}](../${name.get(i!)})`)].join('\n'))].filter(Boolean).join('\n\n'))
  }
  files['notes.csv'] = strToU8('\uFEFF' + [['Book', 'Author', 'Type', 'Text', 'Location', 'Tags', 'Stars', 'Date'], ...live.map(n => { const b = n.bookId ? title.get(n.bookId) : null; return [b?.title, b?.author, KINDS[n.kind], n.title ? n.title + '\n' + n.text : n.text, n.loc, n.tags.join('; '), n.stars, dayKey(n.createdAt)] })].map(r => r.map(cell).join(',')).join('\r\n'))
  const out = await new Promise<Uint8Array>((ok, no) => zip(files, { level: 6 }, (e, d) => e ? no(e) : ok(d)))
  return new File([out as BlobPart], `Mnemosyne ${dayKey()}.zip`, { type: 'application/zip' })
}
export async function saveBackup(file: File) {
  if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) { try { await navigator.share({ files: [file] }) } catch (e: any) { if (e.name === 'AbortError') return false; throw e } }
  else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4) }
  await setSetting('backedUpAt', now()); return true
}
/** Merges rather than replaces: for each item, the newer copy wins. So it also moves notes between the iPhone and iPad. */
export async function restore(file: Blob) {
  const z = await new Promise<Record<string, Uint8Array>>(async (ok, no) => unzip(new Uint8Array(await file.arrayBuffer()), (e, d) => e ? no(e) : ok(d))), raw = z['data.json']; if (!raw) throw new Error('This is not a Mnemosyne backup')
  const d = JSON.parse(strFromU8(raw)); if (d.app !== 'mnemosyne' || !Array.isArray(d.notes)) throw new Error('This is not a Mnemosyne backup'); let count = 0
  await db.transaction('rw', [db.books, db.notes, db.sessions, db.media, db.settings, db.clips], async () => {
    const merge = async <T extends { id: string; updatedAt: number }>(t: any, rows: T[]) => { for (const r of rows) { const have: T | undefined = await t.get(r.id); if (!have || r.updatedAt > have.updatedAt) { await t.put(r); count++ } } }
    await merge<Book>(db.books, d.books)
    for (const note of d.notes as Note[]) {
      const have = await db.notes.get(note.id), merged = have ? mergeNote(have, note) : note
      if (merged !== have) { await db.notes.put(merged); count++ }
    }
    await merge<Session>(db.sessions, d.sessions.filter((s: Session) => s.endedAt)); await merge<Clip>(db.clips, d.clips ?? [])
    for (const m of d.media) if (z[m.file] && !await db.media.get(m.id)) await db.media.put({ id: m.id, type: m.type, createdAt: m.createdAt, data: z[m.file].slice().buffer })
    for (const s of d.settings ?? []) if (['rejected', 'model', 'goal'].includes(s.key) && !await db.settings.get(s.key)) await db.settings.put(s)
  }); return count
}
