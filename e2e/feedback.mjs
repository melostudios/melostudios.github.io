// "Report a problem", in a real Chrome. The answers of the form are played by this test: nothing is ever sent.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`.
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withMusicFolder, withoutDelayWindow } from './music-folder.mjs'

const server = await preview({ preview: { port: 4193, strictPort: true } })
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}

try {
  const page = await browser.newPage()
  await withoutDelayWindow(page)
  await withMusicFolder(page)
  await page.setViewport({ width: 1280, height: 800 })
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  const sent = []
  let answer = 429
  await page.setRequestInterception(true)
  page.on('request', async (request) => {
    const { hostname } = new URL(request.url())
    if (hostname === 'localhost' || !hostname) return request.continue()
    if (request.method() === 'POST') sent.push({ url: request.url(), body: (await request.fetchPostData()) ?? '' })
    request.respond({ status: answer, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"ok":true}' })
  })
  const button = (name, inside = '') => page.waitForSelector(`::-p-xpath(${inside}//button[normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}])`)
  const click = async (name, inside) => (await button(name, inside)).click()
  const text = () => page.$eval('dialog', (d) => d.textContent)

  await page.goto('http://localhost:4193/')
  await click('Beta')
  await page.waitForSelector('.beta-panel:popover-open')
  await click('Report a problem', '//*[@id="beta"]')
  await page.waitForSelector('dialog[open] textarea')
  check((await text()).includes(await page.evaluate(() => navigator.userAgent)) && (await text()).includes('Formspree'), 'the window shows what goes with the message, and through whom')
  check((await page.$('.beta-panel:popover-open')) === null && (await page.$eval('dialog h2', (h) => h.getBoundingClientRect().height)) < 40, 'alone, with a title of its own size')
  await click('Send')
  check(sent.length === 0, 'an empty message is not sent')
  await page.type('dialog textarea', 'The loop does not start.')
  await click('Send')
  await page.waitForSelector('dialog [role=alert]')
  check((await page.$eval('dialog textarea', (a) => a.value)) === 'The loop does not start.', 'a refusal keeps the text')
  check((await button('Try again')) !== null && (await button('Copy')) !== null && (await page.$('dialog a')) === null, 'and offers to try again or to copy it')
  await click('Close')
  await page.waitForFunction(() => !document.querySelector('dialog'))

  await click('Beta')
  await click('Report a problem', '//*[@id="beta"]')
  check((await page.$$eval('button', (all) => all.filter((b) => b.textContent === 'Report a problem').length)) === 1, 'there is one way to report a problem')
  await page.waitForSelector('dialog[open] textarea')
  check((await page.$eval('dialog textarea', (a) => a.value)) === 'The loop does not start.', 'the text is still there after closing the window')
  await page.type('dialog input[type=email]', 'somebody@example.com')
  answer = 200
  await click('Send')
  await page.waitForSelector('dialog [role=status]')
  const { url, body } = sent.at(-1)
  const names = [...body.matchAll(/name="([^"]+)"/g)].map(([, name]) => name)
  check(sent.length === 2 && url.startsWith('https://formspree.io/f/'), 'the message goes to the form')
  check(names.join() === '_subject,message,email,version,browser,language', `with nothing else than what was shown (${names.join(', ')})`)
  await click('Close')

  await click('New project')
  await page.waitForSelector('.project-name')
  await click('Beta')
  await click('Report a problem', '//*[contains(@class,"beta-panel")]')
  await page.waitForSelector('dialog[open] textarea')
  check((await page.$eval('dialog textarea', (a) => a.value)) === '', 'the studio opens it too, empty once sent')
  await page.keyboard.type('Rock and L')
  check((await page.$eval('dialog textarea', (a) => a.value)) === 'Rock and L' && (await page.$('.recording')) === null, 'typing does not play or record')
} catch (e) {
  check(false, e.message)
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
