import { pipeline, env } from '@huggingface/transformers'
let run: any, loaded = ''
self.onmessage = async (e: MessageEvent<{ id: string; model: string; base: string; audio: Float32Array }>) => {
  const { id, model, base, audio } = e.data
  try {
    env.allowLocalModels = false
    const w = (env.backends.onnx as any).wasm; w.wasmPaths = { mjs: base + 'ort/ort-wasm-simd-threaded.mjs', wasm: base + 'ort/ort-wasm-simd-threaded.wasm' }; w.numThreads = self.crossOriginIsolated ? 4 : 1
    if (loaded !== model) {
      await run?.dispose?.(); const seen: Record<string, [number, number]> = {}
      run = await pipeline('automatic-speech-recognition', model, { dtype: 'q8', device: 'wasm', progress_callback: (p: any) => { if (p.status === 'progress' && p.total) { seen[p.file] = [p.loaded, p.total]; const v = Object.values(seen); postMessage({ progress: v.reduce((a, x) => a + x[0], 0) / Math.max(77e6, v.reduce((a, x) => a + x[1], 0)) }) } } }); loaded = model
    }
    const r = await run(audio, { chunk_length_s: 30, stride_length_s: 5 })
    postMessage({ id, text: (Array.isArray(r) ? r.map(x => x.text).join(' ') : r.text) as string })
  } catch (err) { postMessage({ id, error: String(err) }) }
}
