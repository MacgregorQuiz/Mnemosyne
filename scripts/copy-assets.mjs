// Puts the speech and page-reading engines next to the app, so nothing loads from a third-party CDN.
import { cpSync, mkdirSync } from 'node:fs'
const m = 'node_modules/'
mkdirSync('public/ort', { recursive: true }); mkdirSync('public/ocr', { recursive: true })
for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) cpSync(m + 'onnxruntime-web/dist/' + f, 'public/ort/' + f)
cpSync(m + 'tesseract.js/dist/worker.min.js', 'public/ocr/worker.min.js')
for (const f of ['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm']) cpSync(m + `tesseract.js-core/${f}.wasm.js`, `public/ocr/${f}.wasm.js`)
cpSync(m + '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'public/ocr/eng.traineddata.gz')
