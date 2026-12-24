import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { pageTitle } from './page-doc'
import { db, chooseEmail, mediaURL, KINDS, type Book, type Note } from './db'
const P = { mail: 'M3 5h18v14H3zM3 6l9 7 9-7', home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', lib: 'M5 20V10a3 3 0 016 0v10M13 20V10a3 3 0 016 0v10M3 20h18', mic: 'M12 3a3 3 0 00-3 3v5a3 3 0 006 0V6a3 3 0 00-3-3zM6 11a6 6 0 0012 0M12 17v4', rev: 'M4 12a8 8 0 108-8 8 8 0 00-6 2.7M6 3v4h4M12 8v4l3 2', link: 'M6 6a2 2 0 100 .1M18 8a2 2 0 100 .1M12 18a2 2 0 100 .1M8 6.5l8 1.2M7 8l4 8M17 10l-4 6', play: 'M8 5l11 7-11 7z', pause: 'M8 5v14M16 5v14', back: 'M15 5l-7 7 7 7', cam: 'M4 8h4l2-3h4l2 3h4v11H4zM12 16a3 3 0 100-6 3 3 0 000 6z', key: 'M3 7h18v11H3zM7 11h.1M11 11h.1M15 11h.1M8 15h8', tray: 'M4 13l3-8h10l3 8v6H4zM4 13h5l1 2h4l1-2h5', search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l5 5', plus: 'M12 5v14M5 12h14', heart: 'M12 20S4 15 4 9.5A4.2 4.2 0 0112 7a4.2 4.2 0 018 2.5C20 15 12 20 12 20z', check: 'M5 12l5 5 9-10', x: 'M6 6l12 12M18 6L6 18', gear: 'M4 7h9M17 7h3M15 5v4M4 17h3M11 17h9M9 15v4', list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.1M4.5 12h.1M4.5 18h.1', quote: 'M5 13V9.5A3.5 3.5 0 018.5 6M5 13h4v4H5zM14 13V9.5A3.5 3.5 0 0117.5 6M14 13h4v4h-4z', undo: 'M8 5L4 9l4 4M4 9h10a5 5 0 010 10h-4', stop: 'M7 7h10v10H7z', star: 'M12 4l2.5 5.2 5.7.8-4.1 4 1 5.6L12 17l-5.1 2.6 1-5.6-4.1-4 5.7-.8z', edit: 'M5 19l1-4L16 5l3 3L9 18z' }
export type IconName = keyof typeof P
export const Icon = ({ n, s = 22, fill }: { n: IconName; s?: number; fill?: boolean }) => <svg width={s} height={s} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ flex: 'none' }}><path d={P[n]} /></svg>

const sub = (f: () => void) => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }
export const useRoute = () => useSyncExternalStore(sub, () => location.hash.slice(2)).split('/')
export const go = (p: string, replace = false) => { if (replace) location.replace('#/' + p); else location.hash = '#/' + p }

/** Opens a blank page ready to type. iOS raises the keyboard only for a field focused inside the tap itself, so a stand-in takes the focus until the page is there. */
export function startWriting(book?: string) {
  const i = document.createElement('input'); i.id = 'kb-hold'; i.setAttribute('aria-hidden', 'true'); i.tabIndex = -1; i.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;border:0;padding:0;font-size:16px'
  document.getElementById('kb-hold')?.remove(); document.body.append(i); i.focus({ preventScroll: true }); setTimeout(() => i.remove(), 4000); speakNext.on = false; speakNext.session = undefined; go('write/new/' + (book ?? ''))
}
/** The next new page starts listening by itself. */
export const speakNext = { on: false, page: '', session: undefined as string | undefined }
export function startSpeaking(book?: string, session?: string) { speakNext.on = true; speakNext.session = session; go('write/new/' + (book ?? '')) }
export function useMedia(id?: string) {
  const [u, set] = useState<string | null>(null)
  useEffect(() => { let on = true, url: string | null = null; set(null); if (id) void mediaURL(id).then(x => { url = x; on ? set(x) : x && URL.revokeObjectURL(x) }); return () => { on = false; if (url) URL.revokeObjectURL(url) } }, [id]); return u
}
const FOCUS: Record<string, string> = { meditations: '50% 15%', republic: '50% 28%', seneca: '50% 22%', prince: '38% 60%', apology: '62% 40%', aeneid: '22% 50%', ethics: '60% 20%', parthenon: '52% 50%', campagna: '70% 50%', athena: '50% 40%' }
export const Art = ({ book, name }: { book?: Book; name?: string }) => { const u = useMedia(book?.coverId), a = name ?? book?.art ?? 'parthenon'; return <img src={u ?? `./art/${a}.jpg`} alt="" style={{ objectPosition: u ? '50% 50%' : FOCUS[a] }} /> }
export const Arch = ({ book, name, w, h }: { book?: Book; name?: string; w?: number; h?: number }) => <span className="arch" style={{ width: w, height: h, ...(w ? { borderRadius: `${w / 2}px ${w / 2}px ${Math.round(w / 9) + 2}px ${Math.round(w / 9) + 2}px` } : {}) }}><Art book={book} name={name} />{(!w || w > 60) && <i />}</span>

export const useBooks = () => useLiveQuery(() => db.books.filter(b => !b.deleted).toArray()) ?? []
export const useNotes = () => useLiveQuery(() => db.notes.filter(n => !n.deleted).toArray())

let say: (t: string) => void = () => {}
export const toast = (t: string) => say(t)
export function Toaster() { const [t, set] = useState(''); useEffect(() => { let h: any; say = x => { set(x); clearTimeout(h); h = setTimeout(() => set(''), 3600) } }, []); return <div role="status" aria-live="polite">{t && <div className="toast">{t}</div>}</div> }

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const r = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = r.current!; if (!d.open) d.showModal(); document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = '' } }, [])
  return <dialog ref={r} aria-label={title} onClose={onClose} onClick={e => { if (e.target === r.current) onClose() }}><div className="body"><div className="row between"><h2>{title}</h2><button className="round" aria-label="Close" onClick={onClose}><Icon n="x" /></button></div>{children}</div></dialog>
}
/** Text that can be put right where it stands, with no separate edit screen. */
export function Editable({ value, onChange, label, placeholder, style }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; style?: React.CSSProperties }) {
  const [own, set] = useState<string | null>(null), r = useRef<HTMLTextAreaElement>(null), v = own ?? value
  useEffect(() => { const a = r.current; if (a) { a.style.height = '0'; a.style.height = a.scrollHeight + 'px' } }, [v])
  return <textarea ref={r} rows={1} className="inplace" aria-label={label} placeholder={placeholder} value={v} style={style} onChange={e => { set(e.target.value); onChange(e.target.value) }} onBlur={() => set(null)} />
}
export function Player({ id }: { id: string }) {
  const u = useMedia(id), a = useRef<HTMLAudioElement>(null), [on, set] = useState(false)
  return <>{u && <audio ref={a} src={u} preload="metadata" onEnded={() => set(false)} onPause={() => set(false)} onPlay={() => set(true)} />}<button className="round" aria-label={on ? 'Pause recording' : 'Play recording'} onClick={e => { e.stopPropagation(); const x = a.current; if (x) on ? x.pause() : void x.play().catch(() => toast('That recording would not play')) }}><Icon n={on ? 'pause' : 'play'} s={18} fill={!on} /></button></>
}
export function NoteTile({ n, book, onOpen, full }: { n: Note; book?: Book; onOpen: (n: Note) => void; full?: boolean }) {
  const src = [book && `${book.title}`, n.loc].filter(Boolean).join(', ')
  return <article className={'tile' + (n.kind === 'quote' ? '' : ' mine')}>
    <button style={{ width: '100%', textAlign: 'left' }} onClick={() => n.kind === 'page' ? go('write/' + n.id) : onOpen(n)}>{n.kind === 'page' && <span className="d" style={{ display: 'block', fontSize: 21, marginBottom: 6 }}>{pageTitle(n)}</span>}<span className={'q pre' + (full ? '' : ' clamp')} style={{ display: full ? 'block' : undefined }}>{(n.kind === 'page' && !n.title?.trim() ? n.text.trim().split('\n').slice(1).join('\n').trim() : n.text) || (n.kind === 'page' ? '' : n.speech === 'waiting' ? 'Saved. Words are on their way.' : 'A recording without words yet')}</span></button>
    <div className="row between" style={{ marginTop: 12 }}><span className="sub"><b style={{ fontWeight: 600 }}>{KINDS[n.kind]}</b>{src && <><br />{src}</>}</span>{n.audioId && <Player id={n.audioId} />}</div>
    {n.tags.length > 0 && <div className="wrap" style={{ marginTop: 12, gap: 6 }}>{n.tags.map(t => <span key={t} className="tag">{t}</span>)}</div>}
  </article>
}

export function LetterExclusion({ note }: { note: Note }) {
  return <label className="row letter-check"><input type="checkbox" checked={!!note.noLetter}
    onChange={e => void chooseEmail(note.id, e.target.checked ? 'exclude' : 'restore')} />Exclude from daily email</label>
}
