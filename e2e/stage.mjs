// Moves tracks around the stage like a person would, with ten tracks starting at the same spot.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`. No sound card needed.
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withMusicFolder } from './music-folder.mjs'

const server = await preview({ preview: { port: 4186, strictPort: true } })
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}
try {
  const page = await browser.newPage()
  await withMusicFolder(page)
  await page.setViewport({ width: 1280, height: 860 })
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  const click = async (name) => (await page.waitForSelector(`::-p-xpath(//button[normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}])`)).click()
  await page.goto('http://localhost:4186/')
  await click('New project')
  for (let i = 0; i < 10; i++) {
    await page.waitForSelector('.actions')
    await page.keyboard.down('Control')
    await page.keyboard.press('k')
    await page.keyboard.up('Control')
    await page.waitForSelector('dialog .search')
    await page.keyboard.type('Add a voice track')
    await page.keyboard.press('Enter')
    await page.waitForFunction((n) => document.querySelectorAll('.row').length === n, {}, i + 1)
  }
  await click('Stage')
  await page.waitForFunction(() => document.querySelectorAll('.musician').length === 10)
  const places = () => page.$$eval('.musician', (all) => all.map((m) => {
    const b = m.getBoundingClientRect()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, title: m.title }
  }))
  const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 300)))) // Text and layout settle.
  const start = await places()
  check(start.every((a, i) => start.slice(i + 1).every((b) => far(a, b) > 86)), 'ten tracks at the same spot are all visible')
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/stage-ten.png` })

  await page.mouse.click(start[4].x + 10, start[4].y + 10)
  const clicked = await places()
  const shift = Math.max(...clicked.map((p, i) => far(p, start[i])))
  check(shift < 0.5 && clicked.every((p, i) => p.title === start[i].title), `a click changes nothing (${shift.toFixed(1)} px)`)

  let worst = 0
  let others = 0
  for (const index of [4, 7, 0]) {
    const before = await places()
    const grab = { x: before[index].x + 12, y: before[index].y - 9 }
    await page.mouse.move(grab.x, grab.y)
    await page.mouse.down()
    for (let step = 1; step <= 12; step++) {
      const to = { x: grab.x + step * (index === 7 ? 18 : -21), y: grab.y - step * 9 }
      await page.mouse.move(to.x, to.y)
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      const now = await places()
      worst = Math.max(worst, Math.hypot(now[index].x + 12 - to.x, now[index].y - 9 - to.y))
      now.forEach((p, i) => i !== index && (others = Math.max(others, far(p, before[i]))))
    }
    const held = await places()
    await page.mouse.up()
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    check(far((await places())[index], held[index]) < 0.5, 'the circle stays where it is dropped')
  }
  check(worst < 7, `the circle stays under the pointer (${worst.toFixed(1)} px at most)`)
  check(others < 0.5, 'the other circles do not move')
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/stage-moved.png` })

  // Dropped exactly on another one: both must stay visible.
  const now = await places()
  await page.mouse.move(now[4].x, now[4].y)
  await page.mouse.down()
  await page.mouse.move(now[2].x + 40, now[2].y + 5, { steps: 5 })
  await page.mouse.move(now[2].x + 2, now[2].y + 1, { steps: 5 })
  await page.mouse.up()
  await new Promise((r) => setTimeout(r, 100))
  const dropped = await places()
  check(far(dropped[4], dropped[2]) > 86 && far(dropped[2], now[2]) < 0.5, 'a circle dropped on another one steps aside')
} catch (e) {
  check(false, e.message.split('\n')[0])
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
