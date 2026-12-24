import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { fileURLToPath } from 'node:url'
export default defineConfig({
  base: './',
  resolve: { alias: { 'onnxruntime-web/webgpu': fileURLToPath(new URL('./node_modules/onnxruntime-web/dist/ort.wasm.min.mjs', import.meta.url)) } },
  worker: { format: 'es' },
  plugins: [react(), VitePWA({
    registerType: 'autoUpdate',
    manifest: { name: 'Mnemosyne', short_name: 'Mnemosyne', description: 'Your reading, remembered', start_url: './', scope: './', display: 'standalone', theme_color: '#ECEEF1', background_color: '#ECEEF1',
      icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }] },
    workbox: { navigateFallbackDenylist: [/^\/api(?:\/|$)/], importScripts: ['push.js'], globPatterns: ['**/*.{js,css,html,jpg,png,woff2}'], globIgnores: ['push.js', 'ocr/**', 'ort/**'], maximumFileSizeToCacheInBytes: 6e6,
      runtimeCaching: [{ urlPattern: ({ url }) => /\/(ocr|ort)\//.test(url.pathname), handler: 'CacheFirst', options: { cacheName: 'engines-v1' } }] },
  })],
  test: { environment: 'node' },
})
