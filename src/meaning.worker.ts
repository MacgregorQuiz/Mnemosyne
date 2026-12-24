import { env, pipeline } from '@huggingface/transformers'
import { modelCache, verifiedFiles, type Job } from './model'

// No library or search data enters the download path. The model loader can
// only resolve the four already verified files, including on a warm start.
async function load(base: string, download: boolean) {
  const assets = await verifiedFiles(await caches.open(modelCache), download)
  env.allowRemoteModels = env.useBrowserCache = env.useWasmCache = false
  env.allowLocalModels = true
  env.localModelPath = '/models/'
  env.fetch = async url => {
    const data = assets.get(String(url))
    return data ? new Response(data, { headers: { 'content-length': String(data.byteLength) } }) : new Response(null, { status: 404 })
  }
  const wasm = env.backends.onnx.wasm!
  wasm.wasmPaths = { mjs: base + 'ort/ort-wasm-simd-threaded.mjs', wasm: base + 'ort/ort-wasm-simd-threaded.wasm' }
  wasm.numThreads = 1
  return pipeline('feature-extraction', 'minilm', { device: 'wasm', dtype: 'q8', local_files_only: true })
}

let model: Awaited<ReturnType<typeof load>>
const index = new Map<string, { text: string; vector: Float32Array }>()
let newest: Job | undefined
let running = false

async function embed(texts: string[]) {
  const output = await model(texts, { pooling: 'mean', normalize: true })
  const width = output.dims[1]
  const values = output.data as Float32Array
  const rows = texts.map((_, i) => values.slice(i * width, (i + 1) * width))
  output.dispose()
  return rows
}

async function run({ notes, query, id }: Job) {
  const ids = new Set(notes.map(n => n.id))
  for (const key of index.keys()) if (!ids.has(key)) index.delete(key)
  const changed = notes.filter(n => index.get(n.id)?.text !== n.text)
  for (let i = 0; i < changed.length; i += 6) {
    if (newest) return
    const batch = changed.slice(i, i + 6)
    const vectors = await embed(batch.map(n => n.text))
    batch.forEach((n, k) => index.set(n.id, { text: n.text, vector: vectors[k] }))
    postMessage({ id, progress: index.size, total: notes.length })
  }
  if (newest || !query) return
  const [needle] = await embed([query])
  const matches = notes.map(n => ({
    id: n.id, score: index.get(n.id)!.vector.reduce((sum, x, k) => sum + x * needle[k], 0)
  })).filter(m => m.score >= .36).sort((a, b) => b.score - a.score).slice(0, 30)
  postMessage({ id, matches })
}

self.onmessage = async ({ data }: MessageEvent<Job | { base: string; download: boolean }>) => {
  try {
    if ('base' in data) {
      model = await load(data.base, data.download)
      postMessage({ ready: true })
      return
    }
    newest = data
    if (running) return
    running = true
    while (newest) {
      const job = newest
      newest = undefined
      await run(job)
    }
    running = false
  } catch { postMessage({ failed: true }) }
}
