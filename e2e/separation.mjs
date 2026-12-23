// Separates the voice of a small synthetic song, in the real app and a real Chrome.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`.
import { mkdirSync, writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'

const SHOTS = '/tmp/melo-shots'
mkdirSync(SHOTS, { recursive: true })
let RATE = 48000 // Then that of the browser, so that the song is not converted.
const SECONDS = 22 // Three blocks, so two joins.

/** Something like a sung melody: vowels with their resonances, and some vibrato. */
function makeVoice() {
  const notes = [60, 62, 64, 65, 67, 65, 64, 62]
  const out = new Float32Array(SECONDS * RATE)
  let phase = 0
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE
    const n = Math.floor(t / 0.6)
    const at = t % 0.6
    const f = 440 * 2 ** ((notes[n % 8] - 69) / 12) * (1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t))
    phase += (2 * Math.PI * f) / RATE
    const [first, second] = n % 2 ? [700, 1200] : [350, 2200]
    let v = 0
    for (let h = 1; h < 24; h++) {
      const near = (hz, width) => Math.exp(-(((h * f - hz) / width) ** 2))
      v += (0.1 / h + 0.5 * near(first, 130) + 0.35 * near(second, 200) + 0.15 * near(2900, 300)) * Math.sin(h * phase + h * h)
    }
    out[i] = 0.12 * v * Math.min(1, at / 0.05) * Math.min(1, (0.6 - at) / 0.08)
  }
  return out
}
/** Bass, kick, cymbal and a few held notes. */
function makeBand() {
  let seed = 7
  const noise = () => (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1
  return Float32Array.from({ length: SECONDS * RATE }, (_, i) => {
    const t = i / RATE
    const beat = t % 0.5
    let v = 0.35 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-beat * 4)
    v += 0.5 * Math.sin(2 * Math.PI * 50 * beat + 8 * Math.exp(-beat * 30)) * Math.exp(-beat * 12)
    v += 0.2 * noise() * Math.exp(-((t + 0.25) % 0.5) * 25)
    for (const midi of [48, 55, 64]) v += 0.05 * Math.sign(Math.sin(2 * Math.PI * 440 * 2 ** ((midi - 69) / 12) * t)) * Math.exp(-(t % 1) * 2)
    return v
  })
}
function saveWav(path, left, right) {
  const wav = Buffer.alloc(44 + left.length * 8)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(3, 20)
  wav.writeUInt16LE(2, 22)
  wav.writeUInt32LE(RATE, 24)
  wav.writeUInt32LE(RATE * 8, 28)
  wav.writeUInt16LE(8, 32)
  wav.writeUInt16LE(32, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(left.length * 8, 40)
  for (let i = 0; i < left.length; i++) {
    wav.writeFloatLE(left[i], 44 + 8 * i)
    wav.writeFloatLE(right[i], 48 + 8 * i)
  }
  writeFileSync(path, wav)
}
/** Reads a 24-bit stereo file. */
function readWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  if (view.getUint16(34, true) !== 24 || view.getUint16(22, true) !== 2) throw new Error('Expected a 24-bit stereo file.')
  const frames = (bytes.length - 44) / 6
  const sample = (at) => ((view.getInt8(at + 2) << 16) | view.getUint16(at, true)) / 0x7fffff
  return [0, 3].map((shift) => Float32Array.from({ length: frames }, (_, i) => sample(44 + 6 * i + shift)))
}
/** How close `found` is to `wanted`, in dB. Higher is better. */
function closeness(wanted, found) {
  let signal = 0
  let error = 0
  wanted.forEach((v, i) => {
    signal += v * v
    error += (v - found[i]) ** 2
  })
  return 10 * Math.log10(signal / error)
}

const server = await preview({ preview: { port: 4188, strictPort: true } })
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--accept-lang=en'] })
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}
try {
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 800 })
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && check(false, `console: ${m.text()}`))
  const outside = []
  page.on('request', (r) => /^(blob|data):/.test(r.url()) || r.url().startsWith('http://localhost:4188/') || outside.push(r.url()))
  const xpath = (name) => `::-p-xpath(//button[normalize-space()=${JSON.stringify(name)}])`
  const click = async (name) => (await page.waitForSelector(xpath(name), { timeout: 10000 })).click()
  const status = () => page.$eval('.work', (el) => el.textContent).catch(() => '')
  const tracks = () => page.$$eval('.track-header .track-name', (all) => all.map((el) => el.textContent))
  const until = (test, timeout = 60000, ...args) => page.waitForFunction(test, { timeout, polling: 50 }, ...args)

  await page.goto('http://localhost:4188/')
  RATE = await page.evaluate(() => new AudioContext().sampleRate)
  const voice = makeVoice()
  const band = makeBand()
  const left = voice.map((v, i) => 0.6 * (v + band[i]))
  const right = voice.map((v, i) => 0.6 * (v + 0.7 * band[i]))
  const path = `${SHOTS}/Duet.wav`
  saveWav(path, left, right)
  await click('New project')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await (await page.waitForSelector('input[type=file][multiple]')).uploadFile(path)
  await until(() => document.querySelectorAll('.track-header').length === 2)
  const selectSong = () => page.click(xpath('Duet')) // Under an empty track for the voice.
  await selectSong()

  await click('Separate voice')
  await until(() => document.querySelector('.work')?.textContent.includes('Separating'))
  await page.screenshot({ path: `${SHOTS}/separation-progress.png` })
  await click('Cancel')
  await until(() => !document.querySelector('.work'))
  await new Promise((r) => setTimeout(r, 1000))
  check((await tracks()).length === 2, 'cancelling leaves the project as it was')

  await click('Separate voice')
  await page.keyboard.press('Space')
  await until(() => document.querySelector('.clock').textContent > '0:01', 10000)
  check((await status()).includes('Cancel'), 'the song plays while it is being separated')
  await page.keyboard.press('Space')
  await until(() => document.querySelectorAll('.track-header').length === 4)
  check((await tracks()).join() === 'Voice,Duet,Duet (voice),Duet (instruments)', `tracks: ${(await tracks()).join(', ')}`)
  await page.screenshot({ path: `${SHOTS}/separation-done.png` })

  await until(() => document.querySelector('.saving').textContent.startsWith('Saved'))
  // The files as they were stored.
  const stored = await page.evaluate(async () => {
    const { name } = (await indexedDB.databases())[0]
    const db = await new Promise((resolve) => { indexedDB.open(name).onsuccess = (e) => resolve(e.target.result) })
    const found = {}
    for (const store of db.objectStoreNames) {
      const all = await new Promise((resolve) => { db.transaction(store).objectStore(store).getAll().onsuccess = (e) => resolve(e.target.result) })
      const look = (value) => {
        if (value instanceof Blob) found[value.size] ??= []
        if (value instanceof Blob) found[value.size].push(value)
        else if (value && typeof value === 'object' && !ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer)) Object.values(value).forEach(look)
      }
      all.forEach(look)
    }
    const blobs = Object.values(found).flat().filter((b) => b.type === 'audio/wav')
    return Promise.all(blobs.map(async (b) => {
      const bytes = new Uint8Array(await b.arrayBuffer())
      let text = ''
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
      return btoa(text)
    }))
  })
  const parts = stored.map((s) => Buffer.from(s, 'base64')).filter((b) => b.readUInt16LE(34) === 24).map(readWav)
  check(parts.length === 2, `${parts.length} parts are stored`)
  const [sung, played] = closeness(voice, parts[0][0]) > closeness(voice, parts[1][0]) ? parts : [parts[1], parts[0]]
  const rebuilt = left.reduce((worst, v, i) => Math.max(worst, Math.abs(v - sung[0][i] - played[0][i])), 0)
  check(rebuilt < 1e-6, `both parts together are the original, to within ${rebuilt.toExponential(1)}`)
  const mix = closeness(voice.map((v) => 0.6 * v), left)
  const found = closeness(voice.map((v) => 0.6 * v), sung[0])
  check(found > 9, `voice: ${found.toFixed(1)} dB, from ${mix.toFixed(1)} dB in the song`)
  const rest = closeness(band.map((v) => 0.6 * v), played[0])
  check(rest > 18, `instruments: ${rest.toFixed(1)} dB`)

  await page.keyboard.down('Control')
  await page.keyboard.press('z')
  await page.keyboard.up('Control')
  await until(() => document.querySelectorAll('.track-header').length === 2, 5000)
  check(true, 'one undo step')

  await selectSong()
  await page.setOfflineMode(true)
  await page.evaluate(() => [...document.querySelectorAll('.languages button')].find((b) => b.textContent === 'FRA').click())
  await click('Séparer la voix')
  await until(() => document.querySelector('.work')?.textContent.includes('Séparation de la voix'))
  await page.screenshot({ path: `${SHOTS}/separation-french.png` })
  await until(() => document.querySelectorAll('.track-header').length === 4)
  check(true, 'it works again without a network')
  check((await tracks()).slice(2).join() === 'Duet (voix),Duet (instruments)', `in French: ${(await tracks()).slice(2).join(', ')}`)
  check(await page.$$eval('button', (all) => !all.some((b) => b.textContent === 'Séparer la voix')), 'a part cannot be separated again')

  // 16 minutes of silence.
  const long = Buffer.alloc(44 + 16 * 60 * 8000 * 2)
  long.write('RIFF', 0)
  long.writeUInt32LE(long.length - 8, 4)
  long.write('WAVEfmt ', 8)
  for (const [at, v] of [[16, 16], [24, 8000], [28, 16000], [40, long.length - 44]]) long.writeUInt32LE(v, at)
  for (const [at, v] of [[20, 1], [22, 1], [32, 2], [34, 16]]) long.writeUInt16LE(v, at)
  long.write('data', 36)
  writeFileSync(`${SHOTS}/Long.wav`, long)
  await (await page.waitForSelector('input[type=file][multiple]')).uploadFile(`${SHOTS}/Long.wav`)
  await until(() => [...document.querySelectorAll('.track-header .track-name')].some((el) => el.textContent === 'Long'))
  await page.click(xpath('Long'))
  await click('Séparer la voix')
  await until(() => document.querySelector('.toast.shown')?.textContent.startsWith('On peut séparer 15 minutes'), 5000)
  await page.screenshot({ path: `${SHOTS}/separation-long.png` })
  check((await status()) === '' && (await tracks()).length === 5, 'a song that is too long is refused, with a way around')
  check(!outside.length, `nothing leaves the site ${outside.join()}`)
} catch (e) {
  check(false, e.message.split('\n')[0])
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
