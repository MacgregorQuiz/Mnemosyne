import { lazy, StrictMode, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useLiveQuery } from 'dexie-react-hooks'
import '@fontsource/gfs-didot/400.css'
import '@fontsource-variable/commissioner/wght.css'
import './style.css'
import './letter.css'
import { db, DAY, dayKey, editBook, editNote, endSession, getSetting, KINDS, now, sessionMs, setSetting, startSession, addNote, type Book, type Kind, type Note, type Session, type Status } from './db'
import { dailyNine } from './smart'
import { advance, reviewable, type Deck } from './review'
import { useSearch } from './use-search'
const Connect = lazy(() => import('./connections').then(m => ({ default: m.Connect })))
import { useMeaning, MeaningControls } from './meaning'
import './discover.css'
import { addBook, importClips, lookUp, type Hit } from './books'
import { parseKindle } from './kindle'
import { makeBackup, restore, saveBackup } from './backup'
import { recoverDrafts, transcribeWaiting } from './speech'
import { Capture, Scan, useActive, useSpeechState } from './capture'
import { dur, Reading, SittingSheet } from './reading'
import { AfterReading, Gather, GoalSheet, HabitCard, Story } from './habit-ui'
import { GOAL } from './habit'
import { refreshReminder } from './remind'
import { FORGOTTEN } from './period'
import { connectLibrary, startSync, sync, syncNow, whenLoaded } from './sync'
import { Letter, Original, ReviewTabs, Unsubscribe } from './letter-ui'
import { NoteSheet } from './note'
import { pageTitle } from './page-doc'
const Write = lazy(() => import('./write').then(m => ({ default: m.Write })))
import { Arch, Art, go, Icon, NoteTile, Sheet, startSpeaking, startWriting, Toaster, toast, useBooks, useNotes, useRoute, type IconName } from './ui'

const clock = (ms: number) => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), z = (n: number) => String(n).padStart(2, '0'); return (h ? h + ':' : '') + z(Math.floor(s % 3600 / 60)) + ':' + z(s % 60) }
const useTick = (on: boolean) => { const [, f] = useState(0); useEffect(() => { if (!on) return; const t = setInterval(() => f(x => x + 1), 500); return () => clearInterval(t) }, [on]) }
const pile = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The nine are chosen once a day and kept, so leaving and coming back does not reshuffle them. */
async function today(): Promise<Deck> {
  await whenLoaded()
  return db.transaction('rw', db.settings, db.notes, async () => {
    const day = dayKey(), had = await getSetting<Deck | null>('daily', null)
    if (had?.day === day && had.items.length) return had
    const deck = { day, items: dailyNine(await db.notes.toArray()), done: 0 }
    if (deck.items.length) await setSetting('daily', deck)
    return deck
  })
}

function Today() {
  const books = useBooks(), notes = useNotes(), active = useActive()
  const last = useLiveQuery(() => getSetting('lastBook', '')), backed = useLiveQuery(() => getSetting('backedUpAt', 0)), daily = useLiveQuery(() => getSetting<any>('daily', null)), [open, setOpen] = useState(''), [fix, setFix] = useState(false), shared = useSync()
  useEffect(() => { if (notes?.length) void today() }, [notes?.length])
  if (!notes) return null
  const reading = books.find(b => b.id === (active?.bookId ?? last)) ?? books.filter(b => b.status === 'reading').sort((a, b) => b.updatedAt - a.updatedAt)[0], inbox = notes.filter(n => n.inbox).length, bk = new Map(books.map(b => [b.id, b]))
  const h = new Date().getHours(), left = daily?.day === dayKey() ? daily.items.length - daily.done : 0, first = left > 0 ? notes.find(n => n.id === daily.items[daily.done]?.ids[0] && reviewable(n, now())) : undefined, pages = notes.filter(n => n.kind === 'page').sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 2), recent = notes.filter(n => !pages.includes(n)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 4), oldest = Math.min(...notes.map(n => n.createdAt))
  return <main className="page today"><header className="row between"><div><p className="sub">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p><h1>{h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'}</h1></div><div className="row" style={{ gap: 8 }}>{inbox > 0 && <a className="chip" href="#/inbox" aria-label={`Inbox, ${pile(inbox, 'note')} to sort`} style={{ textDecoration: 'none' }}><Icon n="tray" s={20} />{inbox}</a>}<a className="round" href="#/settings" aria-label="Settings and backup"><Icon n="gear" /></a></div></header>
    {active && sessionMs(active) > FORGOTTEN && <div className="tile ai stack" style={{ gap: 12 }}><p>The timer has been running for {dur(sessionMs(active))}. Did you forget to stop it?</p><div className="wrap"><button className="btn p" onClick={() => setFix(true)}>Set the real time</button><a className="btn" href="#/timer">Still reading</a></div></div>}
    {(shared.state === 'login' || shared.state === 'different') && <a className="tile sync-alert" role="status" href="#/settings">
      <strong>{shared.state === 'login' ? 'Sign in again to sync' : 'Library connection paused'}</strong><br />
      Your edits are on this device. Open Settings →
    </a>}
    <section className="tile quick"><div className="quick-actions">
      <button className="btn p" onClick={() => startWriting()}><Icon n="edit" />Write</button>
      <button className="btn" aria-label="Speak a page" onClick={() => startSpeaking()}><Icon n="mic" />Speak</button>
      <a className="btn" href="#/scan"><Icon n="cam" />Scan</a>
    </div>{pages.map(p => <a key={p.id} className="paperrow" href={'#/write/' + p.id}><span className="grow">{pageTitle(p)}</span><Icon n="edit" s={18} /></a>)}</section>
    <div className="today-book">{books.length > 0 && <HabitCard book={reading} going={active?.bookId === reading?.id && !!active} onRead={async () => { await startSession(reading!); go('timer') }} />}
    {reading ? <section className="hero"><Art book={reading.coverId ? undefined : reading} name={reading.coverId ? 'parthenon' : undefined} /><i /><div><a className="grow" href={'#/book/' + reading.id} style={{ color: '#fff', textDecoration: 'none' }}><h2 className="clamp" style={{ fontSize: 30, WebkitLineClamp: 2 }}>{reading.title}</h2><p style={{ fontSize: 14, color: '#DCE1F0', marginTop: 4 }}>{reading.percent}% read</p></a></div></section>
      : <section className="hero"><Art name="parthenon" /><i /><div style={{ flexDirection: 'column', alignItems: 'stretch', textAlign: 'center' }}><h2>What are you reading?</h2><a className="btn" style={{ background: '#fff', color: '#161D3A' }} href="#/library/add">Add your first book</a></div></section>}</div>
    <div className="today-review"><div className="row between"><h2>Rediscover</h2><a className="backlink" href="#/letter"><Icon n="mail" s={19} />Daily email</a></div>
    {left > 0 ? <a className="tile row" href="#/rediscover" style={{ display: 'flex', gap: 16 }}><Arch book={bk.get(first?.bookId ?? '')} name={first?.bookId ? undefined : 'athena'} w={68} h={92} /><span className="grow"><span className="d clamp" style={{ fontSize: 20, lineHeight: 1.22, WebkitLineClamp: 3 }}>{first?.text ?? 'A question for you'}</span><span className="sub">{left} to rediscover today</span></span></a> : <a className="tile" href="#/rediscover">Open daily review →</a>}</div>
    {shared.state !== 'ok' && shared.state !== 'saving' && shared.state !== 'starting' && notes.length > 4 && now() - Math.max(backed ?? 0, oldest) > 7 * DAY && <a className="tile ai" href="#/settings"><b style={{ fontWeight: 600 }}>{backed ? `Last backup was ${Math.floor((now() - backed) / DAY)} days ago` : 'Nothing is backed up yet'}</b><br /><span className="sub">These notes have not reached your other devices. Save a copy.</span></a>}
    {recent.length > 0 && <section className="stack" style={{ gap: 12 }}><h2>Lately</h2><div className="stack notes" style={{ gap: 12 }}>{recent.map(n => <NoteTile key={n.id} n={n} book={bk.get(n.bookId ?? '')} onOpen={() => setOpen(n.id)} />)}</div></section>}
    {fix && active && <SittingSheet s={active} onClose={() => setFix(false)} />}{open && <NoteSheet id={open} onClose={() => setOpen('')} />}</main>
}

function AddBook({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState(''), [author, setAuthor] = useState(''), [hits, setHits] = useState<Hit[] | null>(null), [err, setErr] = useState('')
  useEffect(() => { if (q.trim().length < 3) { setHits(null); return } const c = new AbortController(), t = setTimeout(() => lookUp(q, c.signal).then(h => { setHits(h); setErr('') }).catch(e => { if (e.name !== 'AbortError') setErr('Could not reach Open Library. You can still add the book by hand.') }), 450); return () => { clearTimeout(t); c.abort() } }, [q])
  const add = async (h: Hit) => { const b = await addBook(h); await setSetting('lastBook', b.id); onClose(); go('book/' + b.id) }
  return <Sheet title="Add a book" onClose={onClose}><label className="search"><Icon n="search" s={20} /><input autoFocus aria-label="Title" placeholder="Title, or title and author" value={q} onChange={e => setQ(e.target.value)} /></label>{err && <p className="sub">{err}</p>}
    {hits?.map((h, i) => <button key={i} className="tile row" style={{ display: 'flex', padding: 12 }} onClick={() => void add(h)}><span className="arch" style={{ width: 48, height: 64 }}>{h.cover && <img src={`https://covers.openlibrary.org/b/id/${h.cover}-S.jpg`} alt="" loading="lazy" />}</span><span className="grow"><span className="d" style={{ fontSize: 19 }}>{h.title}</span><br /><span className="sub">{[h.author, h.year].filter(Boolean).join(', ')}</span></span></button>)}
    {q.trim() && <div className="stack" style={{ gap: 10 }}><p className="sub">Not listed? Add it as you typed it.</p><input className="field" aria-label="Author" placeholder="Author" value={author} onChange={e => setAuthor(e.target.value)} /><button className="btn p" onClick={() => void add({ title: q, author })}>Add {q.trim()}</button></div>}</Sheet>
}

/** Writing comes first. The camera and the microphone are there for when they are quicker. */
function WriteRow({ book }: { book: string }) {
  const side = { width: 50, height: 50, borderRadius: 25 }
  return <div className="row" style={{ gap: 10 }}><button className="btn p grow" onClick={() => startWriting(book)}><Icon n="edit" s={20} />Write</button><a className="round" style={side} href={'#/scan/' + book} aria-label="Scan a page"><Icon n="cam" /></a><a className="round" style={side} href={'#/capture/' + book} aria-label="Record a quote"><Icon n="mic" /></a></div>
}
function Library({ arg }: { arg?: string }) {
  const books = useBooks(), notes = useNotes() ?? [], [q, setQ] = useState(''), [f, setF] = useState<'all' | Status>('all'), [kind, setKind] = useState<Kind | 'all'>('all'), [open, setOpen] = useState(''), bk = useMemo(() => new Map(books.map(b => [b.id, b])), [books])
  const count = new Map<string, number>(); for (const n of notes) if (n.bookId) count.set(n.bookId, (count.get(n.bookId) ?? 0) + 1)
  const results = useSearch(notes, bk, q.trim())
  const engine = useMeaning(notes, q.trim())
  const filter = (n: Note) => kind === 'all' || n.kind === kind
  const found = (q.trim() ? results.notes : kind !== 'all' ? [...notes].sort((a, b) => b.createdAt - a.createdAt) : []).filter(filter)
  const extra = useMemo(() => {
    const hits = new Set(results.notes.map(n => n.id)), byId = new Map(notes.map(n => [n.id, n]))
    return engine.matches.map(m => byId.get(m.id)).filter((n): n is Note => !!n && !hits.has(n.id) && filter(n))
  }, [notes, results, engine.matches, kind])
  const shown = q.trim() ? results.books : books.filter(b => f === 'all' || b.status === f).sort((a, b) => b.updatedAt - a.updatedAt)
  const looking = !!q.trim() || kind !== 'all'
  const [limit, setLimit] = useState(40)
  useEffect(() => setLimit(40), [q, kind])
  return <main className="page"><header className="row between"><h1>Library</h1><button className="round" aria-label="Add a book" onClick={() => go('library/add')}><Icon n="plus" /></button></header>
    <label className="search"><Icon n="search" s={20} /><input type="search" aria-label="Search books, quotes and thoughts" spellCheck={false} autoComplete="off" maxLength={240} placeholder="Search books, quotes, thoughts" value={q} onChange={e => setQ(e.target.value)} /></label>
    {results.suggestions.length > 0 && <div className="wrap suggestions"><span className="sub">Try</span>
      {results.suggestions.map(word => <button key={word} className="chip" onClick={() => setQ(word)}>{word}</button>)}</div>}
    <MeaningControls engine={engine} />
    <div className="scroll">{looking ? <><button className="chip" aria-pressed={kind === 'all'} onClick={() => setKind('all')}>Everything</button>{(Object.keys(KINDS) as Kind[]).filter(k => k === kind || notes.some(n => n.kind === k)).map(k => <button key={k} className="chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{KINDS[k]}</button>)}</> : <>{([['all', 'All'], ['reading', 'Reading'], ['finished', 'Finished'], ['next', 'Next']] as const).map(([k, l]) => <button key={k} className="chip" aria-pressed={f === k} onClick={() => setF(k)}>{l}</button>)}{notes.some(n => n.kind === 'page') && <button className="chip" onClick={() => setKind('page')}>My pages</button>}{notes.some(n => n.kind === 'model') && <button className="chip" onClick={() => setKind('model')}>Mental models</button>}{notes.some(n => n.kind === 'principle') && <button className="chip" onClick={() => setKind('principle')}>Principles</button>}</>}</div>
    {kind === 'all' && shown.length > 0 && <div className="arcade">{shown.map(b => <a key={b.id} className="arch-link" href={'#/book/' + b.id}><Arch book={b} /><span className="d clamp" style={{ WebkitLineClamp: 2 }}>{b.title}</span><span className="sub" style={{ fontSize: 13 }}>{count.get(b.id) ? pile(count.get(b.id)!, 'note') : b.status === 'next' ? 'Up next' : 'No notes yet'}</span></a>)}</div>}
    {looking && <p className="sub" role="status">{results.busy ? 'Searching…' : found.length + (found.length === 1 ? ' note' : ' notes')}{extra.length ? ' · ' + extra.length + ' by meaning' : ''}</p>}
    {extra.length > 0 && <details className="semantic-results" open={!found.length}><summary>Related by meaning · {extra.length}</summary>
      <div className="stack notes">{extra.map(n => <NoteTile key={n.id} n={n} book={bk.get(n.bookId ?? '')} onOpen={() => setOpen(n.id)} />)}</div></details>}
    {looking && <section className="stack notes" style={{ gap: 12 }}>{found.slice(0, limit).map(n => <NoteTile key={n.id} n={n} book={bk.get(n.bookId ?? '')} onOpen={() => setOpen(n.id)} />)}</section>}
    {found.length > limit && <button className="btn" onClick={() => setLimit(limit + 40)}>Show more</button>}
    {looking && !results.busy && !engine.progress && !found.length && !extra.length && !(kind === 'all' && shown.length) && <p className="sub">Nothing matches. Try one word, an author or a tag.</p>}
    {!books.length && !looking && <div className="tile ai stack"><p>Your shelves are empty. Add a book, or bring in the highlights you already have on Kindle.</p><div className="wrap"><button className="btn p" onClick={() => go('library/add')}>Add a book</button><a className="btn" href="#/kindle">Import from Kindle</a></div></div>}
    {books.length > 0 && !looking && <a className="btn" href="#/kindle">Import from Kindle</a>}
    {arg === 'add' && <AddBook onClose={() => go('library', true)} />}{open && <NoteSheet id={open} onClose={() => setOpen('')} />}</main>
}

function BookPage({ id, after }: { id: string; after?: boolean }) {
  const b = useLiveQuery(() => db.books.get(id), [id]), notes = (useNotes() ?? []).filter(n => n.bookId === id), sessions = useLiveQuery(() => db.sessions.where('bookId').equals(id).filter(s => !s.deleted).toArray(), [id]) ?? [], active = useActive(), [f, setF] = useState(0), [open, setOpen] = useState(''), [edit, setEdit] = useState(false)
  useEffect(() => { void setSetting('lastBook', id); scrollTo(0, 0) }, [id])
  if (!b || b.deleted) return null
  const time = sessions.reduce((a, s) => a + sessionMs(s), 0), list = notes.filter(n => f === 0 || (f === 1) === (n.kind === 'quote')), roots = list.filter(n => f === 2 || !n.parentId || !list.some(x => x.id === n.parentId)).sort((x, y) => y.createdAt - x.createdAt), ordered = roots.flatMap(n => [n, ...(f === 2 ? [] : list.filter(x => x.parentId === n.id).sort((x, y) => x.createdAt - y.createdAt))])
  return <main className="page"><div className="row between"><a href="#/library" className="row" style={{ gap: 4, minHeight: 44, textDecoration: 'none', fontWeight: 500, marginLeft: -8 }}><Icon n="back" />Library</a><button className="round" aria-label="Edit book" onClick={() => setEdit(true)}><Icon n="edit" /></button></div>
    <section className="row" style={{ gap: 20, alignItems: 'flex-end' }}><Arch book={b} w={142} h={192} /><div className="grow"><h1 style={{ fontSize: 30, overflowWrap: 'anywhere' }}>{b.title}</h1><p className="sub" style={{ margin: '6px 0 14px', fontSize: 15 }}>{b.author}</p><div role="img" aria-label={`${b.percent} percent read`} style={{ height: 6, borderRadius: 3, background: 'var(--line)', overflow: 'hidden' }}><div style={{ width: b.percent + '%', height: 6, background: 'var(--blue)' }} /></div><p className="sub" style={{ marginTop: 8 }}>{b.percent}% read{time > 0 && <><br /><a href={'#/reading/' + id}>{dur(time)} over {pile(sessions.length, 'sitting')}</a></>}</p></div></section>
    <WriteRow book={id} />
    <button className="btn" onClick={async () => { await startSession(b); go('timer') }}><Icon n="play" s={20} fill />{active?.bookId === id ? 'Back to the timer' : 'Start reading'}</button>
    <div className="seg" role="group" aria-label="Show">{['All', 'Quotes', 'My thoughts'].map((l, i) => <button key={l} aria-pressed={f === i} onClick={() => setF(i)}>{l}</button>)}</div>
    {notes.length > 1 && <a className="btn" href={'#/gather/' + id}>Read all {notes.length} as one document</a>}
    <section className="stack notes" style={{ gap: 12 }}>{ordered.map(n => <NoteTile key={n.id} n={n} onOpen={() => setOpen(n.id)} />)}{!ordered.length && <p className="sub wide">Nothing here yet. Write a page, read a line aloud, or photograph the book.</p>}</section>
    {open && <NoteSheet id={open} onClose={() => setOpen('')} />}{edit && <EditBook b={b} onClose={() => setEdit(false)} />}{after && <AfterReading book={b} onClose={() => go('book/' + id, true)} />}</main>
}
function EditBook({ b, onClose }: { b: Book; onClose: () => void }) {
  const [sure, setSure] = useState(false), up = (p: Partial<Book>) => void editBook(b.id, p)
  return <Sheet title="Edit book" onClose={onClose}><label className="lab">Title<input className="field" defaultValue={b.title} onChange={e => e.target.value.trim() && up({ title: e.target.value })} /></label><label className="lab">Author<input className="field" defaultValue={b.author} onChange={e => up({ author: e.target.value })} /></label>
    <div className="seg" role="group" aria-label="Status">{([['reading', 'Reading'], ['finished', 'Finished'], ['next', 'Next']] as const).map(([k, l]) => <button key={k} aria-pressed={b.status === k} onClick={() => up({ status: k, ...(k === 'finished' ? { percent: 100, finishedAt: b.finishedAt ?? now() } : {}) })}>{l}</button>)}</div>
    <label className="lab">Progress, {b.percent}%<input type="range" min={0} max={100} value={b.percent} onChange={e => up({ percent: +e.target.value })} style={{ width: '100%', height: 44, accentColor: 'var(--blue)' }} /></label>
    <div className="row" style={{ gap: 0 }} role="group" aria-label="Your rating">{[1, 2, 3, 4, 5].map(i => <button key={i} className={'starbtn' + ((b.rating ?? 0) >= i ? ' on' : '')} aria-label={`${i} of 5 stars`} onClick={() => up({ rating: b.rating === i ? 0 : i })}><Icon n="star" fill={(b.rating ?? 0) >= i} /></button>)}</div>
    {b.coverId && <button className="btn" onClick={() => up({ coverId: undefined })}>Use the artwork instead of the cover</button>}
    <button className="btn bad" onClick={async () => { if (!sure) return setSure(true); await editBook(b.id, { deleted: 1 }); await db.notes.where('bookId').equals(b.id).modify({ inbox: 1, bookId: undefined, updatedAt: now() }); onClose(); go('library'); toast('Book removed. Its notes are in your inbox.') }}>{sure ? 'Remove, and move its notes to the inbox' : 'Remove book'}</button></Sheet>
}

function Timer() {
  const s = useActive(), b = useLiveQuery(async () => s ? db.books.get(s.bookId) : undefined, [s?.bookId]), caught = useLiveQuery(async () => s ? db.notes.filter(n => n.sessionId === s.id && !n.deleted).count() : 0, [s?.id]) ?? 0; useTick(!!s && !s.pausedAt)
  useEffect(() => { let l: any; const ask = () => { if (document.visibilityState === 'visible') void (navigator as any).wakeLock?.request('screen').then((x: any) => l = x).catch(() => {}) }; ask(); document.addEventListener('visibilitychange', ask); return () => { document.removeEventListener('visibilitychange', ask); void l?.release?.() } }, [])
  const missing = useLiveQuery(async () => !(await db.sessions.toArray()).some(x => !x.endedAt && !x.deleted)); const fixing = useRef(false); useEffect(() => { if (missing && !fixing.current) go('', true) }, [missing])
  const [fix, setFix] = useState(false), openFix = () => { fixing.current = true; setFix(true) }
  if (!s || !b) return null
  const move = (d: number) => { const p = Math.max(0, Math.min(100, b.percent + d)); void editBook(b.id, { percent: p }); void db.sessions.update(s.id, { to: p, updatedAt: now() }) }
  const toggle = () => void db.sessions.update(s.id, s.pausedAt ? { pausedMs: s.pausedMs + now() - s.pausedAt, pausedAt: undefined, updatedAt: now() } : { pausedAt: now(), updatedAt: now() })
  return <main className="timer"><section className="top"><img src="./art/campagna.jpg" alt="" /><div><a className="round" href={'#/book/' + b.id} aria-label="Back to the book, timer keeps running" style={{ background: 'rgba(22,29,58,.6)', color: '#fff' }}><Icon n="back" /></a></div><div><p className="clock" role="timer">{clock(sessionMs(s))}</p><h1 style={{ fontSize: 26, marginTop: 10 }}>{b.title}</h1><p style={{ color: '#E4E8F5', marginTop: 6 }}>{sessionMs(s) > FORGOTTEN ? 'Did you forget to stop it?' : s.pausedAt ? 'Paused' : caught ? `${pile(caught, 'note')} captured this sitting` : 'Lock your phone if you like. It keeps counting.'}</p></div></section>
    <section className="low"><div><div className="row between"><div><p className="sub" style={{ fontSize: 15 }}>You are at</p><p className="d" style={{ fontSize: 28 }}>{b.percent}%</p></div><div className="row" style={{ gap: 8 }}><button className="round lg" aria-label="Back one percent" onClick={() => move(-1)} style={{ fontSize: 24 }}>−</button><button className="round lg" aria-label="Forward one percent" onClick={() => move(1)} style={{ fontSize: 24 }}>+</button></div></div>
      <WriteRow book={b.id} />
      <div className="row"><button className="btn grow" onClick={toggle}>{s.pausedAt ? 'Resume' : 'Pause'}</button><button className="btn grow" onClick={async () => { const t = sessionMs(s); if (t > FORGOTTEN) return openFix(); fixing.current = true; await endSession(s); if (t < 5000) toast('Too short to log'); go('book/' + b.id + (t < 5000 ? '' : '/after'), true) }}>Finish</button></div><button className="chip" style={{ background: 'none', alignSelf: 'center', color: 'var(--link)' }} onClick={() => openFix()}>Change the time</button></div></section>{fix && <SittingSheet s={s} onClose={ok => { fixing.current = ok; setFix(false); if (ok) go('book/' + b.id + '/after', true) }} />}</main>
}

function Rediscover() {
  const [d, setD] = useState<Deck | null>(null), notes = useNotes(), books = useBooks()
  const [msg, setMsg] = useState(''), [open, setOpen] = useState(''), [busy, setBusy] = useState(false)
  const bk = new Map(books.map(b => [b.id, b]))
  useEffect(() => { void today().then(setD) }, [])
  const it = d?.items[d.done], ns = (it?.ids ?? []).map(i => notes?.find(n => n.id === i))
    .filter((n): n is Note => !!n && reviewable(n, now())), n = ns[0], book = bk.get(n?.bookId ?? '')
  if (!d || !notes) return null
  const next = async (answer: Parameters<typeof advance>[1]) => {
    if (busy) return
    setBusy(true)
    try {
      const result = await advance(d, answer)
      if (!result) { setD(await today()); setMsg('Review refreshed.'); return }
      setD(result.next)
      setMsg(Number.isFinite(result.earliest) ? 'Next due ' + new Date(result.earliest).toLocaleDateString(undefined,
        { day: 'numeric', month: 'short', year: 'numeric' }) + '.' : answer === 'archive' ? 'Archived.' : '')
    } catch { toast('Could not save review. Please try again.') }
    finally { setBusy(false) }
  }
  return <main className="page review-page"><header className="row between"><h1>Rediscover</h1>{it && <span className="sub" style={{ fontSize: 15 }}>{d.done + 1} of {d.items.length}</span>}</header><ReviewTabs />
    {it ? <><article className="card9" key={d.done}><Art book={book?.coverId ? undefined : book} name={book && !book.coverId ? undefined : it.ids.length ? 'athena' : 'parthenon'} /><div><p style={{ color: 'var(--gold)', fontWeight: 600, fontSize: 15 }}>{it.kind}</p>{it.text && <p className="d" style={{ fontSize: 25, lineHeight: 1.25 }}>{it.text}</p>}{ns.map(x => <button key={x.id} style={{ textAlign: 'left' }} onClick={() => setOpen(x.id)}><span className="pre" style={{ display: 'block', fontFamily: x.kind === 'quote' ? 'var(--didot)' : undefined, fontSize: ns.length > 1 ? 19 : x.text.length > 180 ? 19 : x.kind === 'quote' ? 25 : 21, lineHeight: 1.3 }}>{x.text}</span><span className="sub">{x.kind === 'quote' ? [bk.get(x.bookId ?? '')?.author, bk.get(x.bookId ?? '')?.title, x.loc].filter(Boolean).join(', ') || 'Quote' : 'You' + (bk.get(x.bookId ?? '') ? ', while reading ' + bk.get(x.bookId!)!.title : '')}</span></button>)}{!it.text && !ns.length && <p>Already reviewed or no longer available.</p>}
      {n && <div className="wrap review-tools">
        <button className="chip" aria-pressed={!!n.important} onClick={() => void db.notes.update(n.id,
          { important: !n.important, importantAt: Math.max(now(), (n.importantAt ?? 0) + 1) })}>
          <Icon n="star" s={18} fill={!!n.important} />Important</button>
        {ns.length === 1 && <button className="chip" disabled={busy} onClick={() => void next('archive')}>Archive</button>}
        <button className="round" aria-label="Favourite" aria-pressed={!!n.fav} style={n.fav ? { background: '#6B2438', color: '#fff' } : { background: 'var(--bg)' }} onClick={() => void editNote(n.id, { fav: n.fav ? 0 : 1 })}><Icon n="heart" fill={!!n.fav} /></button>
      </div>}</div></article>
      <div className="stack recall">
        <p className="sub" role="status">{msg} {n ? ns.length > 1 ? 'Rate both together. Important marks the first.' : n.important ? 'Important ideas get priority.' : 'How well did you remember this?' : ''}</p>
        {n ? <>
          <div className="row">{(['Forgotten', 'Remembered'] as const).map(a =>
            <button key={a} className={'btn grow' + (a === 'Remembered' ? ' p' : '')} disabled={busy} onClick={() => void next(a)}>{a}</button>)}</div>
          <details key={d.done}><summary>Choose an interval instead</summary>
            <div className="wrap">{([['Day', 1], ['Week', 7], ['Month', 30], ['Year', 365]] as const).map(([l, k]) =>
              <button key={l} className="chip" disabled={busy} onClick={() => void next(k)}>{l}</button>)}</div></details>
        </> : !it.text ? <button className="btn" onClick={() => void next('skip')}>Next</button> :
        <div className="row"><button className="btn p grow" onClick={async () => { const p = await addNote({ kind: 'page', origin: 'typed', title: it.text, doc: { type: 'doc', content: [{ type: 'paragraph' }] } }); go('write/' + p.id) }}><Icon n="edit" />Write an answer</button><button className="btn" onClick={() => void next('skip')}>Next</button></div>}</div></>
      : <div className="card9"><Art name="aeneid" /><div><h2>{d.items.length ? 'That’s all for today' : 'Nothing to rediscover yet'}</h2><p className="sub" style={{ fontSize: 16 }}>{d.items.length ? 'A new set is waiting tomorrow.' : 'Save a few quotes and thoughts, and they will start coming back to you here.'}</p><p role="status" className="sub">{msg}</p><a className="backlink" href="#/connect">Explore connections →</a></div></div>}
    {open && <NoteSheet id={open} onClose={() => setOpen('')} />}</main>
}

function Inbox() {
  const notes = (useNotes() ?? []).filter(n => n.inbox).sort((a, b) => b.createdAt - a.createdAt), books = useBooks(), bk = new Map(books.map(b => [b.id, b])), [pick, setPick] = useState<string[]>([]), [open, setOpen] = useState('')
  return <main className="page"><header><h1>Inbox</h1><p className="sub" style={{ marginTop: 6, fontSize: 15 }}>{notes.length ? 'Notes without a book, or that need a second look' : 'All sorted'}</p></header>{notes.length > 1 && <div className="wrap"><button className="chip" onClick={() => setPick(pick.length ? [] : notes.map(n => n.id))}>{pick.length ? 'Clear' : 'Select all'}</button>{pick.length > 0 && <><select className="chip" aria-label="Move selected to a book" value="" onChange={async e => { for (const id of pick) await editNote(id, { bookId: e.target.value, inbox: 0 }); toast(`${pile(pick.length, 'note')} filed`); setPick([]) }}><option value="">Move {pick.length} to</option>{books.map(b => <option key={b.id} value={b.id}>{b.title}</option>)}</select><button className="chip" onClick={async () => { for (const id of pick) await editNote(id, { inbox: 0 }); setPick([]) }}>File as they are</button></>}</div>}
    <section className="stack" style={{ gap: 12 }}>{notes.map(n => <div key={n.id} className="row">{notes.length > 1 && <input type="checkbox" aria-label="Select note" checked={pick.includes(n.id)} onChange={() => setPick(p => p.includes(n.id) ? p.filter(x => x !== n.id) : [...p, n.id])} style={{ width: 24, height: 24, accentColor: 'var(--blue)', flex: 'none' }} />}<div className="grow"><NoteTile n={n} book={bk.get(n.bookId ?? '')} onOpen={() => setOpen(n.id)} /></div></div>)}</section>{open && <NoteSheet id={open} onClose={() => setOpen('')} />}</main>
}

function Kindle() {
  const [t, setT] = useState(''), [res, setRes] = useState(''), file = useRef<HTMLInputElement>(null)
  const run = async (s: string) => { const c = parseKindle(s); if (!c.length) return setRes('No highlights found in that. Check that it is one of the three kinds below.'); const r = await importClips(c); setT(''); setRes(`${pile(r.added, 'highlight')} added to ${pile(r.books, 'book')}${r.skipped ? `, ${r.skipped} already here` : ''}.`) }
  return <main className="page"><header><h1>From Kindle</h1><p className="sub" style={{ marginTop: 6, fontSize: 15 }}>Import as often as you like. Anything already here is skipped.</p></header><input ref={file} type="file" multiple accept=".html,.htm,.txt,text/html,text/plain" hidden onChange={async e => { const s = await Promise.all([...e.target.files ?? []].map(f => f.text())); for (const x of s) await run(x); e.target.value = '' }} /><button className="btn p" onClick={() => file.current?.click()}>Choose a Kindle file</button><textarea className="field" rows={5} aria-label="Pasted highlights" placeholder="Or paste highlights here" value={t} onChange={e => setT(e.target.value)} />{t.trim() && <button className="btn" onClick={() => void run(t)}>Import what I pasted</button>}<p role="status" style={{ fontWeight: 600 }}>{res}</p>
    <section className="stack">{[['From the Kindle app', 'Open the book or PDF, tap the notebook icon, then Share, and email it to yourself. Save the attached file, then choose it above. This is the route for PDFs you sent to Kindle.'], ['From the web', 'In Safari open read.amazon.com/notebook, pick a book, select all, copy, and paste above. Amazon shows only books bought or borrowed there, and publishers may cut long highlights short.'], ['From a Kindle e-reader', 'Plug it into the ThinkPad and take My Clippings.txt from the documents folder. It holds every highlight made on that device, from any source.']].map(([h, p]) => <div key={h}><h2 style={{ fontSize: 22 }}>{h}</h2><p style={{ marginTop: 6 }}>{p}</p></div>)}<a className="btn" href="https://read.amazon.com/notebook" target="_blank" rel="noreferrer">Open the Kindle notebook page</a></section></main>
}

function useSync() { const [, f] = useState(0); useEffect(() => { const l = () => f(x => x + 1); sync.subs.add(l); return () => { sync.subs.delete(l) } }, []); return { state: sync.state, at: sync.at, held: sync.held } }
function LibraryAccess() {
  const shared = useSync(), [confirmed, setConfirmed] = useState(false)
  const remote = sync.remote
  useEffect(() => setConfirmed(false), [remote])
  return <section className="stack" style={{ gap: 12 }}><h2>Your library, everywhere</h2>
    <p role="status">{{ ok: 'Up to date. Last checked at ' + new Date(shared.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + '.' +
      (shared.held ? ` Email choices, ratings or Important marks on ${pile(shared.held, 'note')} are only on this device until the server is updated.` : ''),
      saving: 'Saving your changes.', starting: 'Opening the shared library.',
      offline: 'Cannot connect. Changes stay here until you reconnect.',
      login: 'Sign in again to sync. Your offline edits stay here. Keep this site’s data.',
      different: 'Sync paused. This device and the server have not been matched. No notes will be uploaded.',
      failed: 'The shared library could not be reached. Changes stay here. We’ll retry shortly.',
      none: 'This copy of the app is not shared. Its library stays on this device.' }[shared.state]}</p>
    {shared.state === 'different' && <div className="tile stack pre">
      <p>Device library · {sync.local || 'Local only'}<br />Server library · {remote || 'Missing or unavailable'}</p>
      <p>Make a backup below before changing anything. Keep using this device offline or reconnect to the original library.</p>
      {!sync.local && remote && <>
        <label className="row letter-check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
          I want to combine all local entries and recordings with this shared library. Newer edits win.</label>
        <button className="btn p" disabled={!confirmed} onClick={() => void connectLibrary(remote)}>Connect and combine</button></>}
    </div>}
    {['login', 'offline', 'failed'].includes(shared.state) && <a className="btn p" href="./api/login">Sign in again</a>}
    {shared.state !== 'none' && <button className="btn" onClick={() => void syncNow()}>Check now</button>}
    {shared.state === 'ok' && <form action="./api/login" method="post">
      <p className="sub">Signing out stops sync. Notes stay readable on this device.</p>
      <button className="chip" name="logout" value="1">Sign out of sync</button>
    </form>}
  </section>
}
function Settings() {
  const notes = useNotes() ?? [], books = useBooks(), model = useLiveQuery(() => getSetting('model', 'base')) ?? 'base', theme = useLiveQuery(() => getSetting('theme', 'auto')) ?? 'auto', backed = useLiveQuery(() => getSetting('backedUpAt', 0)) ?? 0, [file, setFile] = useState<File | null>(null), [busy, setBusy] = useState(''), [disk, setDisk] = useState(''), up = useRef<HTMLInputElement>(null), speech = useSpeechState(), tidy = useLiveQuery(() => getSetting('tidy', true)) ?? true, goal = useLiveQuery(() => getSetting('goal', GOAL)) ?? GOAL, [aim, setAim] = useState(false)
  useEffect(() => { void (async () => { const p = await navigator.storage?.persisted?.(), e = await navigator.storage?.estimate?.(); setDisk(`${((e?.usage ?? 0) / 1e6).toFixed(0)} MB used. ${p ? 'The device has promised not to clear it.' : 'Add the app to your home screen so the device keeps it.'}`) })() }, [notes.length])
  return <main className="page"><h1>Settings</h1>
    <LibraryAccess />
    <section className="stack" style={{ gap: 12 }}><h2>Your habit</h2><p>{goal.minutes} minutes a day, {goal.days} days a week.</p><button className="btn" onClick={() => setAim(true)}>Change goal or reminder</button>{aim && <GoalSheet onClose={() => setAim(false)} />}</section>
    <a className="btn" href="#/letter"><Icon n="mail" />Daily email and preview</a>
    <section className="stack" style={{ gap: 12 }}><h2>Backup</h2><p>{pile(books.length, 'book')} and {pile(notes.length, 'note')}. {backed ? `Last saved ${new Date(backed).toLocaleDateString()}.` : ''}</p>{file ? <button className="btn p" onClick={async () => { try { if (await saveBackup(file)) { setFile(null); toast('Backup saved') } } catch { toast('The backup could not be saved') } }}>Save {file.name}</button> : <button className="btn p" disabled={!!busy} onClick={async () => { setBusy('Packing'); try { setFile(await makeBackup()) } catch { toast('The backup could not be made') } setBusy('') }}>{busy || 'Make a backup'}</button>}<p className="sub">Includes Markdown, CSV and available recordings and photos. Sign in to fetch media that is only on the server.</p>
      <input ref={up} type="file" accept=".zip,application/zip" hidden onChange={async e => { const f = e.target.files?.[0]; if (!f) return; try { const n = await restore(f); toast(n ? `${pile(n, 'item')} brought in` : 'Already up to date') } catch (x: any) { toast(x.message ?? 'That file could not be read') } e.target.value = '' }} /><button className="btn" onClick={() => up.current?.click()}>Bring in a backup</button><p className="sub">This merges, and the newer version of each note wins.</p><a className="btn" href="#/print">Print, or save as PDF</a></section>
    <section className="stack" style={{ gap: 12 }}><h2>Voice</h2><div className="seg" role="group" aria-label="Speech model">{([['base', 'Quick, 77 MB'], ['small', 'Sharper, 249 MB']] as const).map(([k, l]) => <button key={k} aria-pressed={model === k} onClick={() => void setSetting('model', k)}>{l}</button>)}</div><p className="sub">{speech || 'English. Downloaded once, then it works offline and nothing you say leaves the device. Try Sharper on the iPhone Air, and stay on Quick on the iPad.'}</p><label className="row between" style={{ minHeight: 44 }}><span>Leave out “you know”, “like” and “yeah”</span><input type="checkbox" checked={tidy} onChange={e => void setSetting('tidy', e.target.checked)} style={{ width: 24, height: 24, accentColor: 'var(--blue)' }} /></label><p className="sub">While speaking, say “new paragraph” to start one, and “quote” and “end quote” around a line to set it as a quote. Your recording is always kept as you said it.</p></section>
    <section className="stack" style={{ gap: 12 }}><h2>Look</h2><div className="seg" role="group" aria-label="Theme">{[['auto', 'Automatic'], ['light', 'Marble'], ['dark', 'Night']].map(([k, l]) => <button key={k} aria-pressed={theme === k} onClick={() => void setSetting('theme', k)}>{l}</button>)}</div></section>
    <a className="btn" href="#/kindle">Import from Kindle</a><p className="sub">{disk}</p><p className="sub">Book details and covers come from Open Library. Artwork is public domain, from The Metropolitan Museum of Art. Fetching a cover sends only the book title.</p></main>
}
function Print() {
  const books = useBooks(), notes = useNotes(); if (!notes) return null
  return <main className="page"><button className="btn p noprint" onClick={() => print()}>Print, or save as PDF</button><h1>My library</h1>{[...books, null].map(b => { const l = notes.filter(n => b ? n.bookId === b.id : !n.bookId).sort((x, y) => x.createdAt - y.createdAt); return l.length ? <section key={b?.id ?? '-'} className="stack"><h2>{b ? `${b.title}, ${b.author}` : 'Not in a book'}</h2>{l.map(n => <article key={n.id}>{n.title && <h2 style={{ fontSize: 21 }}>{n.title}</h2>}<p className="pre" style={n.kind === 'quote' ? { fontFamily: 'var(--didot)', fontSize: 19 } : {}}>{n.text}</p><p className="sub">{[KINDS[n.kind], n.loc, n.tags.join(', ')].filter(Boolean).join('. ')}</p></article>)}</section> : null })}</main>
}

function Nav({ on, book }: { on: string; book?: string }) {
  const T = ({ k, l, i, h }: { k: string; l: string; i: IconName; h: string }) => <a href={'#/' + h} aria-current={on === k ? 'page' : undefined}><Icon n={i} />{l}</a>
  return <nav className="tabs" aria-label="Main"><span className="d brand">Mnemosyne</span><T k="today" l="Today" i="home" h="" /><T k="library" l="Library" i="lib" h="library" /><button className="mic" aria-label="Write" onClick={() => startWriting(book)}><Icon n="edit" s={28} /></button><T k="rediscover" l="Rediscover" i="rev" h="rediscover" /><T k="connect" l="Connect" i="link" h="connect" /><a className="desktop-settings" aria-current={on === 'settings' ? 'page' : undefined} href="#/settings"><Icon n="gear" />Settings</a></nav>
}
function Running() { const s = useActive(); useTick(!!s && !s.pausedAt); return s ? <a className="now" href="#/timer" aria-label="Open the reading timer"><Icon n={s.pausedAt ? 'pause' : 'play'} s={16} fill={!s.pausedAt} />{clock(sessionMs(s))}</a> : null }
function App() {
  const [r = '', a, b] = useRoute(), theme = useLiveQuery(() => getSetting('theme', 'auto'))
  useEffect(() => { if (theme) document.documentElement.dataset.theme = theme }, [theme]); useEffect(() => { scrollTo(0, 0) }, [r])
  const bare = ['capture', 'scan', 'timer', 'write'].includes(r), id = a && a !== '-' ? a : undefined
  return <>{r === 'library' ? <Library arg={a} /> : r === 'book' && a ? <BookPage id={a} after={b === 'after'} /> : r === 'reading' ? <Reading key={a} bookArg={id} /> : r === 'story' ? <Story /> : r === 'gather' && a ? <Gather key={a + b} a={a} b={b} /> : r === 'timer' ? <Timer /> : r === 'capture' ? <Capture key={a + '/' + b} bookArg={id} parentArg={b} /> : r === 'write' ? <Suspense fallback={null}><Write id={a} bookArg={b} /></Suspense> : r === 'scan' ? <Scan bookArg={id} pageArg={b} /> : r === 'letter' ? <Letter /> : r === 'original' && a ? <Original key={a} id={a.replace(/%3A/gi, ':')} /> : r === 'unsubscribe' && a ? <Unsubscribe key={a} token={a} /> : r === 'rediscover' ? <Rediscover /> : r === 'connect' ? <Suspense fallback={<main className="page">Loading connections…</main>}><Connect key={a} initial={a} /></Suspense> : r === 'inbox' ? <Inbox /> : r === 'kindle' ? <Kindle /> : r === 'settings' ? <Settings /> : r === 'print' ? <Print /> : <Today />}{!bare && <><Running /><Nav book={r === 'book' ? a : undefined} on={['letter', 'original', 'unsubscribe'].includes(r) ? 'rediscover' : r === 'book' || r === 'kindle' ? 'library' : ['', 'reading', 'story', 'gather'].includes(r) ? 'today' : r} /></>}<Toaster /></>
}
// A stop link must not start sync, recover drafts or download a library.
const stopToken = location.hash.match(/^#\/unsubscribe\/([^/]+)$/)?.[1]
if (stopToken) {
  createRoot(document.getElementById('root')!).render(<Unsubscribe token={stopToken} />)
  addEventListener('hashchange', () => location.reload(), { once: true })
} else {
  setTimeout(() => void import('./write'), 1200) // so the first page opens at once
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void transcribeWaiting() }); addEventListener('online', () => void transcribeWaiting())
  // Recover first: a capture screen opened at launch starts its own draft, which must not be mistaken for a lost one.
  void recoverDrafts().catch(console.error).finally(() => { createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>); void transcribeWaiting(); startSync(); setTimeout(refreshReminder, 6000); navigator.serviceWorker?.addEventListener('message', e => { if (/^#\//.test(e.data?.go)) location.hash = e.data.go }); void navigator.storage?.persist?.() })
}
export type { Session }
