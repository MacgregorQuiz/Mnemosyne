export const revision = '751bff37182d3f1213fa05d7196b954e230abad9'
export const modelCache = 'mnemosyne-minilm-' + revision
export const modelRoot = 'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/' + revision + '/'
const files = {
  'config.json': '7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7',
  'tokenizer_config.json': '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
  'tokenizer.json': 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0',
  'onnx/model_quantized.onnx': 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1'
}

export async function verifiedFiles(cache: Cache, download: boolean) {
  const assets = new Map<string, ArrayBuffer>()
  for (const [file, expected] of Object.entries(files)) {
    const url = modelRoot + file
    const response = download ? await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer',
      cache: 'no-store', signal: AbortSignal.timeout(120000) }) : await cache.match(url)
    if (!response?.ok) throw Error('Missing file')
    const bytes = await response.arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    if (Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('') !== expected) throw Error('Integrity check failed')
    if (download) await cache.put(url, new Response(bytes))
    assets.set('/models/minilm/' + file, bytes)
  }
  return assets
}

export type Job = { id: number; query: string; notes: { id: string; text: string }[] }
export type Match = { id: string; score: number }
