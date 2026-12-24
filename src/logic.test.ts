import { expect, test } from 'vitest'
import { parseKindle } from './kindle'
import { suggestTags, tidySpeech, related, dailyNine, search, fingerprint } from './smart'
import { trimLine, footer, joinLines, sentences } from './ocr'
import { plain, swapVoice, toMarkdown } from './page-doc'
import type { Note } from './db'
const n = (id: string, text: string, x: Partial<Note> = {}): Note => ({ id, text, kind: 'quote', tags: [], autoTags: [], stars: 0, fav: 0, archived: 0, inbox: 0, links: [], origin: 'typed', createdAt: 0, updatedAt: 0, ...x })
test('My Clippings', () => {
  const c = parseKindle('\uFEFFMeditations (Aurelius, Marcus)\r\n- Your Highlight on page 61 | Location 930-931 | Added on Sunday, December 20, 2026 9:14:02 PM\r\n\r\nThe mind converts\r\n==========\r\nMeditations (Aurelius, Marcus)\r\n- Your Highlight on page 61 | Location 930-932 | Added on Sunday, December 20, 2026 9:15:02 PM\r\n\r\nThe mind converts and changes every hindrance\r\n==========\r\nZero (Notes) (Doe, Jane)\r\n- Your Note on Location 12 | Added on Sunday, December 20, 2026 9:16:02 PM\r\n\r\nmy own note\r\n==========\r\nMeditations (Aurelius, Marcus)\r\n- Your Bookmark on page 3 | Added on Sunday, December 20, 2026 9:16:02 PM\r\n\r\n\r\n==========\r\n')
  expect(c).toHaveLength(2); expect(c[0]).toMatchObject({ title: 'Meditations', author: 'Marcus Aurelius', loc: 'Page 61', kind: 'quote', text: 'The mind converts and changes every hindrance' }); expect(c[0].at).toBeGreaterThan(1.7e12)
  expect(c[1]).toMatchObject({ title: 'Zero (Notes)', author: 'Jane Doe', kind: 'thought', loc: 'Location 12' })
})
test('Kindle app notebook export', () => {
  const c = parseKindle(`<div class="bookTitle">The Prince</div><div class="authors">Machiavelli, Niccol&#242;</div><h2 class="sectionHeading">XXV</h2><h3 class="noteHeading">Highlight (<span class="highlight_yellow">yellow</span>) - Page 98 &middot; Location 1201</h3><div class="noteText">Fortune is the arbiter &amp; so on</div><h3 class="noteHeading">Note - Page 98</h3><div class="noteText">half!</div>`)
  expect(c).toEqual([{ title: 'The Prince', author: 'Niccolò Machiavelli', kind: 'quote', text: 'Fortune is the arbiter & so on', chapter: 'XXV', loc: 'Page 98' }, { title: 'The Prince', author: 'Niccolò Machiavelli', kind: 'thought', text: 'half!', chapter: 'XXV', loc: 'Page 98' }])
})
test('pasted notebook page', () => {
  const c = parseKindle('Your Kindle Notes For:\nMoral Letters\nSeneca\nLast accessed on Sunday\n2 Highlight(s) | 1 Note(s)\nYellow highlight | Location: 1,204\nOptions\nWe suffer more often in imagination\nNote:\nYellow highlight | Page: 40\nOptions\nSecond one\nNote:so true')
  expect(c.map(x => [x.title, x.author, x.kind, x.text, x.loc])).toEqual([['Moral Letters', 'Seneca', 'quote', 'We suffer more often in imagination', 'Location 1204'], ['Moral Letters', 'Seneca', 'quote', 'Second one', 'Page 40'], ['Moral Letters', 'Seneca', 'thought', 'so true', 'Page 40']])
})
test('tags learn', () => { expect(suggestTags('The mind converts every hindrance into an aid')).toContain('Obstacles'); expect(suggestTags('every hindrance', [], { Obstacles: 2 })).not.toContain('Obstacles'); expect(suggestTags('about shipping fast', ['Shipping'])).toContain('Shipping') })
test('speech tidy never rewords', () => { expect(tidySpeech(' um the the limit [BLANK_AUDIO] decides , uh the design')).toBe('The limit decides, the design') })
test('related and search', () => {
  const a = n('a', 'Obstacles become fuel for the fire', { tags: ['Obstacles'] }), b = n('b', 'Every obstacle feeds the fire', { tags: ['Obstacles'] }), c = n('c', 'Compound interest')
  expect(related(a, [a, b, c]).map(r => r.note.id)).toEqual(['b']); expect(search('fire obst', [a, b, c], new Map()).length).toBe(2); expect(fingerprint('A, b!')).toBe('ab')
})
test('daily nine', () => {
  const T = 1e12, all = [...Array(20)].map((_, i) => n('q' + i, 'fear and fortune ' + i, { bookId: i % 2 ? 'x' : 'y', tags: ['Fear'], createdAt: T - i * 9e8, kind: i < 10 ? 'quote' : i < 15 ? 'thought' : 'model' }))
  const d = dailyNine(all, T); expect(d).toHaveLength(9); expect(dailyNine([], T)).toEqual([]); expect(dailyNine([n('z', 'x', { due: T + 864e5 })], T)).toEqual([])
})
test('page edges and footers', () => {
  const w = (s: string, c = 90) => s.split(' ').map(text => ({ text, confidence: c }))
  expect(trimLine(w('| In one respect ;'))).toBe('In one respect'); expect(trimLine(w('i the things'))).toBe('the things'); expect(trimLine(w('I must do a'))).toBe('I must do a')
  expect(footer(['some words here', 'Loc 930 46%'])).toEqual({ lines: ['some words here'], loc: 'Location 930' }); expect(joinLines(['every hin-', 'drance to'])).toBe('every hindrance to'); expect(sentences('One thing. Another; and more')).toHaveLength(3)
})
test('written pages', () => {
  const doc = { type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'On limits' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Before' }, { type: 'voice', attrs: { id: 'v' } }, { type: 'text', text: 'after ' }, { type: 'text', text: 'bold ', marks: [{ type: 'bold' }] }] }, { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }] }] }
  const [d, hit] = swapVoice(doc, 'v', 'spoken words'); expect(hit).toBe(true); expect(plain(d)).toBe('On limits\nBefore spoken words after bold \none'); expect(toMarkdown(d)).toBe('### On limits\n\nBefore spoken words after **bold** \n\n- one')
})
