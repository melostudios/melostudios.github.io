// Sends a song, takes back a track from another copy of it, and keeps it, in the built app.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`. No sound card needed.
import { mkdirSync, writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withoutDelayWindow } from './music-folder.mjs'

const PORT = 4191
const SHOTS = '/tmp/melo-shots'
mkdirSync(SHOTS, { recursive: true })
const server = await preview({ preview: { port: PORT, strictPort: true } })
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
})
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}

/** Four seconds of A (440 Hz). */
function tone(path) {
  const rate = 48000
  const length = 4 * rate
  const wav = Buffer.alloc(44 + length * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(length * 2, 40)
  for (let i = 0; i < length; i++) wav.writeInt16LE(Math.round(12000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + 2 * i)
  writeFileSync(path, wav)
}

try {
  const page = await browser.newPage()
  await withoutDelayWindow(page)
  await page.evaluateOnNewDocument(() => {
    delete window.showDirectoryPicker
    window.saved = []
    // A browser that claims it can share the file, then refuses: it must be downloaded.
    navigator.canShare = () => true
    navigator.share = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
    const { createObjectURL } = URL
    URL.createObjectURL = (blob) => {
      if (blob instanceof File) window.saved.push(blob)
      return createObjectURL(blob)
    }
  })
  await page.setViewport({ width: 1280, height: 800 })
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && check(false, `console: ${m.text()}`))
  const find = (name) => page.waitForSelector(`::-p-xpath(//button[normalize-space()=${JSON.stringify(name)} or .//b[normalize-space()=${JSON.stringify(name)}]][not(@disabled)])`, { visible: true, timeout: 20000 })
  const click = async (name) => (await find(name)).click()
  const tracks = () => page.$$eval('.track-header .track-name', (all) => all.map((el) => el.textContent))
  const count = (n) => page.waitForFunction((wanted) => document.querySelectorAll('.track-header').length === wanted, { timeout: 20000 }, n)
  const says = (text) => page.waitForFunction((wanted) => document.querySelector('dialog')?.textContent.includes(wanted), { timeout: 20000 }, text)
  const closed = () => page.waitForFunction(() => !document.querySelector('dialog'))

  await page.goto(`http://localhost:${PORT}/`)
  await click('New project')
  await click('Make a beat')
  await page.waitForSelector('.beat .step')

  // The other person's copy has one more track, with a sound.
  const path = `${SHOTS}/Tone.wav`
  tone(path)
  await (await page.waitForSelector('input[type=file][multiple]')).uploadFile(path)
  await count(2)
  // Sam's copy goes out through "Collaborate", with their name on it.
  const before = await page.evaluate(() => window.saved.length)
  await click('Collaborate')
  await (await page.waitForSelector('dialog input[maxlength]')).type('Sam')
  await click('Invite')
  await click('Send the file')
  await page.waitForFunction((n) => window.saved.length > n, { timeout: 60000 }, before)
  await page.waitForFunction(() => document.querySelector('.toast.shown')?.textContent.includes('is in your downloads'))
  check(true, 'a refused share downloads the file and says so')
  const theirs = `${SHOTS}/Theirs.melo`
  writeFileSync(theirs, Buffer.from(await page.evaluate(async () => Array.from(new Uint8Array(await window.saved.at(-1).arrayBuffer())))))
  await closed()
  check((await page.$$eval('.track-header .author', (all) => all.map((el) => el.textContent))).join() === 'Sam,Sam', 'the tracks carry the name')
  // Back to what the song was before Sam: the name, then the new track, are undone.
  for (let i = 0; i < 2; i++) {
    await page.keyboard.down('Control')
    await page.keyboard.press('z')
    await page.keyboard.up('Control')
  }
  await count(1)
  // This side is Léa: the same browser plays both.
  await click('Collaborate')
  const field = await page.waitForSelector('dialog input[maxlength]')
  await field.click({ count: 3 })
  await field.type('Léa')
  await click('Invite')
  await page.waitForFunction(() => [...document.querySelectorAll('dialog button')].some((b) => b.textContent === 'Send the file'))
  await page.keyboard.press('Escape')
  await closed()

  const open = async () => {
    await click('Add track')
    await click('Tracks from a .melo file')
    await (await page.waitForSelector('dialog input[type=file]')).uploadFile(theirs)
  }
  await open()
  await page.waitForSelector('dialog .merge-list li', { timeout: 20000 })
  await page.screenshot({ path: `${SHOTS}/merge.png` })
  check((await page.$$('dialog .merge-list li')).length === 1, 'only the track you do not have is listed')
  await click('Add the tracks')
  await closed()
  check((await tracks()).join() === 'Beat,Tone', `the track is added: ${(await tracks()).join(', ')}`)
  await page.waitForFunction(() => document.querySelectorAll('.row .clip canvas').length === 2)
  check(true, 'with its sound')

  const bar = () => page.$eval('.review', (el) => el.textContent).catch(() => '')
  check((await bar()).startsWith('1 new track from Sam'), `a bar asks what to do with it: ${await bar()}`)
  await click('Keep')
  await page.waitForFunction(() => !document.querySelector('.review'))
  await click('Collaborate')
  await says('Sam')
  check(await page.$eval('dialog .history', (el) => el.textContent.includes('Tone')), 'the history tells what Sam brought')
  await page.keyboard.press('Escape')
  await closed()

  await open()
  await says('Nothing new')
  check(true, 'the same file again brings nothing')

  // Safari loses a stored Blob that came from a chosen file: only bytes may be kept.
  const kept = await page.evaluate(async () => {
    const wait = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) })
    const all = []
    for (const { name } of await indexedDB.databases()) {
      const db = await wait(indexedDB.open(name))
      if (db.objectStoreNames.contains('audio')) all.push(...await wait(db.transaction('audio').objectStore('audio').getAll()))
      db.close()
    }
    return all.map((v) => v.bytes instanceof ArrayBuffer && v.bytes.byteLength > 0)
  })
  check(kept.length > 0 && kept.every(Boolean), `sounds are stored as bytes (${kept.length})`)
} catch (e) {
  check(false, e.message)
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
