type J = { type?: string; text?: string; attrs?: any; marks?: any[]; content?: J[] }
export interface Said { quote: boolean; text: string }
const neat = (s: string) => { const t = s.replace(/^[\s,.;:]+/, '').replace(/[\s,;:]+$/, '').trim(); return t && t[0].toUpperCase() + t.slice(1) }
/** "New paragraph" starts one. "Quote" and "end quote" around a line set it as a quote. Without its pair, the word stays a word. */
export function parseSaid(text: string): Said[] {
  const out: Said[] = [], plain = (s: string) => { for (const p of s.split(/[\s,]*\bnew (?:paragraph|line)\b[,.]?/i)) { const t = neat(p); if (t) out.push({ quote: false, text: t }) } }
  const re = /\b(?:(?:open|start|begin) )?quote\b[,.:]?\s+(.+?)[\s,]*\b(?:end(?: of)? quote|unquote|close quote)\b[,.]?/gis; let at = 0
  for (const m of text.matchAll(re)) { plain(text.slice(at, m.index)); const t = neat(m[1]).replace(/^["“]|["”]$/g, ''); if (t) out.push({ quote: true, text: t }); at = m.index + m[0].length }
  plain(text.slice(at)); return out
}
/** Splits the paragraph at the marker and sets what was said between the halves. Null when it needs no more than plain words. */
export function layOut(p: J, id: string, said: Said[]): J[] | null {
  if (p.type !== 'paragraph' || (said.length < 2 && !said[0]?.quote)) return null
  const kids = p.content ?? [], i = kids.findIndex(c => c.type === 'voice' && c.attrs?.id === id); if (i < 0) return null
  const head = kids.slice(0, i), tail = kids.slice(i + 1), bare = (k: J[]) => !k.some(c => c.type !== 'text' || c.text?.trim()), par = (content: J[]): J => content.length ? { type: 'paragraph', content } : { type: 'paragraph' }, words = (text: string): J => ({ type: 'text', text })
  const out: J[] = said.map(s => s.quote ? { type: 'blockquote', content: [par([words(s.text)])] } : par([words(s.text)]))
  if (!bare(head)) { const f = out[0]; if (!said[0].quote) { out.shift(); out.unshift(par([...head, words((/\s$/.test(head.at(-1)?.text ?? '') ? '' : ' ') + f.content![0].text)])) } else out.unshift(par(head)) }
  if (!bare(tail)) out.push(par([{ ...tail[0], ...(tail[0].text ? { text: tail[0].text.replace(/^\s+/, '') } : {}) }, ...tail.slice(1)].filter(c => c.type !== 'text' || c.text)))
  else if (said.at(-1)!.quote) out.push(par([]))
  return out
}
/** "Page 42" said before or after a quote is where it stands, not part of it. */
export function saidPage(text: string): { text: string; loc?: string } {
  const a = text.match(/^(?:on |from )?page (?:number )?(\d{1,4})\b[\s,.:;]*/i), b = text.match(/[\s,.;]+(?:on |from )?page (?:number )?(\d{1,4})\.?$/i), m = a ?? b; if (!m) return { text }
  const rest = a ? text.slice(a[0].length) : text.slice(0, b!.index) + '.'; return rest.replace(/\W/g, '') ? { text: rest[0].toUpperCase() + rest.slice(1), loc: 'Page ' + m[1] } : { text }
}
