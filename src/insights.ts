import type { Note } from './db'
import type { Match } from './model'
import { related, suggestTags, words } from './smart'

export const filed = (n: Note) => !n.deleted && !n.archived && !n.inbox &&
  !!n.text.trim() && (!n.speech || n.speech === 'done')
export const topics = (n: Note) => [...new Set(n.tags.length ? n.tags : suggestTags(n.text, [], {}, 2))]

export function groupBy(notes: Note[], keys: (n: Note) => string[]) {
  const groups = new Map<string, Note[]>()
  for (const n of notes) for (const key of keys(n)) {
    const group = groups.get(key) ?? []
    group.push(n)
    groups.set(key, group)
  }
  return [...groups].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b))
}

export function monthly(notes: Note[], month: Date, now = Date.now()) {
  const start = +new Date(month.getFullYear(), month.getMonth(), 1)
  const end = Math.min(now + 1, +new Date(month.getFullYear(), month.getMonth() + 1, 1))
  const live = notes.filter(n => filed(n) && n.createdAt < end)
  const recent = live.filter(n => n.createdAt >= start)
  const themes = groupBy(recent, topics).filter(([, list]) => list.length >= 2)
  const books = groupBy(recent, n => n.bookId ? [n.bookId] : [])
  const neglected = live.filter(n => n.kind !== 'quote' && n.kind !== 'page' &&
    end - Math.max(n.createdAt, n.seenAt ?? 0, n.updatedAt) >= 30 * 864e5 && (!n.due || n.due < end))
    .sort((a, b) => Number(!!b.important) - Number(!!a.important) ||
      Math.max(a.createdAt, a.updatedAt, a.seenAt ?? 0) - Math.max(b.createdAt, b.updatedAt, b.seenAt ?? 0))
  return { recent, themes, books, neglected }
}

// An opposing cue is an invitation to compare two sources, never a verdict.
const cues = [['always', 'never'], ['more', 'less'], ['increase', 'decrease'], ['slow', 'fast'],
  ['accept', 'reject'], ['start', 'stop'], ['avoid', 'seek']]
function comparison(a: string, b: string) {
  const left = words(a), right = words(b)
  for (const [x, y] of cues) {
    if (left.includes(x) && right.includes(y)) return x + ' / ' + y
    if (left.includes(y) && right.includes(x)) return y + ' / ' + x
  }
}

export function neighbours(n: Note, pool: Note[], semantic: Match[]) {
  const live = pool.filter(filed)
  const lexical = new Map(related(n, live, 30, .1).map(x => [x.note.id, x.score]))
  const scores = new Map(semantic.map(x => [x.id, x.score]))
  const tags = topics(n)
  const edges = []
  for (const x of live) {
    if (x.id === n.id) continue
    const saved = n.links.includes(x.id) || x.links.includes(n.id) || n.parentId === x.id || x.parentId === n.id
    const tag = tags.length && topics(x).find(t => tags.includes(t))
    const score = Math.max(lexical.get(x.id) ?? 0, scores.get(x.id) ?? 0)
    if (!saved && !tag && !score) continue
    const contrast = comparison(n.text, x.text)
    const reason = saved ? 'Saved link' : contrast ? 'Possible contrast · ' + contrast :
      (scores.get(x.id) ?? 0) >= .54 ? 'Similar meaning' : tag ? 'Shared theme · ' + tag :
      scores.has(x.id) ? 'Related by meaning' : 'Related words'
    edges.push({ note: x, reason, saved, rank: (saved ? 3 : contrast ? 1 : 0) + score + (tag ? .1 : 0) })
  }
  return edges.sort((a, b) => b.rank - a.rank || b.note.createdAt - a.note.createdAt)
}
