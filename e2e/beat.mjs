// Makes a beat like a person would, then checks what is heard, saved and exported.
// Requires Chrome (CHROME_PATH) and a prior `npm run build`. No sound card needed.
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withoutDelayWindow } from './music-folder.mjs'

const PORT = 4187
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
  // As in a browser that cannot open folders: exports are downloaded, where this test can read them.
  await page.evaluateOnNewDocument(() => { delete window.showDirectoryPicker })
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 })
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  await page.evaluateOnNewDocument(() => {
    window.saved = []
    const { createObjectURL } = URL
    URL.createObjectURL = (blob) => {
      if (blob instanceof File) window.saved.push(blob)
      return createObjectURL(blob)
    }
  })
  const find = (name) => page.waitForSelector(`::-p-xpath(//button[normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}][not(@disabled)])`)
  const click = async (name) => (await find(name)).click()
  const pressed = async (name) => (await find(name)).evaluate((b) => b.getAttribute('aria-pressed') === 'true')
  const count = async (selector) => (await page.$$(selector)).length
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` })

  /** Times, in seconds, where a sound starts in the exported mix. */
  const exported = async (what = 'mix') => {
    await click('Export')
    await page.waitForSelector('dialog select')
    await page.select('dialog select', what)
    if (what === 'excerpt') {
      await shot('excerpt')
      check(await page.$eval('dialog .segments [aria-pressed=true], dialog .segments [aria-checked=true]', (b) => b.textContent) === '15 s', 'an excerpt lasts 15 seconds unless told otherwise')
      await click('10 s')
    }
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
  const near = (starts, expected) => starts.length === 8 && starts.every((t, i) => Math.abs(t - expected(i)) < 0.002)

  await page.goto(`http://localhost:${PORT}/`)
  await click('New project')
  await click('Make a beat')
  await page.waitForSelector('.beat .step')
  check((await count('.beat .step')) === 8 * 16 && (await pressed('Easy')), 'a beat starts with a groove and its steps')
  await shot('beat')

  await click('Floor')
  check(await pressed('Kick, step 5'), 'another groove fills the steps')
  await click('Undo')
  check(await pressed('Easy'), 'undo brings the first groove back')

  await page.$$eval('.beat .step[aria-pressed=true]', (all) => all.forEach((b) => b.click()))
  check((await count('.beat .step[aria-pressed=true]')) === 0, 'steps can be cleared from the keyboard')
  const from = await (await find('Rim, step 5')).boundingBox()
  const to = await (await find('Rim, step 7')).boundingBox()
  await page.mouse.move(from.x + 5, from.y + 5)
  await page.mouse.down()
  await page.mouse.move(to.x + 5, to.y + 5, { steps: 12 })
  await page.mouse.up()
  check((await pressed('Rim, step 5')) && (await pressed('Rim, step 6')) && (await pressed('Rim, step 7')), 'a drag paints several steps')
  await click('Undo')
  check((await count('.beat .step[aria-pressed=true]')) === 0, 'and undo clears them together')
  await click('Rim, step 5')

  const first = await exported()
  check(near(first, (i) => 2 * i + 0.5), `the export plays the pattern on time (${first.map((t) => t.toFixed(3)).join(' ')})`)

  await page.click('.tempo')
  await page.waitForSelector('dialog input[type=number]')
  await page.$eval('dialog input[type=number]', (i) => i.select())
  await page.keyboard.type('60')
  await click('Done')
  check(near(await exported(), (i) => 4 * i + 1), 'the beat follows the tempo')

  const lane = await (await page.$('.loop-lane')).boundingBox()
  await page.mouse.move(lane.x + 60, lane.y + lane.height / 2)
  await page.mouse.down()
  await page.mouse.move(lane.x + 400, lane.y + lane.height / 2, { steps: 5 })
  await page.mouse.up()
  const excerpt = await exported('excerpt')
  const length = await page.evaluate(async () => (await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await window.saved.at(-1).arrayBuffer())).duration)
  check(Math.abs(length - 10) < 0.01 && excerpt.length === 3, `ten seconds of the loop export as an excerpt (${excerpt.map((t) => t.toFixed(2)).join(' ')})`)
  await click('Undo')

  // Mastering, from the mixer: the volume of the song is then out of reach, and comes back with one click.
  await click('Mix')
  const volume = () => page.$eval('.master [role=slider]', (f) => `${f.getAttribute('aria-disabled')} ${f.getAttribute('aria-valuenow')}`)
  const free = await volume()
  await click('Mastering')
  const heard = await page.waitForFunction(() => /−1\d\.\d LUFS/.exec(document.querySelector('.master').textContent)?.[0], { timeout: 30000 }).then((h) => h.jsonValue())
  await page.focus('.master [role=slider]')
  await page.keyboard.press('ArrowDown')
  const held = await volume()
  await shot('mastering')
  await click('Mastering')
  await page.waitForFunction(() => !document.querySelector('.master').textContent.includes('LUFS'))
  check(free === 'false 0' && held === 'true 0' && (await volume()) === free, `one click masters the song (${heard}), another brings the mix back`)
  await click('Arrange')

  await click('Play')
  await page.waitForFunction(() => document.querySelector('.beat .playing'), { timeout: 10000 })
  check(true, 'the step being played lights up')
  await click('Pause')

  await click('2 bars')
  check((await count('.beat .step')) === 8 * 32 && (await pressed('Rim, step 21')), 'a longer pattern repeats the first bar')
  await shot('beat-long')

  await page.waitForFunction(() => document.querySelector('.saving').textContent.startsWith('Saved'))
  await page.evaluate(() => {
    // Chosen when the studio had four looks and four icon sets.
    localStorage.setItem('melo:settings', JSON.stringify({ Look: 'Wave', 'Track icons': 'Dots' }))
    localStorage.setItem('melo:appearance', JSON.stringify({ look: 'reel', icons: 'dots', mode: 'dark' }))
  })
  await page.reload()
  await (await page.waitForSelector('button.project')).click()
  await page.waitForSelector('.clip canvas')
  check((await count('.problem')) === 0, 'the project reopens without missing audio')
  check((await exported()).length === 8, 'and the beat still plays')
  const { theme } = await page.evaluate(() => ({ ...document.documentElement.dataset }))
  check(theme === 'dark', 'an old look is forgotten without a word, and the night stays')

  // A drum recording at 100 BPM, not quite on the first beat: the studio finds its tempo and lines the grid up.
  await click('Projects').catch(() => {})
  await click('New project')
  await page.waitForSelector('.empty')
  await page.evaluate(() => {
    const rate = 24000
    const seconds = 20
    const view = new DataView(new ArrayBuffer(44 + rate * seconds * 2))
    const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
    text(0, 'RIFF'); view.setUint32(4, 36 + rate * seconds * 2, true); text(8, 'WAVEfmt ')
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true)
    view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, rate * seconds * 2, true)
    let noise = 1
    for (let beat = 0, at = 0.37; at < seconds - 0.4; beat++, at = 0.37 + beat * 0.6) {
      for (let i = 0; i < rate * 0.2; i++) {
        const t = i / rate
        noise = (noise * 48271) % 2147483647
        const v = beat % 4 === 0 ? 0.8 * Math.exp(-t * 14) * Math.sin(2 * Math.PI * 60 * t) : 0.3 * Math.exp(-t * 25) * (noise / 1073741823 - 1)
        view.setInt16(44 + 2 * (Math.round(at * rate) + i), Math.round(v * 30000), true)
      }
    }
    const list = new DataTransfer()
    list.items.add(new File([view.buffer], 'Drums.wav'))
    const input = document.querySelector('input[type=file][multiple]')
    input.files = list.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await page.waitForSelector('.clip canvas')
  await page.click('.tempo')
  await click('Find the tempo of the song')
  await page.waitForFunction(() => /100 BPM/.test(document.querySelector('.tempo-finder [role=status]')?.textContent ?? ''), { timeout: 30000 })
  const found = await page.$eval('dialog input[type=number]', (i) => i.value)
  await shot('tempo')
  await click('Done')
  check(found === '100', `the tempo of a recording is found by listening (${found} BPM)`)

  // A curve drawn under the track: two points, moved and removed like a person would.
  await click('More')
  await click('Automation')
  const curve = await (await page.waitForSelector('.row.automation .lane')).boundingBox()
  await page.mouse.click(curve.x + 60, curve.y + 20)
  await page.mouse.click(curve.x + 200, curve.y + 80)
  await page.waitForFunction(() => document.querySelectorAll('.row.automation .point').length === 2)
  await shot('automation')
  const label = () => page.$$eval('.row.automation .point', (all) => all.map((b) => b.getAttribute('aria-label')))
  const before = await label()
  await page.focus('.row.automation .point')
  await page.keyboard.press('ArrowDown')
  const lower = await label()
  await page.keyboard.press('Delete')
  await page.waitForFunction(() => document.querySelectorAll('.row.automation .point').length === 1)
  await click('Undo')
  await page.waitForFunction(() => document.querySelectorAll('.row.automation .point').length === 2)
  await click('Clear')
  await page.waitForFunction(() => !document.querySelector('.row.automation .point'))
  check(before.length === 2 && lower[0] !== before[0], `points are drawn, moved and removed on a track (${before[0]} / ${lower[0]})`)
} catch (e) {
  check(false, e.message)
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
