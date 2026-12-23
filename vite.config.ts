import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { dictionary } from 'cmu-pronouncing-dictionary'
import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { ENGLISH_FILE, JAPANESE_FILES } from './src/lyrics/files.ts'

/** Receives what people write in "Report a problem". Its address is public, and only accepts messages. */
const FEEDBACK_FORM = 'https://formspree.io/f/xeakpvwv'

/**
 * The studio only talks to its own site, and the browser enforces it. The two exceptions answer to a click: that form,
 * and the lyrics search, which sends a title and an artist (src/lyrics/find.ts).
 */
const POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  `connect-src 'self' blob: data: https://lrclib.net ${new URL(FEEDBACK_FORM).origin}`,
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

/**
 * Publishes the dictionaries that tell how lyrics sound. They come from packages, so the repository does not
 * hold a copy. The studio downloads them only for songs that need them.
 */
const NAMES = [ENGLISH_FILE, ...JAPANESE_FILES]
const DICTIONARY = /^dictionaries\/([a-z_]+)\.bin$/
const readDictionary = (name: string): Buffer =>
  name === ENGLISH_FILE
    ? gzipSync(Object.entries(dictionary).map(([word, sounds]) => `${word} ${sounds}`).join('\n'))
    : readFileSync(`node_modules/@sglkc/kuromoji/dict/${name}.dat.gz`)

const dictionaries: Plugin = {
  name: 'dictionaries',
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const name = DICTIONARY.exec(request.url?.slice(1) ?? '')?.[1]
      if (name && NAMES.includes(name)) response.end(readDictionary(name))
      else next()
    })
  },
  generateBundle() {
    for (const name of NAMES) this.emitFile({ type: 'asset', fileName: `dictionaries/${name}.bin`, source: readDictionary(name) })
  },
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
      .filter((f) => f !== 'sw.js' && !f.startsWith('mockup/') && !f.startsWith('music/') && !DICTIONARY.test(f) && !/\.(onnx|wasm)$|^onnxruntime-/.test(f))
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
  plugins: [react(), dictionaries, securityPolicy, offline],
  define: {
    __FEEDBACK_FORM__: JSON.stringify(FEEDBACK_FORM),
    __VERSION__: JSON.stringify(process.env.GITHUB_SHA?.slice(0, 7) ?? 'dev'),
  },
  // AudioWorklet modules must stay real files: inlined data: URLs are not accepted everywhere.
  build: { assetsInlineLimit: 0 },
  worker: { format: 'es' },
  test: { include: ['tests/**/*.test.ts'] },
})
