import { useCallback, useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { EditorContent, Node, useEditor, useEditorState, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Placeholder } from '@tiptap/extensions'
import { activeSession, addNote, db, ME, editNote, getSetting, now, uid, type Note } from './db'
import { Recorder, transcribeWaiting } from './speech'
import { inheritChoice } from './letter'
import { openPages, recordingPages, plain, placeClip } from './page-doc'
import { suggestTags } from './smart'
import { layOut, parseSaid } from './spoken'
import { addTag, dropTag } from './note'
import { useSpeechState } from './capture'
import { LetterExclusion, Arch, go, Icon, Player, speakNext, toast, useBooks } from './ui'

/** Holds the place of speech until its words arrive. */
const Voice = Node.create({
  name: 'voice', group: 'inline', inline: true, atom: true, selectable: false,
  addAttributes: () => ({ id: { default: '', parseHTML: e => e.getAttribute('data-id'), renderHTML: a => ({ 'data-id': a.id }) } }),
  parseHTML: () => [{ tag: 'span[data-voice]' }], renderHTML: ({ HTMLAttributes }) => ['span', { ...HTMLAttributes, 'data-voice': '', class: 'voice' }], renderText: () => '',
})
function marks(ed: Editor) { const out: { pos: number; id: string }[] = []; ed.state.doc.descendants((n, pos) => { if (n.type.name === 'voice') out.push({ pos, id: n.attrs.id }) }); return out }
/** Kept out of undo: undoing a word you typed must not bring a dead marker back. */
function putWords(ed: Editor, id: string, text: string) {
  const at = marks(ed).find(m => m.id === id), tr = ed.state.tr.setMeta('addToHistory', false)
  if (!at) { if (text) ed.view.dispatch(tr.insert(ed.state.doc.content.size, ed.schema.nodes.paragraph.create(null, ed.schema.text(text)))); return }
  const $q = ed.state.doc.resolve(at.pos), laid = text && $q.depth === 1 ? layOut($q.parent.toJSON(), id, parseSaid(text)) : null
  if (laid) { ed.view.dispatch(tr.replaceWith($q.before(1), $q.after(1), laid.map(j => ed.schema.nodeFromJSON(j)))); return }
  const $p = $q, before = $p.parent.textBetween(0, $p.parentOffset), after = $p.parent.textBetween($p.parentOffset + 1, $p.parent.content.size)
  if (!text) ed.view.dispatch(tr.delete(at.pos, at.pos + 1))
  else ed.view.dispatch(tr.replaceWith(at.pos, at.pos + 1, ed.schema.text((before && !/\s$/.test(before) ? ' ' : '') + text + (after && !/^[\s,.;:!?]/.test(after) ? ' ' : ''), $p.marks())))
}

export function Write({ id, bookArg }: { id?: string; bookArg?: string }) {
  const [note, setNote] = useState<Note | null>(null)
  useEffect(() => { let on = true; void (async () => {
    if (id && id !== 'new') { const n = await db.notes.get(id); if (!on) return; return n && !n.deleted ? setNote(n) : go('library', true) }
    const s = await activeSession(), b = await db.books.get(bookArg || s?.bookId || ''); if (!on) return
    const n = await addNote({ kind: 'page', origin: 'typed', title: '', doc: { type: 'doc', content: [{ type: 'paragraph' }] }, bookId: b && !b.deleted ? b.id : undefined, sessionId: s?.id ?? speakNext.session }); if (speakNext.on) speakNext.page = n.id; speakNext.on = false; go('write/' + n.id, true)
  })(); return () => { on = false } }, [id])
  return note && note.id === id ? <PageEditor key={note.id} start={note} /> : null
}

function PageEditor({ start }: { start: Note }) {
  const id = start.id, live = useLiveQuery(() => db.notes.get(id), [id]) ?? start, books = useBooks(), book = books.find(b => b.id === live.bookId), clips = useLiveQuery(() => db.clips.where('pageId').equals(id).sortBy('createdAt'), [id]) ?? [], speech = useSpeechState()
  const [title, setTitle] = useState(start.title ?? ''), [rec, setRec] = useState<{ id: string; at: number } | null>(null), [, tick] = useState(0), [busy, setBusy] = useState(false), [sure, setSure] = useState(false), [tag, setTag] = useState('')
  const latest = useRef({ title: start.title ?? '', doc: start.doc }), dirty = useRef(false), timer = useRef<any>(0), mic = useRef<Recorder | null>(null), gone = useRef(false), scanning = useRef(false), placed = useRef(new Set<string>()), area = useRef<HTMLTextAreaElement>(null)
  const save = useCallback(async () => { clearTimeout(timer.current); if (!dirty.current || gone.current) return; dirty.current = false; const { title, doc } = latest.current; await editNote(id, { title, doc, text: plain(doc) }) }, [id])
  const touch = useCallback(() => { dirty.current = true; clearTimeout(timer.current); timer.current = setTimeout(() => void save(), 350) }, [save])
  const ed = useEditor({
    extensions: [StarterKit.configure({ heading: { levels: [1, 2] }, link: { openOnClick: false } }), Placeholder.configure({ placeholder: 'Start writing' }), Voice],
    content: start.doc ?? { type: 'doc', content: [{ type: 'paragraph' }] },
    editorProps: { attributes: { class: 'doc', 'aria-label': 'Page', role: 'textbox', 'aria-multiline': 'true' }, scrollMargin: { top: 80, bottom: 150, left: 0, right: 0 }, scrollThreshold: { top: 80, bottom: 150, left: 0, right: 0 } },
    onUpdate: ({ editor }) => { latest.current.doc = editor.getJSON(); touch() },
  })
  const st = useEditorState({ editor: ed, selector: ({ editor: e }) => e ? { bold: e.isActive('bold'), head: e.isActive('heading'), list: e.isActive('bulletList'), quote: e.isActive('blockquote'), undo: e.can().undo(), picked: e.state.selection.empty ? '' : e.state.doc.textBetween(e.state.selection.from, e.state.selection.to, '\n').trim() } : null })

  useEffect(() => { openPages.add(id); const hide = () => { if (document.visibilityState === 'hidden') void save() }; document.addEventListener('visibilitychange', hide); addEventListener('pagehide', save)
    return () => { document.removeEventListener('visibilitychange', hide); removeEventListener('pagehide', save); void close() } }, [id])
  async function close() {
    await save(); const r = mic.current; mic.current = null; if (r) { await r.finishClip(); r.close() } recordingPages.delete(id)
    const n = await db.notes.get(id), has = await db.clips.where('pageId').equals(id).toArray()
    if (n && !gone.current && !scanning.current && !n.text.trim() && !n.title?.trim() && !has.length) await editNote(id, { deleted: 1 })
    else if (n && !gone.current && n.text) { const known = [...new Set((await db.notes.toArray()).flatMap(x => x.tags))], auto = suggestTags(n.text, known, await getSetting('rejected', {})).filter(t => !n.tags.includes(t)); if (auto.length && !n.tags.length) await editNote(id, { tags: auto, autoTags: auto }) }
    openPages.delete(id); for (const c of has) if (c.status === 'ready' && !placed.current.has(c.id)) await placeClip(c.id)
    void transcribeWaiting()
  }
  // Words that have arrived take the place of their marker. Markers with nothing behind them are cleared.
  useEffect(() => { if (!ed || ed.isDestroyed) return; let dead = false; void (async () => {
    const all = await db.clips.where('pageId').equals(id).toArray(); if (dead || ed.isDestroyed) return
    for (const c of all) if (c.status === 'ready' && !placed.current.has(c.id)) { placed.current.add(c.id); putWords(ed, c.id, c.text); await save(); await db.clips.update(c.id, { status: 'placed', updatedAt: now() }) }
    for (const m of marks(ed)) { const c = all.find(x => x.id === m.id); if (m.id !== rec?.id && (!c || c.status === 'failed' || c.status === 'placed') && !mic.current) putWords(ed, m.id, '') }
  })(); return () => { dead = true } }, [ed, clips.map(c => c.id + c.status).join(), rec?.id])
  // The page was changed on another device while it lies open here.
  useEffect(() => { if (!ed || ed.isDestroyed || dirty.current || rec || !live.doc || live === start) return
    if ((live.title ?? '') !== latest.current.title) { latest.current.title = live.title ?? ''; setTitle(live.title ?? '') }
    if (JSON.stringify(live.doc) !== JSON.stringify(latest.current.doc)) { const at = ed.state.selection.from; latest.current.doc = live.doc; ed.commands.setContent(live.doc, { emitUpdate: false }); ed.commands.setTextSelection(Math.min(at, ed.state.doc.content.size - 1)) }
  }, [ed, live.updatedAt])
  useEffect(() => { if (!rec) return; const t = setInterval(() => tick(x => x + 1), 500); return () => clearInterval(t) }, [rec])
  useEffect(() => { const v = visualViewport; if (!v) return; const f = () => document.documentElement.style.setProperty('--kb', Math.max(0, innerHeight - v.height - v.offsetTop) + 'px'); f(); v.addEventListener('resize', f); v.addEventListener('scroll', f); return () => { v.removeEventListener('resize', f); v.removeEventListener('scroll', f); document.documentElement.style.removeProperty('--kb') } }, [])
  useEffect(() => { const a = area.current; if (a) { a.style.height = '0'; a.style.height = a.scrollHeight + 'px' } }, [title])

  useEffect(() => { const last = ed?.state.doc.lastChild; if (!ed || (start.text.trim() && !(last?.type.name === 'paragraph' && !last.content.size))) return; ed.commands.setTextSelection(ed.state.doc.content.size - 1); ed.view.focus(); document.getElementById('kb-hold')?.remove() }, [ed])

  useEffect(() => { if (ed && speakNext.page === id) { speakNext.page = ''; void speak() } }, [ed])
  const speak = async () => {
    if (busy || !ed) return; setBusy(true)
    try {
      if (rec) { const r = mic.current; const c = await r?.finishClip(); r?.close(); mic.current = null; recordingPages.delete(id); if (!c) putWords(ed, rec.id, ''); setRec(null); void transcribeWaiting(); return }
      const r = new Recorder(); try { await r.open() } catch { r.close(); toast('The microphone is off. The one on your keyboard works here too.'); return }
      if (gone.current || !openPages.has(id)) return r.close()
      mic.current = r; recordingPages.add(id); const cid = uid(), { to } = ed.state.selection; await r.begin({ id: cid, kind: 'page', pageId: id })
      ed.view.dispatch(ed.state.tr.setMeta('addToHistory', false).insert(to, ed.schema.nodes.voice.create({ id: cid }))); setRec({ id: cid, at: Date.now() })
    } catch (e) { console.error(e); toast('Recording stopped. What you said is saved.') } finally { setBusy(false) }
  }
  const keep = async (kind: 'quote' | 'thought') => { const text = st!.picked; const tags = suggestTags(text, live.tags, await getSetting('rejected', {})); await addNote({ ...inheritChoice(live), kind, origin: 'typed', text, bookId: live.bookId, inbox: live.bookId ? 0 : 1, tags, autoTags: tags, links: [id], sessionId: live.sessionId }); ed!.commands.setTextSelection(ed!.state.selection.to); toast(kind === 'quote' ? 'Kept as a quote' : 'Kept as a thought') }
  const hold = { onPointerDown: (e: React.PointerEvent) => e.preventDefault(), onMouseDown: (e: React.MouseEvent) => e.preventDefault() }
  const tool = (label: string, on: boolean, run: () => void, face: React.ReactNode, off = false) => <button {...hold} className="tool" aria-label={label} aria-pressed={on} disabled={off} onClick={run}>{face}</button>
  const s = rec ? Math.floor((Date.now() - rec.at) / 1000) : 0, waiting = clips.filter(c => c.status === 'waiting').length, offers = live.text ? suggestTags(live.text).filter(t => !live.tags.includes(t)) : []
  return <main className="page sheet"><header className="row between"><button className="row" style={{ gap: 4, minHeight: 44, fontWeight: 500, color: 'var(--link)', marginLeft: -8 }} onClick={() => history.length > 1 ? history.back() : go(live.bookId ? 'book/' + live.bookId : '')}><Icon n="back" />Done</button>
    <label className="chip" style={{ position: 'relative', maxWidth: 230 }}>{book && <Arch book={book} w={22} h={28} />}<span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{book?.title ?? 'No book'}</span><select aria-label="Book" value={live.bookId ?? ''} onChange={e => void editNote(id, { bookId: e.target.value || undefined })} style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', fontSize: 16 }}><option value="">No book</option>{books.map(b => <option key={b.id} value={b.id}>{b.title}</option>)}</select></label></header>
    <textarea ref={area} rows={1} className="ptitle" aria-label="Title" placeholder="Title" value={title} enterKeyHint="next" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (ed) { ed.commands.setTextSelection(1); ed.view.focus() } } }} onChange={e => { const v = e.target.value.replace(/\n/g, ' '); setTitle(v); latest.current.title = v; touch() }} />
    <EditorContent editor={ed} />
    <section className="stack" style={{ gap: 14, marginTop: 12 }}>
      <div className="wrap">{live.tags.map(t => <button key={t} className="chip" aria-label={`Remove tag ${t}`} style={{ background: 'var(--soft)', color: 'var(--softink)' }} onClick={() => void dropTag(live, t)}>{t}<Icon n="x" s={15} /></button>)}{offers.map(t => <button key={t} className="chip" style={{ background: 'none', border: '1px dashed var(--sub)' }} onClick={() => void addTag(live, t)}><Icon n="plus" s={15} />{t}</button>)}
        <form onSubmit={e => { e.preventDefault(); void addTag(live, tag); setTag('') }}><input className="field" aria-label="Add a tag" placeholder="Add a tag" value={tag} onChange={e => setTag(e.target.value)} enterKeyHint="done" style={{ minHeight: 44, width: 130, padding: '8px 16px' }} /></form></div>
      {clips.length > 0 && <details><summary className="sub" style={{ minHeight: 44, display: 'flex', alignItems: 'center', cursor: 'pointer' }}>{clips.length === 1 ? '1 recording' : clips.length + ' recordings'}</summary><div className="stack" style={{ gap: 8 }}>{clips.map(c => <div key={c.id} className="row"><Player id={c.audioId} /><span className="grow sub">{c.status === 'waiting' ? 'Being written down' : c.status === 'failed' ? 'Could not be written down' : new Date(c.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>{c.status === 'failed' && <button className="chip" onClick={async () => { placed.current.delete(c.id); await db.clips.update(c.id, { status: 'waiting', device: ME, updatedAt: now() }); void transcribeWaiting() }}>Try again</button>}</div>)}</div></details>}
      <LetterExclusion note={live} />
      <button className="btn bad" style={{ alignSelf: 'flex-start' }} onClick={async () => { if (!sure) return setSure(true); gone.current = true; await editNote(id, { deleted: 1 }); toast('Page deleted'); go(live.bookId ? 'book/' + live.bookId : 'library', true) }}>{sure ? 'Delete this page for good' : 'Delete page'}</button></section>
    <div className="tools">{st?.picked && !rec ? <div className="toolrow"><button {...hold} className="chip" onClick={() => void keep('quote')}>Keep as quote</button><button {...hold} className="chip" onClick={() => void keep('thought')}>Keep as thought</button></div> : (rec || waiting > 0) && <p role="status" className="toolnote">{rec ? s % 16 < 8 ? 'Listening. Keep typing if you like.' : 'Say “new paragraph”, or “quote” and “end quote”' : speech || 'Writing down what you said'}</p>}
      <div className="toolbar" role="toolbar" aria-label="Writing tools">{tool('Heading', !!st?.head, () => ed?.chain().focus().toggleHeading({ level: 2 }).run(), <span className="d" style={{ fontSize: 22 }}>H</span>)}{tool('Bold', !!st?.bold, () => ed?.chain().focus().toggleBold().run(), <b>B</b>)}{tool('List', !!st?.list, () => ed?.chain().focus().toggleBulletList().run(), <Icon n="list" />)}{tool('Quote', !!st?.quote, () => ed?.chain().focus().toggleBlockquote().run(), <Icon n="quote" />)}{tool('Undo', false, () => ed?.chain().focus().undo().run(), <Icon n="undo" />, !st?.undo)}{tool('Scan a page into this', false, () => { scanning.current = true; go(`scan/${live.bookId ?? '-'}/${id}`) }, <Icon n="cam" />, !!rec)}{rec ? <button {...hold} className="speak on" aria-label="Stop speaking" disabled={busy} onClick={() => void speak()}><Icon n="stop" s={20} fill />{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</button> : tool('Speak here', false, () => void speak(), <Icon n="mic" />, busy)}</div></div>
  </main>
}
