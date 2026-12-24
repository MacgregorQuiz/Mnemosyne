export const validId = (id) => typeof id === 'string' && /^[\w:.-]{1,80}$/.test(id)

// Content edits, reviews, importance and email choices have independent clocks. A missing
// field on an older client is never an instruction to restore a hidden note.
const choiceTime = n => n.letterAt || (n.noLetter ? 1 : 0)
const snoozeTime = n => n.snoozedAt || (n.letterAfter ? 1 : 0)
export const choiceStamp = n => [choiceTime(n), !!n.noLetter, snoozeTime(n), n.letterAfter || 0].join('/') +
  (n.memory || n.importantAt ? '/' + JSON.stringify([n.seenAt, n.due, n.importantAt, n.important, n.memory]) : '')
export const inheritChoice = n => ({
  ...(choiceTime(n) && { letterAt: choiceTime(n), noLetter: !!n.noLetter }),
  ...(snoozeTime(n) && { snoozedAt: snoozeTime(n), letterAfter: n.letterAfter || 0 })
})
export function mergeNote(a, b) {
  const content = b.updatedAt > a.updatedAt ? b : a
  const hidden = (choiceTime(b) - choiceTime(a) || Number(!!b.noLetter) - Number(!!a.noLetter)) > 0 ? b : a
  const snooze = (snoozeTime(b) - snoozeTime(a) || (b.letterAfter || 0) - (a.letterAfter || 0)) > 0 ? b : a
  const choice = { noLetter: hidden.noLetter, letterAt: hidden.letterAt, letterAfter: snooze.letterAfter, snoozedAt: snooze.snoozedAt }
  const review = ((b.seenAt || 0) - (a.seenAt || 0) || (b.due || 0) - (a.due || 0) ||
    (JSON.stringify(b.memory ?? null) > JSON.stringify(a.memory ?? null) ? 1 : -1)) > 0 ? b : a
  const priority = ((b.importantAt || 0) - (a.importantAt || 0) ||
    Number(!!b.important) - Number(!!a.important)) > 0 ? b : a
  const merged = { ...content, ...inheritChoice(choice),
    ...(review.seenAt && { seenAt: review.seenAt }), ...(review.due && { due: review.due }),
    ...(review.memory && { memory: review.memory }),
    ...(priority.importantAt && { important: !!priority.important, importantAt: priority.importantAt }) }
  return content.seenAt === merged.seenAt && content.due === merged.due &&
    choiceStamp(content) === choiceStamp(merged) ? content : merged
}
export function calendar(zone) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
  return (at) => {
    const parts = Object.fromEntries(fmt.formatToParts(at).map(p => [p.type, p.value]))
    return parts.year + '-' + parts.month + '-' + parts.day
  }
}

export function displayDate(day) {
  return new Date(day + 'T12:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

function excerpt(text) {
  const chars = Array.from(text.slice(0, 860))
  if (chars.length <= 420) return text
  const start = chars.slice(0, 420).join('')
  const stop = Math.max(start.lastIndexOf('. '), start.lastIndexOf('? '), start.lastIndexOf('! '), start.lastIndexOf('\n'))
  return (stop > 180 ? start.slice(0, stop + 1) : start.replace(/\s+\S*$/, '')).trimEnd()
}

const key = (sample) => sample.toLowerCase().replace(/\s+/g, ' ')

// A stable daily shuffle keeps even the offline preview moving without writing review history.
function rank(day, id) {
  let seed = 0
  for (const c of day + '/' + id) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619)
  return seed >>> 0
}

// Empty string means unbound pages and notes. New books never silently join an active subscription.
export function passages(notes, books, at, zone, sources, recent = []) {
  const date = calendar(zone), today = date(at), allowed = new Set(sources), skipped = new Set(recent)
  const library = new Map(books.filter(b => !b.deleted && validId(b.id)).map(b => [b.id, b]))
  const hiddenPages = new Set(notes.filter(n => n.kind === 'page' && (n.noLetter || (n.letterAfter ?? 0) > at)).map(n => n.id))
  const seenWords = new Set(notes.filter(n => (skipped.has(n.id) || n.noLetter || (n.letterAfter ?? 0) > at) &&
    typeof n.text === 'string').map(n => key(excerpt(n.text.trim()))))
  const pool = []
  for (const n of notes) {
    if (!validId(n.id) || n.deleted || n.archived !== 0 || n.inbox !== 0 || n.noLetter || skipped.has(n.id) ||
        n.speech && n.speech !== 'done' || n.kind !== 'quote' && n.kind !== 'page' && n.kind !== 'thought' ||
        typeof n.text !== 'string' || !n.text.trim() || !Number.isFinite(n.createdAt) || n.createdAt <= 0 ||
        n.createdAt > at || (n.due ?? 0) > at && date(n.due) !== today || (n.letterAfter ?? 0) > at || at - (n.seenAt ?? 0) < 7 * 864e5) continue
    const source = n.bookId ?? '', book = library.get(source)
    if (Array.isArray(n.links) && n.links.some(id => hiddenPages.has(id))) continue
    if (!allowed.has(source) || (source && !book)) continue
    const day = date(n.createdAt)
    if (Date.parse(today) - Date.parse(day) < 7 * 864e5) continue
    const anniversary = day.slice(5) === today.slice(5)
    const words = n.text.trim(), sample = excerpt(words)
    if (seenWords.has(key(sample))) continue
    const context = [n.title, book?.title, book?.author, n.chapter, n.loc]
      .filter((v) => typeof v === 'string' && !!v.trim()).map(v => v.slice(0, 140)).join(' · ')
    const passage = { id: n.id, kind: n.kind, date: day, anniversary, context: context || 'My notebook', excerpt: sample, shortened: sample.length < words.length }
    const forgotten = n.memory?.feedback === 'Forgotten'
    pool.push({ passage, source, key: key(sample), forgotten, weight: (n.important ? 8 : 0) + (n.fav ? 6 : 0) + (Number(n.stars) || 0),
      seen: n.seenAt ?? 0, rank: rank(today, n.id) })
  }
  pool.sort((a, b) => Number(b.passage.anniversary) - Number(a.passage.anniversary) ||
    Number(b.forgotten) - Number(a.forgotten) || a.seen - b.seen ||
    b.weight - a.weight || a.rank - b.rank || a.passage.id.localeCompare(b.passage.id))
  const picks = []
  // Reserve a place for an unrated entry, including within a large anniversary pool.
  for (const distinct of ['plain anniversary', 'anniversary', 'ordinary', 'thought', 'quote', 'kind', 'source', 'any']) {
    for (const item of pool) {
      if (picks.length === 3) break
      if (distinct.endsWith('anniversary') && !item.passage.anniversary) break
      if ((distinct === 'ordinary' || distinct === 'plain anniversary') && (item.weight || picks.some(p => !p.weight))) continue
      if (picks.some(p => p.key === item.key || p.passage.id === item.passage.id)) continue
      if ((distinct === 'thought' || distinct === 'quote') &&
        (item.passage.kind !== distinct || picks.some(p => p.passage.kind === distinct))) continue
      if (distinct === 'kind' && picks.some(p => p.passage.kind === item.passage.kind)) continue
      if (distinct === 'source' && picks.some(p => p.source === item.source)) continue
      picks.push(item)
    }
  }
  const result = pool.filter(item => picks.includes(item)).map(item => item.passage)
  // Only retain a relationship between two already permitted excerpts.
  for (const p of result) {
    const n = notes.find(x => x.id === p.id)
    const peer = result.find(x => x !== p && Array.isArray(n.links) && n.links.includes(x.id))
    if (peer) p.linkedTo = peer.id
  }
  return result
}

export function caption(p) {
  const kind = { quote: 'Quote', page: 'Page', thought: 'Thought' }[p.kind]
  return (p.anniversary ? 'On this day · ' : '') + kind + (p.shortened ? ' excerpt' : '') + ' · ' + displayDate(p.date)
}
export const original = (p) => '#/original/' + encodeURIComponent(p.id)

// Never derive mail copy from tags, private vectors, or notes outside today's selection.
export function reflection(items, day) {
  const words = items.map(p => new Set((p.excerpt.toLowerCase().match(/[\p{L}]{5,}/gu) || [])
    .filter(w => !['about', 'after', 'before', 'their', 'where', 'which', 'would', 'there', 'could', 'these', 'those', 'other', 'again', 'while'].includes(w))))
  for (const linked of [true, false]) {
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j]
      if (linked && a.linkedTo !== b.id && b.linkedTo !== a.id) continue
      const word = [...words[i]].find(w => words[j].has(w))
      if (!linked && !word) continue
      return { pair: [i, j], label: linked ? 'Linked in your notebook' : 'Shared word · ' + word,
        prompt: 'How does the second passage change the way you read the first?' }
    }
  }
  const prompts = ['What would you try today if you took this idea seriously?',
    'What have you changed your mind about since saving this?',
    'What recent experience brings this passage to life?']
  return { prompt: items.some(p => p.anniversary) ? 'What has changed for you since this day?' : prompts[rank(day, 'reflect') % prompts.length] }
}
