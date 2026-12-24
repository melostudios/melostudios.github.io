// Copies, cuts and pastes clips by touch, on a screen the size of an iPad, then with the keyboard.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`. No sound card needed.
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withoutDelayWindow } from './music-folder.mjs'

const PORT = 4189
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
  await page.evaluateOnNewDocument(() => { delete window.showDirectoryPicker })
  await page.setViewport({ width: 834, height: 1194, hasTouch: true, isMobile: true, deviceScaleFactor: shots ? 2 : 1 })
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  const find = (name) => page.waitForSelector(`::-p-xpath(//button[normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}][not(@disabled)])`, { visible: true, timeout: 10000 })
  const tap = async (element) => {
    const box = await element.boundingBox()
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
  }
  const press = async (name) => tap(await find(name))
  const clips = () => page.$$eval('.row .clip', (all) => all.length)
  const selected = () => page.$$eval('.row .clip.selected', (all) => all.length)
  const until = (test, ...args) => page.waitForFunction(test, { timeout: 10000 }, ...args)
  const waitClips = (n) => until((wanted) => document.querySelectorAll('.row .clip').length === wanted, n)
  /** A tap on the empty part of the first track, `x` pixels after its start: moves the playhead there. */
  const tapLane = async (x) => {
    const lane = await (await page.$('.row .lane')).boundingBox()
    await page.touchscreen.tap(lane.x + x, lane.y + lane.height / 2)
  }

  await page.goto(`http://localhost:${PORT}/`)
  await press('New project')
  await press('Make a beat')
  await waitClips(1)
  const only = await page.$('.row .clip')
  const length = (await only.boundingBox()).width
  await tap(only)
  await until(() => document.querySelector('.row .clip.selected'))
  await press('Copy')
  await tapLane(length * 1.5 + 20)
  await press('Paste')
  await waitClips(2)
  check(true, 'a clip is copied and pasted by touch')

  // The playhead is slid with a finger.
  const headAt = async () => (await (await page.$('.playhead')).boundingBox()).x
  const grip = await (await page.$('.grip')).boundingBox()
  const before = await headAt()
  await page.touchscreen.touchStart(grip.x + grip.width / 2, grip.y + grip.height / 2)
  for (let i = 1; i <= 6; i++) await page.touchscreen.touchMove(grip.x + grip.width / 2 - i * 15, grip.y + grip.height / 2)
  await page.touchscreen.touchEnd()
  await until((was) => document.querySelector('.playhead').getBoundingClientRect().x < was - 60, before)
  if (shots) await page.screenshot({ path: `${shots}/playhead-ipad.png` })
  check(true, `the playhead is slid by touch (${Math.round(before)} to ${Math.round(await headAt())})`)
  await tapLane(length * 1.5 + 20)

  // Two clips selected without a Shift key.
  await press('Select more')
  const all = await page.$$('.row .clip')
  let other
  for (const clip of all) if (!(await clip.evaluate((el) => el.classList.contains('selected')))) other = clip
  await tap(other)
  await until(() => document.querySelectorAll('.row .clip.selected').length === 2)
  if (shots) await page.screenshot({ path: `${shots}/clipboard-ipad.png` })
  check(await selected() === 2, 'two clips are selected by touch')
  await press('Cut')
  await waitClips(0)
  await tapLane(20)
  await press('Paste')
  await waitClips(2)
  check(true, 'both are cut and pasted together')

  // The buttons stay within the screen.
  const outside = await page.$$eval('#channel .channel-row button', (buttons) => buttons.filter((b) => b.offsetWidth && b.getBoundingClientRect().right > innerWidth + 1 && !b.closest('.styles')).map((b) => b.textContent))
  check(!outside.length, `every button of the bottom bar is on screen ${outside.join()}`)

  await tap(await page.$('.track-header .track-icon'))
  await press('Duplicate track')
  await until(() => document.querySelectorAll('.track-header').length === 2)
  check(await clips() === 4, 'the track is duplicated with its clips')

  await page.setViewport({ width: 1194, height: 834, hasTouch: true, isMobile: true })
  const key = async (letter) => {
    await page.keyboard.down('Control')
    await page.keyboard.press(letter)
    await page.keyboard.up('Control')
  }
  const box = await (await page.$('.row .clip')).boundingBox()
  await page.mouse.click(box.x + 20, box.y + 30)
  await until(() => document.querySelector('.row .clip.selected'))
  await key('x')
  await waitClips(3)
  await key('v')
  await waitClips(4)
  check(true, 'the usual shortcuts cut and paste')
  await key('z')
  await waitClips(3)
  check(true, 'a paste is one undo step')
} catch (e) {
  check(false, e.message)
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
