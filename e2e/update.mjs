// A new version is published while somebody knows the studio already: the next visit must show it, although
// the server, like GitHub Pages, lets browsers keep pages for ten minutes.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import puppeteer from 'puppeteer-core'

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' }
let version = 1
const server = createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname))
  const file = path === '/' ? 'index.html' : path
  try {
    let body = await readFile(join('dist', file))
    if (file === 'index.html') body = body.toString().replace('<head>', `<head><meta name="published" content="${version}">`)
    if (file === '/sw.js') body = body.toString().replace(/VERSION = '/, `VERSION = '${version}`)
    response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'max-age=600' }).end(body)
  } catch {
    response.writeHead(404).end()
  }
}).listen(4198)
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}

try {
  const page = await browser.newPage()
  const seen = () => page.$eval('meta[name=published]', (m) => m.content)
  await page.goto('http://localhost:4198/')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  // Once more, so that the browser has its own copy as well.
  await page.goto('http://localhost:4198/')
  check((await seen()) === '1', 'the first version is in use')
  version = 2
  const next = await browser.newPage()
  await next.goto('http://localhost:4198/')
  check((await next.$eval('meta[name=published]', (m) => m.content)) === '2', 'a new visit shows the version just published')
  await page.reload()
  check((await seen()) === '2', 'and so does the first reload of a page left open')
} catch (e) {
  check(false, e.message)
} finally {
  await browser.close()
  server.closeAllConnections()
  server.close()
}
process.exit(failed ? 1 : 0)
