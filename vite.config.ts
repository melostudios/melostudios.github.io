import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** The studio only ever talks to its own site, and the browser enforces it. */
const POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "connect-src 'self' blob: data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const securityPolicy: Plugin = {
  name: 'security-policy',
  apply: 'build', // The development server needs inline scripts.
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY }, injectTo: 'head-prepend' },
  ],
}

/** Lists every file of the studio for the service worker, except the music, which is large, once the build is complete. */
const offline: Plugin = {
  name: 'offline',
  apply: 'build',
  closeBundle() {
    const files = readdirSync('dist', { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => `${f.parentPath}/${f.name}`.replaceAll('\\', '/').replace(/^dist\//, ''))
      // Separating a voice needs heavy files: they are kept the first time somebody uses them.
      .filter((f) => f !== 'sw.js' && !f.startsWith('mockup/') && !f.startsWith('music/') && !/\.(onnx|wasm)$|^onnxruntime-/.test(f))
      .sort()
    const hash = createHash('sha256')
    for (const f of files) hash.update(f).update(readFileSync(`dist/${f}`))
    // The home page is stored under the address people open.
    const urls = files.map((f) => (f === 'index.html' ? './' : `./${f}`))
    writeFileSync('dist/sw.js', `const VERSION = '${hash.digest('hex').slice(0, 12)}'\nconst FILES = ${JSON.stringify(urls)}\n${readFileSync('src/sw.js', 'utf8')}`)
  },
}

export default defineConfig({
  // Relative paths let the same build run from any folder, such as GitHub Pages.
  base: './',
  plugins: [react(), securityPolicy, offline],
  // AudioWorklet modules must stay real files: inlined data: URLs are not accepted everywhere.
  build: { assetsInlineLimit: 0 },
  worker: { format: 'es' },
  test: { include: ['tests/**/*.test.ts'] },
})
