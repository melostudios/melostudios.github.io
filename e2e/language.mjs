// Switches the interface between English and French, in a real Chrome, then opens every screen
// in both languages and at three widths to check that no text is cut off.
// Requires: Chrome (CHROME_PATH) and a prior `npm run build`.
import { readdirSync, readFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { preview } from 'vite'
import { withMusicFolder } from './music-folder.mjs'

const server = await preview({ preview: { port: 4189, strictPort: true } })
const open = (language) => puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', `--accept-lang=${language}`],
})
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}
const TOUR = {
  FRA: { create: 'Nouveau projet', beat: 'Créer un beat', track: 'Ajouter une piste voix', instrument: 'Ajouter un instrument', add: 'Ajouter une piste', tabs: ['Espace', 'Justesse', 'Timbre'], views: ['Mix', 'Scène', 'Arrangement'], lyrics: ['Paroles', 'Chanter', 'Texte', 'Sons', 'Calage'], dialogs: ['Mesurer le retard d’enregistrement', 'Exporter', 'Entrée et sortie audio', 'Tempo', 'Renommer la piste', 'Musique libre', 'Qu’est-ce qui utilise l’IA'], report: 'Signaler un problème' },
  ENG: { create: 'New project', beat: 'Make a beat', track: 'Add a voice track', instrument: 'Add an instrument', add: 'Add track', tabs: ['Space', 'Tune', 'Tone'], views: ['Mix', 'Stage', 'Arrange'], lyrics: ['Lyrics', 'Sing', 'Words', 'Sounds', 'Timing'], dialogs: ['Measure the recording delay', 'Export', 'Audio input and output', 'Tempo', 'Rename track', 'Free music', 'What uses AI?'], report: 'Report a problem' },
}
/** Words that are the same in French, and names that are not translated. */
const SAME = [
  'Melo Studios', 'Easy', 'Head nod', 'Night drive', 'Floor', 'Island', 'Drive',
  'Punch', 'Deep', 'Dust', 'Kick', 'Snare', 'Clap', 'Hat', 'Tom', 'Rim', 'Shaker', 'Opus', 'Français', 'English', 'FR', 'EN',
  ...readdirSync('src/i18n/fr').flatMap((f) => [...readFileSync(`src/i18n/fr/${f}`, 'utf8').matchAll(/^ {2}'?([^':]+)'?: '\1',$/gm)].map((m) => m[1])),
  // The free music: titles, authors and sites.
  ...['music.ts', 'sites.ts'].flatMap((f) => [...readFileSync(`src/ui/${f}`, 'utf8').matchAll(/\b(?:title|author|name): '([^']+)'|\b(?:ketsa|holizna)\('[^']+', '([^']+)'/g)].map((m) => m[1] ?? m[2])),
].map((text) => new RegExp(`^${text.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '.+')}$`))
SAME.push(/^(LRCLIB|GitHub|Formspree)$/, /\p{Script=Hangul}/u, /^([\d.]+ )?BPM$/, /^Ctrl\+\w$/)
/** Runs in the page: everything that can be read, or heard with a screen reader, except the names of projects. */
function readTexts() {
  const texts = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  while (walker.nextNode()) {
    const node = walker.currentNode
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.parentElement.closest('.project b')) texts.push(node.data)
    }
    else for (const name of ['title', 'aria-label', 'placeholder', 'aria-valuetext', 'alt']) texts.push(node.getAttribute(name) ?? '')
  }
  return texts.map((text) => text.trim()).filter((text) => /\p{L}{3}/u.test(text))
}
/** Runs in the page. Names typed by people may be shortened; the words of the interface may not. */
function cutTexts() {
  const cut = []
  const walker = document.createTreeWalker(document.querySelector('dialog') ?? document.body, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  while (walker.nextNode()) {
    const text = walker.currentNode.data.trim()
    const parent = walker.currentNode.parentElement
    if (!text || parent.closest('.track-name, .project-name, .saving, .toast, select, svg') || !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    range.selectNodeContents(walker.currentNode)
    const words = range.getBoundingClientRect()
    if (!words.width) continue
    for (let box = parent; box && box !== document.body; box = box.parentElement) {
      const style = getComputedStyle(box)
      const outer = box.getBoundingClientRect()
      // What scrolls can be reached. A button must hold its own label, without touching its edges.
      if (/auto|scroll/.test(style.overflowX)) break
      const spare = box.tagName === 'BUTTON' ? Math.min(3, parseFloat(style.paddingLeft)) : -1
      if ((box.tagName === 'BUTTON' || /hidden|clip/.test(style.overflowX)) && (words.left < outer.left + spare || words.right > outer.right - spare)) {
        cut.push(text)
        break
      }
      if (box.parentElement === document.body && (words.left < -1 || words.right > innerWidth + 1)) cut.push(text)
    }
  }
  // A menu cuts its own text, before the arrow. The names of microphones are as long as they are.
  const pen = document.createElement('canvas').getContext('2d')
  for (const menu of (document.querySelector('dialog') ?? document.body).querySelectorAll('select')) {
    const text = menu.selectedOptions[0]?.text ?? ''
    const style = getComputedStyle(menu)
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    const room = menu.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 16
    if (menu.clientWidth && pen.measureText(text).width > room) cut.push(text)
  }
  return [...new Set(cut)]
}
/** Runs in the page: brings in ten seconds of a sound, as the artist would with a file. */
function addSong() {
  const rate = 8000
  const samples = Int16Array.from({ length: 10 * rate }, (_, i) => 8000 * Math.sin((i * 2 * Math.PI * 220) / rate))
  const header = new DataView(new ArrayBuffer(44))
  const text = (at, letters) => [...letters].forEach((c, i) => header.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF'); header.setUint32(4, 36 + samples.byteLength, true); text(8, 'WAVEfmt ')
  header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, 1, true); header.setUint32(24, rate, true)
  header.setUint32(28, rate * 2, true); header.setUint16(32, 2, true); header.setUint16(34, 16, true); text(36, 'data'); header.setUint32(40, samples.byteLength, true)
  const list = new DataTransfer()
  list.items.add(new File([header.buffer, samples], '440.wav'))
  const input = document.querySelector('input[type=file][multiple]')
  input.files = list.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
}
let browser = await open('fr-CH,fr')
try {
  let page = await browser.newPage()
  await withMusicFolder(page)
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  page.on('dialog', (d) => d.accept()) // Leaving while a change is being saved asks first.
  await page.setViewport({ width: 1280, height: 800 })
  const visit = async () => {
    await page.goto('http://localhost:4189/')
    await page.waitForSelector('.home .language')
  }
  const text = (selector) => page.$eval(selector, (n) => n.innerText)
  const sees = async (words) => (await text('body')).includes(words)
  const shot = async (name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })
  /** Changes to this language with the one visible switch. */
  const press = async (code) => {
    if ((await page.$eval('html', (n) => n.lang)) !== code) await page.evaluate(() => [...document.querySelectorAll('.language')].find((b) => b.offsetWidth).click())
  }
  const click = async (name) => (await page.waitForSelector(`::-p-xpath(//button[(normalize-space()=${JSON.stringify(name)} or @aria-label=${JSON.stringify(name)}) and not(@disabled)])`, { timeout: 10000 })).click()
  const command = async (name) => {
    await page.keyboard.down('Control')
    await page.keyboard.press('k')
    await page.keyboard.up('Control')
    await page.waitForSelector('dialog .search')
    await page.type('.search', name)
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => !document.querySelector('dialog .search'))
  }
  /** Looks for text wider or taller than its box, or that leaves the window. */
  const seen = { FRA: [], ENG: [] }
  const fits = async (where) => {
    seen[where.slice(0, 3)].push([where, await page.evaluate(readTexts)])
    for (const width of [1280, 1024, 390]) {
      await page.setViewport({ width, height: 800 })
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
      const cut = await page.evaluate(cutTexts)
      check(!cut.length, `${where}, ${width} pixels wide: ${cut.length ? cut.join(' | ') : 'every text fits'}`)
      if (cut.length) await shot(`cut-${where.replace(/\W+/g, '-')}-${width}`)
    }
    await page.setViewport({ width: 1280, height: 800 })
  }

  await visit()
  check(await sees('Nouveau projet'), 'a French browser opens the studio in French')
  check((await page.$eval('html', (n) => n.lang)) === 'fr', 'the page says that it is in French')
  await shot('home-fr')
  await press('en')
  check(await sees('New project'), 'the switch changes the first screen at once')
  await visit()
  check(await sees('New project'), 'the choice is kept')

  await page.evaluate(() => [...document.querySelectorAll('.home button')].find((b) => b.textContent === 'New project').click())
  await page.waitForSelector('.top-bar')
  await press('fr')
  check((await page.$eval('html', (n) => n.lang)) === 'fr', 'the switch is also in the studio')
  check(await sees('Par quoi veux-tu commencer'), 'and changes the studio at once')
  await page.keyboard.down('Control')
  await page.keyboard.press('k')
  await page.keyboard.up('Control')
  await page.waitForSelector('dialog .search')
  await page.type('.search', 'ajouter une piste')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.track-header')
  check((await text('.track-header .track-name')) === 'Voix', 'commands and new tracks are in French')
  await page.click('.voice-tools button')
  await shot('studio-fr')
  const pages = await page.$$('#channel .segments button')
  await pages[pages.length - 1].click()
  await shot('tune-fr')
  await page.click('.transport [aria-label="Entrée et sortie audio"]')
  await page.waitForSelector('dialog')
  await shot('audio-fr')
  await page.keyboard.press('Escape')
  await page.setViewport({ width: 390, height: 800 })
  check(await page.$$eval('.top-bar .wide-only', (all) => all.every((n) => !n.offsetWidth)), 'on a phone, it moves to the menu')
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the studio fits a phone')
  await page.click('.menu .icon-button')
  check(await page.$eval('.menu-panel .language', (n) => n.offsetWidth > 0 && n.textContent === 'English'), 'and stays easy to find')
  await shot('phone-fr')
  await page.keyboard.press('Escape')

  // The settings file of the folder holds everything, and has the last word over the browser.
  const settingsFile = (change) => page.evaluate(async (pairs) => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('My music')
    const file = await folder.getFileHandle('Melo Studios.md')
    let text = await (await file.getFile()).text()
    for (const [from, to] of pairs) text = text.replace(from, to)
    if (pairs.length) {
      const writer = await file.createWritable()
      await writer.write(text)
      await writer.close()
    }
    return text
  }, change)
  await new Promise((r) => setTimeout(r, 1000))
  const written = await settingsFile([])
  check(['Language: Français', 'Day or night: Day', 'Microphone: Default', 'Microphone input: All', 'Output: Default'].every((line) => written.includes(`- ${line}\n`)), 'the settings file holds every setting, with its value')
  check(written.includes('| Language | Français, English |'), 'and says what can be written')
  await settingsFile([['- Language: Français', '- Language: english'], ['- Day or night: Day', 'My own line.\n- Day or night: Night']])
  await visit()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', { timeout: 5000 }).catch(() => {})
  check(await sees('New project') && (await page.$eval('html', (n) => n.dataset.theme)) === 'dark', 'changed by hand, it decides when the studio opens')
  await page.evaluate(() => localStorage.clear())
  await visit()
  check(await sees('New project') && (await page.$eval('html', (n) => n.dataset.theme)) === 'dark', 'even in a browser that remembers nothing')
  const kept = await settingsFile([['- Day or night: Night', '- Day or night: Day']])
  check(kept.includes('- Language: english\nMy own line.\n'), 'and stays as the artist wrote it')

  for (const [code, words] of Object.entries(TOUR)) {
    await page.setViewport({ width: 1280, height: 800 })
    await visit()
    await press(code === 'FRA' ? 'fr' : 'en')
    await fits(`${code}, first page`)
    await click(code === 'FRA' ? 'Confidentialité' : 'Privacy')
    await page.waitForSelector('dialog .licenses summary')
    await page.$$eval('dialog details', (all) => all.forEach((d) => { d.open = true }))
    await fits(`${code}, privacy`)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('dialog'))
    await click(words.create)
    await page.waitForSelector('.empty')
    await fits(`${code}, empty project`)
    await click(words.beat)
    await page.waitForSelector('.beat .step')
    await fits(`${code}, beat machine`)
    await command(words.instrument)
    await page.waitForSelector('.notes .sheet')
    await fits(`${code}, notes of an instrument`)
    await page.evaluate(addSong)
    await page.waitForFunction(() => document.querySelectorAll('.clip canvas').length === 3)
    await page.$$eval('[data-track] .track-name', (all) => all[2].click())
    for (const tab of words.tabs) {
      await click(tab)
      await fits(`${code}, imported song, ${tab}`)
    }
    await click(words.add)
    await page.waitForSelector('dialog .choices')
    await fits(`${code}, ${words.add}`)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('dialog'))
    await command(words.track)
    for (const tab of words.tabs) {
      await click(tab)
      await fits(`${code}, ${tab}`)
    }
    for (const view of words.views) {
      await click(view)
      await fits(`${code}, ${view}`)
    }
    const [lyrics, ...pages] = words.lyrics
    await page.click(`.actions [aria-label="${lyrics}"]`)
    await fits(`${code}, no lyrics yet`)
    await page.type('.lyrics textarea', '바다가 불러요\n같이 걸어요')
    await page.click('.lyric-editor > .button')
    await page.waitForSelector('.lyric small')
    for (const name of pages) {
      await click(name)
      await fits(`${code}, lyrics, ${name}`)
    }
    await page.click(`.actions [aria-label="${lyrics}"]`)
    await page.setViewport({ width: 390, height: 800 })
    await page.click('.menu .icon-button')
    await fits(`${code}, menu of a phone`)
    await page.setViewport({ width: 390, height: 800 })
    await page.$$eval('.menu-panel .item', (all, label) => all.find((b) => b.textContent === label).click(), words.report)
    await page.waitForSelector('dialog .feedback')
    await fits(`${code}, ${words.report}`)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('dialog'))
    for (const name of words.dialogs) {
      await command(name)
      await page.waitForSelector('dialog h2')
      await fits(`${code}, ${name}`)
      if (await page.$('dialog option[value=excerpt]')) {
        await page.select('dialog select:has([value=excerpt])', 'excerpt')
        await fits(`${code}, ${name}, excerpt`)
      }
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('dialog'))
    }
  }
  // The same screens, one by one: a text that did not change was not translated.
  seen.FRA.forEach(([where, texts], i) => {
    const english = new Set(seen.ENG[i][1])
    const left = [...new Set(texts)].filter((text) => english.has(text) && !SAME.some((same) => same.test(text)))
    check(!left.length, `${where}: ${left.length ? `still in English: ${left.join(' | ')}` : 'nothing left in English'}`)
  })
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
