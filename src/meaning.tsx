import { useEffect, useMemo, useRef, useState } from 'react'
import type { Note } from './db'
import { modelCache, type Match } from './model'

const enabled = () => { try { return localStorage.getItem(modelCache) === 'on' } catch { return false } }
type State = 'off' | 'opening' | 'downloading' | 'ready' | 'failed'

export function useMeaning(notes: Note[], query: string) {
  const worker = useRef<Worker | null>(null), seq = useRef(0)
  const [state, setState] = useState<State>(() => enabled() ? 'opening' : 'off')
  const [result, setResult] = useState<{ query: string; notes: Note[]; matches: Match[] }>()
  const [progress, setProgress] = useState('')
  function stop() {
    worker.current?.terminate()
    worker.current = null
    setResult(undefined)
    setProgress('')
  }
  function start(download: boolean) {
    stop()
    setState(download ? 'downloading' : 'opening')
    const fail = () => { stop(); setState('failed') }
    try {
      const w = worker.current = new Worker(new URL('./meaning.worker.ts', import.meta.url), { type: 'module' })
      w.onerror = fail
      w.onmessage = ({ data }) => {
        if (w !== worker.current) return
        if (data.failed) return fail()
        if (data.ready) {
          try { localStorage.setItem(modelCache, 'on') } catch { return fail() }
          setState('ready')
        }
      }
      w.postMessage({ download, base: new URL('./', location.href).href })
    } catch { fail() }
  }
  useEffect(() => {
    if (enabled()) start(false)
    const change = (event: StorageEvent) => {
      if (event.key === modelCache && !enabled()) { stop(); setState('off') }
    }
    addEventListener('storage', change)
    return () => { removeEventListener('storage', change); worker.current?.terminate(); worker.current = null }
  }, [])
  useEffect(() => {
    const w = worker.current
    if (state !== 'ready' || !w || !query.trim()) return
    const id = ++seq.current
    const listen = ({ data }: MessageEvent) => {
      if (data.id !== id) return
      if (data.total) setProgress('Indexing ' + data.progress + ' of ' + data.total)
      if (data.matches) { setResult({ notes, query, matches: data.matches }); setProgress('') }
    }
    w.addEventListener('message', listen)
    const timer = setTimeout(() => {
      setProgress('Finding related entries…')
      w.postMessage({ id, query: query.slice(0, 900), notes: notes.filter(n => !n.archived && !n.inbox &&
        !n.deleted && n.text.trim() && (!n.speech || n.speech === 'done')).map(n => ({
        id: n.id, text: [n.title, n.text].filter(Boolean).join(' ').slice(0, 900)
      })) })
    }, 260)
    return () => { clearTimeout(timer); w.removeEventListener('message', listen) }
  }, [notes, query, state])
  const matches = useMemo(() => result?.notes === notes && result.query === query ? result.matches : [], [result, query, notes])
  async function remove() {
    stop()
    try { localStorage.removeItem(modelCache); await caches.delete(modelCache); setState('off') }
    catch { setState('failed') }
  }
  return { state, matches, start, remove, progress: query ? progress : '' }
}

export function MeaningControls({ engine }: { engine: ReturnType<typeof useMeaning> }) {
  const { state, start, remove, progress } = engine
  const busy = state === 'opening' || state === 'downloading'
  return <div className="meaning">
    <details><summary>Search by meaning · {state === 'off' ? 'Off' : state === 'failed' ? 'Unavailable' : busy ? 'Loading…' : 'On'}</summary>
      <p className="sub">Download English MiniLM (Apache 2.0) from Hugging Face, about 24 MB plus the 14 MB app engine.
        The host sees your download and IP address. Notes and searches stay on this device for matching.
        Only the model files are cached. The first 900 characters of each filed entry are indexed in memory.</p>
      <div className="wrap">
        {!busy && state !== 'ready' && <button className="chip" onClick={() => start(true)}>Download and enable</button>}
        {state === 'failed' && <button className="chip" onClick={() => start(false)}>Try cached copy</button>}
        {state !== 'off' && <button className="chip" onClick={() => void remove()}>{busy ? 'Cancel and remove' : 'Turn off and remove model'}</button>}
      </div>
    </details>
    <p className="sub" role="status">{state === 'failed' ? 'Model unavailable. Word matching still works.' :
      state === 'downloading' ? 'Downloading and verifying MiniLM…' : state === 'ready' ? progress : ''}</p>
  </div>
}
