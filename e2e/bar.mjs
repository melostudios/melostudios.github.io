// The bar under the tracks, in a real Chrome, on the screens of a phone, a tablet and a computer, in
// both languages: nothing may overlap, spill out of its button or leave the window.
// Requires: Chrome (CHROME_PATH) and a prior `npm run build`. SHOTS=folder keeps pictures.
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withMusicFolder } from './music-folder.mjs'

const PORT = 4197
const SIZES = [
  [375, 667, true], [390, 844, true], [430, 932, true], [667, 375, true], [844, 390, true], [912, 370, true],
  [744, 1133, true], [820, 1180, true], [1180, 820, true], [1024, 700, false], [1280, 800, false], [1920, 1080, false],
]
const server = await preview({ preview: { port: PORT, strictPort: true } })
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'],
})
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}

/** Runs in the page: what collides, spills or cannot be reached. */
function problems() {
  const found = []
  const name = (e) => e.textContent.trim() || e.getAttribute('aria-label') || e.className
  /** The part of an element that is really on screen: what scrolls out of sight collides with nothing. */
  const seen = (e) => {
    let { left, right, top, bottom } = e.getBoundingClientRect()
    for (let box = e.parentElement; box; box = box.parentElement) {
      if (getComputedStyle(box).overflowX === 'visible' || box.matches(':popover-open')) continue
      const r = box.getBoundingClientRect()
      left = Math.max(left, r.left)
      right = Math.min(right, r.right)
      top = Math.max(top, r.top)
      bottom = Math.min(bottom, r.bottom)
    }
    return { left, right, top, bottom }
  }
  const menu = document.querySelector('.more-menu:popover-open')
  const controls = [...document.querySelectorAll(menu ? '.more-menu button' : '.top-bar button, .top-bar input, .transport button, #channel button')]
    .filter((e) => e.checkVisibility({ visibilityProperty: true }) && (menu || !e.closest('.more-menu, .panels, .menu-panel, [popover]')))
  for (const [i, a] of controls.entries()) {
    const r = seen(a)
    // The area around “Beta” that takes the finger is larger than its word, on purpose.
    if (a.scrollWidth > a.clientWidth + 1 && !a.matches('input, .beta')) found.push(`“${name(a)}” spills out of its button`)
    for (const b of controls.slice(i + 1)) {
      if (a.contains(b) || b.contains(a)) continue
      const s = seen(b)
      if (Math.min(r.right, s.right) - Math.max(r.left, s.left) > 1 && Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top) > 1) {
        found.push(`“${name(a)}” overlaps “${name(b)}”`)
      }
    }
  }
  const box = (selector) => document.querySelector(selector).getBoundingClientRect()
  for (const selector of menu ? ['.more-menu'] : ['.top-bar', '.transport', '#channel', '#channel .more', '#channel .adjust, #channel .voice-tools']) {
    const r = box(selector)
    if (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) found.push(`${selector} leaves the window`)
  }
  // The actions scroll on one line: they never stack.
  if (!menu && box('#channel .channel-row').height > (innerWidth <= 620 ? 110 : 62)) found.push('the bar is too tall')
  if (!menu && box('.transport').bottom > box('#channel').top + 1) found.push('the transport covers the bar')
  return found
}

/** Runs in the page: brings in ten seconds of a sound, as the artist would with a file. */
function bringSong() {
  const rate = 8000
  const samples = Int16Array.from({ length: 10 * rate }, (_, i) => 8000 * Math.sin((i * 2 * Math.PI * 220) / rate))
  const header = new DataView(new ArrayBuffer(44))
  const text = (at, letters) => [...letters].forEach((c, i) => header.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF'); header.setUint32(4, 36 + samples.byteLength, true); text(8, 'WAVEfmt ')
  header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, 1, true); header.setUint32(24, rate, true)
  header.setUint32(28, rate * 2, true); header.setUint16(32, 2, true); header.setUint16(34, 16, true); text(36, 'data'); header.setUint32(40, samples.byteLength, true)
  const list = new DataTransfer()
  list.items.add(new File([header.buffer, samples], 'A song with a rather long title.wav'))
  const input = document.querySelector('input[type=file][multiple]')
  input.files = list.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

try {
  const page = await browser.newPage()
  await withMusicFolder(page)
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  page.on('dialog', (d) => d.accept())
  await page.setViewport({ width: 1280, height: 800 })
  await page.goto(`http://localhost:${PORT}/`)
  await page.waitForSelector('.home .language')
  await page.evaluate(() => [...document.querySelectorAll('.home button')].find((b) => /New project|Nouveau projet/.test(b.textContent)).click())
  await page.waitForSelector('input[type=file][multiple]')
  await page.evaluate(bringSong)
  await page.waitForSelector('.row .clip')

  const cdp = await page.createCDPSession()
  const settle = () => page.evaluate(() => new Promise((done) => setTimeout(done, 150)))
  /** The song is the second row, under an empty track for the voice. */
  const choose = async (clip) => {
    // A press on the lane chooses the track, a press on the clip chooses the clip.
    await page.$$eval('.row .lane', (all) => all.at(-1).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })))
    await settle()
    if (clip) await page.$eval('.row .clip', (e) => {
      for (const type of ['pointerdown', 'pointerup']) e.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: 'mouse' }))
    })
    await settle()
  }
  for (const language of ['en', 'fr']) {
    await page.setViewport({ width: 1280, height: 800 })
    if ((await page.$eval('html', (n) => n.lang)) !== language) await page.$$eval('.language', (all) => all.find((b) => b.offsetWidth).click())
    for (const [width, height, touch] of SIZES) {
      await page.setViewport({ width, height })
      // Not through setViewport, which reloads the page: fingers make the buttons larger.
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: touch })
      for (const clip of [true, false]) {
        const where = `${language}, ${width}×${height}, ${clip ? 'a clip chosen' : 'a track chosen'}`
        await choose(clip)
        const shown = await page.$$eval('#channel .scroller .buttons:not(.voice-tools)', (all) => all.length)
        check(shown === (clip ? 1 : 0), `${where}: the right actions are shown`)
        const bar = await page.evaluate(problems)
        check(!bar.length, `${where}: ${bar.join(', ') || 'nothing overlaps'}`)
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/bar-${language}-${width}x${height}-${clip ? 'clip' : 'track'}.png` })
        await page.click('#channel .more')
        await settle()
        const menu = await page.evaluate(problems)
        check(!menu.length, `${where}, More: ${menu.join(', ') || 'nothing overlaps'}`)
        if (process.env.SHOTS && clip) await page.screenshot({ path: `${process.env.SHOTS}/bar-${language}-${width}x${height}-more.png` })
        await page.keyboard.press('Escape')
      }
    }
  }
} finally {
  await browser.close()
  server.httpServer.close()
}
process.exit(failed ? 1 : 0)
