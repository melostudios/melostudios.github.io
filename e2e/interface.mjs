// Uses the app like a person would, in a real Chrome whose output is wired to its microphone
// through a PulseAudio loopback: import a song, record over it, style, export, reopen.
// Requires: pulseaudio, pactl, Chrome (CHROME_PATH) and a prior `npm run build`.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withMusicFolder } from './music-folder.mjs'

const SHOTS = '/tmp/melo-shots'
mkdirSync(SHOTS, { recursive: true })
const pactl = (...args) => execFileSync('pactl', args, { encoding: 'utf8' }).trim()
const sleep = (t) => new Promise((r) => setTimeout(r, t))

/** A short song: tone bursts at irregular times, so that a shifted take cannot go unnoticed. */
function makeSong(path, seconds = 12, rate = 48000) {
  const frames = seconds * rate
  const wav = Buffer.alloc(44 + frames * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + frames * 2, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(frames * 2, 40)
  for (let at = 0.2; at < seconds - 0.3; at += 0.31 + 0.07 * Math.sin(at * 9)) {
    for (let i = 0; i < 2400; i++) {
      const v = 0.4 * Math.sin((Math.PI * i) / 2400) ** 2 * Math.sin((2 * Math.PI * 800 * i) / rate + (i * i) / 9000)
      wav.writeInt16LE(Math.round(v * 32767), 44 + 2 * (Math.round(at * rate) + i))
    }
  }
  writeFileSync(path, wav)
}

const song = `${SHOTS}/Song.wav`
makeSong(song)
const modules = [
  pactl('load-module', 'module-null-sink', 'sink_name=melo_loop', 'rate=48000'),
  pactl('load-module', 'module-remap-source', 'master=melo_loop.monitor', 'source_name=melo_mic'),
]
pactl('set-default-sink', 'melo_loop')
pactl('set-default-source', 'melo_mic')
// Every real microphone has a little noise. The engine relies on it to notice gaps in the signal.
const noise = spawn('pacat', ['--device=melo_loop', '--rate=48000', '--channels=2', '--format=s16le'])
noise.stdin.on('error', () => {}) // Closing it at the end is not a failure.
const hiss = Buffer.from(Int16Array.from({ length: 96000 }, () => (Math.random() < 0.5 ? -4 : 4)).buffer)
const hissTimer = setInterval(() => noise.stdin.writableLength < hiss.length && noise.stdin.write(hiss), 200)
const server = await preview({ preview: { port: 4179, strictPort: true } })
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 120000,
  ignoreDefaultArgs: ['--mute-audio'],
  args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
})

let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}

try {
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 800 })
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && check(false, `console error: ${m.text()}`))
  const button = (name) =>
    page.waitForSelector(`::-p-xpath(//button[(normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}) and not(@disabled)])`, { timeout: 30000 })
  const click = async (name) => (await button(name)).click()
  const count = (selector) => page.$$eval(selector, (all) => all.length)
  const text = (selector) => page.$eval(selector, (n) => n.textContent)
  const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png` })
  await page.evaluateOnNewDocument(() => {
    window.saved = []
    const make = URL.createObjectURL
    URL.createObjectURL = (blob) => (blob instanceof File && window.saved.push(blob), make(blob))
  })

  // First as in a browser that cannot open folders: projects stay in the browser.
  const noFolders = await page.evaluateOnNewDocument(() => { delete window.showDirectoryPicker })
  await page.goto('http://localhost:4179/')
  await click('New project')
  await page.waitForSelector('dialog h2')
  check((await text('dialog h2')) === 'Record in time with the music', 'the first visit offers to measure the recording delay')
  await shot('delay')
  pactl('set-source-mute', '@DEFAULT_SOURCE@', '1')
  await click('Measure delay')
  await page.waitForSelector('dialog .error')
  await shot('delay-silent')
  check((await text('dialog .error')).startsWith('The microphone sends no sound.'), 'a silent microphone is explained')
  pactl('set-source-mute', '@DEFAULT_SOURCE@', '0')
  await click('Try again')
  await button('Done')
  await shot('delay-measured')
  await click('Check')
  await page.waitForFunction(() => /ms/.test(document.querySelector('[data-testid=verification]').textContent), { timeout: 60000 })
  console.log('delay', await text('[data-testid=latency]'), '| check', await text('[data-testid=verification]'))
  check((await text('[data-testid=verification]')).includes('on target'), 'the measured delay is on target')
  await click('Done')
  check(/^\d+\.\d ms, .+ > /.test(await page.evaluate(() => JSON.parse(localStorage.getItem('melo:settings'))['Recording delay'])), 'the delay is remembered with its devices')
  await button('Record your voice')
  await shot('empty')
  await (await page.waitForSelector('input[aria-label="Audio files"]')).uploadFile(song)
  await page.waitForFunction(() => document.querySelectorAll('.clip').length === 1 && document.querySelectorAll('.row').length === 2)
  check((await text('.row .track-name')) === 'Voice', 'importing a song prepares a voice track above it')

  await click('Audio input and output')
  await shot('audio')
  await page.waitForSelector('.audio-menu [aria-label=Input] [aria-pressed=true]')
  await shot('microphone')
  check(/\d ms$/.test(await text('.audio-page > .item:last-child .quiet')), 'the measured delay shows with the microphone')
  check(await page.$$eval('.audio-menu [role=group]', (all) => all.filter((g) => g.querySelectorAll('[aria-pressed=true]:not(:disabled)').length === 1).length >= 2), 'the input and the output can be chosen')
  await click('Hear yourself with effects')
  await page.waitForSelector('dialog .switch[aria-pressed=true], dialog .switch[aria-checked=true]')
  await shot('monitoring')
  await click('Hear yourself with effects')
  check((await count('dialog .switch[aria-pressed=true], dialog .switch[aria-checked=true]')) === 0, 'monitoring can be turned on and off')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('dialog'))

  await click('Record')
  await page.waitForSelector('.clip.live')
  await sleep(5500)
  await page.keyboard.down('Control')
  await page.keyboard.press('z')
  await page.keyboard.up('Control')
  check((await text('.toast.shown')) === 'Stop recording first.' && (await count('.row')) === 2, 'the song is protected during a take')
  check((await page.$eval('.input-meter i', (i) => i.style.transform)) !== '', 'the microphone level shows')
  await shot('recording')
  await click('Stop recording')
  await page.waitForFunction(() => !document.querySelector('.clip.live') && document.querySelectorAll('.clip').length === 2)
  check(true, 'a take appears on the voice track')

  // The mix without the voice, then the voice alone: they must line up.
  const wav = async () => {
    const before = await page.evaluate(() => window.saved.length)
    await click('Export')
    await page.waitForSelector('dialog[open]')
    await page.click('dialog .button.main')
    await page.waitForFunction((n) => window.saved.length > n && !document.querySelector('dialog'), { timeout: 60000 }, before)
  }
  // The buttons of a track show once it is selected.
  const pick = async (index) => (await page.$$('.track-header .track-icon + .track-name'))[index].click()
  await pick(0)
  await click('Solo Voice')
  await wav()
  await click('Solo Voice')
  await pick(1)
  await click('Solo Song')
  await wav()
  await click('Solo Song')
  const lagMs = await page.evaluate(async () => {
    const ctx = new OfflineAudioContext(1, 1, 48000)
    const [voice, music] = await Promise.all(window.saved.slice(-2).map(async (f) => (await ctx.decodeAudioData(await f.arrayBuffer())).getChannelData(0)))
    let best = -Infinity
    let at = 0
    for (let l = -2400; l <= 2400; l++) {
      let dot = 0
      for (let i = 2400; i < 5 * 48000; i += 3) dot += music[i] * (voice[i + l] ?? 0)
      if (dot > best) [best, at] = [dot, l]
    }
    return at / 48
  })
  check(Math.abs(lagMs) < 10, `the take lines up with the song (${lagMs.toFixed(2)} ms)`)

  // One tap sets the whole song, and one undo takes it back.
  const sound = () => page.evaluate(() => JSON.stringify([...document.querySelectorAll('.row [role=slider]')].map((n) => n.getAttribute('aria-valuenow'))))
  const untouched = await sound()
  await click('Auto')
  await page.waitForFunction(() => document.querySelector('.toast.shown')?.textContent.includes('Volumes and pans set.'), { timeout: 60000 })
  check((await sound()) !== untouched, 'auto sets the volumes')
  await shot('auto')
  await click('Undo')
  await page.waitForFunction((before) => JSON.stringify([...document.querySelectorAll('.row [role=slider]')].map((n) => n.getAttribute('aria-valuenow'))) === before, {}, untouched)
  check(true, 'one undo takes it all back')
  await click('Redo')

  // Compressed formats load extra code, which the security policy must allow.
  for (const format of ['mp3', 'flac']) {
    const before = await page.evaluate(() => window.saved.length)
    await click('Export')
    await page.waitForFunction((f) => document.querySelector(`dialog option[value=${f}]`), {}, format)
    await page.select('dialog label:nth-of-type(2) select', format)
    await page.click('dialog .button.main')
    await page.waitForFunction((n) => window.saved.length > n && !document.querySelector('dialog'), { timeout: 60000 }, before)
    check(await page.evaluate((f) => window.saved.at(-1).name.endsWith(f) && window.saved.at(-1).size > 10000, format), `the mix exports to ${format}`)
  }

  await click('Name, icon and color of Song')
  await click('Guitar')
  await click('Color 3')
  await shot('track')
  await click('Done')
  await pick(0)
  await page.keyboard.press('Enter') // The name has the focus and its track is selected.
  await page.waitForSelector('input[aria-label="Track name"]')
  await page.keyboard.type('Lead')
  await page.keyboard.press('Enter')
  check((await text('.row .track-name')) === 'Lead', 'a track can be renamed from the keyboard')
  await page.keyboard.down('Control')
  await page.keyboard.press('z')
  await page.keyboard.up('Control')
  await page.waitForFunction(() => document.querySelector('.row .track-name').textContent === 'Voice')
  await page.click('.voice-tools button')
  await click('Places')
  await page.$$eval('.fx', (all) => all.find((b) => b.querySelector('b').textContent === 'Dream').click())
  await page.waitForFunction(() => document.querySelector('.fx[aria-pressed=true] b')?.textContent === 'Dream')
  await page.$$eval('#channel .channel-row .segments button', (all) => all[2].click())
  await page.focus('[aria-label="Reverb amount"]')
  await page.keyboard.press('ArrowUp')
  await click('Effects')
  check((await count('.fx[aria-pressed=true]')) === 0, 'changing an effect leaves the preset')
  await page.keyboard.down('Control')
  await page.keyboard.press('z')
  await page.keyboard.up('Control')
  await click('Places')
  check((await count('.fx[aria-pressed=true]')) === 1, 'undo brings it back')
  await shot('adjust')

  // Drag the take to the right, then split it.
  const left = () => page.$eval('.row .clip', (c) => parseFloat(c.style.left))
  const before = await left()
  const box = await (await page.$('.row .clip')).boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + 30)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + 30, { steps: 5 })
  await page.mouse.up()
  check((await left()) > before + 20, 'a clip can be dragged')
  const moved = await (await page.$('.row .clip')).boundingBox()
  await page.mouse.click(moved.x + moved.width / 2, 70) // the ruler
  await click('Split')
  await page.waitForFunction(() => document.querySelectorAll('.row:nth-of-type(2) .clip, .row .clip').length === 3)
  check(true, 'a clip splits at the playhead')

  await page.keyboard.press(' ')
  await button('Pause')
  await sleep(700)
  check((await page.$$eval('.row .fader i', (all) => all.some((i) => !/scale[XY]\(0\)/.test(i.style.transform) && i.style.transform))), 'meters move during playback')
  await click('Mix')
  await sleep(300)
  const pan = await page.waitForSelector('.strip .pan')
  const side = () => page.$eval('.strip .pan + .value', (v) => v.textContent)
  const bar = await pan.boundingBox()
  await page.mouse.click(bar.x + bar.width / 4, bar.y + bar.height / 2)
  const onLeft = await side()
  await page.mouse.click(bar.x + bar.width * 0.9, bar.y + bar.height / 2)
  check(/^(49|50|51) % left$/.test(onLeft) && /^(79|80|81) % right$/.test(await side()), `the mix says where a track is: ${onLeft}, ${await side()}`)
  await shot('mix')
  await pan.click({ count: 2 })
  check((await side()) === 'Center', 'a double click puts the track back in the center')
  await click('Stage')
  await sleep(300)
  await shot('stage')
  await page.keyboard.press(' ')
  await click('Arrange')

  await click('Tempo: 120 BPM')
  await button('Tap')
  for (let i = 0; i < 5; i++) {
    await click('Tap')
    await sleep(560)
  }
  const tapped = +(await page.$eval('dialog input', (i) => i.value))
  check(tapped > 80 && tapped < 120, `the tempo can be tapped (${tapped} BPM)`)
  await shot('tempo')
  await page.$eval('dialog input', (i) => i.select())
  await page.keyboard.type('120')
  await click('Done')
  await button('Tempo: 120 BPM')

  await click('Display: Day')
  await click('Display: Night')
  await click('Display: Same as the computer')
  await shot('day')
  check((await page.$eval('html', (h) => h.dataset.theme)) === 'light', 'the display changes')
  await click('Display: Day')

  await page.keyboard.down('Control')
  await page.keyboard.press('k')
  await page.keyboard.up('Control')
  await page.waitForSelector('dialog .search')
  await page.keyboard.type('metro')
  await page.keyboard.press('Enter')
  await page.waitForSelector('[aria-label=Metronome][aria-pressed=true]')
  check((await count('dialog')) === 0, 'commands can be typed')

  await page.$eval('.project-name', (i) => i.focus())
  await page.keyboard.down('Control')
  await page.keyboard.press('a')
  await page.keyboard.up('Control')
  await page.keyboard.type('First song')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('.saving').textContent === 'Saved in this browser')
  // An edit that is still being written: leaving must ask first.
  const asks = await page.evaluate(() => {
    const leave = () => !dispatchEvent(new Event('beforeunload', { cancelable: true }))
    return leave()
  })
  check(!asks, 'a saved project can be closed without a question')
  await page.reload()
  await page.waitForSelector('.project')
  await shot('home')
  await page.click('.project')
  await page.waitForFunction(() => document.querySelectorAll('.clip').length === 3)
  check((await page.$eval('.project-name', (i) => i.value)) === 'First song', 'the project reopens after a reload')

  // Sing over a loop: each pass is kept, and a part of an older one can be picked.
  await click('Loop')
  await pick(0)
  await click('Record')
  await page.waitForSelector('.clip.live')
  await sleep(19500) // Two passes of 8 s and part of a third.
  await shot('loop')
  await click('Stop recording')
  await page.waitForSelector('.row.take')
  const takes = await count('.row.take')
  check(takes >= 3, `singing over a loop keeps every pass (${takes} takes)`)
  const old = await (await page.$$('.row.take .take-body'))[takes - 2].boundingBox()
  await page.mouse.move(old.x + old.width * 0.3, old.y + 10)
  await page.mouse.down()
  await page.mouse.move(old.x + old.width * 0.6, old.y + 10, { steps: 5 })
  await page.mouse.up()
  await shot('takes')
  const lit = await page.$$eval('.row.take', (rows) => rows.filter((r) => r.querySelector('i')).length)
  check(lit >= 2, 'a part of another take can be dropped into the voice')
  await click('More')
  await click('Hide takes')
  check((await count('.row.take')) === 0, 'takes fold away')

  // A full disk: the take must still reach the singer.
  await page.evaluate(() => {
    const { put } = IDBObjectStore.prototype
    IDBObjectStore.prototype.put = function (...args) {
      if (window.full) throw new DOMException('Full', 'QuotaExceededError')
      return put.apply(this, args)
    }
  })
  await click('Loop')
  await click('Add track')
  await click('VoiceRecord with your microphone')
  await click('Record')
  await page.waitForSelector('.clip.live')
  await page.evaluate(() => void (window.full = true))
  await sleep(3500)
  await click('Stop recording')
  await click('Download this take')
  await page.waitForFunction(() => window.saved.at(-1).type === 'audio/wav')
  check(await page.evaluate(() => window.saved.at(-1).size > 100000), 'a take that cannot be saved can be downloaded')
  check(await page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true }))), 'closing the page asks first')
  await shot('unsaved')
  await page.evaluate(() => void (window.full = false))
  await page.waitForFunction(() => !document.querySelector('.problem'), { timeout: 60000 })
  check(true, 'it is saved by itself once there is space')
  await click('Undo')
  await click('Undo')
  await page.waitForFunction(() => document.querySelectorAll('.row').length === 2)
  await pick(0)

  await page.click('.voice-tools button:last-child')
  await click('High')
  await page.waitForFunction(() => /^No melody found/.test(document.querySelector('.toast.shown')?.textContent), { timeout: 60000 })
  check((await count('.row')) === 2, 'without a melody there is no backing voice, and the reason is given')
  await click('A')
  await click('Minor')
  await page.waitForFunction(() => !/Preparing/.test(document.querySelector('.tune').textContent), { timeout: 60000 })
  await shot('tune')
  check((await page.$eval('[aria-label=Scale] [aria-pressed=true]', (b) => b.textContent)) === 'Minor' && (await count('.problem')) === 0, 'a voice can be tuned to a key')
  await page.focus('.tune-dial [role=slider]')
  await page.keyboard.press('ArrowUp')
  check(await page.$eval('.tune-dial [role=slider]', (d) => +d.getAttribute('aria-valuenow') > 0), 'the dial sets how firmly the voice is pulled')
  await click('Close')

  await click('Projects')
  await button('New project')
  check(!(await page.$('.input-meter')), 'the microphone is off outside a project')
  // Then in one that can: the projects are offered a folder.
  await page.removeScriptToEvaluateOnNewDocument(noFolders.identifier)
  await withMusicFolder(page)
  await page.reload()
  await button('Choose a folder')
  await shot('folder')
  await click('Choose a folder')
  await button('Change folder')
  await page.waitForFunction(() => document.querySelectorAll('.project').length === 1)
  await shot('folder-chosen')
  check((await text('.project b')) === 'First song', 'projects move to the chosen folder')
  await page.click('.project')
  await page.waitForFunction(() => document.querySelector('.saving')?.textContent === 'Saved in My music')
  check((await count('.clip')) > 1, 'a project opens from the folder')

  await page.setViewport({ width: 390, height: 844, hasTouch: true, isMobile: true })
  await page.goto('http://localhost:4179/') // Emulating a phone may reload the page.
  await (await page.waitForSelector('.project')).click()
  await page.waitForSelector('.clip')
  await sleep(400)
  await shot('phone')
  await page.click('.voice-tools button, #channel .adjust')
  await sleep(200)
  await shot('phone-adjust')
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing overflows on a phone')
} catch (e) {
  const [page] = (await browser.pages()).slice(-1)
  await page.screenshot({ path: `${SHOTS}/failure.png` })
  check(false, e.message.split('\n')[0])
} finally {
  clearInterval(hissTimer)
  noise.kill()
  await browser.close()
  await server.close()
  for (const id of modules.reverse()) pactl('unload-module', id)
}
process.exit(failed ? 1 : 0)
