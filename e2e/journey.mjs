// Uses the features of the studio together, the way a song is really made, and opens projects of earlier versions.
// Each feature has its own tests: this one looks for what breaks between them. Requires Chrome (CHROME_PATH).
import { readdirSync, readFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'

const server = await createServer({ server: { port: 4199, strictPort: true }, logLevel: 'error', optimizeDeps: { include: ['mediabunny', '@mediabunny/mp3-encoder', '@mediabunny/flac-encoder'] } })
await server.listen()
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, protocolTimeout: 240000,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
})
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}

try {
  const page = await browser.newPage()
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  await page.goto('http://localhost:4199/e2e/harness.html')
  await page.waitForFunction(() => window.Studio)
  await page.evaluate(() => {
    /** Loudness of each tenth of a second, for both channels: enough to tell that a song sounds the same. */
    window.levels = (buffer) => {
      const step = Math.round(buffer.sampleRate / 10)
      return [0, 1].map((c) => {
        const x = buffer.getChannelData(c)
        return Array.from({ length: Math.floor(x.length / step) }, (_, n) => Math.sqrt(x.subarray(n * step, (n + 1) * step).reduce((sum, v) => sum + v * v, 0) / step))
      })
    }
    window.apart = (a, b) => Math.max(...a.flatMap((channel, c) => channel.map((v, i) => Math.abs(v - (b[c][i] ?? 0)))))
    window.worst = (a, b) => {
      let most = 0
      for (let c = 0; c < 2; c++) {
        const [x, y] = [a.getChannelData(c), b.getChannelData(c)]
        for (let i = 0; i < Math.min(x.length, y.length); i++) most = Math.max(most, Math.abs(x[i] - y[i]))
      }
      return most
    }
  })

  // --- Projects of earlier versions must open, and sound the same ---------------------------------
  const folder = new URL('../tests/projects/', import.meta.url)
  for (const name of readdirSync(folder).filter((f) => f.endsWith('.melo'))) {
    const bytes = readFileSync(new URL(name, folder)).toString('base64')
    const expected = JSON.parse(readFileSync(new URL(name.replace('.melo', '.json'), folder), 'utf8'))
    const found = await page.evaluate(async (bytes, expected, name) => {
      const studio = await Studio.create({ database: name })
      await studio.importProject(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name))
      const { id } = studio.project
      const first = apart(expected.levels, levels(await studio.render()))
      await studio.flush()
      await studio.createProject()
      await studio.openProject(id)
      const again = apart(expected.levels, levels(await studio.render()))
      return { tracks: studio.project.tracks.length, first, again, problem: studio.state.problem }
    }, bytes, expected, name)
    check(found.tracks === expected.tracks && found.problem === null, `${name} opens`)
    check(found.first < 1e-3 && found.again < 1e-3, `${name} sounds the same, also once saved again (${Math.max(found.first, found.again).toExponential(1)})`)
  }

  // --- A song that uses everything ----------------------------------------------------------------
  const song = await page.evaluate(async () => {
    const studio = (window.studio = await Studio.create({ database: 'journey' }))
    const sr = studio.audioInfo.sampleRate
    const seconds = 12
    const scale = [60, 62, 64, 65, 67, 69]
    // One note a second, sung: a breath of vibrato, and the resonances of a mouth that opens and closes.
    let phase = 0
    let noise = 7
    const mix = Float32Array.from({ length: seconds * sr }, (_, i) => {
      const t = i / sr
      const at = t % 1
      const f = 440 * 2 ** ((scale[Math.floor(t) % 6] - 69 + 0.3 * Math.sin(2 * Math.PI * 5.5 * t)) / 12)
      phase += (2 * Math.PI * f) / sr
      const [first, second] = Math.floor(2 * t) % 2 ? [350, 2100] : [750, 1200]
      const near = (hz, center, width) => Math.exp(-(((hz - center) / width) ** 2))
      let voice = 0
      for (let h = 1; h < 24; h++) voice += (0.1 / h + 0.5 * near(h * f, first, 130) + 0.35 * near(h * f, second, 200) + 0.15 * near(h * f, 2900, 300)) * Math.sin(h * phase + h * h)
      voice *= 0.12 * Math.min(1, at / 0.05) * Math.max(0, Math.min(1, (0.8 - at) / 0.08))
      // Under it, a bass, a kick and a cymbal.
      noise = (noise * 48271) % 2147483647
      const beat = t % 0.5
      const band = 0.35 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-beat * 4) + 0.5 * Math.sin(2 * Math.PI * 50 * beat + 8 * Math.exp(-beat * 30)) * Math.exp(-beat * 12)
      return 0.6 * (voice + band + 0.2 * (noise / 1073741823.5 - 1) * Math.exp(-((t + 0.25) % 0.5) * 25))
    })
    await studio.importFiles([new File([encodeWav([mix, mix], sr, 24)], 'Song.wav', { type: 'audio/wav' })])
    const [original] = studio.project.tracks
    const before = await studio.render()
    const parts = await studio.separateVoice(original.id)
    const together = worst(before, await studio.render())
    const { notes } = await studio.findMelody(parts.voice)
    studio.edit((p) => edit.addMelody(p, parts.voice, notes, { ...model.newTrack('Melody', 3), icon: 'keys' }))
    const key = await studio.findKey(parts.voice)
    studio.edit((p) => edit.updateTrack(p, parts.voice, { tune: { ...p.tracks.find((t) => t.id === parts.voice).tune, on: true, key: 0, scale: 'major', amount: 1 } }))
    const beat = await import('/src/studio/beat.ts')
    let rhythm = beat.newBeat(4 * beat.STEPS_PER_BEAT)
    for (const at of [0, 4, 8, 12]) rhythm = beat.setStep(rhythm, 'kick', at, 1)
    studio.edit((p) => edit.addPattern(p, model.newTrack('Beat', 4), { beat: rhythm }))
    const credit = { title: 'Song', author: 'Somebody', license: 'by', version: '4.0', url: 'https://example.com/song' }
    studio.edit((p) => edit.setCredit(p, original.clips[0].assetId, credit))
    studio.edit((p) => ({ ...p, lyrics: { lines: [{ text: 'La la la', at: 1 }, { text: '사랑해', at: 3, sounds: { fr: 'sa-lang-hè' } }], language: 'auto' } }))
    studio.edit((p) => ({ ...p, loop: { ...p.loop, on: true, start: 2, end: 6 } }))
    await studio.flush()
    return { together, pitches: notes.map((n) => n.pitch), key: key && [key.key, key.scale], tracks: studio.project.tracks.map((t) => t.name), problem: studio.state.problem, version: model.toStored(studio.project).version }
  })
  check(song.together < 1e-3, `a separated song sounds like the original (${song.together.toExponential(1)})`)
  const wanted = [60, 62, 64, 65, 67, 69, 60, 62, 64, 65, 67, 69]
  check(wanted.filter((n, i) => song.pitches[i] === n).length >= 11, `the melody is written from the separated voice: ${song.pitches.join(' ')}`)
  check(song.tracks.length === 5 && song.problem === null, `tracks: ${song.tracks.join(', ')}, key ${song.key?.join(' ')}, format ${song.version}`)

  const undone = await page.evaluate(async () => {
    let steps = 0
    while (studio.state.canUndo && steps < 100) { studio.undo(); steps++ }
    const empty = studio.project.tracks.length
    while (studio.state.canRedo && steps < 200) { studio.redo(); steps++ }
    return { empty, back: studio.project.tracks.length }
  })
  check(undone.empty === 0 && undone.back === 5, `undo and redo across every feature: ${JSON.stringify(undone)}`)

  const kept = await page.evaluate(async () => {
    // The order of the fields does not matter.
    const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v)
    const all = (p) => JSON.stringify(sorted({ tracks: p.tracks, lyrics: p.lyrics, loop: p.loop, tempo: p.tempo, credits: Object.values(p.assets).map((a) => a.credit), parts: Object.values(p.assets).map((a) => a.part), beats: Object.values(p.assets).map((a) => a.beat) }))
    const { id } = studio.project
    const written = all(studio.project)
    const sound = await studio.render()
    await studio.createProject()
    await studio.openProject(id)
    const now = all(studio.project)
    const at = [...now].findIndex((c, i) => c !== written[i])
    const reopened = { same: now === written, was: written.slice(at - 60, at + 80), is: now.slice(at - 60, at + 80), sound: worst(sound, await studio.render()) }
    const file = await studio.exportProject()
    const other = await Studio.create({ database: 'journey-elsewhere' })
    await other.importProject(file)
    const { tracks, lyrics, assets } = other.project
    const moved = {
      sound: worst(sound, await other.render()), clips: tracks.flatMap((t) => t.clips).length === studio.project.tracks.flatMap((t) => t.clips).length,
      lyrics: JSON.stringify(lyrics) === JSON.stringify(studio.project.lyrics), credits: Object.values(assets).filter((a) => a.credit).length, problem: other.state.problem,
    }
    const excerpt = await studio.exportExcerpt('wav24')
    const heard = await new AudioContext().decodeAudioData(await excerpt.arrayBuffer())
    const middle = heard.getChannelData(0).subarray(heard.sampleRate, 2 * heard.sampleRate)
    const there = sound.getChannelData(0).subarray(3 * sound.sampleRate, 4 * sound.sampleRate)
    const stems = await studio.exportStems('wav16')
    const { openZip } = await import('/src/studio/zip.ts')
    return { reopened, moved, excerpt: { seconds: heard.duration, off: middle.reduce((m, v, i) => Math.max(m, Math.abs(v - there[i])), 0) }, stems: [...(await openZip(stems)).keys()] }
  })
  check(kept.reopened.same && kept.reopened.sound < 1e-6, `saved and opened again, nothing changed${kept.reopened.same ? '' : `: ${kept.reopened.was} => ${kept.reopened.is}`}`)
  check(kept.moved.sound < 1e-3 && kept.moved.clips && kept.moved.lyrics && kept.moved.credits >= 1 && kept.moved.problem === null, `a .melo file carries all of it to another computer ${JSON.stringify(kept.moved)}`)
  check(Math.abs(kept.excerpt.seconds - 4) < 0.01 && kept.excerpt.off < 1e-3, 'the excerpt is the loop of the mix')
  check(kept.stems.length >= 5 && kept.stems.some((n) => /credits/i.test(n)), `separate tracks: ${kept.stems.join(', ')}`)
} catch (e) {
  check(false, e.message.split('\n').slice(0, 3).join(' '))
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
