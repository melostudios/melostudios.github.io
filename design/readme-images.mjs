// Makes the banner of the README and the picture shown when a link to the repository is shared.
// Run it again when the wave or the sentence of the home page changes: node design/readme-images.mjs
// Requires Chrome (CHROME_PATH).
import { mkdirSync, readFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'

const OUT = 'docs/images'
const COLUMNS = 96
const song = JSON.parse(readFileSync('src/ui/hero-song.json', 'utf8'))
const font = readFileSync('public/fonts/geist.woff2').toString('base64')
const logo = (theme) => readFileSync('design/logo/minimal.svg', 'utf8')
  .replaceAll('#2b2b2f', theme === 'light' ? '#ededef' : '#2b2b2f')
  .replaceAll('#f4f4f6', theme === 'light' ? '#1c1c1e' : '#f4f4f6')

// The same wave as src/ui/Wave.tsx: the tracks of "Night Bus", stacked.
const PALETTE = ['#e66a6a', '#8d72ee', '#ee8636', '#4a90e0', '#e0589f', '#dba510'] // Minimal, day: src/ui/look.tsx
const COLORS = [...PALETTE, PALETTE[0], PALETTE[1]] // the tracks of the song, in order
const all = song.flatMap((lane) => lane.bars.map(([x]) => x))
const left = Math.min(...all)
const right = Math.max(...all)
const stacks = Array.from({ length: COLUMNS }, () => new Map())
song.forEach(({ bars }, lane) => bars.forEach(([x, size]) => {
  const stack = stacks[Math.round(((x - left) / (right - left)) * (COLUMNS - 1))]
  if (!stack.has(lane)) stack.set(lane, size / 1e4)
}))

function wave(width, height) {
  const pitch = width / COLUMNS
  const thick = pitch * 0.58
  const gap = 3
  const shapes = stacks.map((stack, column) => {
    const bars = [...stack].map(([lane, size]) => [lane, Math.max(thick, (0.35 + size * 42) * height * 0.1)])
    let y = height / 2 - (bars.reduce((sum, [, h]) => sum + h, 0) + gap * (bars.length - 1)) / 2
    return bars.map(([lane, h]) => {
      const rect = `<rect x="${(column + 0.5) * pitch - thick / 2}" y="${y}" width="${thick}" height="${h}" rx="${thick / 2}" fill="${COLORS[lane]}"/>`
      y += h + gap
      return rect
    }).join('')
  }).join('')
  return `<svg class="wave" width="${width}" height="${height}">${shapes}</svg>`
}

const PICTURES = [
  { name: 'banner-light', theme: 'light', width: 1280, height: 560, title: 84, scale: 2 },
  { name: 'banner-dark', theme: 'dark', width: 1280, height: 560, title: 84, scale: 2 },
  // The size GitHub asks for, under 1 MB.
  { name: '../../public/social-preview', theme: 'light', width: 1280, height: 640, title: 92, scale: 1 },
]

mkdirSync(OUT, { recursive: true })
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
try {
  const page = await browser.newPage()
  for (const { name, theme, width, height, title, scale } of PICTURES) {
    await page.setViewport({ width, height, deviceScaleFactor: scale })
    await page.setContent(`<!doctype html><style>
      @font-face { font-family: Geist; src: url(data:font/woff2;base64,${font}); font-weight: 100 900 }
      * { margin: 0; box-sizing: border-box }
      body { width: ${width}px; height: ${height}px; overflow: hidden; font-family: Geist; text-align: center;
        display: flex; flex-direction: column; align-items: center; justify-content: space-between;
        padding: 40px 0 28px; background: ${theme === 'light' ? '#fff' : '#0d1117'}; color: ${theme === 'light' ? '#1c1c1e' : '#f4f4f6'} }
      .name { display: flex; align-items: center; gap: 12px; font-size: 24px; font-weight: 600 }
      .name svg { width: 40px; height: 40px }
      h1 { font-size: ${title}px; line-height: 1.02; font-weight: 700; letter-spacing: -.045em }
    </style><div class="name">${logo(theme)}Melo Studios</div>
    <h1>A music studio<br>nobody can take away.</h1>${wave(width, height * 0.4)}`)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: `${OUT}/${name}.png` })
  }
} finally {
  await browser.close()
}
