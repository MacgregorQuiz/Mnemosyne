import { libraryIndex } from './find'
import type { Book, Note } from './db'

let find: ReturnType<typeof libraryIndex>
self.onmessage = ({ data }: MessageEvent<{ notes: Note[]; books: Map<string, Book> } | { query: string }>) => {
  if ('notes' in data) {
    find = libraryIndex(data.notes, data.books)
  } else {
    const { notes, books, suggestions } = find(data.query)
    postMessage({ query: data.query, notes: notes.map(n => n.id), books: books.map(b => b.id), suggestions })
  }
}
