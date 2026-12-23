// The home page, in a real Chrome: first visit, day and night, the wave, and coming back to a project.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`.
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withMusicFolder } from './music-folder.mjs'

const server = await preview({ preview: { port: 4192, strictPort: true } })
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}

try {
  const page = await browser.newPage()
  await withMusicFolder(page)
  await page.setViewport({ width: 1280, height: 800 })
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && check(false, `console error: ${m.text()}`))
  const button = (name) => page.waitForSelector(`::-p-xpath(//button[normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}])`)
  const click = async (name) => (await button(name)).click()
  const background = () => page.$eval('body', (b) => getComputedStyle(b).backgroundColor)
  const picture = () => page.$eval('.scene img', (i) => +getComputedStyle(i).opacity)
  const settle = () => new Promise((r) => setTimeout(r, 400))

  await page.goto('http://localhost:4192/')
  await button('New project')
  await settle()
  check((await background()) === 'rgb(255, 255, 255)' && (await page.$('.hero h1')) !== null, 'a first visit gets a white page and a presentation')
  check((await picture()) === 0, 'the wave comes first')
  await page.evaluate(() => scrollTo(0, innerHeight * 1.1))
  await settle()
  check((await picture()) === 1, 'scrolling turns it into the studio')
  await page.evaluate(() => scrollTo(0, 0))
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
  check((await background()) === 'rgb(255, 255, 255)', 'the page stays white on a dark computer')
  await click('Display: Day')
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }])
  check((await background()) === 'rgb(0, 0, 0)', 'night mode is one click away')
  await click('Display: Night')
  const day = await background()
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
  await settle()
  check(day === 'rgb(255, 255, 255)' && (await background()) === 'rgb(0, 0, 0)', 'the third mode follows the computer')
  await page.reload()
  // Closing the window of the browser without choosing a folder.
  await button('New project')
  await page.evaluate(() => {
    window.pick = window.showDirectoryPicker
    window.showDirectoryPicker = () => Promise.reject(new DOMException('', 'AbortError'))
  })
  await click('New project')
  await page.waitForFunction(() => document.querySelector('.home .note').textContent.includes('Choose a folder to carry on'))
  check((await page.$('.studio')) === null, 'no project starts without a folder')
  await page.evaluate(() => { window.showDirectoryPicker = window.pick })
  await click('New project')
  await page.waitForSelector('.project-name')
  check((await page.$eval('html', (h) => h.dataset.screen)) === 'studio', 'a project opens in the studio')
  check((await page.$eval('html', (h) => h.dataset.theme)) === 'dark', 'the studio keeps the same mode')
  await page.$eval('.project-name', (i) => i.select())
  await page.keyboard.type('First song')
  await page.keyboard.press('Enter')
  await settle()
  await click('Projects')
  await page.waitForSelector('.project')
  check((await page.$eval('.project b', (b) => b.textContent)) === 'First song' && (await page.$('.hero')) === null, 'coming back shows the projects first')
  check((await background()) === 'rgb(0, 0, 0)', 'the home page remembers the night')
  check((await page.$eval('.home .note', (n) => n.textContent)).includes('Saved in “My music”'), 'the home page says where the music is')
  await click('Delete First song')
  await click('Keep')
  check((await page.$$('.project')).length === 1, 'deleting asks first')

  const calm = await browser.newPage()
  await calm.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await calm.goto('http://localhost:4192/')
  await calm.waitForSelector('.scene img')
  check((await calm.$eval('.scene img', (i) => +getComputedStyle(i).opacity)) === 1, 'without motion, the picture is simply there')
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
