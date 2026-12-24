// Writes notes, plays them on a (simulated) MIDI keyboard and imports a MIDI file, then checks what is exported.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`. No sound card needed.
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withoutDelayWindow } from './music-folder.mjs'

const PORT = 4196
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
try {
  const page = await browser.newPage()
  await withoutDelayWindow(page)
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 })
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  // As in a browser that cannot open folders: exports are downloaded, where this test can read them.
  await page.evaluateOnNewDocument(() => {
    delete window.showDirectoryPicker
    window.saved = []
    // A keyboard with one input: the test presses its keys through `window.key`.
    const input = { name: 'Test keyboard', onmidimessage: null }
    window.key = (...data) => input.onmidimessage({ data: new Uint8Array(data) })
    navigator.requestMIDIAccess = async () => ({ inputs: new Map([['1', input]]), onstatechange: null })
    const { createObjectURL } = URL
    URL.createObjectURL = (blob) => {
      if (blob instanceof File) window.saved.push(blob)
      return createObjectURL(blob)
    }
  })
  const find = (name) => page.waitForSelector(`::-p-xpath(//button[normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}][not(@disabled)])`)
  const click = async (name) => (await find(name)).click()
  const count = async (selector) => (await page.$$(selector)).length
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` })

  /** Times, in seconds, where a sound starts in the exported mix. */
  const exported = async () => {
    await click('Export')
    await page.waitForSelector('dialog select')
    await page.select('dialog select', 'wav')
    const before = await page.evaluate(() => window.saved.length)
    await (await page.waitForSelector('dialog .button.main')).click()
    await page.waitForFunction((n) => window.saved.length > n, { timeout: 60000 }, before)
    await page.waitForFunction(() => !document.querySelector('dialog'))
    return page.evaluate(async () => {
      const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await window.saved.at(-1).arrayBuffer())
      const starts = []
      let quiet = 4800
      audio.getChannelData(0).forEach((v, i) => {
        if (Math.abs(v) < 0.003) quiet++
        else {
          if (quiet >= 2400) starts.push(i / 48000)
          quiet = 0
        }
      })
      return starts
    })
  }
  const near = (starts, expected) => starts.length === expected.length && starts.every((t, i) => Math.abs(t - expected[i]) < 0.004)
  const note = (name) => page.waitForSelector(`.note[aria-label^="${name}, "]`, { timeout: 5000 })
  /** The middle of a cell of the sheet. */
  const cell = (pitch, beat) => page.$eval('.sheet', (el, p, b) => {
    const r = el.getBoundingClientRect()
    return { x: r.left + (b / Number(el.style.getPropertyValue('--beats'))) * r.width, y: r.top + (108 - p) * 14 + 7 }
  }, pitch, beat)

  await page.goto(`http://localhost:${PORT}/`)
  await click('New project')
  await click('Play an instrument')
  await page.waitForSelector('.sheet')
  check((await count('.note')) === 0 && (await count('.styles [aria-pressed=true]')) === 1, 'an instrument starts with an empty sheet')

  // Two notes: a click, then a drag that makes a longer one.
  const a = await cell(67, 1.1)
  await page.mouse.click(a.x, a.y)
  await note('G4')
  const b = await cell(64, 4.1)
  const c = await cell(64, 6)
  await page.mouse.move(b.x, b.y)
  await page.mouse.down()
  await page.mouse.move(c.x, c.y, { steps: 6 })
  await page.mouse.up()
  const width = (name) => page.$eval(`.note[aria-label^="${name}, "]`, (n) => parseFloat(n.style.width) / 100 * 16)
  check(Math.abs((await width('E4')) - 2) < 0.01 && Math.abs((await width('G4')) - 1) < 0.01, 'a click writes a note, a drag makes it longer')

  const g = await cell(67, 1.5)
  const target = await cell(69, 2.5)
  await page.mouse.move(g.x, g.y)
  await page.mouse.down()
  await page.mouse.move(target.x, target.y, { steps: 6 })
  await page.mouse.up()
  check(!!(await note('A4, beat 3'.split(', ')[0])) && (await count('.note[aria-label="A4, beat 3"]')) === 1, 'a note moves in time and in pitch')
  check(near(await exported(), [1, 2, 9, 10]), 'the export plays the notes on time, again and again')
  await shot('notes')

  await click('Undo')
  await note('G4')
  await click('Redo')
  const e4 = await cell(64, 4.6)
  await page.mouse.click(e4.x, e4.y)
  await page.waitForFunction(() => document.querySelectorAll('.note').length === 1)
  check(true, 'a click on a note removes it')

  await click('Connect a MIDI keyboard')
  await page.waitForFunction(() => document.querySelector('.notes-settings').textContent.includes('Test keyboard'))
  await page.evaluate(() => { window.key(0x90, 60, 100); window.key(0x80, 60, 0) })
  check((await count('.note')) === 1, 'keys can be tried without writing')
  await click('Write what I play')
  await click('Play')
  await page.waitForFunction(() => { const i = document.querySelector('.note-playhead'); return !i.hidden && parseFloat(i.style.left) > 20 })
  await page.evaluate(() => window.key(0x90, 60, 100))
  await new Promise((r) => setTimeout(r, 480))
  await page.evaluate(() => window.key(0x80, 60, 0))
  await note('C4')
  await click('Pause')
  const played = await page.$eval('.note[aria-label^="C4, "]', (n) => ({ start: parseFloat(n.style.left) / 100 * 16, length: parseFloat(n.style.width) / 100 * 16 }))
  check(played.start >= 3 && played.start <= 4.5 && played.length >= 0.75 && played.length <= 1.5, `what is played is written (beat ${played.start + 1}, ${played.length} long)`)

  // A MIDI file in a new project: 100 BPM, one bass note per beat, and a rim shot.
  await click('Projects')
  await click('New project')
  await page.waitForSelector('.empty')
  const end = [0, 0xff, 0x2f, 0]
  const importMidi = (...tracks) => page.evaluate((events) => {
    const chunk = (kind, bytes) => [...[...kind].map((x) => x.charCodeAt(0)), 0, 0, bytes.length >> 8, bytes.length & 255, ...bytes]
    const file = new File([new Uint8Array([...chunk('MThd', [0, 1, 0, events.length, 0, 96]), ...events.flatMap((t) => chunk('MTrk', t))])], 'song.mid')
    const list = new DataTransfer()
    list.items.add(file)
    const input = document.querySelector('input[type=file][multiple]')
    input.files = list.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, tracks)
  await importMidi(
    [0, 0xff, 0x51, 3, 0x09, 0x27, 0xc0, ...end],
    [0, 0xff, 3, 4, 66, 97, 115, 115, ...[0, 1, 2, 3].flatMap((i) => [i ? 91 : 0, 0x90, 48 + i, 127, 5, 48 + i, 0]), ...end],
    [0, 0x99, 37, 100, 24, 0x89, 37, 0, ...end],
  )
  await page.waitForFunction(() => document.querySelectorAll('.row').length === 2)
  check((await page.$eval('.tempo', (t) => t.textContent)).startsWith('100') && (await page.$$eval('.clip', (all) => all.length)) === 2, 'a MIDI file gives its tracks and its tempo')
  check(near(await exported(), [0, 0.6, 1.2, 1.8]), 'and plays on time')

  await page.waitForFunction(() => document.querySelector('.saving').textContent.startsWith('Saved'))
  await page.reload()
  await (await page.waitForSelector('button.project')).click()
  await page.waitForSelector('.clip canvas')
  check((await count('.problem')) === 0 && near(await exported(), [0, 0.6, 1.2, 1.8]), 'the notes are back after a reload')

  // A song in G major, then a voice: the key is found by listening.
  await click('Projects')
  await click('New project')
  await page.waitForSelector('.empty')
  const chords = [[55, 59, 62], [60, 64, 67], [62, 66, 69], [55, 59, 62], [52, 55, 59], [60, 64, 67], [62, 66, 69], [55, 59, 67]]
  await importMidi([0, 0xff, 3, 4, 75, 101, 121, 115, ...chords.flatMap((c) => [
    ...c.flatMap((p) => [0, 0x90, p, 100]), ...c.flatMap((p, i) => [...(i ? [0] : [0x81, 0x40]), 0x80, p, 0]),
  ]), ...end])
  await page.waitForFunction(() => document.querySelectorAll('.row').length === 1)
  await click('Add track')
  await click('VoiceRecord with your microphone')
  await page.click('.voice-tools button')
  await click('Pitched')
  await click('Hard tuneIn key')
  await page.waitForFunction(() => document.querySelector('.toast.shown')?.textContent.includes('Tuned to G major'), { timeout: 30000 })
  check(await page.$eval('.fx[aria-pressed=true] b', (b) => b.textContent === 'Hard tune'), 'Hard tune finds the key of the song by itself')
  await page.$$eval('#channel .channel-row .segments button', (all) => all.at(-1).click())
  await click('Find the key')
  await page.waitForFunction(() => document.querySelectorAll('.choice').length >= 2, { timeout: 30000 })
  check(await page.$eval('.choice', (b) => b.textContent === 'G major' && b.getAttribute('aria-pressed') === 'true'), 'the key can be found again, with another choice at hand')
  await shot('key')
  await page.$$eval('#channel .channel-row .segments button', (all) => all[0].click())
  await page.$$eval('.effects .segments button', (all) => all[0].click())
  await page.$$eval('.fx', (all) => all.find((b) => b.querySelector('b').textContent === 'Natural').click())
  await page.$$eval('#channel .channel-row .segments button', (all) => all.at(-1).click())
  check(await page.$eval('.tune-dial [role=slider]', (d) => d.getAttribute('aria-valuenow') === '0'), 'leaving Hard tune stops the correction')
  await click('Undo')
  await click('Undo')
  await page.$$eval('#channel .channel-row .segments button', (all) => all[0].click())
  check((await page.$$('.fx[aria-pressed=true]')).length === 0, 'and one undo takes a style away')
} catch (e) {
  check(false, e.message)
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
