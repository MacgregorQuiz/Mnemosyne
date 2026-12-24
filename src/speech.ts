import { db, ME, ensureMedia, editNote, getSetting, addNote, saveMedia, now, type Draft, type Kind, type Note } from './db'
import { suggestTags, tidySpeech } from './smart'
import { openPages, placeClip } from './page-doc'
import { saidPage } from './spoken'
const loose = () => getSetting('tidy', true)
export const MODELS = { base: 'onnx-community/whisper-base.en', small: 'onnx-community/whisper-small.en' } as const
let worker: Worker | null = null, busy = false
export const speechState = { text: '', listeners: new Set<() => void>(), set(t: string) { if (t !== this.text) { this.text = t; this.listeners.forEach(f => f()) } } }

async function to16k(id: string) {
  const m = await ensureMedia(id); if (!m) throw new Error('Recording missing')
  const ctx = new OfflineAudioContext(1, 16000, 16000), buf = await ctx.decodeAudioData(m.data.slice(0))
  const o = new OfflineAudioContext(1, Math.max(1, Math.ceil(buf.duration * 16000)), 16000), s = o.createBufferSource(); s.buffer = buf; s.connect(o.destination); s.start()
  return (await o.startRendering()).getChannelData(0).slice()
}
function ask(id: string, model: string, audio: Float32Array) {
  worker ??= new Worker(new URL('./speech.worker.ts', import.meta.url), { type: 'module' })
  return new Promise<string>((ok, no) => {
    const w = worker!, done = () => { w.removeEventListener('message', on); w.removeEventListener('error', bad) }
    const on = (e: MessageEvent) => { if (e.data.progress != null) speechState.set(e.data.progress < .995 ? `Getting the speech model, ${Math.round(e.data.progress * 100)}%. This happens once.` : 'Writing down what you said'); else if (e.data.id === id) { done(); e.data.error ? no(new Error(e.data.error)) : ok(e.data.text) } }
    const bad = (e: ErrorEvent) => { done(); worker?.terminate(); worker = null; no(new Error(e.message || 'Speech engine stopped')) }
    w.addEventListener('message', on); w.addEventListener('error', bad); w.postMessage({ id, model, audio, base: new URL('./', document.baseURI).href }, [audio.buffer])
  })
}
export async function applyText(note: Note, text: string) {
  const all = await db.notes.toArray(), known = [...new Set(all.flatMap(n => n.tags))], rejected = await getSetting<Record<string, number>>('rejected', {})
  const auto = suggestTags(text, known, rejected).filter(t => !note.tags.includes(t))
  await editNote(note.id, { text, tags: [...note.tags, ...auto], autoTags: [...note.autoTags, ...auto] })
}
/** Only what this device recorded. Another device is already writing down the rest. */
async function firstMine<T extends { device?: string; audioId?: string }>(list: T[]) { for (const x of list) if (x.device ? x.device === ME : await db.media.get(x.audioId!)) return x }
/** Works through saved recordings one at a time. Safe to call as often as you like. */
export async function transcribeWaiting() {
  if (busy) return; busy = true
  try {
    for (;;) {
      const n = await firstMine(await db.notes.where('speech').equals('waiting').filter(n => !n.deleted && !!n.audioId).toArray()); if (!n?.audioId) { if (await transcribeClip()) continue; break }
      speechState.set('Writing down what you said')
      try {
        const audio = await to16k(n.audioId), raw = audio.length < 4800 ? '' : await ask(n.id, MODELS[await getSetting<keyof typeof MODELS>('model', 'base')], audio), { text: said, loc } = n.kind === 'quote' ? saidPage(tidySpeech(raw)) : { text: tidySpeech(raw, await loose()), loc: undefined }, fresh = await db.notes.get(n.id)
        if (!fresh) continue
        if (loc && !fresh.loc) await editNote(n.id, { loc })
        if (said) await applyText(fresh, fresh.text ? fresh.text + ' ' + said : said)
        await editNote(n.id, { speech: said ? 'done' : 'failed', ...(said ? {} : { inbox: 1 as const }) })
      } catch (e) { console.warn('transcription', e); if (!navigator.onLine) break; await editNote(n.id, { speech: 'failed', inbox: 1 }) }
    }
  } finally { busy = false; speechState.set('') }
}

/** One waiting stretch of speech from a written page. Returns false when there is none, or it has to wait for a connection. */
async function transcribeClip() {
  const c = await firstMine(await db.clips.where('status').equals('waiting').toArray()); if (!c) return false
  speechState.set('Writing down what you said')
  try {
    const audio = await to16k(c.audioId), said = audio.length < 4800 ? '' : tidySpeech(await ask(c.id, MODELS[await getSetting<keyof typeof MODELS>('model', 'base')], audio), await loose())
    await db.clips.update(c.id, { text: said, status: said ? 'ready' : 'failed', updatedAt: now() })
  } catch (e) { console.warn('transcription', e); if (!navigator.onLine) return false; await db.clips.update(c.id, { status: 'failed', updatedAt: now() }) }
  if (!openPages.has(c.pageId)) await placeClip(c.id)
  return true
}

export class Recorder {
  private rec?: MediaRecorder; private draft?: Draft; private writes: Promise<any> = Promise.resolve(); stream?: MediaStream; analyser?: AnalyserNode; private ctx?: AudioContext
  async open() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } })
    this.ctx = new AudioContext(); void this.ctx.resume(); this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 1024; this.ctx.createMediaStreamSource(this.stream).connect(this.analyser)
  }
  async begin(d: Omit<Draft, 'chunks' | 'type' | 'startedAt'>) {
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t)); const rec = new MediaRecorder(this.stream!, type ? { mimeType: type, audioBitsPerSecond: 64000 } : {})
    const draft: Draft = { ...d, chunks: [], type: rec.mimeType || type || 'audio/mp4', startedAt: now() }; this.draft = draft; this.rec = rec; this.writes = db.drafts.put(draft)
    rec.ondataavailable = e => { if (e.data.size) this.writes = this.writes.then(async () => { draft.chunks.push(await e.data.arrayBuffer()); await db.drafts.put(draft) }) }
    rec.start(2000)
  }
  /** Stops and hands the recording to the page it was spoken into. */
  async finishClip() { const r = this.rec, d = this.draft; if (!r || !d) return null; this.rec = this.draft = undefined; await new Promise<void>(ok => { r.onstop = () => ok(); r.state === 'inactive' ? ok() : r.stop() }); await this.writes; return draftToClip(d) }
  /** Stops and turns the recording into a note. */
  async finish(): Promise<Note | null> {
    const r = this.rec, d = this.draft; if (!r || !d) return null; this.rec = this.draft = undefined
    await new Promise<void>(ok => { r.onstop = () => ok(); r.state === 'inactive' ? ok() : r.stop() }); await this.writes
    return draftToNote(d)
  }
  async cancel() { const r = this.rec, d = this.draft; this.rec = this.draft = undefined; if (r && r.state !== 'inactive') { await new Promise<void>(ok => { r.onstop = () => ok(); r.stop() }) } await this.writes; if (d) await db.drafts.delete(d.id); this.close() }
  close() { this.stream?.getTracks().forEach(t => t.stop()); void this.ctx?.close().catch(() => {}) }
}
async function draftToClip(d: Draft) {
  if (!d.chunks.length) { await db.drafts.delete(d.id); return null }
  const audioId = await saveMedia(new Blob(d.chunks, { type: d.type })), c = { id: d.id, pageId: d.pageId!, audioId, status: 'waiting' as const, text: '', device: ME, createdAt: d.startedAt, updatedAt: now() }
  await db.clips.put(c); await db.drafts.delete(d.id); return c
}
async function draftToNote(d: Draft) {
  if (!d.chunks.length) { await db.drafts.delete(d.id); return null }
  const audioId = await saveMedia(new Blob(d.chunks, { type: d.type }))
  const n = await addNote({ kind: d.kind, origin: 'voice', bookId: d.bookId, parentId: d.parentId, sessionId: d.sessionId, audioId, speech: 'waiting', device: ME, inbox: d.bookId ? 0 : 1, createdAt: d.startedAt })
  await db.drafts.delete(d.id); return n
}
/** If the phone closed the app mid-sentence, what was said is still here. */
export async function recoverDrafts() { for (const d of await db.drafts.toArray()) { if (d.pageId) { await draftToClip(d); continue } const n = await draftToNote(d); if (n) await editNote(n.id, { inbox: 1 }) } }
export type { Kind }
