// Switches the interface between English and French, in a real Chrome.
// Requires: Chrome (CHROME_PATH) and a prior `npm run build`.
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withMusicFolder } from './music-folder.mjs'

const server = await preview({ preview: { port: 4188, strictPort: true } })
const open = (language) => puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', `--accept-lang=${language}`],
})
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}
let browser = await open('fr-CH,fr')
try {
  let page = await browser.newPage()
  await withMusicFolder(page)
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  await page.setViewport({ width: 1280, height: 800 })
  const visit = async () => {
    await page.goto('http://localhost:4188/')
    await page.waitForSelector('.home .languages')
  }
  const text = (selector) => page.$eval(selector, (n) => n.innerText)
  const sees = async (words) => (await text('body')).includes(words)
  const shot = async (name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })
  const press = (name) => page.evaluate((label) => [...document.querySelectorAll('.languages button')].find((b) => b.textContent === label && b.offsetWidth).click(), name)

  await visit()
  check(await sees('Nouveau projet'), 'a French browser opens the studio in French')
  check((await page.$eval('html', (n) => n.lang)) === 'fr', 'the page says that it is in French')
  await shot('home-fr')
  await press('ENG')
  check(await sees('New project'), 'ENG changes the first screen at once')
  await visit()
  check(await sees('New project'), 'the choice is kept')

  await page.evaluate(() => [...document.querySelectorAll('.home button')].find((b) => b.textContent === 'New project').click())
  await page.waitForSelector('.top-bar')
  await press('FRA')
  check((await page.$eval('html', (n) => n.lang)) === 'fr', 'the switch is also in the studio')
  await shot('studio-fr')
  await page.setViewport({ width: 390, height: 800 })
  check(await page.$$eval('.top-bar .languages', (all) => all.every((n) => !n.offsetWidth)), 'on a phone, it moves to the menu')
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the studio fits a phone')
  await page.click('.menu .icon-button')
  check(await page.$$eval('.menu-panel .languages button', (all) => all.length === 2 && all.every((n) => n.offsetWidth > 0)), 'and stays easy to find')
  await shot('phone-fr')
  await browser.close()

  browser = await open('de-CH,de')
  page = await browser.newPage()
  await withMusicFolder(page)
  await visit()
  check(await sees('New project'), 'another language opens the studio in English')
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
