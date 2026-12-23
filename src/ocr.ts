import type { Worker as TW } from 'tesseract.js'
let engine: Promise<TW> | null = null
const load = () => engine ??= (async () => { const T: any = await import('tesseract.js'), create = T.createWorker ?? T.default.createWorker, base = new URL('./ocr/', document.baseURI).href; return create('eng', 1, { workerPath: base + 'worker.min.js', corePath: base.replace(/\/$/, ''), langPath: base.replace(/\/$/, ''), workerBlobURL: false, gzip: true }) })().catch(e => { engine = null; throw e })
/** Shrinks the photo and evens out shadows, which matters more for a Kindle screen than resolution does. */
export async function prepare(file: Blob) {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 2200 / Math.max(img.width, img.height)), w = Math.round(img.width * k), h = Math.round(img.height * k)
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(img, 0, 0, w, h)
  const photo = await new Promise<Blob>(ok => c.toBlob(b => ok(b!), 'image/jpeg', .82))
  const d = g.getImageData(0, 0, w, h), p = d.data, gray = new Float32Array(w * h); for (let i = 0; i < gray.length; i++) gray[i] = p[i * 4] * .3 + p[i * 4 + 1] * .59 + p[i * 4 + 2] * .11
  const B = 40, bw = Math.ceil(w / B), bh = Math.ceil(h / B), hi = new Float32Array(bw * bh)
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const v: number[] = []; for (let j = y * B; j < Math.min(h, y * B + B); j += 3) for (let i = x * B; i < Math.min(w, x * B + B); i += 3) v.push(gray[j * w + i]); v.sort((a, b) => a - b); hi[y * bw + x] = v[Math.floor(v.length * .85)] }
  let sum = 0; for (const x of hi) sum += x; const dark = sum / hi.length < 90
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const fx = Math.min(bw - 1.001, Math.max(0, x / B - .5)), fy = Math.min(bh - 1.001, Math.max(0, y / B - .5)), x0 = fx | 0, y0 = fy | 0, a = fx - x0, b = fy - y0, x1 = Math.min(bw - 1, x0 + 1), y1 = Math.min(bh - 1, y0 + 1)
    const bg = (hi[y0 * bw + x0] * (1 - a) + hi[y0 * bw + x1] * a) * (1 - b) + (hi[y1 * bw + x0] * (1 - a) + hi[y1 * bw + x1] * a) * b, i = y * w + x; let v = dark ? 255 - gray[i] : Math.min(255, gray[i] / Math.max(60, bg) * 250); v = Math.max(0, Math.min(255, (v - 128) * 1.25 + 128)); p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = v }
  g.putImageData(d, 0, 0); return { photo, canvas: c }
}
export const sentences = (t: string) => t.split(/(?<=[.!?;]["'”’)]*)\s+(?=["'“‘(]?\p{L})/u).map(s => s.trim()).filter(s => /\p{L}{2}/u.test(s))
export function joinLines(lines: string[]) { let t = ''; for (const l of lines.map(x => x.trim()).filter(Boolean)) t = /\p{L}[-‐]$/u.test(t) && /^\p{Ll}/u.test(l) ? t.slice(0, -1) + l : t + (t ? ' ' : '') + l; return t }
/** The edge of a Kindle or the gutter of a book reads as lone marks at the ends of lines. Real one-letter words survive. */
export function trimLine(ws: { text: string; confidence: number }[]) {
  const w = [...ws], junk = (x: { text: string; confidence: number }, first: boolean) => !/[\p{L}\p{N}]/u.test(x.text) ? !/^["'“”‘’—–-]+$/u.test(x.text) || x.confidence < 60 : [...x.text].length === 1 && (first ? !/^[AIaO\d]$/.test(x.text) || x.confidence < 60 : !/^[aI\d]$/.test(x.text) || x.confidence < 60)
  while (w.length && junk(w[0], true)) w.shift(); while (w.length && junk(w[w.length - 1], false)) w.pop()
  return w.map(x => x.text).join(' ')
}
/** Kindle prints the location or page under the text. Take it as the reference, not as part of the quote. */
export function footer(all: string[]) {
  let loc: string | undefined; const lines = all.filter(l => { const m = l.trim().match(/^(loc(?:ation)?|page|p)\.?\s*(\d[\d,]*)\b.{0,24}$/i); if (m) { loc = `${/^l/i.test(m[1]) ? 'Location' : 'Page'} ${m[2].replace(/,/g, '')}`; return false } return /\p{L}{2}/u.test(l) && !/^\d+\s*(?:%|mins?\b).{0,30}$/.test(l.trim()) }); return { lines, loc }
}
export async function readPage(file: Blob) {
  const { photo, canvas } = await prepare(file), w = await load(), r: any = await w.recognize(canvas, {}, { blocks: true, text: true })
  const raw = (r.data.blocks ?? []).flatMap((b: any) => b.paragraphs.flatMap((p: any) => p.lines)).filter((l: any) => l.confidence > 45).map((l: any) => trimLine(l.words ?? []))
  const { lines, loc } = footer(raw.length ? raw : String(r.data.text ?? '').split('\n'))
  return { photo, passages: sentences(joinLines(lines)), loc }
}
