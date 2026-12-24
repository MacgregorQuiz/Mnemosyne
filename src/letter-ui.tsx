import { useEffect, useMemo, useRef, useState } from 'react'
import { chooseEmail } from './db'
import { sync, syncNow } from './sync'
import { calendar, caption, displayDate, original, passages, reflection, type Preferences } from './letter'
import { Arch, Icon, toast, useBooks, useNotes } from './ui'
import { NoteSheet } from './note'

export function ReviewTabs({ email = false }: { email?: boolean }) {
  return <nav className="seg reviews" aria-label="Rediscover">
    <a href="#/rediscover" aria-current={!email ? 'page' : undefined}>Daily review</a>
    <a href="#/letter" aria-current={email ? 'page' : undefined}><Icon n="mail" s={19} />Daily email</a>
  </nav>
}

async function manage(body: object, owner?: string) {
  const r = await fetch('./api/letter', {
    method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', 'x-mnemosyne': '1', ...(owner ? { 'x-letter-owner': owner } : {}) },
    body: JSON.stringify(body)
  })
  if (r.status === 404 || r.status === 405) return { enabled: false }
  if (r.status === 401) throw new Error('Sign in again from Settings to manage delivery.')
  if (r.status === 403) throw new Error('Access denied. Check the owner key or email link.')
  if (r.status === 409) throw new Error('Settings or library changed. Reload and try again.')
  if (!r.ok) throw new Error('Could not confirm changes. Check the schedule again.')
  return r.json()
}

export function Unsubscribe({ token }: { token: string }) {
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  async function stop(action: string) {
    setBusy(true)
    try {
      const result = await manage({ action, token })
      if (result.status !== 'paused' && result.status !== 'off') throw new Error()
      setMessage(result.status === 'off' ? 'Unsubscribed. The schedule has been removed.' : 'Daily email paused.')
    } catch { setMessage('Could not confirm changes. Check your connection or manage email with the owner key.') }
    finally { setBusy(false) }
  }
  return <main className="page"><h1>Daily email</h1>
    <p>Pause to keep the schedule or unsubscribe to remove it. Your notes stay in your library.</p>
    <div className="wrap"><button disabled={busy} className="btn" onClick={() => void stop('pause')}>Pause</button>
      <button disabled={busy} className="btn bad" onClick={() => void stop('unsubscribe')}>Unsubscribe</button></div>
    <p role="status">{message}</p><a href="#/letter">Manage daily email</a></main>
}

// Allow sync to populate a new device. A stale link must never create a blank editor.
export function Original({ id }: { id: string }) {
  const notes = useNotes(), n = notes?.find(x => x.id === id), [open, setOpen] = useState(false)
  return <main className="page">
    <a href="#/letter" className="backlink"><Icon n="back" />Daily email</a>
    {n ? <article className="tile stack pre"><h1>{n.title || (n.kind === 'page' ? 'My page' : n.kind === 'quote' ? 'Quote' : 'My note')}</h1>
      <p className="sub">{new Date(n.createdAt).toLocaleDateString()}</p><p>{n.text}</p>
      {n.kind === 'page' ? <a className="btn p" href={'#/write/' + n.id}>Edit page</a> : <button className="btn p" onClick={() => setOpen(true)}>Edit note</button>}
      {n.bookId && <a className="btn" href={'#/book/' + n.bookId}>Open book</a>}
      {open && <NoteSheet id={id} onClose={() => setOpen(false)} />}</article>
      : <p role="status">This entry isn’t here yet. Check that you’re in the right library and up to date. The entry may have been deleted.</p>}
  </main>
}

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const zones = Array.from(new Set([localZone, 'UTC', ...Intl.supportedValuesOf('timeZone')]))

export function Letter() {
  const notes = useNotes(), books = useBooks()
  const delivery = useRef<HTMLHeadingElement>(null)
  const paper = useRef<HTMLElement>(null), exclusions = useRef<HTMLElement>(null)
  const pending = useRef<{ id: string; index: number } | null>(null)
  const [zone, setZone] = useState(localZone), [time, setTime] = useState('08:00')
  const [sources, setSources] = useState<string[] | null>(null), [owner, setOwner] = useState('')
  const [prefs, setPrefs] = useState<Preferences>(), [consent, setConsent] = useState(false)
  const [availability, setAvailability] = useState('checking'), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [at, setAt] = useState(Date.now)
  useEffect(() => {
    let active = true
    void manage({ action: 'available' }).then(r => { if (active) setAvailability(r.enabled ? 'ready' : 'off') })
      .catch(() => { if (active) setAvailability('unknown') })
    const timer = setInterval(() => setAt(Date.now()), 60000)
    return () => { active = false; clearInterval(timer) }
  }, [])
  const choices = [{ id: '', title: 'Without a book' }, ...books]
  const included = choices.filter(b => !sources || sources.includes(b.id))
  const picks = useMemo(() => passages(notes ?? [], books, at, zone, sources ?? ['', ...books.map(b => b.id)], prefs?.recent),
    [notes, books, at, zone, sources, prefs])
  const excluded = notes?.filter(n => n.noLetter || (n.letterAfter ?? 0) > at) ?? []
  useEffect(() => {
    const next = pending.current
    if (!next || picks.some(p => p.id === next.id)) return
    const cards = paper.current?.querySelectorAll('article')
    if (cards?.length) cards[Math.min(next.index, cards.length - 1)].focus()
    pending.current = null
  }, [picks])
  async function save(action: 'read' | 'enable' | 'pause' | 'unsubscribe') {
    setError(''); setBusy(true)
    try {
      if (action === 'enable') {
        await syncNow()
        if (sync.state !== 'ok' || !sync.local) throw new Error('Check your library connection in Settings before enabling delivery.')
      }
      const result: Preferences = await manage({ action, revision: prefs?.revision,
        ...(action === 'enable' ? { library: sync.local, time, zone, sources: included.map(b => b.id), consent } : {}) }, owner)
      if (!result.status) throw new Error('Email setup is unavailable. No schedule confirmed.')
      setPrefs(result); setConsent(false)
      setSources(result.sources ?? [])
      if (result.zone) setZone(result.zone)
      if (result.time) setTime(result.time)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not confirm changes.') }
    finally { setBusy(false) }
  }
  async function skip(id: string, hide: boolean) {
    try {
      pending.current = { id, index: picks.findIndex(p => p.id === id) }
      await chooseEmail(id, hide ? 'exclude' : 'snooze')
      toast(hide ? 'Excluded from email. Undo in Exclusions.' : 'Snoozed for 30 days. Undo in Exclusions.')
    } catch { pending.current = null; toast('Could not save this choice.') }
  }
  const last = prefs?.outcome
  const { prompt, label, pair } = reflection(picks, calendar(zone)(at))
  return <main className="page letters">
    <header className="row between"><h1>Rediscover</h1>
      <button className="backlink jump" onClick={() => { delivery.current?.focus(); delivery.current?.scrollIntoView() }}>
        <Icon n="gear" s={20} />Delivery</button>
    </header><ReviewTabs email />
    <div className="letter-layout">
      <section ref={paper} className="tile letter-paper" aria-label="Email preview">
        <div className="row between"><div><p className="eyebrow">Email preview</p><h2>From your notebook</h2>
          <p className="sub">{displayDate(calendar(zone)(at))}</p></div><Arch name="campagna" w={74} h={98} /></div>
        {picks.map((p, i) => <article key={p.id} tabIndex={-1} aria-label={caption(p) + ' · ' + p.context}>
          <p className="letter-caption">{caption(p)}</p>
          <p dir="auto" className={p.kind === 'quote' ? 'pre quote' : 'pre'}>{p.excerpt}</p>
          <p className="sub">{p.context}</p>
          <div className="wrap letter-actions">
            <a href={original(p)} aria-label={`Open original ${i + 1} · ${p.excerpt.slice(0, 48)}`}>Open original →</a>
            <button aria-label={`Snooze 30 days · ${i + 1} · ${p.excerpt.slice(0, 48)}`} onClick={() => void skip(p.id, false)}>Snooze 30 days</button>
            <button aria-label={`Exclude ${i + 1} · ${p.excerpt.slice(0, 48)}`} onClick={() => void skip(p.id, true)}>Exclude</button></div>
        </article>)}
        {picks.length > 0 && <section className="reflection stack">
          <h3>{label || 'For reflection'}</h3>
          {pair?.map(i => <a key={i} href={original(picks[i])}>{caption(picks[i])} · {picks[i].context}</a>)}
          <p className="d">{prompt}</p>
        </section>}
        {notes && !picks.length && <article tabIndex={-1}><h3>No passages today</h3><p>Choose a source or give new entries a week. Emailed passages rest for 30 days, so smaller libraries may have quiet days. We skip empty emails.</p><a href="#/library">Browse library →</a></article>}
        <p className="sub letter-foot">Up to three quotes, pages or thoughts at least a week old. Anniversaries come first. Archived notes and your inbox stay out.</p>
      </section>
      <aside className="stack">
        <section className="tile stack schedule">
          <h2 tabIndex={-1} ref={delivery}>Delivery</h2>
          <p role="status" className="sub">{prefs ? (prefs.status === 'off' ? 'Off' : (prefs.status === 'paused' ? 'Paused' : 'Active') + ' · ' + prefs.time + ' · ' + prefs.zone) :
            ({ checking: 'Checking email setup…', ready: 'Unlock to check delivery status and preview your selected sources. Sent entries are skipped for 30 days.',
              off: 'Preview only. Email isn’t configured here. These settings won’t start delivery.',
              unknown: 'Preview only. Could not check the server schedule.' }[availability])}</p>
          {last && <div className="sub delivery-outcome" role="status">
            <strong>Last check · {displayDate(last.day)}</strong>
            <p>{{ accepted: 'Accepted by the mail provider.', rejected: 'The mail provider rejected this email.',
              unknown: 'Delivery uncertain. No retry today.', empty: 'No eligible passages.', changed: 'Library or schedule changed. Email skipped.' }[last.result]}
              {last.code && ' (HTTP ' + last.code + ')'}</p>
            {prefs.autoPaused && <p>Paused after three rejections. Check provider setup before resuming.</p>}
          </div>}
          {availability === 'ready' && !prefs && <form className="stack" onSubmit={e => { e.preventDefault(); void save('read') }}>
            <label className="lab">Owner key<input type="password" autoComplete="off" required className="field" value={owner} onChange={e => setOwner(e.target.value)} /></label>
            <button disabled={busy} className="btn p">Manage schedule</button></form>}
          {prefs && prefs.status !== 'off' && <div className="wrap">
            {prefs.status === 'active' && <button className="chip" disabled={busy} onClick={() => void save('pause')}>Pause</button>}
            <button className="chip" disabled={busy} onClick={() => void save('unsubscribe')}>Unsubscribe</button></div>}
          <label className="lab">Daily time<input type="time" className="field" value={time} onChange={e => setTime(e.target.value)} /></label>
          <label className="lab">Time zone<select className="field" value={zone} onChange={e => setZone(e.target.value)}>
            {Array.from(new Set([...zones, zone])).map(z => <option key={z}>{z}</option>)}</select></label>
          <details open={prefs?.status === 'off' || undefined}><summary>Sources · {included.length} of {choices.length}</summary>
            <div className="source-list">{choices.map(b => <label className="row letter-check" key={b.id}>
              <input type="checkbox" checked={!sources || sources.includes(b.id)} onChange={e => {
                setConsent(false)
                const ids = included.map(x => x.id)
                setSources(e.target.checked ? [...ids, b.id] : ids.filter(id => id !== b.id))
              }} />{b.title}</label>)}</div></details>
          {prefs && <>
            <label className="row letter-check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
              Send excerpts and links from these shared sources through Resend to the approved owner mailbox. This includes future entries.</label>
            <button className="btn p" disabled={busy || !consent || !time || !included.length} onClick={() => void save('enable')}>
              {prefs.status === 'paused' ? 'Resume daily email' : prefs.status === 'active' ? 'Update schedule' : 'Enable daily email'}</button>
            <button className="chip" disabled={busy} onClick={() => { setPrefs(undefined); setOwner(''); setConsent(false); setSources(null) }}>Lock settings</button></>}
          {error && <p role="alert">{error}</p>}
        </section>
        <div className="letter-info">
          <details><summary ref={exclusions}>Exclusions · {excluded.length}</summary>
            {excluded.length === 0 && <p className="sub">Snooze an entry for 30 days or exclude it indefinitely. You can restore it here.</p>}
            {excluded.map(n => <div className="row" key={n.id}><span className="clamp grow">{n.title || n.text}</span>
              <button className="chip" aria-label={'Restore · ' + (n.title || n.text).slice(0, 48)} onClick={() => {
                exclusions.current?.focus()
                void chooseEmail(n.id, 'restore').catch(() => toast('Could not restore this entry.'))
              }}>Restore</button></div>)}
          </details>
          <p className="sub">{availability === 'off' ? 'This preview uses notes on this device. It doesn’t send them anywhere.' : 'Preview uses this device’s copy. Delivery uses the latest synced library. Exclusions apply after sync. Pause before making private edits.'}</p>
        </div>
      </aside>
    </div>
  </main>
}
