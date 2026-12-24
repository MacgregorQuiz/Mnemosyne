import MiniSearch from 'minisearch'
import type { Book, Note } from './db'

const normalize = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
const tokenize = (s: string) => normalize(s).match(/[\p{L}\p{N}]+/gu) ?? []
const options = {
  combineWith: 'AND', prefix: true, fuzzy: (s: string) => s.length < 4 ? false : s.length < 5 ? 1 : 2,
  boost: { title: 2.4, tags: 1.8, text: 1.4 }
} as const

/** Rebuild only on library changes. The index and its suggestion history never go on disk. */
export function libraryIndex(notes: Note[], books: Map<string, Book>) {
  const index = new MiniSearch({ fields: ['title', 'text', 'tags', 'source'], tokenize })
  const byId = new Map<string, Note>()
  for (const b of books.values()) if (!b.deleted) index.add({ id: 'b/' + b.id, title: b.title, source: b.author })
  for (const n of notes) {
    if (n.deleted) continue
    const b = books.get(n.bookId ?? '')
    byId.set(n.id, n)
    index.add({ id: 'n/' + n.id, title: n.title, text: n.text, tags: n.tags.join(' '),
      source: [b?.title, b?.author, n.loc, n.chapter, n.kind].join(' ') })
  }
  return (query: string) => {
    const q = tokenize(query).slice(0, 16).map(s => s.slice(0, 80)).join(' ')
    const results = q ? index.search(q, options) : []
    const suggestions = q.length > 1 ? index.autoSuggest(q, options).map(x => x.suggestion).filter(s => s !== q).slice(0, 3) : []
    return {
      notes: results.filter(x => x.id.startsWith('n/')).map(x => byId.get(x.id.slice(2))!),
      books: results.filter(x => x.id.startsWith('b/')).map(x => books.get(x.id.slice(2))!),
      suggestions
    }
  }
}
