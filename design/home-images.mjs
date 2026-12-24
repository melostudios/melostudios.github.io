// Makes the pictures of the home page: the real studio, with "Night Bus", the demo song of the design preview.
// Run it again when the studio changes: node design/home-images.mjs
// Requires Chrome (CHROME_PATH) and ffmpeg.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { withMusicFolder } from '../e2e/music-folder.mjs'

const OUT = 'public/home'
const WIDTH = 1440
const HEIGHT = 820
mkdirSync(OUT, { recursive: true })

const server = await createServer({ server: { port: 4190 }, logLevel: 'error', optimizeDeps: { include: ['mediabunny', '@mediabunny/mp3-encoder', '@mediabunny/flac-encoder', 'fflate'] } })
await server.listen()
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
})

try {
  const page = await browser.newPage()
  await withMusicFolder(page)
  await page.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 2 })
  await page.goto('http://localhost:4190/e2e/harness.html')
  await page.waitForFunction(() => window.Studio)
  await page.evaluate(async (synth) => {
    const { parts, make } = new Function(`${synth}; return Song`)()
    const BAR = 2.4
    // Name, sound, color, volume, pan, then the clips: first bar, first bar in the sound, length.
    const SONG = [
      ['Lead vocal', 'lead1', 0, 0.9, 0, [[4, 0, 4], [8, 4, 4], [16, 0, 4], [20, 4, 3]]],
      ['Backing vocals', 'backing', 1, 0.55, -0.45, [[8, 0, 4], [16, 0, 7]]],
      ['Drums', 'drumsA', 2, 0.85, 0.1, [[4, 0, 8], [15, 7, 1], [16, 0, 7]]],
      ['Bass', 'bass', 3, 0.75, -0.12, [[4, 0, 8], [16, 0, 7]]],
      ['Guitar', 'guitar', 4, 0.5, 0.6, [[0, 0, 8], [12, 0, 8]]],
      ['Keys', 'keys', 5, 0.42, -0.7, [[0, 0, 4], [8, 0, 8], [20, 4, 4]]],
      ['Strings', 'strings', 0, 0.3, 0.35, [[12, 0, 4], [16, 0, 8]]],
      ['Shaker', 'shaker', 1, 0.36, 0.8, [[8, 0, 4], [16, 0, 7]]],
    ]
    const studio = await Studio.create()
    const files = SONG.map(([name, sound]) => {
      const data = make(32)
      parts[sound](data)
      return new File([encodeWav([data], 22050, 24)], `${name}.wav`, { type: 'audio/wav' })
    })
    await studio.importFiles(files)
    studio.edit((p) => ({
      ...p, name: 'Night Bus', tempo: 100,
      tracks: SONG.map(([name, , color, gain, pan, clips], i) => ({
        ...p.tracks[i], name, color, gain, pan,
        tune: i ? p.tracks[i].tune : { ...p.tracks[i].tune, on: true, key: 9, scale: 'minor', amount: 1, speedMs: 20 },
        clips: clips.map(([at, from, length]) => ({
          ...p.tracks[i].clips[0], id: model.newId(), start: at * BAR, offset: from * BAR, duration: length * BAR, fadeIn: 0, fadeOut: 0,
        })),
      })),
    }))
    await studio.flush()
    await studio.dispose()
  }, readFileSync('public/mockup/audio.js', 'utf8'))

  const button = (name) => page.waitForSelector(`::-p-xpath(//button[normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}])`)
  const click = async (name) => (await button(name)).click()
  const still = () => new Promise((r) => setTimeout(r, 500))
  const shot = async (name, clip) => {
    await page.mouse.move(WIDTH - 2, HEIGHT / 2)
    await still()
    await page.waitForFunction(() => !document.body.textContent.includes('Preparing…'), { timeout: 60000 })
    const png = `${tmpdir()}/melo-${name}.png`
    await page.screenshot({ path: png, clip })
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', png, '-c:v', 'libwebp', '-quality', '82', `${OUT}/${name}.webp`])
    rmSync(png)
  }

  for (const theme of ['light', 'dark']) {
    await page.goto('http://localhost:4190/')
    await (await page.waitForSelector('.project')).click()
    await page.waitForSelector('.clip canvas')
    // With its own button: the settings file of the folder has the last word on anything written elsewhere.
    for (let i = 0; i < 3 && (await page.$eval('.mode', (b) => b.dataset.mode)) !== theme; i++) await page.click('.mode')
    await page.waitForFunction((t) => document.documentElement.dataset.theme === t, {}, theme)
    // The whole song on screen.
    await page.$eval('.corner input', (input) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      const fits = () => Math.max(...[...document.querySelectorAll('.clip')].map((c) => c.getBoundingClientRect().right)) <= innerWidth - 24
      set.call(input, input.min)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      window.zoom = async () => {
        const step = (input.max - input.min) / 200
        for (let v = +input.min; v <= +input.max; v += step) {
          set.call(input, v)
          input.dispatchEvent(new Event('input', { bubbles: true }))
          await new Promise((r) => setTimeout(r, 30))
          if (fits()) continue
          set.call(input, v - step)
          input.dispatchEvent(new Event('input', { bubbles: true }))
          break
        }
      }
    })
    await page.evaluate(() => window.zoom())
    await still()
    const ruler = await (await page.$('.seek-lane')).boundingBox()
    await page.mouse.click(ruler.x + 560, ruler.y + 12)
    await (await page.$$('.row .track-name'))[0].click()
    await click('Studio')
    await shot(`arrange-${theme}`)

    if (theme === 'light') {
      // Where the sound is on that picture, for the wave that turns into it.
      const lanes = await page.evaluate(({ width, height }) => {
        return [...document.querySelectorAll('.row')].map((row) => {
          const bars = []
          for (const canvas of row.querySelectorAll('.clip canvas')) {
            const box = canvas.getBoundingClientRect()
            const ratio = canvas.width / box.width
            const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
            const inked = (x, y) => pixels.data[(y * canvas.width + x) * 4 + 3] > 99
            // The bars as they are drawn, found on the middle line, where all of them pass. One in two is enough.
            const middle = Math.floor(canvas.height / 2)
            let from = -1
            let found = 0
            for (let x = 0; x <= canvas.width; x++) {
              const on = x < canvas.width && inked(x, middle)
              if (on && from < 0) from = x
              if (on || from < 0) continue
              const center = (from + x) / 2
              from = -1
              if (found++ % 2) continue
              let count = 0
              for (let y = 0; y < canvas.height; y++) if (inked(Math.floor(center), y)) count++
              bars.push([Math.round(((box.x + center / ratio) / width) * 1e4), Math.round((count / ratio / height) * 1e4)])
            }
          }
          const canvas = row.querySelector('.clip canvas').getBoundingClientRect()
          return { y: Math.round(((canvas.y + canvas.height / 2) / height) * 1e4), bars }
        })
      }, { width: WIDTH, height: HEIGHT })
      writeFileSync('src/ui/hero-song.json', `[\n${lanes.map((l) => `  ${JSON.stringify(l)}`).join(',\n')}\n]\n`)
    }

    await click('Stage')
    await shot(`stage-${theme}`)
    await click('Arrange')
    await click('Adjust')
    await page.addStyleTag({ content: '.transport { display: none }' })
    const panel = await (await page.$('#channel')).boundingBox()
    await shot(`voice-${theme}`, { x: 0, y: panel.y + 1, width: WIDTH, height: panel.height - 1 })
  }
} finally {
  await browser.close()
  await server.close()
}
