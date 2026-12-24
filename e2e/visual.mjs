// Opens every screen day and night, in both languages, on three sizes of screen, and checks what a tired
// eye would miss: text that is cut or hard to read, controls without a name, pages that overflow.
// On the largest one, the rules of WCAG 2.2 A and AA are checked too, with axe.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`. SHOTS=folder also saves pictures.
import { readdir, readFile } from 'node:fs/promises'
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withoutDelayWindow } from './music-folder.mjs'

const PORT = 4191
const server = await preview({ preview: { port: PORT, strictPort: true } })
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
})
const shots = process.env.SHOTS
const SIZES = { desktop: [1440, 900], laptop: [1024, 700], phone: [390, 844] }
const french = {}
for (const file of await readdir('src/i18n/fr')) Object.assign(french, (await import('../src/i18n/fr/' + file)).default)
let language = 'en'
/** The name of a button, as it is shown. The app puts a fixed space before some French signs. */
const shown = (name) => (language === 'fr' && french[name] ? french[name].replace(/ (?=[:;?!»%])/g, '\u00a0') : name)
const axe = await readFile(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8')
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}

/** Runs in the page. Returns what is wrong with what is on screen. */
function inspect() {
  const found = new Set()
  const root = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body
  const say = (el, problem) => found.add(`${problem}: <${el.tagName.toLowerCase()} class="${el.getAttribute('class') ?? ''}"> "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40)}"`)
  const visible = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getClientRects().length > 0

  if (document.documentElement.scrollWidth > innerWidth) found.add(`the page is ${document.documentElement.scrollWidth - innerWidth} px too wide`)

  // Colors come in many notations: let the browser draw them.
  const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
  const known = new Map()
  const rgba = (color) => {
    if (!known.has(color)) {
      pen.clearRect(0, 0, 1, 1)
      pen.fillStyle = color
      pen.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data
      known.set(color, [r, g, b, a / 255])
    }
    return known.get(color)
  }
  const over = ([r, g, b, a], [R, G, B]) => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1]
  /** The color behind an element, or null when a picture or a gradient is in the way. */
  const behind = (el) => {
    const layers = []
    for (let at = el; at; at = at.parentElement) {
      const style = getComputedStyle(at)
      if (style.backgroundImage !== 'none') return null
      const color = rgba(style.backgroundColor)
      layers.push(color)
      if (color[3] > 0.99) return layers.reverse().reduce((below, layer) => over(layer, below))
    }
    return null
  }
  const light = ([r, g, b]) => {
    const [x, y, z] = [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * x + 0.7152 * y + 0.0722 * z
  }

  for (const el of root.querySelectorAll('*')) {
    if (el.closest('svg, canvas, select, .toast') || !visible(el)) continue
    const style = getComputedStyle(el)
    if (el.matches('button, a, input, select, [role=slider]')) {
      const name = el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent.trim() || (el.labels?.length && el.labels[0].textContent.trim())
      if (!name) say(el, 'no name')
    }
    if (style.webkitLineClamp !== 'none') continue // Long names are cut on purpose.
    const speaks = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    if (!speaks) continue
    if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && style.overflowX !== 'visible' && style.textOverflow !== 'ellipsis' && !['auto', 'scroll'].includes(style.overflowX)) say(el, 'cut text')
    const range = document.createRange()
    range.selectNodeContents(el)
    const text = range.getBoundingClientRect()
    if (el.matches('button') && style.overflowX === 'visible' && text.width > el.getBoundingClientRect().width + 1) say(el, 'text wider than its button')
    const button = el.closest('button')
    if (button && text.height > button.getBoundingClientRect().height + 1) say(el, 'text taller than its button')
    if (el.closest(':disabled, [aria-disabled=true]')) continue
    const back = behind(el)
    if (!back) continue
    let opacity = 1
    for (let at = el; at; at = at.parentElement) opacity *= getComputedStyle(at).opacity
    const ink = rgba(style.color)
    const seen = over([ink[0], ink[1], ink[2], ink[3] * opacity], back)
    const [a, b] = [light(seen), light(back)].sort((x, y) => y - x)
    const contrast = (a + 0.05) / (b + 0.05)
    const size = parseFloat(style.fontSize)
    const large = size >= 24 || (size >= 18.6 && Number(style.fontWeight) >= 700)
    if (contrast < (large ? 3 : 4.5) - 0.05) say(el, `contrast ${contrast.toFixed(1)}`)
  }
  return [...found]
}

/** Runs in the page, once axe is there. */
async function inspectAccess() {
  const { violations } = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] })
  return violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`))
}

const context = await browser.createBrowserContext()
const page = await context.newPage()
await withoutDelayWindow(page)
await page.evaluateOnNewDocument(() => { delete window.showDirectoryPicker }) // The settings are then easy to change.
page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
page.on('console', (m) => m.type() === 'error' && check(false, `console error: ${m.text()}`))

const click = async (english) => {
  const name = shown(english)
  const button = await page.waitForSelector(`::-p-xpath(//button[normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}][not(@disabled)])`, { timeout: 8000 })
  await button.evaluate((b) => b.click())
}
const pickTrack = (n) => page.$$eval('[data-track] .track-name, [data-track]', (all, i) => {
  const rows = [...new Set(all.map((x) => x.closest('[data-track]')))]
  rows[i].querySelector('.track-name').click()
}, n)
const close = async () => {
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('dialog[open], .menu-panel'), { timeout: 5000 })
}

/** A song with a recording, a beat, an instrument and lyrics. */
async function compose() {
  await page.goto(`http://localhost:${PORT}/`)
  await click('New project')
  await page.waitForSelector('.empty')
  await click('Make a beat')
  await page.waitForSelector('.beat .step')
  await click('Add track')
  await page.waitForSelector('dialog .choices')
  await page.$$eval('dialog .choices button', (all) => all.find((b) => b.textContent.includes('Instrument')).click())
  await page.waitForSelector('.notes')
  await page.evaluate(() => {
    const rate = 24000
    const seconds = 12
    const view = new DataView(new ArrayBuffer(44 + rate * seconds * 2))
    const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
    text(0, 'RIFF'); view.setUint32(4, 36 + rate * seconds * 2, true); text(8, 'WAVEfmt ')
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true)
    view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, rate * seconds * 2, true)
    for (let i = 0; i < rate * seconds; i++) view.setInt16(44 + 2 * i, 9000 * Math.sin((i * 2 * Math.PI * 220) / rate) * Math.abs(Math.sin(i / rate)), true)
    const list = new DataTransfer()
    list.items.add(new File([view.buffer], 'A voice with quite a long name, sung on a rainy evening.wav'))
    const input = document.querySelector('input[type=file][multiple]')
    input.files = list.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await page.waitForFunction(() => document.querySelectorAll('.clip canvas').length === 3)
  await click('Lyrics')
  await page.type('.lyrics textarea', '바다가 불러요\n같이 걸어요 along a road that is long enough to go to the next line')
  await (await page.waitForSelector('.lyric-editor > .button')).click() // A real click: leaving the text saves it.
  await page.waitForSelector('.lyric small')
  await click('Close the lyrics')
  await page.waitForFunction(() => document.querySelector('.saving').textContent.startsWith('Saved'))
}

const SCREENS = {
  arrange: () => click('Arrange'),
  mix: () => click('Mix'),
  stage: () => click('Stage'),
  automation: async () => { await click('Arrange'); if (!(await page.$('.row.automation'))) { await click('More'); await click('Automation') } },
  export: async () => { await click('Arrange'); await click('Export') },
  audio: async () => {
    if (page.viewport().width < 721) await click('Menu')
    await click('Audio input and output')
  },
  library: async () => {
    await click('Add track')
    await page.waitForSelector('dialog .choices')
    await page.$$eval('dialog .choices button', (all, names) => all.find((b) => names.some((n) => b.textContent.includes(n))).click(), ['Free music', shown('Free music')])
    await page.waitForSelector('dialog .music')
    await click('Add a site')
  },
  tempo: () => page.$eval('.tempo', (b) => b.click()),
  add: () => click('Add track'),
  menu: () => page.viewport().width < 721 && click('Menu'),
}

try {
  await page.setViewport({ width: 1440, height: 900 })
  await compose()
  for (const words of ['en', 'fr']) {
    for (const time of ['Day', 'Night']) {
      language = words
      await page.evaluate((settings, chosen) => {
        localStorage.setItem('melo:settings', JSON.stringify(settings))
        localStorage.setItem('melo:language', chosen)
      }, { 'Day or night': time }, language)
      for (const [size, [width, height]] of Object.entries(SIZES)) {
        const problems = []
        const see = async (name) => {
          await new Promise((r) => setTimeout(r, 260)) // Transitions.
          problems.push(...(await page.evaluate(inspect)).map((p) => `${name}: ${p}`))
          if (size === 'desktop') {
            if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axe)
            problems.push(...(await page.evaluate(inspectAccess)).map((p) => `${name}: ${p}`))
          }
          if (shots) await page.screenshot({ path: `${shots}/${time}-${size}-${language}-${name}.png`.toLowerCase() })
        }
        await page.setViewport({ width, height, deviceScaleFactor: 1, hasTouch: size === 'phone', isMobile: size === 'phone' })
        await page.goto(`http://localhost:${PORT}/`)
        await page.waitForSelector('button.project')
        await see('home')
        await click('Licenses')
        await page.waitForSelector('.licenses summary')
        await see('licenses')
        await page.click('.licenses summary')
        await see('license-text')
        await close()
        await click('Privacy')
        await page.waitForSelector('.licenses summary')
        await see('privacy')
        await page.click('.licenses summary')
        await see('privacy-text')
        await close()
        await page.click('.home .delete')
        await see('delete')
        await click('Keep')
        await page.click('button.project')
        await page.waitForSelector('.clip canvas')
        for (const [name, open] of Object.entries(SCREENS)) {
          await open()
          await see(name)
          if (await page.$('dialog[open], .menu-panel')) await close()
        }
        for (const [name, n] of [['voice', 2], ['notes', 1], ['beat', 0]]) {
          await click('Arrange')
          await pickTrack(n)
          if (await page.$('dialog[open]')) await close()
          if (!(await page.$('#channel.open'))) await page.click(n === 2 ? '.voice-tools button' : '#channel .adjust')
          if (n === 2) {
            // The families of styles, and the sounds the artist keeps.
            await see('voice-styles')
            await click('My styles')
            await see('voice-mine')
            await click('Save this sound')
            await see('voice-mine-saved')
            await page.click('.fx-remove')
            await click('Voice')
          } else await page.$eval('#channel .channel-row .segments button', (b) => b.click())
          await see(name)
          await click('Tone')
          await see(name + '-tone')
          await click('Space')
          await see(name + '-space')
          if (name === 'voice') {
            await click('Tune')
            await see('voice-tune')
          }
          await click('Close')
        }
        await pickTrack(0)
        await page.click('#channel .adjust')
        const trackPage = `[aria-label^=${JSON.stringify(shown('Name, icon and color of {name}').split('{')[0])}]`
        await page.$eval(trackPage, (b) => b.click())
        await see('track')
        const colors = await page.$$eval('.color-row button', (all) => all.length)
        // Every color, on a clip, on the steps of a beat and on what is chosen.
        for (let n = size === 'desktop' && language === 'en' ? 0 : colors - 1; n < colors; n++) {
          await page.$$eval('.color-row button', (all, i) => all[i].click(), n)
          await close()
          await see(`color-${n + 1}`)
          await page.$eval(trackPage, (b) => b.click())
        }
        await page.$eval('.color-row button', (b) => b.click())
        await close()
        await click('Close')
        await click('Lyrics')
        for (const tab of ['Sing', 'Words', 'Sounds', 'Timing']) {
          await click(tab)
          await see(`lyrics-${tab.toLowerCase()}`)
        }
        const unique = [...new Set(problems)]
        check(unique.length === 0, `${time.toLowerCase()}, ${size}, ${language}${unique.map((p) => `\n       ${p}`).join('')}`)
      }
    }
  }
} catch (e) {
  if (shots) await page.screenshot({ path: `${shots}/visual-failed.png` })
  check(false, e.stack)
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
