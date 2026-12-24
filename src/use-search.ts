import { useEffect, useRef, useState } from 'react'
import type { Book, Note } from './db'
import type { libraryIndex } from './find'

type Results = { query: string; notes: Note[]; books: Book[]; suggestions: string[] }
type Reply = { query: string; notes: string[]; books: string[]; suggestions: string[] }
const empty = { notes: [], books: [], suggestions: [] }

/** Build and search the index off-thread. Recover in the page if workers are unavailable. */
export function useSearch(notes: Note[], books: Map<string, Book>, query: string) {
  const [result, setResult] = useState<Results>()
  const send = useRef<(q: string) => void>(() => {})
  useEffect(() => {
    const rows = new Map(notes.map(n => [n.id, n]))
    let live = true, worker: Worker | undefined, current = ''
    let fallback: ReturnType<typeof libraryIndex> | undefined
    function search(q: string) {
      current = q
      if (!q || !live) return
      if (worker) worker.postMessage({ query: q })
      else if (fallback) setResult({ ...fallback(q), query: q })
    }
    send.current = search
    async function recover() {
      worker?.terminate()
      worker = undefined
      const { libraryIndex } = await import('./find')
      if (!live) return
      fallback = libraryIndex(notes, books)
      search(current)
    }
    try {
      worker = new Worker(new URL('./find.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (live && data.query === current) setResult({ ...data, notes: data.notes.map(id => rows.get(id)!),
          books: data.books.map(id => books.get(id)!) })
      }
      worker.onerror = () => void recover()
      worker.postMessage({ books, notes: notes.map(({ id, title, text, tags, kind, bookId, chapter, loc, deleted }) =>
        ({ id, title, text, tags, kind, bookId, chapter, loc, deleted })) })
    } catch { void recover() }
    setResult(undefined)
    return () => { live = false; worker?.terminate() }
  }, [notes, books])
  useEffect(() => { send.current(query) }, [query, notes, books])
  return result?.query === query && query ? { ...result, busy: false } : { ...empty, busy: !!query }
}
