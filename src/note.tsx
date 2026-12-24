import { useMemo, useState } from 'react'
import { editNote, ME, linkNotes, getSetting, setSetting, KINDS, type Kind, type Note } from './db'
import { related, suggestTags } from './smart'
import { transcribeWaiting } from './speech'
import { LetterExclusion, Icon, NoteTile, Player, Sheet, toast, useBooks, useMedia, useNotes } from './ui'

export async function dropTag(n: Note, t: string) {
  if (n.autoTags.includes(t)) { const r = await getSetting<Record<string, number>>('rejected', {}); await setSetting('rejected', { ...r, [t]: (r[t] ?? 0) + 1 }) }
  await editNote(n.id, { tags: n.tags.filter(x => x !== t), autoTags: n.autoTags.filter(x => x !== t) })
}
export async function addTag(n: Note, t: string) {
  const c = t.trim().replace(/^#/, ''); if (!c || n.tags.some(x => x.toLowerCase() === c.toLowerCase())) return
  const r = await getSetting<Record<string, number>>('rejected', {}); if (r[c]) { delete r[c]; await setSetting('rejected', r) }
  await editNote(n.id, { tags: [...n.tags, c] })
}
export function Links({ n, all, open }: { n: Note; all: Note[]; open: (id: string) => void }) {
  const books = useBooks(), bk = new Map(books.map(b => [b.id, b]))
  const near = useMemo(() => n.text ? related(n, all.filter(x => !x.archived && !x.inbox)) : [], [n, all])
  const linked = all.filter(x => n.links.includes(x.id) || x.parentId === n.id || x.id === n.parentId)
  return <>{linked.map(x => <NoteTile key={x.id} n={x} book={bk.get(x.bookId ?? '')} onOpen={() => open(x.id)} />)}
    {near.map(({ note: x }) => <div key={x.id} className="tile ai"><button style={{ textAlign: 'left' }} onClick={() => open(x.id)}><span className="clamp" style={{ WebkitLineClamp: 3 }}>{x.text}</span></button><div className="row between" style={{ marginTop: 10 }}><span className="sub">Suggested by the app{bk.get(x.bookId ?? '') ? ', from ' + bk.get(x.bookId!)!.title : ''}</span><button className="chip" onClick={() => void linkNotes(n.id, x.id)}>Link</button></div></div>)}</>
}
function Photo({ id }: { id: string }) { const u = useMedia(id); return u ? <img src={u} alt="The page you photographed" style={{ width: '100%', borderRadius: 20 }} /> : null }

export function NoteSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const [cur, setCur] = useState(id), all = useNotes() ?? [], n = all.find(x => x.id === cur)
  return n ? <Sheet title={KINDS[n.kind]} onClose={onClose}><Editor key={cur} n={n} all={all} open={setCur} onClose={onClose} /></Sheet> : null
}
function Editor({ n, all, open, onClose }: { n: Note; all: Note[]; open: (id: string) => void; onClose: () => void }) {
  const books = useBooks(), [text, setText] = useState<string | null>(null), [tag, setTag] = useState(''), [sure, setSure] = useState(false)
  const offers = n.text ? suggestTags(n.text, [...new Set(all.flatMap(x => x.tags))]).filter(t => !n.tags.includes(t)) : []
  return <>
    <label className="lab"><span className="hide">Text</span><textarea className="field" rows={Math.min(10, Math.max(4, Math.ceil(n.text.length / 36)))} value={text ?? n.text} placeholder={n.speech === 'waiting' ? 'Words are on their way. You can also type them.' : 'Type the words here'} style={n.kind === 'quote' ? { fontFamily: 'var(--didot)', fontSize: 21, lineHeight: 1.35 } : undefined} onChange={e => { setText(e.target.value); void editNote(n.id, { text: e.target.value }) }} onBlur={() => setText(null)} /></label>
    <div className="row"><span className="grow row" style={{ gap: 0 }}>{[1, 2, 3, 4, 5].map(i => <button key={i} className={'starbtn' + (n.stars >= i ? ' on' : '')} aria-label={`Importance ${i} of 5`} aria-pressed={n.stars === i} onClick={() => void editNote(n.id, { stars: n.stars === i ? 0 : i })}><Icon n="star" fill={n.stars >= i} /></button>)}</span>
      <button className="round" aria-label="Favourite" aria-pressed={!!n.fav} style={n.fav ? { background: '#6B2438', color: '#fff' } : undefined} onClick={() => void editNote(n.id, { fav: n.fav ? 0 : 1 })}><Icon n="heart" fill={!!n.fav} /></button>{n.audioId && <Player id={n.audioId} />}</div>
    {n.speech === 'failed' && <div className="tile ai"><p>The recording is safe, but it could not be written down.</p><button className="chip" style={{ marginTop: 10, background: 'var(--soft)' }} onClick={async () => { await editNote(n.id, { speech: 'waiting', device: ME }); void transcribeWaiting() }}>Try again</button></div>}
    <div className="wrap">{n.tags.map(t => <button key={t} className="chip" aria-label={`Remove tag ${t}`} style={{ background: 'var(--soft)', color: 'var(--softink)' }} onClick={() => void dropTag(n, t)}>{t}<Icon n="x" s={15} /></button>)}{offers.map(t => <button key={t} className="chip" style={{ background: 'none', border: '1px dashed var(--sub)' }} onClick={() => void addTag(n, t)}><Icon n="plus" s={15} />{t}</button>)}</div>
    <form onSubmit={e => { e.preventDefault(); void addTag(n, tag); setTag('') }}><label className="lab"><span className="hide">Add a tag</span><input className="field" value={tag} onChange={e => setTag(e.target.value)} placeholder="Add a tag" enterKeyHint="done" /></label></form>
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
      <label className="lab">Type<select className="field" value={n.kind} onChange={e => void editNote(n.id, { kind: e.target.value as Kind })}>{Object.entries(KINDS).filter(([k]) => k !== 'page').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label className="lab">Book<select className="field" value={n.bookId ?? ''} onChange={e => void editNote(n.id, { bookId: e.target.value || undefined, inbox: 0 })}><option value="">No book</option>{books.map(b => <option key={b.id} value={b.id}>{b.title}</option>)}</select></label>
      <label className="lab">Page or location<input className="field" value={n.loc ?? ''} onChange={e => void editNote(n.id, { loc: e.target.value })} /></label>
      <label className="lab">Chapter<input className="field" value={n.chapter ?? ''} onChange={e => void editNote(n.id, { chapter: e.target.value })} /></label></div>
    {n.photoId && <Photo id={n.photoId} />}
    <LetterExclusion note={n} />
    {!n.archived && !n.inbox && n.text.trim() && <a className="backlink" onClick={onClose} href={'#/connect/' + n.id}>Explore connections →</a>}
    <Links n={n} all={all} open={open} />
    <div className="row">{n.inbox === 1 && <button className="btn p grow" onClick={() => { void editNote(n.id, { inbox: 0 }); toast('Filed'); onClose() }}>File it</button>}<button className="btn grow" onClick={() => void editNote(n.id, { archived: n.archived ? 0 : 1 })}>{n.archived ? 'Unarchive' : 'Archive'}</button><button className="btn bad grow" onClick={() => { if (!sure) return setSure(true); void editNote(n.id, { deleted: 1 }); toast('Note deleted'); onClose() }}>{sure ? 'Delete for good' : 'Delete'}</button></div>
  </>
}
