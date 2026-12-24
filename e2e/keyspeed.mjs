// Plays an imported tone higher and slower, in the built app, and listens to what is exported.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`. No sound card needed.
import { mkdirSync, writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withoutDelayWindow } from './music-folder.mjs'

const PORT = 4190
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
    const { createObjectURL } = URL
    URL.createObjectURL = (blob) => {
      if (blob instanceof File) window.saved.push(blob)
      return createObjectURL(blob)
    }
  })
  await page.setViewport({ width: 1280, height: 800 })
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && check(false, `console: ${m.text()}`))
  const find = (name) => page.waitForSelector(`::-p-xpath(//button[normalize-space()=${JSON.stringify(name)}][not(@disabled)])`, { visible: true, timeout: 20000 })
  const click = async (name) => (await find(name)).click()
  /** Alone in the project, a slower song takes the tempo with it. */
  const tempo = () => page.$eval('.tempo', (el) => parseInt(el.textContent, 10))
  const slide = (index, value) => page.$$eval('dialog input[type=range]', (all, i, v) => {
    const input = all[i]
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, v)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, index, value)

  /** Length in seconds and pitch of the exported mix. */
  const exported = async () => {
    await click('Export')
    await page.waitForSelector('dialog select')
    const before = await page.evaluate(() => window.saved.length)
    await (await page.waitForSelector('dialog .button.main')).click()
    await page.waitForFunction((n) => window.saved.length > n, { timeout: 60000 }, before)
    await page.waitForFunction(() => !document.querySelector('dialog'))
    return page.evaluate(async () => {
      const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await window.saved.at(-1).arrayBuffer())
      const d = audio.getChannelData(0)
      let last = d.length - 1
      while (last > 0 && Math.abs(d[last]) < 0.01) last--
      let crossings = 0
      for (let i = 48000; i < 96000; i++) if (d[i - 1] < 0 && d[i] >= 0) crossings++
      return { seconds: last / 48000, hz: crossings }
    })
  }

  const path = `${SHOTS}/Tone.wav`
  tone(path)
  await page.goto(`http://localhost:${PORT}/`)
  await click('New project')
  await (await page.waitForSelector('input[type=file][multiple]')).uploadFile(path)
  await page.waitForSelector('.row .clip')
  await page.click('::-p-xpath(//button[contains(@class,"track-name")][normalize-space()="Tone"])')
  const first = await tempo()

  await page.click('#channel .more')
  await click('Key and speed')
  await page.waitForSelector('dialog input[type=range]')
  await slide(0, 3)
  await slide(1, 80)
  await page.screenshot({ path: `${SHOTS}/keyspeed.png` })
  await click('Apply')
  await page.waitForFunction(() => !document.querySelector('dialog'), { timeout: 30000 })
  check((await tempo()) === Math.round(first * 0.8), `the tempo follows the slower song: ${await tempo()} BPM`)
  const high = await exported()
  check(Math.abs(high.hz - 523) <= 3, `three semitones up: ${high.hz} Hz`)
  check(Math.abs(high.seconds - 5) < 0.2, `at 80 %, four seconds last ${high.seconds.toFixed(2)}`)

  // The original is still there after the page is closed and the project opened again.
  await page.waitForFunction(() => document.querySelector('.saving')?.textContent.startsWith('Saved'), { timeout: 20000 })
  await page.reload()
  await page.waitForSelector('.row .clip canvas', { timeout: 30000 }).catch(async () => {
    await (await page.waitForSelector('::-p-xpath(//button[.//text()[contains(.,"Untitled")]])')).click()
    await page.waitForSelector('.row .clip canvas', { timeout: 30000 })
  })
  await page.click('::-p-xpath(//button[contains(@class,"track-name")][normalize-space()="Tone"])')

  // Changing again starts from the song as imported.
  await page.click('#channel .more')
  await click('Key and speed')
  await click('As imported')
  await click('Apply')
  await page.waitForFunction(() => !document.querySelector('dialog'), { timeout: 30000 })
  check((await tempo()) === first, 'back to the song as imported')
  const again = await exported()
  check(Math.abs(again.hz - 440) <= 2, `and its pitch: ${again.hz} Hz`)
} catch (e) {
  check(false, e.message)
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
