// Imports a sung melody, turns it into notes, and checks what the instrument plays.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`. No sound card needed.
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withMusicFolder } from './music-folder.mjs'

const PORT = 4190
const server = await preview({ preview: { port: PORT, strictPort: true } })
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
})
const shots = process.env.SHOTS
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}
let page
try {
  page = await browser.newPage()
  await withMusicFolder(page)
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 })
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  const find = (name) => page.waitForSelector(`::-p-xpath(//button[normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}])`)
  const click = async (name) => (await find(name)).click()
  const rows = (n) => page.waitForFunction((n) => document.querySelectorAll('.row').length === n, { timeout: 30000 }, n)
  const notes = () => page.$$eval('.note', (all) => all.map((n) => n.getAttribute('aria-label')))
  const beats = async () => (await notes()).map((n) => Number(n.split('beat ')[1]) - 1)
  const select = async (name) => (await page.waitForSelector(`::-p-xpath(//*[contains(@class,"row")]//*[normalize-space()=${JSON.stringify(name)}])`)).click()
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` })

  /** Imports a WAV file that sings `[pitch, start, length]` notes, or that hisses. */
  const sing = (name, melody) => page.evaluate((name, melody) => {
    const SR = 44100
    const out = new Int16Array(7 * SR)
    if (!melody) out.forEach((_, i) => { out[i] = (Math.random() - 0.5) * 8000 })
    for (const [pitch, start, length] of melody ?? []) {
      let phase = 0
      for (let i = 0; i < length * SR; i++) {
        const t = i / SR
        phase += (2 * Math.PI * 440 * 2 ** ((pitch - 69 - Math.exp(-t / 0.04) + 0.3 * Math.min(1, t / 0.4) * Math.sin(35 * t)) / 12)) / SR
        const level = Math.min(1, t / 0.03, (length - t) / 0.05)
        for (let h = 1; h < 12; h++) out[Math.round(start * SR) + i] += (6000 * level * Math.sin(h * phase + h * h)) / h
      }
    }
    const header = new Uint8Array(44)
    const view = new DataView(header.buffer)
    header.set(new TextEncoder().encode('RIFF'), 0)
    header.set(new TextEncoder().encode('WAVEfmt '), 8)
    header.set(new TextEncoder().encode('data'), 36)
    for (const [at, value] of [[4, 36 + out.byteLength], [16, 16], [24, SR], [28, SR * 2], [40, out.byteLength]]) view.setUint32(at, value, true)
    for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) view.setUint16(at, value, true)
    const list = new DataTransfer()
    list.items.add(new File([header, out], `${name}.wav`, { type: 'audio/wav' }))
    const input = document.querySelector('input[type=file][multiple]')
    input.files = list.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, name, melody)

  await page.goto(`http://localhost:${PORT}/`)
  await click('New project')
  await page.waitForSelector('.empty')
  await sing('Humming', [[60, 0.52, 0.5], [64, 1.03, 0.45], [67, 1.49, 0.5], [67, 2.02, 0.9], [65, 5, 1]])
  await rows(2) // The file, and the voice track that comes with a first song.
  await select('Humming')
  await page.click('.voice-tools button:last-child')
  await find('Turn into notes')
  await shot('melody-button')
  await click('Turn into notes')
  await rows(3)
  await page.waitForSelector('.note')
  const names = (await notes()).map((n) => n.split(',')[0]).join(' ')
  check(names === 'C4 E4 G4 G4 F4', `the notes are written: ${names}`)
  const heard = await beats()
  const sung = [1.04, 2.06, 2.98, 4.04, 10]
  check(heard.every((b, i) => Math.abs(b - sung[i]) < 0.1), `with the timing of the voice: beats ${heard.join(', ')}`)
  await shot('melody-notes')

  await click('Snap to grid')
  await page.waitForFunction(() => [...document.querySelectorAll('.note')].every((n) => Number.isInteger(4 * Number(n.getAttribute('aria-label').split('beat ')[1]))))
  const snapped = (await beats()).join()
  check(snapped === '1,2,3,4,10', `then snap to the grid: beats ${snapped}`)
  await click('Undo')
  await click('Undo')
  await rows(2)
  check(true, 'one undo step for each')

  // Backing voices need nothing first, and sing other notes of the same key at the same time.
  await select('Humming')
  if (!(await page.$('.harmonies'))) await click('Tune')
  await click('High')
  await page.waitForFunction(() => /^Humming high is ready/.test(document.querySelector('.toast.shown')?.textContent), { timeout: 30000 })
  await rows(3)
  check((await page.$$('.harmonies [aria-pressed=true]')).length === 1, 'one click adds a backing voice, and its button shows it')
  await shot('backing-voice')
  await select('Humming high')
  await click('Turn into notes')
  await rows(4)
  await page.waitForSelector('.note')
  const high = (await notes()).map((n) => n.split(',')[0]).join(' ')
  check(/^E4 G4 (B4 B4|A♯4 A♯4|B♭4 B♭4|A#4 A#4) A4$/.test(high), `it sings two notes of the scale higher: ${high}`)
  await click('Undo')
  await rows(3)
  await select('Humming')
  await click('Tune')
  await click('High')
  await rows(2)
  check((await page.$$('.harmonies [aria-pressed=true]')).length === 0, 'a second click takes it away')

  // With pitch correction, and only what is after a cut in the silence.
  await select('Humming')
  if (!(await page.$('.note-writer'))) await click('Tune')
  await (await page.waitForSelector('.tune-dial [role=slider]')).focus()
  await page.keyboard.press('ArrowUp')
  const clip = await page.$eval('.clip', (c) => { const r = c.getBoundingClientRect(); return { x: r.left, width: r.width } })
  const ruler = await page.$eval('.ruler', (r) => { const b = r.getBoundingClientRect(); return b.top + b.height / 2 })
  await page.mouse.click(clip.x + (clip.width * 4) / 7, ruler)
  await page.keyboard.press('t')
  await page.waitForFunction(() => document.querySelectorAll('.clip').length === 2)
  await (await page.$$('.clip'))[1].click()
  await click('Turn into notes')
  await rows(3)
  await page.waitForSelector('.note')
  const last = await notes()
  // The note is on beat 10 of the song, in a part that starts on beat 8.
  check(last.length === 1 && last[0].startsWith('F4') && Math.abs((await beats())[0] - 2) < 0.1, `a selected clip gives only its notes: ${last.join('; ')}`)
  await click('Undo')
  await rows(2)

  await sing('Rain', null)
  await rows(3)
  await select('Rain')
  if (!(await page.$('.note-writer'))) await click('Tune')
  await click('Turn into notes')
  await page.waitForFunction(() => document.body.textContent.includes('No melody found'), { timeout: 30000 })
  check((await page.$$('.row')).length === 3, 'a noise gives an explanation, and no track')
} catch (e) {
  check(false, e.message)
  if (page && shots) await page.screenshot({ path: `${shots}/melody-failed.png` })
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
