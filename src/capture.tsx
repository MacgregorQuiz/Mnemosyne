import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { activeSession, addNote, db, editNote, getSetting, setSetting, uid, saveMedia, type Kind, type Note } from './db'
import { Recorder, speechState, transcribeWaiting } from './speech'
import { suggestTags } from './smart'
import { readPage } from './ocr'
import { plain } from './page-doc'
import { Arch, Editable, Icon, go, toast, useBooks, useNotes } from './ui'
import { addTag, dropTag, Links, NoteSheet } from './note'

export function useSpeechState() { const [, f] = useState(0); useEffect(() => { const l = () => f(x => x + 1); speechState.listeners.add(l); return () => { speechState.listeners.delete(l) } }, []); return speechState.text }
/** The running timer decides the book. Without one, the last opened book does. */
export async function currentBook(id?: string) { if (id) return db.books.get(id); const s = await activeSession(); return db.books.get(s?.bookId ?? await getSetting('lastBook', '')) }
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

function BookPick({ value, set }: { value?: string; set: (id?: string) => void }) {
  const books = useBooks(), b = books.find(x => x.id === value)
  return <label className="row grow" style={{ position: 'relative' }}>{b ? <Arch book={b} w={40} h={52} /> : <span className="round"><Icon n="tray" /></span>}<span className="grow"><span className="d" style={{ fontSize: 20, display: 'block' }}>{b?.title ?? 'Inbox'}</span><span className="sub">Tap to change the book</span></span><select aria-label="Book" value={value ?? ''} onChange={e => set(e.target.value || undefined)} style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', fontSize: 16 }}><option value="">Inbox, no book</option>{books.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}</select></label>
}

export function Capture({ bookArg, parentArg }: { bookArg?: string; parentArg?: string }) {
  const [book, setBook] = useState<string>(), [side, setSide] = useState<Kind>(parentArg ? 'thought' : 'quote'), [mode, setMode] = useState<'start' | 'rec' | 'type' | 'done' | 'denied'>('start'), [sec, setSec] = useState(0), [ids, setIds] = useState<string[]>(parentArg ? [parentArg] : []), [typed, setTyped] = useState(''), [busy, setBusy] = useState(false)
  const rec = useRef<Recorder | null>(null), bars = useRef<HTMLDivElement>(null), began = useRef(0), bookRef = useRef<string>(undefined)
  const pick = (id?: string) => { bookRef.current = id; setBook(id) }
  const begin = async (kind: Kind, parent?: string) => { const s = await activeSession(); await rec.current!.begin({ id: uid(), kind, bookId: bookRef.current, parentId: parent, sessionId: s?.id }); began.current = Date.now(); setSec(0) }
  useEffect(() => {
    let live = true; const r = rec.current = new Recorder()
    void (async () => {
      const b = await currentBook(bookArg); if (!live) return; pick(b?.deleted ? undefined : b?.id)
      try { if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('no microphone'); await r.open(); if (!live) return r.close(); await begin(parentArg ? 'thought' : 'quote', parentArg); if (live) setMode('rec') } catch { if (live) setMode('denied') }
    })()
    return () => { live = false; void r.cancel() }
  }, [])
  useEffect(() => {
    if (mode !== 'rec') return; let f = 0; const still = matchMedia('(prefers-reduced-motion: reduce)').matches, data = new Uint8Array(1024), hist: number[] = Array(34).fill(.08); let last = 0
    const tick = (t: number) => { setSec(Math.floor((Date.now() - began.current) / 1000)); const a = rec.current?.analyser; if (a && t - last > 70) { last = t; a.getByteTimeDomainData(data); let m = 0; for (const x of data) m = Math.max(m, Math.abs(x - 128)); hist.shift(); hist.push(Math.max(.08, Math.min(1, m / 60))); if (!still) [...bars.current?.children ?? []].forEach((e, i) => ((e as HTMLElement).style.transform = `scaleY(${hist[i]})`)) } f = requestAnimationFrame(tick) }
    f = requestAnimationFrame(tick); return () => cancelAnimationFrame(f)
  }, [mode])

  /** Saves what has been said so far, then either carries on with the other voice or ends. */
  const next = async (to?: Kind) => {
    if (busy) return; setBusy(true)
    try {
      const long = Date.now() - began.current > 900, n = long ? await rec.current!.finish() : (await rec.current!.finish().then(async x => { if (x) { await editNote(x.id, { deleted: 1 }); if (x.audioId) await db.media.delete(x.audioId) } }), null)
      const all = n ? [...ids, n.id] : ids; setIds(all); if (n && n.bookId !== bookRef.current) await db.notes.update(n.id, { bookId: bookRef.current })
      if (to) { const quote = to === 'thought' ? all.at(-1) : undefined; setSide(to); await begin(to, quote) } else { rec.current!.close(); if (all.length) setMode('done'); else { toast('Nothing was recorded'); go('') } }
      void transcribeWaiting()
    } catch (e) { console.error(e); toast('Recording stopped. What you said is saved.'); setMode('done') } finally { setBusy(false) }
  }
  const saveTyped = async () => {
    const t = typed.trim(); if (!t) return; const known = [...new Set((await db.notes.toArray()).flatMap(n => n.tags))], tags = suggestTags(t, known, await getSetting('rejected', {})), s = await activeSession()
    const n = await addNote({ kind: side, origin: 'typed', text: t, bookId: bookRef.current, inbox: bookRef.current ? 0 : 1, tags, autoTags: tags, sessionId: s?.id, parentId: side === 'thought' ? ids.at(-1) : undefined }); setTyped(''); setIds([...ids, n.id])
    if (side === 'quote') setSide('thought'); else setMode('done')
  }
  const toType = async () => { if (mode === 'rec') { const long = Date.now() - began.current > 2500; if (long) { const n = await rec.current!.finish(); if (n) setIds(x => [...x, n.id]); void transcribeWaiting() } else await rec.current!.cancel(); rec.current!.close() } setMode('type') }
  const mine = side !== 'quote'
  if (mode === 'done') return <Saved ids={ids} book={book} />
  return <div className="night"><main className="in"><header className="row"><BookPick value={book} set={pick} /><button className="chip" style={{ background: 'none' }} onClick={async () => { await rec.current?.cancel(); history.length > 1 ? history.back() : go('') }}>Cancel</button></header>
    <div className="seg" role="group" aria-label="Whose words" style={{ marginTop: 24 }}><button aria-pressed={!mine} onClick={() => mode === 'rec' ? mine && void next('quote') : setSide('quote')}>Their words</button><button aria-pressed={mine} onClick={() => mode === 'rec' ? !mine && void next('thought') : setSide('thought')}>My words</button></div>
    {mode === 'type' ? <><textarea autoFocus className="field" aria-label={mine ? 'My words' : 'Their words'} placeholder={mine ? 'What do you make of it?' : 'Type or paste the quote. The microphone on your keyboard works here too.'} value={typed} onChange={e => setTyped(e.target.value)} style={{ flex: 1, margin: '22px 0', fontSize: 20, ...(mine ? {} : { fontFamily: 'var(--didot)', fontSize: 24 }) }} /><div className="row"><button className="btn g grow" disabled={!typed.trim()} onClick={() => void saveTyped()}>{mine ? 'Save' : 'Save, then my thoughts'}</button>{ids.length > 0 && <button className="btn" onClick={() => setMode('done')}>Done</button>}</div></> : <>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 14, padding: '24px 0' }}><h1 style={{ fontSize: 40 }}>{mode === 'denied' ? 'The microphone is off' : mine ? 'What do you make of it?' : 'Read the quote aloud'}</h1><p style={{ fontSize: 17, color: 'var(--sub)' }}>{mode === 'denied' ? 'Allow it in Settings, Apps, Safari, Microphone, then come back. You can type or scan meanwhile.' : mine ? 'Say it the way you would tell a friend.' : 'Say the page number first and it is filed there. Then tap My thoughts.'}</p></div>
      {mode !== 'denied' && <><div className="wave" ref={bars} aria-hidden>{Array.from({ length: 34 }, (_, i) => <span key={i} />)}</div><p style={{ textAlign: 'center', color: 'var(--sub)', margin: '12px 0 22px', fontVariantNumeric: 'tabular-nums' }}>{mode === 'rec' ? `${mmss(sec)}, saving as you speak` : 'Starting the microphone'}</p></>}
      <div className="row between"><button className="round lg" aria-label="Scan the page instead" onClick={async () => { await rec.current?.cancel(); go(`scan/${book ?? ''}`, true) }}><Icon n="cam" /></button>{mode === 'denied' ? <button className="arc-btn" onClick={() => setMode('type')}>Type it</button> : <button className="arc-btn" disabled={mode !== 'rec' || busy} onClick={() => void next(mine ? undefined : 'thought')}>{mine ? 'Save' : 'My thoughts'}</button>}<button className="round lg" aria-label="Type instead" onClick={() => void toType()}><Icon n="key" /></button></div>
      {!mine && mode === 'rec' && <button className="chip" style={{ background: 'none', alignSelf: 'center', marginTop: 10 }} disabled={busy} onClick={() => void next()}>Save just the quote</button>}</>}
  </main></div>
}
function Saved({ ids, book }: { ids: string[]; book?: string }) {
  const all = useNotes() ?? [], mine = ids.map(i => all.find(n => n.id === i)).filter((n): n is Note => !!n), b = useBooks().find(x => x.id === book), state = useSpeechState(), [open, setOpen] = useState(''), lead = mine.find(n => n.text)
  const others = mine.map(m => m.id)
  return <div className="night"><main className="in" style={{ gap: 20 }}><h1 style={{ marginTop: 12 }}>Saved{b ? ` to ${b.title}` : ' to your inbox'}</h1><p role="status" style={{ color: 'var(--sub)' }}>{state || 'Tap the words to correct them, or a tag to drop it.'}</p>
    {mine.map(n => <section key={n.id} className="stack" style={{ gap: 12 }}><Editable label={n.kind === 'quote' ? 'The quote' : 'My thought'} value={n.text} onChange={t => void editNote(n.id, { text: t })} placeholder={n.speech === 'waiting' ? 'Your recording is safe. Words are on their way.' : 'Type the words here'} style={{ fontFamily: n.kind === 'quote' ? 'var(--didot)' : undefined, fontSize: n.kind === 'quote' ? 26 : 19 }} /><div className="wrap">{n.tags.map(t => <button key={t} className="chip" aria-label={`Remove tag ${t}`} style={{ background: 'var(--soft)', color: 'var(--softink)' }} onClick={() => void dropTag(n, t)}>{t}<Icon n="x" s={15} /></button>)}</div></section>)}
    {lead && <Links n={{ ...lead, links: [...lead.links, ...others] }} all={all.filter(x => !others.includes(x.id))} open={setOpen} />}
    {mine.length > 0 && <button className="btn full" onClick={async () => { const t = mine.filter(n => n.text); const p = await addNote({ kind: 'page', origin: 'typed', title: '', bookId: book, links: t.map(n => n.id), doc: { type: 'doc', content: t.map(n => { const c = { type: 'paragraph', content: [{ type: 'text', text: n.text }] }; return n.kind === 'quote' ? { type: 'blockquote', content: [c] } : c }).concat([{ type: 'paragraph' } as any]) }, text: t.map(n => n.text).join('\n') }); go('write/' + p.id, true) }}><Icon n="edit" />Keep writing about this</button>}
    <button className="btn g full" style={{ marginTop: 'auto', minHeight: 56 }} onClick={() => go(book ? 'book/' + book : 'inbox', true)}>Done</button></main>{open && <NoteSheet id={open} onClose={() => setOpen('')} />}</div>
}
export { addTag }

export function Scan({ bookArg, pageArg }: { bookArg?: string; pageArg?: string }) {
  const [book, setBook] = useState<string>(), [st, setSt] = useState<'idle' | 'busy' | 'bad' | 'ok'>('idle'), [pass, setPass] = useState<string[]>([]), [on, setOn] = useState<Record<number, boolean>>({}), photo = useRef<Blob>(undefined), loc = useRef<string>(undefined), cam = useRef<HTMLInputElement>(null), lib = useRef<HTMLInputElement>(null)
  useEffect(() => { void currentBook(bookArg).then(b => setBook(b?.id)) }, [])
  const read = async (f?: File) => { if (!f) return; setSt('busy'); try { const r = await readPage(f); photo.current = r.photo; loc.current = r.loc; setPass(r.passages); setOn({}); setSt(r.passages.length ? 'ok' : 'bad') } catch (e) { console.error(e); setSt('bad') } }
  const picked = pass.filter((_, i) => on[i])
  const keep = async (then: boolean) => {
    const text = picked.join(' '), known = [...new Set((await db.notes.toArray()).flatMap(n => n.tags))], tags = suggestTags(text, known, await getSetting('rejected', {})), s = await activeSession()
    const n = await addNote({ kind: 'quote', origin: 'scan', text, loc: loc.current, bookId: book, inbox: book ? 0 : 1, photoId: photo.current && await saveMedia(photo.current), tags, autoTags: tags, sessionId: s?.id }); if (book) await setSetting('lastBook', book)
    if (then) {
      const quote = { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }, blank = { type: 'paragraph' }, p = pageArg ? await db.notes.get(pageArg) : undefined
      if (p && !p.deleted) { const had = (p.doc?.content ?? []) as any[], last = had.at(-1), doc = { type: 'doc', content: [...(last?.type === 'paragraph' && !last.content ? had.slice(0, -1) : had), quote, blank] }; await editNote(p.id, { doc, text: plain(doc), links: [...new Set([...p.links, n.id])] }); history.back() }
      else { const doc = { type: 'doc', content: [quote, blank] }; go('write/' + (await addNote({ kind: 'page', origin: 'typed', title: '', doc, text, bookId: book, links: [n.id], sessionId: s?.id })).id, true) }
    } else { toast('Quote saved'); go(book ? 'book/' + book : 'inbox', true) }
  }
  return <div className="night" style={{ background: '#3C4253', ['--card' as any]: '#50576B' }}><main className="in" style={{ gap: 20 }}><header className="row"><BookPick value={book} set={setBook} /><button className="chip" style={{ background: 'none' }} onClick={() => history.length > 1 ? history.back() : go('')}>Cancel</button></header>
    <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={e => void read(e.target.files?.[0])} /><input ref={lib} type="file" accept="image/*" hidden onChange={e => void read(e.target.files?.[0])} />
    {st === 'ok' ? <><h1 style={{ fontSize: 28 }}>Tap the lines to keep</h1><div className="kpage">{pass.map((t, i) => <button key={i} aria-pressed={!!on[i]} onClick={() => setOn({ ...on, [i]: !on[i] })}>{t}</button>)}</div><div className="stack" style={{ gap: 10, position: 'sticky', bottom: 'calc(env(safe-area-inset-bottom) + 14px)', marginTop: 'auto' }}><button className="btn g full" disabled={!picked.length} style={{ minHeight: 56, opacity: 1, ...(picked.length ? {} : { background: '#6B7287', color: '#fff' }) }} onClick={() => void keep(true)}><Icon n="edit" />{picked.length ? pageArg ? 'Add to my page' : 'Keep and write about it' : 'No passages picked yet'}</button>{picked.length > 0 && <button className="btn full" onClick={() => void keep(false)}>Just keep the quote</button>}</div></> :
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 16 }}><h1 style={{ fontSize: 38 }}>{st === 'busy' ? 'Reading the page' : st === 'bad' ? 'No clear text in that one' : 'Photograph the page'}</h1><p role="status" style={{ fontSize: 17, color: '#DCE1F0' }}>{st === 'busy' ? 'It is read on this device. The first time takes a little longer.' : st === 'bad' ? 'Hold the phone flat above the page, fill the frame with it and avoid glare.' : 'Fill the frame with the Kindle or the book page. Straight on works best.'}</p>{st !== 'busy' && <><button className="btn g full" style={{ minHeight: 56, marginTop: 10 }} onClick={() => cam.current?.click()}><Icon n="cam" />Open the camera</button><button className="btn full" onClick={() => lib.current?.click()}>Choose a photo or screenshot</button></>}</div>}
  </main></div>
}
export const useActive = () => useLiveQuery(activeSession)
