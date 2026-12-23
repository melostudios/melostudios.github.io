// Checks that the studio opens and works without a network, once it has been opened with one.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`.
import { readFile, writeFile } from 'node:fs/promises'
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withMusicFolder } from './music-folder.mjs'

const serve = () => preview({ preview: { port: 4187, strictPort: true } })
let server = await serve()
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}
try {
  const page = await browser.newPage()
  await withMusicFolder(page)
  const button = (name) => page.waitForSelector(`::-p-xpath(//button[normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}])`, { timeout: 10000 })
  await page.goto('http://localhost:4187/')
  await button('New project')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  // A new version, published while the page is open.
  await page.reload()
  await button('New project')
  const worker = await readFile('dist/sw.js', 'utf8')
  await writeFile('dist/sw.js', worker.replace(/VERSION = '\w+'/, "VERSION = 'next'"))
  await server.close()
  server = await serve()
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()))
  await writeFile('dist/sw.js', worker)
  await button('Reload')
  check(true, 'a page left open offers the new version')
  await server.close() // No network at all, rather than a simulated one.
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  page.on('requestfailed', (r) => check(false, `missing without a network: ${r.url()}`))
  await page.reload()
  await (await button('New project')).click()
  await button('Record your voice')
  check(true, 'the studio opens without a network')
  const files = await page.evaluate(async () => {
    const names = await caches.keys()
    const all = await (await caches.open(names[0])).keys()
    const answers = await Promise.all(all.map((r) => fetch(r.url).then((a) => a.ok, () => false)))
    return { versions: names.length, count: all.length, ok: answers.every(Boolean) }
  })
  check(files.versions === 2 && files.count > 10 && files.ok, `all ${files.count} files are on the device`)
} catch (e) {
  check(false, e.message.split('\n')[0])
} finally {
  await browser.close()
  await server.close().catch(() => {})
}
process.exit(failed ? 1 : 0)
