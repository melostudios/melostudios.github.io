// Nothing on the home page may sit on top of anything else, and the wave must land on the picture of the
// studio: with and without projects, with and without a folder, in both languages, on screens of many sizes.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`.
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withMusicFolder, withoutDelayWindow } from './music-folder.mjs'

const server = await preview({ preview: { port: 4207, strictPort: true } })
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
const SIZES = [[320, 568], [390, 844], [600, 960], [768, 600], [960, 640], [1024, 768], [1280, 720], [1440, 900], [1920, 1080]]
let failed = false

/** Runs in the page: the names of the texts and buttons that share some room, and what is wider than the screen. */
function clashes() {
  const all = [...document.querySelectorAll('.home :is(h1, h2, p, a, button, b, .brand, .cover, .shot)')]
    .filter((el) => !el.closest('.scene') && el.checkVisibility() && el.getClientRects().length)
  const name = (el) => `"${(el.textContent || el.getAttribute('alt') || el.className.baseVal || el.className).trim().slice(0, 30)}"`
  const found = []
  if (document.documentElement.scrollWidth > innerWidth) found.push('the page is wider than the screen')
  const boxes = all.map((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect()
    return { el, left, right, top, bottom }
  })
  boxes.forEach((a, i) => {
    for (const b of boxes.slice(i + 1)) {
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) found.push(`${name(a.el)} and ${name(b.el)}`)
    }
  })
  return found
}

/**
 * Runs in the page. Scrolls to the moment when every bar has arrived and is about to fade, and returns
 * the share of what the wave draws that lies on the same color in the picture.
 */
async function landing() {
  const scene = document.querySelector('.scene')
  const image = scene.querySelector('img')
  const canvas = scene.querySelector('canvas')
  await image.decode()
  scrollTo(0, 0)
  const start = scene.getBoundingClientRect().top
  const from = Math.min(start, innerHeight / 2)
  scrollTo(0, start - from + 0.93 * (from + 0.45 * innerHeight))
  for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r))
  const pinned = Math.abs(scene.firstElementChild.getBoundingClientRect().top) < 1
  const shown = +getComputedStyle(image).opacity
  const { width, height } = canvas
  const ratio = width / canvas.clientWidth
  const picture = new OffscreenCanvas(width, height).getContext('2d')
  picture.drawImage(image, image.offsetLeft * ratio, image.offsetTop * ratio, image.offsetWidth * ratio, image.offsetHeight * ratio)
  const wave = canvas.getContext('2d').getImageData(0, 0, width, height).data
  const under = picture.getImageData(0, 0, width, height).data
  let drawn = 0
  let same = 0
  for (let i = 0; i < wave.length; i += 4) {
    if (wave[i + 3] < 150) continue
    drawn++
    if (Math.abs(wave[i] - under[i]) + Math.abs(wave[i + 1] - under[i + 1]) + Math.abs(wave[i + 2] - under[i + 2]) < 120) same++
  }
  scrollTo(0, 0)
  return { pinned, shown, drawn, share: same / drawn }
}

async function look(page, situation) {
  for (const language of ['en', 'fr']) {
    if ((await page.$eval('html', (h) => h.lang)) !== language) {
      await page.click('.home-bar .language')
      await page.waitForFunction((l) => document.documentElement.lang === l, {}, language)
    }
    for (const [width, height] of SIZES) {
      await page.setViewport({ width, height })
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      const found = await page.evaluate(clashes)
      if (found.length) {
        failed = true
        console.log(`FAIL ${situation}, ${language}, ${width} x ${height}: ${found.join('; ')}`)
      }
      const { pinned, shown, drawn, share } = await page.evaluate(landing)
      if (process.env.VERBOSE) console.log(situation, language, width, height, pinned, shown, drawn, share.toFixed(2))
      if (!pinned || shown < 1 || !drawn || share < 0.6) {
        failed = true
        console.log(`FAIL ${situation}, ${language}, ${width} x ${height}: the wave misses the picture (${Math.round(share * 100)} % on it, picture at ${shown}, ${pinned ? '' : 'not '}pinned)`)
      }
    }
  }
  console.log(`${failed ? 'FAIL' : 'OK  '} ${situation}: nothing overlaps, and the wave lands on the studio`)
}

async function create(page, name) {
  await page.click('.home-actions .button:not(.continue)')
  await page.waitForSelector('.project-name')
  await page.$eval('.project-name', (i) => i.select())
  await page.keyboard.type(name)
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => /^(Saved|Sauvegardé|Enregistré)/.test(document.querySelector('.saving').textContent))
  await page.click('.home-button')
  await page.waitForSelector('.project')
}

try {
  for (const folder of [true, false]) {
    const context = await browser.createBrowserContext()
    const page = await context.newPage()
    await withoutDelayWindow(page)
    if (folder) await withMusicFolder(page)
    else await page.evaluateOnNewDocument(() => { delete window.showDirectoryPicker })
    await page.setViewport({ width: 1280, height: 800 })
    await page.goto('http://localhost:4207/')
    await page.waitForSelector('.home-actions')
    await look(page, folder ? 'a first visit' : 'a first visit, in a browser without folders')
    await page.setViewport({ width: 1280, height: 800 })
    await create(page, 'A song with quite a long name, as they often are')
    for (const name of folder ? ['Two', 'Three', 'Four', 'Five'] : []) await create(page, name)
    await look(page, folder ? 'five projects in a folder' : 'one project in the browser')
    if (!folder) {
      // The same project, seen by a browser that can open folders.
      const other = await context.newPage()
      await withMusicFolder(other)
      await other.goto('http://localhost:4207/')
      await other.waitForSelector('.project')
      await look(other, 'one project still in the browser, before choosing a folder')
      await context.close()
      continue
    }
    while (await page.$('.project')) {
      const count = (await page.$$('.project')).length
      await page.click('.delete')
      await (await page.waitForSelector('.danger')).click()
      await page.waitForFunction((n) => !document.querySelector('.danger') && document.querySelectorAll('.project:not(:disabled)').length !== n, {}, count + 1)
      await page.waitForFunction(() => !document.querySelector('.home-actions .button:disabled'))
    }
    await look(page, 'a folder without projects')
    await context.close()
  }
} catch (e) {
  failed = true
  console.log(`FAIL ${e.message}`)
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
