import { expect, test, vi } from 'vitest'
import type { Book, Note } from './db'
import { libraryIndex } from './find'
import { monthly, neighbours } from './insights'
import { choiceStamp, mergeNote, passages, reflection } from './letter'
import { verifiedFiles } from './model'
import { schedule } from './spacing'
import { dailyNine } from './smart'

const day = 864e5, at = +new Date(2026, 9, 21, 10)
const note = (id: string, text: string, patch: Partial<Note> = {}): Note => ({
  id, kind: 'thought', origin: 'typed', text, archived: 0, fav: 0, inbox: 0, stars: 0, links: [],
  tags: [], autoTags: [], createdAt: at - 50 * day, updatedAt: at - 50 * day, ...patch
})
const book = { id: 'b', title: 'Quiet Places', author: 'Nora Martín' } as Book

test('ranked prefixes, corrections, author accents, tags, no cross-index results or deleted suggestions', () => {
  const notes = [note('a', 'woodland path', { bookId: 'b', tags: ['hiking'] }),
    note('b', 'x', { title: 'woodland' }), note('c', 'woodlice charity', { deleted: 1 })]
  const find = libraryIndex(notes, new Map([['b', book]]))
  expect(find('woodland').notes.map(n => n.id)).toEqual(['b', 'a'])
  expect(find('woodlnd').suggestions).toContain('woodland')
  expect(find('woodlnd hik').notes.map(n => n.id)).toEqual(['a'])
  expect(find('woodlnad').notes).toHaveLength(2)
  expect(find('martin').books).toEqual([book])
  expect(find('woodli').suggestions).not.toContain('woodlice')
  expect(libraryIndex([], new Map())('woodlnd')).toEqual({ notes: [], books: [], suggestions: [] })
})

test('review survives JSON and a concurrent offline edit, independently from exclusion and priority', () => {
  const n = note('a', 'First')
  const good = schedule(n, 'Remembered', at), forgot = schedule(n, 'Forgotten', at)
  expect(good.due).toBeGreaterThan(forgot.due)
  expect(forgot.due).toBeGreaterThan(at)
  const next = schedule({ ...n, ...JSON.parse(JSON.stringify(good)) }, 'Remembered', good.due)
  expect(next.memory.card?.reps).toBe(2)
  expect(next.due - good.due).toBeGreaterThan(good.due - at)
  const edit = { ...n, updatedAt: at + day, noLetter: true, letterAt: at, text: 'Saved offline' }
  const rated = { ...n, ...next }, priority = { ...n, importantAt: at, important: true }
  const result = mergeNote(edit, mergeNote(rated, priority))
  expect(result).toMatchObject({ ...edit, ...next, important: true })
  expect(mergeNote(mergeNote(priority, edit), rated)).toEqual(result)
  expect(choiceStamp(result)).not.toEqual(choiceStamp(edit))
  expect(dailyNine([result], next.due - 1)).toEqual([])
  expect(dailyNine([result], next.due)[0].ids).toEqual(['a'])
  expect(schedule(n, 30, at).due).toBe(+new Date(2026, 10, 20))
})

test('a short daily deck never duplicates the question or includes unfinished entries', () => {
  const q = note('q', 'How?', { kind: 'question' })
  const list = [q, note('a', 'waiting', { speech: 'waiting' }), note('b', 'inbox', { inbox: 1 })]
  expect(dailyNine(list, at).flatMap(x => x.ids)).toEqual(['q'])
})

test('month groups cite filed material and use local calendar boundaries', () => {
  const recent = { bookId: 'b', createdAt: +new Date(2026, 9, 1), tags: ['Memory'] }
  const list = [note('early', 'a'), note('pending', 'b', { due: at + day }),
    note('1', 'c', recent), note('2', 'd', recent), note('late', 'x', { ...recent, createdAt: at + day }),
    note('archived', 'e', { ...recent, archived: 1 }), note('deleted', 'z', { deleted: 1 })]
  const insights = monthly(list, new Date(at), at)
  expect(insights.recent.map(n => n.id)).toEqual(['1', '2'])
  expect(insights.themes).toEqual([['Memory', insights.recent]])
  expect(insights.books).toEqual([['b', insights.recent]])
  expect(insights.neglected.map(n => n.id)).toEqual(['early'])
})

test('map suggests comparisons only with evidence and leaves the originals untouched', () => {
  const a = note('a', 'Always walk home'), b = note('b', 'Never walk home'), c = note('c', 'Take a stroll')
  const matches = [{ id: 'c', score: .7 }, { id: 'other', score: .9 }]
  const list = neighbours(a, [a, b, c, note('other', 'inbox', { inbox: 1 })], matches)
  expect(list.map(x => x.note)).toEqual([b, c])
  expect(list.map(x => x.reason)).toEqual(['Possible contrast · always / never', 'Similar meaning'])
  expect(a.links).toEqual([])
})

test('mail gives a forgotten thought priority without exposing hidden relationships or feedback', () => {
  const a = note('a', 'One idea', { memory: { feedback: 'Forgotten' }, seenAt: at - 8 * day, links: ['b', 'hide'] })
  const b = note('b', 'Another passage', { kind: 'quote', fav: 1 })
  const list = [a, b, note('hide', 'Secret page', { noLetter: true }), note('c', 'Third'), note('d', 'Fourth')]
  const picks = passages(list, [], at, 'UTC', [''])
  expect(picks.map(p => p.id)).toContain('a')
  expect(JSON.stringify(picks)).not.toMatch(/hide|secret|forgotten/i)
  expect(reflection(picks, '2026-10-21').label).toBe('Linked in your notebook')
  expect(reflection(passages([a, { ...b, letterAfter: at + day }], [], at, 'UTC', ['']), '2026-10-21').pair).toBeUndefined()
})

test('corrupt or evicted model cache cannot cause an implicit download', async () => {
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  try {
    for (const value of [undefined, new Response('bad file')]) {
      const cache = { match: async () => value } as unknown as Cache
      await expect(verifiedFiles(cache, false)).rejects.toThrow()
    }
    expect(request).not.toHaveBeenCalled()
  } finally { vi.unstubAllGlobals() }
})

test('an older entry due at an evening hour is in that morning’s set, but not twice in one day', () => {
  const due = +new Date(2026, 9, 21, 17)
  expect(dailyNine([note('a', 'x', { due, seenAt: due - day })], at)[0].ids).toEqual(['a'])
  expect(dailyNine([note('a', 'x', { due, seenAt: at - 1000 })], at)).toEqual([])
  expect(dailyNine([note('a', 'x', { due: +new Date(2026, 9, 22), seenAt: at - 1000 })], at)).toEqual([])
})
