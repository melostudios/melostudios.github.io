// Lyrics: write them, find them, follow them, pronounce them. The words below were written for this test.
// The search service is played by the test, so nothing is sent. Requires Chrome (CHROME_PATH) and a prior `npm run build`.
import { mkdirSync, writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withMusicFolder } from './music-folder.mjs'

const SHOTS = '/tmp/melo-shots'
mkdirSync(SHOTS, { recursive: true })
const song = `${SHOTS}/Lyrics song.wav`
const wav = Buffer.alloc(44 + 48000 * 2 * 12)
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(48000, 24); wav.writeUInt32LE(96000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
for (let i = 0; i < 48000 * 12; i++) wav.writeInt16LE(Math.round(3000 * Math.sin(i / 20)), 44 + i * 2)
writeFileSync(song, wav)

const server = await preview({ preview: { port: 4194, strictPort: true } })
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--lang=en-US', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] })
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}
try {
  const page = await browser.newPage()
  await withMusicFolder(page)
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: Number(process.env.SCALE ?? 1) })
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && check(false, `console error: ${m.text()}`))
  const asked = []
  await page.setRequestInterception(true)
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (url.hostname !== 'lrclib.net') return void r.continue()
    asked.push(url)
    void r.respond({
      status: r.method() === 'OPTIONS' ? 204 : 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*, lrclib-client' },
      body: JSON.stringify([{ trackName: 'Test tide', artistName: 'Nobody', albumName: 'None', duration: 12, plainLyrics: 'x', syncedLyrics: '[00:01.00]바다가 불러요\n[00:03.00]같이 걸어요\n[00:05.00]별빛이 웃어요' }]),
    })
  })
  const button = (name) => page.waitForSelector(`::-p-xpath(//button[(normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}) and not(@disabled)])`, { timeout: 30000 })
  const click = async (name) => (await button(name)).click()
  const sounds = () => page.$$eval('.lyric small', (all) => all.map((n) => n.textContent))
  const write = async (text) => {
    await click('Words')
    await page.$eval('.lyrics textarea', (t) => { t.focus(); t.value = '' })
    await page.type('.lyrics textarea', text)
    await click('Done')
  }

  await page.goto('http://localhost:4194/')
  await click('New project')
  await (await page.waitForSelector('input[aria-label="Audio files"]')).uploadFile(song)
  await page.waitForFunction(() => document.querySelectorAll('.clip').length === 1)
  await click('Lyrics')

  await write('사랑해요\n괜찮아 my friend')
  await page.waitForFunction(() => document.querySelectorAll('.lyric small').length === 2)
  check((await sounds()).join('|') === 'sa-rang-hae-yo|gwaen-cha-na my friend', 'Korean is written as it is pronounced')

  await write('君の声が海に消える\n私は歌う')
  await page.waitForFunction(() => document.querySelector('.lyric small')?.textContent.startsWith('ki-mi'), { timeout: 60000 })
  check((await sounds()).join('|') === 'ki-mi no ko-e ga u-mi ni ki-e-ru|wa-ta-shi wa u-ta-u', 'Japanese is read with its dictionary')
  const caches = await page.evaluate(async () => Object.fromEntries(await Promise.all((await caches.keys()).map(async (k) => [k.replace(/-[0-9a-f]{12}$/, ''), (await (await caches.open(k)).keys()).map((r) => r.url)]))))
  check(caches['melo-dictionaries-1']?.length === 12 && !caches['melo-studio']?.some((u) => u.includes('dictionaries')), 'the dictionary is kept on the device, apart from the studio')

  check(asked.length === 0, 'nothing was sent to the search service yet')
  await click('Words')
  await page.type('[aria-label="Song and artist"]', 'nobody - Test tide (Official Video)')
  await click('Find')
  await (await page.waitForSelector('.found button')).click()
  await page.waitForFunction(() => document.querySelector('.lyric small')?.textContent === 'ba-da-ga bul-leo-yo')
  check(asked.length > 0 && asked.every((u) => ['?q=nobody+Test+tide', '?track_name=nobody+Test+tide'].includes(u.search)), 'the search sends the words that name the song, nothing else')

  await click('Play')
  await page.waitForFunction(() => document.querySelector('.lyric.on')?.textContent.startsWith('같이'), { timeout: 15000 })
  check(true, 'the current line lights up while the song plays')
  await page.screenshot({ path: `${SHOTS}/lyrics-sing.png` })
  await click('Pause')
  await click('Larger')
  await page.screenshot({ path: `${SHOTS}/lyrics-large.png` })
  await click('Smaller')

  await click('Sounds')
  const field = await page.waitForSelector('[aria-label="How to pronounce: 같이 걸어요"]')
  await field.evaluate((f) => { f.focus(); f.select() })
  await page.keyboard.type('ga-chi go-ro-yo')
  await page.keyboard.press('Enter')
  await button('Automatic')
  await page.screenshot({ path: `${SHOTS}/lyrics-sounds.png` })
  await click('Sing')
  check((await sounds())[1] === 'ga-chi go-ro-yo', 'a pronunciation can be corrected')
  await click('Sounds')
  const flip = () => page.click('.lyrics [role=switch]')
  await flip()
  await page.waitForFunction(() => !document.querySelector('.sound-list'))
  await click('Sing')
  const hidden = (await sounds()).length
  await click('Sounds')
  await flip()
  await page.waitForSelector('.sound-list input')
  await click('Sing')
  check(hidden === 0 && (await sounds()).length === 3, 'the pronunciation can be hidden, and comes back')

  await click('Back to start')
  await click('Record')
  await page.waitForFunction(() => document.querySelector('.clip.live') && document.querySelector('.lyric.on')?.textContent.startsWith('같이'), { timeout: 30000 })
  check(true, 'the words follow a recording too')
  await click('Stop recording')
  await page.waitForFunction(() => !document.querySelector('.clip.live'))

  await click('Back to start')
  await click('Timing')
  await click('Play the song')
  for (let i = 0; i < 3; i++) {
    await new Promise((r) => setTimeout(r, 600))
    if (i === 1) await page.screenshot({ path: `${SHOTS}/lyrics-timing.png` })
    await (await page.waitForSelector('.mark-line')).click()
  }
  await click('Pause')
  await page.waitForSelector('.lyric')
  check((await page.$$('.lyric.past')).length === 2, 'the start of each line can be marked while listening')

  await page.waitForFunction(() => /^Saved/.test(document.querySelector('.saving').textContent))
  await page.evaluate(() => [...document.querySelectorAll('.language')].find((b) => b.offsetWidth).click())
  await page.waitForFunction(() => document.documentElement.lang === 'fr')
  await page.reload()
  await (await page.waitForSelector('.project')).click()
  await click('Paroles')
  await page.waitForFunction(() => document.querySelectorAll('.lyric small').length === 3)
  check((await sounds()).join('|') === 'ba-da-ga boul-lo-yô|ga-tchi go-ro-yô|byol-ppi-tchi ou-so-yô', 'the lyrics are saved, and a French reader gets a French spelling')
  for (const tab of ['Texte', 'Sons', 'Calage', 'Chanter']) {
    await click(tab)
    await page.screenshot({ path: `${SHOTS}/lyrics-fr-${tab}.png` })
  }
  await page.setViewport({ width: 390, height: 780, deviceScaleFactor: 2 })
  await page.screenshot({ path: `${SHOTS}/lyrics-phone.png` })

  // A long file that says which song it is, in its own notes.
  const tags = Buffer.from('INFOINAM\n\0\0\0Test tide\0IART\x07\0\0\0Nobody\0\0', 'latin1')
  const sound = Buffer.alloc(8000 * 61, 128)
  const size = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b }
  const tagged = `${SHOTS}/track_01.wav`
  writeFileSync(tagged, Buffer.concat([
    Buffer.from('RIFF'), size(4 + 24 + 8 + tags.length + 8 + sound.length), Buffer.from('WAVEfmt '), size(16), Buffer.from([1, 0, 1, 0]), size(8000), size(8000), Buffer.from([1, 0, 8, 0]),
    Buffer.from('LIST'), size(tags.length), tags, Buffer.from('data'), size(sound.length), sound,
  ]))
  const before = asked.length
  await page.setViewport({ width: 1280, height: 800 })
  await page.goto('http://localhost:4194/')
  await click('Nouveau projet')
  await (await page.waitForSelector('input[multiple]')).uploadFile(tagged)
  await page.waitForFunction(() => document.querySelectorAll('.clip').length === 1)
  await click('Paroles')
  await page.waitForFunction(() => document.querySelector('.finder input')?.value === 'Nobody Test tide', { timeout: 10000 })
  check(asked.length === before, 'the search is filled in with what the file says, and waits for a click')
  await page.type('.lyrics textarea', 'Je marche dans la nuit\net tu es avec moi')
  await click('Terminé')
  await click('Sons')
  check(await page.$eval('.lyrics [role=switch]', (s) => s.disabled && s.ariaChecked === 'false'), 'a French reader needs no help with a French song, and is told why')
  await page.screenshot({ path: `${SHOTS}/lyrics-own.png` })
  await click('Switch to English')
  await page.waitForFunction(() => document.querySelector('.sound-list input')?.value, { timeout: 10000 })
  check(await page.$eval('.lyrics [role=switch]', (s) => !s.disabled && s.ariaChecked === 'true'), 'one click shows it to an English reader')
} catch (e) {
  check(false, e.message.split('\n')[0])
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
