/** Kindle has no public API. These read the files and pages Amazon does let a reader take out. */
export interface Clip { title: string; author: string; kind: 'quote' | 'thought'; text: string; loc?: string; chapter?: string; at?: number }
const clean = (s: string) => s.replace(/[\uFEFF\u200B]/g, '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
const decode = (s: string) => clean(s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([\da-f]+);/gi, (_, d) => String.fromCodePoint(parseInt(d, 16))).replace(/&(?:apos|rsquo|lsquo);/g, "'").replace(/&(?:ldquo|rdquo);/g, '"').replace(/&amp;/g, '&'))
const flip = (a: string) => a.split(/;\s*/).map(x => { const p = x.split(/,\s*/); return p.length === 2 ? `${p[1]} ${p[0]}` : x }).join(', ')

export function parseClippings(src: string): Clip[] {
  const out: Clip[] = []
  for (const block of src.split(/^=+\s*$/m)) {
    const lines = block.split(/\r?\n/).map(clean); while (lines.length && !lines[0]) lines.shift()
    if (lines.length < 3) continue
    const m = lines[0].match(/^(.*?)(?:\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\))?$/)!, info = lines[1], text = clean(lines.slice(2).join(' '))
    if (!text || /bookmark/i.test(info)) continue
    const page = info.match(/page\s+([\divxlc-]+)/i), loc = info.match(/loc(?:ation|\.)?\s+([\d-]+)/i), d = info.match(/Added on\s+(.*)$/i), at = d ? Date.parse(d[1].replace(/^\w+,?\s+/, '')) : NaN
    out.push({ title: m[1], author: flip(m[2] ?? ''), kind: /your note/i.test(info) ? 'thought' : 'quote', text, loc: page ? 'Page ' + page[1] : loc ? 'Location ' + loc[1] : undefined, at: Number.isNaN(at) ? undefined : at })
  }
  return dropPartials(out)
}
/** Re-highlighting on an e-reader leaves the older, shorter version behind. Keep the longest. */
function dropPartials(c: Clip[]) { return c.filter((a, i) => !c.some((b, j) => i !== j && a.kind === 'quote' && b.kind === 'quote' && a.title === b.title && b.text.includes(a.text) && (b.text.length > a.text.length || j < i))) }

export function parseNotebookHTML(html: string): Clip[] {
  const get = (c: string) => decode(html.match(new RegExp(`class=["']${c}["'][^>]*>([\\s\\S]*?)</(?:div|h\\d|p)>`, 'i'))?.[1] ?? '')
  const title = get('bookTitle'), author = flip(get('authors')), out: Clip[] = []; let chapter = '', head = ''
  for (const m of html.matchAll(/class=["'](sectionHeading|noteHeading|noteText)["'][^>]*>([\s\S]*?)<\/(?:div|h\d|p)>/gi)) {
    const t = decode(m[2]); if (m[1] === 'sectionHeading') chapter = t; else if (m[1] === 'noteHeading') head = t
    else if (t) { const p = head.match(/page\s+([\divxlc]+)/i), l = head.match(/location\s+(\d+)/i); out.push({ title, author, kind: /^note/i.test(head) ? 'thought' : 'quote', text: t, chapter: chapter || undefined, loc: p ? 'Page ' + p[1] : l ? 'Location ' + l[1] : undefined }) }
  }
  return out
}
/** Text copied from read.amazon.com/notebook, or shared as plain text from the Kindle app. */
export function parsePasted(src: string): Clip[] {
  const lines = src.split(/\r?\n/).map(clean).filter(Boolean), mark = /^(?:(yellow|blue|pink|orange)\s+)?(highlight|note)\b.*?(?:(page|location)[:\s]+([\d,ivxlc]+))/i
  const first = lines.findIndex(l => mark.test(l)); if (first < 0) return []
  const skip = /^(your kindle notes for:?|last accessed.*|\d+ highlights?.*|options|open in kindle.*|kindle.*notebook.*|add a note|delete.*|export.*|notes and highlights)$/i
  const head = lines.slice(0, first).filter(l => !skip.test(l) && !/highlight\(s\)|note\(s\)/i.test(l)), title = head.at(-2) ?? head.at(-1) ?? 'Kindle import', author = (head.length > 1 ? head.at(-1)! : '').replace(/^by\s+/i, ''), out: Clip[] = []
  for (let i = first; i < lines.length; i++) { const m = lines[i].match(mark); if (!m) continue; const body: string[] = []; const loc = `${m[3][0].toUpperCase()}${m[3].slice(1).toLowerCase()} ${m[4].replace(/,/g, '')}`
    while (i + 1 < lines.length && !mark.test(lines[i + 1])) { const l = lines[++i]; if (/^note:/i.test(l)) { if (body.length) out.push({ title, author, kind: 'quote', text: body.splice(0).join(' '), loc }); const n = l.replace(/^note:\s*/i, ''); if (n) out.push({ title, author, kind: 'thought', text: n, loc }) } else if (!skip.test(l)) body.push(l) }
    if (body.length) out.push({ title, author, kind: /note/i.test(m[2]) ? 'thought' : 'quote', text: body.join(' '), loc }) }
  return out
}
export const parseKindle = (s: string) => /^=+\s*$/m.test(s) ? parseClippings(s) : /class=["']noteText/i.test(s) ? parseNotebookHTML(s) : parsePasted(s)
