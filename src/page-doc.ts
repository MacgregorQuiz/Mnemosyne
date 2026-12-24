import { db, now, type Note } from './db'
import { layOut, parseSaid } from './spoken'
/** Pages open in an editor right now. The editor places their speech itself, so the cursor and undo stay right. */
export const openPages = new Set<string>()
/** Pages being spoken into. Their marker means nothing to another device yet, so they are not shared until the words are in. */
export const recordingPages = new Set<string>()
export const pageTitle = (n: Pick<Note, 'title' | 'text'>) => n.title?.trim() || n.text.split('\n').find(l => l.trim())?.trim().slice(0, 60) || 'Untitled page'

type J = { type?: string; text?: string; attrs?: any; marks?: { type: string; attrs?: any }[]; content?: J[] }
const BLOCK = new Set(['paragraph', 'heading', 'blockquote', 'listItem', 'codeBlock'])
export function plain(n: J): string {
  if (n.type === 'text') return n.text ?? ''; if (n.type === 'hardBreak') return '\n'; if (n.type === 'voice') return ''
  const kids = (n.content ?? []).map(plain); return kids.join(n.content?.some(c => BLOCK.has(c.type!) || /List$/.test(c.type!)) ? '\n' : '')
}
const inline = (n: J): string => (n.content ?? []).map(c => c.type === 'hardBreak' ? '  \n' : c.type !== 'text' ? '' : (c.marks ?? []).reduce((t, m) => { const w = ({ bold: '**', italic: '*', strike: '~~', code: '`' } as any)[m.type]; return m.type === 'link' ? `[${t}](${m.attrs?.href})` : w && t.trim() ? t.replace(/^(\s*)([\s\S]*?)(\s*)$/, `$1${w}$2${w}$3`) : t }, c.text ?? '')).join('')
export function toMarkdown(n: J): string {
  const kids = n.content ?? []
  switch (n.type) {
    case 'heading': return '#'.repeat(Math.min(6, (n.attrs?.level ?? 1) + 1)) + ' ' + inline(n)
    case 'paragraph': return inline(n)
    case 'blockquote': return kids.map(toMarkdown).join('\n\n').split('\n').map(l => '> ' + l).join('\n')
    case 'bulletList': case 'orderedList': return kids.map((k, i) => (n.type === 'bulletList' ? '- ' : `${(n.attrs?.start ?? 1) + i}. `) + (k.content ?? []).map(toMarkdown).join('\n').replace(/\n/g, '\n   ')).join('\n')
    case 'horizontalRule': return '---'
    case 'codeBlock': return '```\n' + plain(n) + '\n```'
    default: return kids.map(toMarkdown).join('\n\n')
  }
}
/** Puts the words where the marker stands, with a space on either side when it needs one. */
export function swapVoice(n: J, id: string, text: string): [J, boolean] {
  if (!n.content) return [n, false]; let hit = false; const out: J[] = []
  n.content.forEach((c, i) => {
    if (c.type === 'voice' && c.attrs?.id === id) { hit = true; const a = n.content![i - 1], b = n.content![i + 1]; const t = text && (a?.text && !/\s$/.test(a.text) ? ' ' : '') + text + (b?.text && !/^[\s,.;:!?]/.test(b.text) ? ' ' : ''); if (t) out.push({ type: 'text', text: t }) }
    else { const [k, h] = swapVoice(c, id, text); hit ||= h; out.push(k) }
  }); return [{ ...n, content: out }, hit]
}
/** For a page that is closed: the words go straight into the saved document. */
export async function placeClip(id: string) {
  await db.transaction('rw', db.clips, db.notes, async () => {
    const c = await db.clips.get(id); if (!c || c.status !== 'ready') return; const n = await db.notes.get(c.pageId); if (!n || n.deleted) return
    const said = parseSaid(c.text), was: J = n.doc ?? { type: 'doc', content: [] }; let hit = false, doc: J = { ...was, content: (was.content ?? []).flatMap(b => { const x = layOut(b, id, said); if (x) hit = true; return x ?? [b] }) }
    if (!hit) [doc, hit] = swapVoice(was, id, c.text); if (!hit) doc = { ...doc, content: [...(doc.content ?? []), { type: 'paragraph', content: [{ type: 'text', text: c.text }] }] }
    await db.notes.update(n.id, { doc, text: plain(doc), updatedAt: now() }); await db.clips.update(id, { status: 'placed', updatedAt: now() })
  })
}
