import { useMemo, useRef, useState } from 'react'
import { linkNotes, KINDS, type Book, type Note } from './db'
import { filed, groupBy, monthly, neighbours, topics } from './insights'
import { MeaningControls, useMeaning } from './meaning'
import { NoteSheet } from './note'
import { Arch, go, Icon, toast, useBooks, useNotes } from './ui'

type Shelf = Map<string, Book>
const title = (n: Note) => n.title || n.text
const source = (n: Note, shelf: Shelf) => {
  const book = shelf.get(n.bookId ?? '')
  return [book?.title || n.title || KINDS[n.kind], book?.author, n.chapter, n.loc,
    new Date(n.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })].filter(Boolean).join(' · ')
}
type View = { notes: Note[]; shelf: Shelf; open: (n: Note) => void }

function Month({ notes, shelf, open, explore }: View & { explore: (n: Note) => void }) {
  const [offset, setOffset] = useState(0)
  const date = new Date(), month = new Date(date.getFullYear(), date.getMonth() + offset, 1)
  const { themes, books, recent, neglected } = monthly(notes, month)
  const group = (heading: string, list: Note[]) => <details key={heading}>
    <summary>{heading}<span>{list.length}</span></summary>
    {list.map(n => <button key={n.id} onClick={() => open(n)}>
      <span className="clamp">{n.text}</span><span className="sub">{source(n, shelf)}</span>
    </button>)}
  </details>
  return <section className="month stack">
    <div className="row between">
      <button className="round" onClick={() => setOffset(offset - 1)} aria-label="Previous month"><Icon n="back" /></button>
      <h2 aria-live="polite">{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
      <button className="round" disabled={!offset} onClick={() => setOffset(offset + 1)} aria-label="Next month"><span style={{ transform: 'rotate(180deg)' }}><Icon n="back" /></span></button>
    </div>
    <p className="sub">{recent.length} filed this month · {books.length} books · {themes.length} recurring themes</p>
    <div className="insight-grid">
      <section className="tile"><p className="eyebrow">Recurring themes</p>
        <p className="sub">Shared tags or topics inferred from words in untagged entries.</p>
        {themes.map(([tag, list]) => group(tag, list))}
        {!themes.length && <p>No repeated themes yet.</p>}
      </section>
      <section className="tile"><p className="eyebrow">Influential books</p>
        <p className="sub">Ranked by the number of entries saved from each book.</p>
        {books.map(([id, list]) => group(shelf.get(id)?.title || 'Unknown book', list))}
        {!books.length && <p>No book entries yet.</p>}
      </section>
    </div>
    <h2>Neglected ideas</h2>
    <p className="sub">Due or unscheduled thoughts with no edits or review for 30 days by month’s end, based on current records.</p>
    {!neglected.length && <p>No neglected ideas for this month.</p>}
    {neglected.slice(0, 5).map(n => <section className="tile stack" key={n.id}>
      <button onClick={() => open(n)}><span className="clamp">{n.text}</span><span className="sub">{source(n, shelf)}</span></button>
      <button className="backlink" aria-label={'Explore connections for ' + title(n).slice(0, 60)} onClick={() => explore(n)}>Explore connections →</button>
    </section>)}
  </section>
}

function MapView({ notes, shelf, open, initial }: View & { initial: string }) {
  const [focus, setFocus] = useState(initial), [theme, setTheme] = useState('')
  const [limit, setLimit] = useState(4)
  const heading = useRef<HTMLHeadingElement>(null)
  const themes = useMemo(() => groupBy(notes, topics), [notes])
  const selection = themes.find(([name]) => name === theme)?.[1] ?? notes
  const center = selection.find(n => n.id === focus) ?? selection[0]
  const engine = useMeaning(notes, center?.text ?? '')
  const edges = useMemo(() => center ? neighbours(center, notes, engine.matches) : [], [center, notes, engine.matches])
  if (!center) return <p>File a thought or quote to start exploring connections.</p>
  const change = (id: string) => {
    setTheme(''); setFocus(id); setLimit(4)
    heading.current?.focus()
    heading.current?.scrollIntoView({ block: 'center' })
  }
  const book = shelf.get(center.bookId ?? '')
  return <>
    <div className="map-filter">
      <label className="lab">Theme<select className="field" value={theme} onChange={e => { setTheme(e.target.value); setFocus(''); setLimit(4) }}>
        <option value="">All themes</option>
        {themes.map(([t, list]) => <option key={t} value={t}>{t} ({list.length})</option>)}
      </select></label>
      <label className="lab">Starting entry<select className="field" value={center.id} onChange={e => { setFocus(e.target.value); setLimit(4) }}>
        {selection.map(n => <option key={n.id} value={n.id}>{title(n).slice(0, 74)} · {source(n, shelf)}</option>)}
      </select></label>
    </div>
    <MeaningControls engine={engine} />
    <section className="thread">
      <article className="tile row origin">
        <Arch book={book} name={book ? undefined : 'athena'} w={80} h={112} />
        <div className="grow">
          <h2 ref={heading} tabIndex={-1} className="eyebrow">Starting point · {KINDS[center.kind]}</h2>
          <button onClick={() => open(center)}>
            <span className="d clamp">{center.text}</span>
            <span className="sub">{source(center, shelf)}</span>
          </button>
        </div>
      </article>
      {edges.length > 0 ? <div className="branches">
        {edges.slice(0, limit).map(({ note, reason, saved }) => <article className="tile stack" key={note.id}>
          <h3 className="letter-caption">{reason}</h3>
          <button onClick={() => open(note)}>
            <span className="clamp">{note.text}</span>
            <span className="sub">{source(note, shelf)}</span>
          </button>
          <div className="row between">
            <button className="backlink" aria-label={'Follow ' + title(note).slice(0, 60)} onClick={() => change(note.id)}>Follow →</button>
            {saved && (center.kind === 'page' || note.kind === 'page') ? <span className="sub">Page link retained</span> :
              (!saved || center.links.includes(note.id)) && <button className="chip"
              aria-label={(saved ? 'Unlink ' : 'Link ') + title(note).slice(0, 60)}
              onClick={() => void linkNotes(center.id, note.id, !saved).catch(() => toast('Could not change the link.'))}>
              <Icon n="link" s={17} />{saved ? 'Unlink' : 'Link'}</button>}
          </div>
        </article>)}
      </div> : <p className="sub">No links yet. Try another entry, add a shared tag or enable search by meaning.</p>}
      {edges.length > limit && <button className="btn" onClick={() => setLimit(limit + 6)}>Show more connections</button>}
    </section>
  </>
}

export function Connect({ initial = '' }: { initial?: string }) {
  const all = useNotes(), books = useBooks(), [open, setOpen] = useState('')
  const [month, setMonth] = useState(false), [start, setStart] = useState(initial)
  const notes = useMemo(() => (all ?? []).filter(filed).sort((a, b) => b.createdAt - a.createdAt), [all])
  const view = { notes, shelf: new Map(books.map(b => [b.id, b])), open: (n: Note) =>
    n.kind === 'page' ? go('write/' + n.id) : setOpen(n.id) }
  return <main className="page connections">
    <h1>Connections</h1>
    <div className="seg" role="group" aria-label="Connections view">
      <button aria-pressed={!month} onClick={() => setMonth(false)}>Map</button>
      <button aria-pressed={month} onClick={() => setMonth(true)}>Monthly insights</button>
    </div>
    {month ? <Month {...view} explore={n => { setStart(n.id); setMonth(false); scrollTo(0, 0) }} /> :
      <MapView {...view} initial={start} />}
    {open && <NoteSheet id={open} onClose={() => setOpen('')} />}
  </main>
}
