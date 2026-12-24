// Picks a site, imports free music with its license, then checks what the export says and contains.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`. No sound card needed.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withMusicFolder, withoutDelayWindow } from './music-folder.mjs'

/** One second of sound that names its author and license, like many downloaded files. */
function makeSong(path) {
  const chunk = (id, data) => {
    const head = Buffer.alloc(8)
    head.write(id, 0)
    head.writeUInt32LE(data.length, 4)
    return Buffer.concat([head, data, Buffer.alloc(data.length % 2)])
  }
  const format = Buffer.alloc(16)
  format.writeUInt16LE(1, 0)
  format.writeUInt16LE(1, 2)
  format.writeUInt32LE(48000, 4)
  format.writeUInt32LE(96000, 8)
  format.writeUInt16LE(2, 12)
  format.writeUInt16LE(16, 14)
  const info = Buffer.concat([
    Buffer.from('INFO'), chunk('INAM', Buffer.from('Slow Rain\0')), chunk('IART', Buffer.from('Ana\0')),
    chunk('ICMT', Buffer.from('http://creativecommons.org/licenses/by-nc/3.0/\0')),
  ])
  const sound = Buffer.from(Int16Array.from({ length: 48000 }, (_, i) => 8000 * Math.sin(i / 20)).buffer)
  writeFileSync(path, chunk('RIFF', Buffer.concat([Buffer.from('WAVE'), chunk('fmt ', format), chunk('LIST', info), chunk('data', sound)])))
}
const song = join(mkdtempSync(join(tmpdir(), 'melo-')), 'download.wav')
makeSong(song)

const PORT = 4197
const server = await preview({ preview: { port: PORT, strictPort: true } })
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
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
  page.on('console', (m) => m.type() === 'error' && check(false, `console error: ${m.text()}`))
  await browser.defaultBrowserContext().overridePermissions(`http://localhost:${PORT}`, ['clipboard-read', 'clipboard-sanitized-write'])
  await page.evaluateOnNewDocument(() => {
    window.saved = []
    const { createObjectURL } = URL
    URL.createObjectURL = (blob) => {
      if (blob instanceof File) window.saved.push(blob)
      return createObjectURL(blob)
    }
  })
  const find = (name) => page.waitForSelector(`::-p-xpath(//button[normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}])`, { timeout: 10000 })
  const click = async (name) => (await find(name)).click()
  const closed = () => page.waitForFunction(() => !document.querySelector('dialog'))
  const names = () => page.$$eval('.sites:not(.music) b', (all) => all.map((b) => b.textContent).join())
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` })

  // As in a browser that cannot open folders: exports are downloaded, where this test can read them.
  await page.evaluateOnNewDocument(() => { delete window.showDirectoryPicker })
  await page.goto(`http://localhost:${PORT}/`)
  await click('New project')
  await click('Find free music')
  await page.waitForSelector('.sites')
  check((await names()) === 'ccMixter,Jamendo,Freesound', 'three sites are offered')
  check(await page.$$eval('.sites a', (all) => all.every((a) => a.target === '_blank' && a.rel.includes('noopener'))), 'sites open in a new tab')
  await shot('library')
  await click('Listen to Friend to Friend')
  await click('Listen to Sunglasses')
  await page.waitForFunction(() => document.querySelector('audio').currentTime > 0.2)
  check(!!(await find('Stop Sunglasses')) && (await page.$$('[aria-label^="Stop "]')).length === 1, 'music can be heard before it is added')
  await click('Stop Sunglasses')
  await find('Listen to Sunglasses')
  await click('Remove Jamendo')
  await click('Add a site')
  await click('+ Openverse')
  await page.type('.site-form input[placeholder]', 'javascript:alert(1)')
  await click('Add this site')
  await page.waitForSelector('dialog .error')
  check((await names()) === 'ccMixter,Freesound,Openverse', 'a dangerous address is refused')
  await page.$eval('.site-form input[placeholder]', (i) => { i.value = '' })
  await page.type('.site-form input[placeholder]', 'example.com/beats')
  await shot('library-add')
  await click('Add this site')
  await click('Close')
  await closed()
  await page.reload()
  await click('New project')
  await click('Find free music')
  await page.waitForSelector('.sites')
  check((await names()) === 'ccMixter,Freesound,Openverse,example.com', 'the list of sites is remembered')

  await (await page.waitForSelector('input[aria-label="Downloaded music"]')).uploadFile(song)
  await page.waitForSelector('.credit-form')
  const read = await page.$eval('.credit-form', (f) => [f.elements.title, f.elements.author, f.querySelector('select'), f.elements.version].map((i) => i.value).join('|'))
  check(read === 'Slow Rain|Ana|by-nc|3.0', `the form is filled from the file (${read})`)
  await page.type('.credit-form [name=url]', 'example.com/slow-rain')
  await shot('library-credit')
  await click('Add to project')
  await page.waitForFunction(() => document.querySelectorAll('.clip').length === 1 && document.querySelectorAll('.row').length === 2)
  check(true, 'the music is ready to sing over')

  await click('Export')
  await page.waitForSelector('.conditions')
  const told = await page.$eval('.conditions', (n) => n.textContent)
  check(/Do not make money.*Slow Rain.*Credit the authors.*Slow Rain/.test(told), 'the export says how the song may be published')
  await shot('library-export')
  await click('Copy the credits')
  await page.waitForFunction(() => document.querySelector('.toast.shown')?.textContent.includes('Credits copied'))
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  check(copied.startsWith('“Slow Rain” by Ana, CC BY-NC 3.0 (https://creativecommons.org/licenses/by-nc/3.0/), https://example.com/slow-rain'), 'the credits are ready to paste')
  await page.select('dialog select', 'stems')
  await page.click('dialog .dialog-actions .button.main')
  await page.waitForFunction(() => window.saved.length > 0, { timeout: 60000 })
  const zip = unzipSync(Buffer.from(await page.evaluate(async () => {
    const bytes = new Uint8Array(await window.saved[0].arrayBuffer())
    return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))
  }), 'base64'))
  check(Buffer.from(zip['CREDITS.txt'] ?? []).toString().includes('Slow Rain'), 'the separate tracks come with the credits')
  await closed()

  await click('Name, icon and color of Slow Rain')
  await page.waitForSelector('dialog summary')
  await shot('library-track')
  await page.click('dialog summary')
  await click('This is my own music')
  await click('Done')
  await closed()
  await click('Export')
  await page.waitForSelector('dialog select')
  check(!(await page.$('.conditions')), 'the source of a track can be corrected')
  await click('Cancel')
  await closed()

  await page.keyboard.down('Control')
  await page.keyboard.press('k')
  await page.keyboard.up('Control')
  await page.type('.search', 'free music')
  await page.keyboard.press('Enter')
  await click('Add Modular Drums 12')
  await page.waitForFunction(() => document.querySelectorAll('.clip').length === 2)
  await click('Export')
  const drums = await (await page.waitForSelector('.conditions')).evaluate((n) => n.textContent)
  check(/Credit the authors.*Modular Drums 12/.test(drums), 'the music of the studio comes with its credit')
  await page.click('dialog .dialog-actions .button.main')
  await page.waitForFunction(() => window.saved.length > 1, { timeout: 60000 })
  const seconds = await page.evaluate(async () => (await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await window.saved.at(-1).arrayBuffer())).duration)
  check(Math.abs(seconds - 32 * 60 / 127) < 0.01, `the loop lasts 8 bars (${seconds.toFixed(3)} s)`)

  // With a music folder, the list is in its settings file. A browser that kept one hands it over.
  const inFolder = await (await browser.createBrowserContext()).newPage()
  inFolder.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  await inFolder.setViewport({ width: 1280, height: 800 })
  await withMusicFolder(inFolder)
  await inFolder.evaluateOnNewDocument(() => localStorage.setItem('melo:music-sites', JSON.stringify([{ name: 'My loops', url: 'https://example.com/loops' }])))
  const press = async (name) => (await inFolder.waitForSelector(`::-p-xpath(//button[normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}])`, { timeout: 10000 })).click()
  const listed = async () => {
    await inFolder.goto(`http://localhost:${PORT}/`)
    await press('New project')
    await press('Find free music')
    await inFolder.waitForSelector('.sites')
    return inFolder.$$eval('.sites:not(.music) b', (all) => all.map((b) => b.textContent).join())
  }
  const settingsFile = (from, to) => inFolder.evaluate(async (from, to) => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('My music')
    const file = await folder.getFileHandle('Melo Studios.md')
    const text = await (await file.getFile()).text()
    if (from) {
      const writer = await file.createWritable()
      await writer.write(text.replace(from, to))
      await writer.close()
    }
    return text
  }, from, to)
  check((await listed()) === 'My loops' && (await settingsFile()).includes('- Music sites: My loops https://example.com/loops\n'), 'the sites a browser kept move to the settings file')
  await press('Add a site')
  await press('+ Openverse')
  await new Promise((r) => setTimeout(r, 1000)) // Written shortly after.
  check((await settingsFile('Openverse https://openverse.org/', 'Bad javascript:alert(1); By hand https://example.com/hand')).includes('My loops https://example.com/loops; Openverse https://openverse.org/\n'), 'a site added on the screen is written there')
  check((await listed()) === 'My loops,By hand', 'and a list changed by hand is read again, without its dangerous address')
} catch (e) {
  check(false, e.message.split('\n')[0])
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
