// Tests that nothing is lost when something goes wrong, in a real Chrome, with its output looped back into the microphone.
// Requires pulseaudio, pactl and Chrome (CHROME_PATH). Linux only.
import { execFileSync, spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'

const pactl = (...args) => execFileSync('pactl', args, { encoding: 'utf8' }).trim()
const modules = [
  pactl('load-module', 'module-null-sink', 'sink_name=melo_safety_loop', 'rate=48000'),
  pactl('load-module', 'module-remap-source', 'master=melo_safety_loop.monitor', 'source_name=melo_safety_mic'),
]
pactl('set-default-sink', 'melo_safety_loop')
pactl('set-default-source', 'melo_safety_mic')
// Every real microphone has a little noise. The engine relies on it to notice gaps in the signal.
const noise = spawn('pacat', ['--device=melo_safety_loop', '--rate=48000', '--channels=2', '--format=s16le'])
noise.stdin.on('error', () => {}) // Closing it at the end is not a failure.
const hiss = Buffer.from(Int16Array.from({ length: 96000 }, () => (Math.random() < 0.5 ? -4 : 4)).buffer)
const hissTimer = setInterval(() => noise.stdin.writableLength < hiss.length && noise.stdin.write(hiss), 200)
const server = await createServer({ server: { port: 4186 }, logLevel: 'error', optimizeDeps: { include: ['mediabunny', '@mediabunny/mp3-encoder', '@mediabunny/flac-encoder'] } })
await server.listen()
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

async function open() {
  const page = await browser.newPage()
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  await page.goto('http://localhost:4186/e2e/harness.html')
  await page.waitForFunction(() => window.Studio)
  await page.evaluate(() => {
    const SR = (window.SR = new AudioContext().sampleRate)
    window.sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    // Tone bursts at irregular times: unambiguous to align, and friendly to lossy codecs.
    window.pattern = (seconds, seed = 1) => {
      const out = new Float32Array(seconds * SR)
      for (let at = 0.1 + seed * 0.013; at < seconds - 0.2; at += 0.31 + 0.07 * Math.sin(at * 9 + seed)) {
        for (let i = 0; i < 2400; i++) {
          out[Math.round(at * SR) + i] = 0.4 * Math.sin(Math.PI * i / 2400) ** 2 * Math.sin((2 * Math.PI * (500 + 300 * seed) * i) / SR + (i * i) / 9000)
        }
      }
      return out
    }
    window.wav = (name, ...channels) => new File([encodeWav(channels, SR, 32)], name, { type: 'audio/wav' })
    window.maxDiff = (a, b) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - (b[i] ?? 0))), 0)
    window.lag = (reference, signal, range = 4800) => {
      let best = -Infinity
      let at = 0
      for (let l = -range; l <= range; l++) {
        let dot = 0
        for (let i = range; i < reference.length - range; i += 3) dot += reference[i] * (signal[i + l] ?? 0)
        if (dot > best) [best, at] = [dot, l]
      }
      return at
    }
  })
  return page
}

try {
  const page = await open()

  await page.evaluate(async () => {
    window.studio = await Studio.create({ database: 'e2e-safety' })
    window.addVoice = () => studio.edit((p) => edit.addTrack(p, model.newTrack('Voice')))
    window.tone = (name, seconds, sr = SR) => {
      const samples = Float32Array.from({ length: Math.round(seconds * sr) }, (_, i) => 0.3 * Math.sin(i / 20))
      return new File([encodeWav([samples], sr, 16)], name, { type: 'audio/wav' })
    }
    window.audioKeys = () => studio.storage.run(['audio'], 'readonly', (tx) => new Promise((done) => { const r = tx.objectStore('audio').getAllKeys(); r.onsuccess = () => done(r.result) }))
    window.breakAudio = (asset, work) => studio.storage.run(['audio'], 'readwrite', (tx) => void work(tx.objectStore('audio'), [studio.project.id, asset.id]))
  })

  // The disk is full from the second second of a take.
  const full = await page.evaluate(async () => {
    const s = window.studio
    addVoice()
    await s.flush()
    await s.openMicrophone()
    while (s.ctx.currentTime < 0.5) await sleep(50) // The first sound of a page can take seconds to start here.
    await s.record(s.project.tracks[0].id)
    await sleep(1800)
    const real = s.storage.run
    s.storage.run = function (stores, mode, work) {
      return mode === 'readwrite' && stores.some((x) => ['chunks', 'audio', 'projects'].includes(x)) ? Promise.reject(new Error('There is no space left.')) : real.call(this, stores, mode, work)
    }
    await sleep(3200)
    await s.stop()
    const take = s.project.tracks[0].takes[0]
    const during = { seconds: take?.duration, saving: s.state.saving, problem: s.state.problem, heard: (await s.render()).duration, backup: (await s.exportProject()).size, wav: s.unsavedTakeFile(s.state.unsavedTakes[0].assetId).size, listed: s.state.unsavedTakes }
    const refused = await s.createProject().then(() => false, () => true)
    s.storage.run = real
    for (let i = 0; i < 60 && s.state.saving !== 'saved'; i++) await sleep(100) // Tries again by itself.
    const saving = s.state.saving
    const id = s.project.id
    await s.createProject()
    await s.openProject(id)
    return { during, refused, saving, reopened: s.project.tracks[0].takes.map((t) => t.duration), recovered: s.state.recovered, problem: s.state.problem, unsaved: s.state.unsavedTakes.length }
  })
  console.log(JSON.stringify(full))
  check(full.during.seconds > 4.5 && full.during.saving === 'failed' && full.during.heard > 4.5 && full.during.backup > 700000 && full.during.wav > 700000 && full.during.listed.length === 1 && full.during.listed[0].name === 'Voice', 'a take that cannot be written stays on its track, and can be exported')
  check(full.refused && full.saving === 'saved' && full.reopened.length === 1 && full.reopened[0] > 4.5 && !full.recovered && !full.unsaved, 'it is saved by itself once there is space, before anything else')

  const once = await page.evaluate(async () => {
    const s = window.studio
    await s.createProject()
    addVoice()
    await s.record(s.project.tracks[0].id)
    await sleep(1500)
    const real = s.storage.saveProject
    s.storage.saveProject = () => Promise.reject(new Error('There is no space left.'))
    await s.stop()
    s.storage.saveProject = real
    await s.flush()
    const ending = [...s.buffers.values()][0].getChannelData(0).slice(-3)
    const id = s.project.id
    await s.createProject()
    await s.openProject(id)
    return { ending: Math.max(...ending.map(Math.abs)), tracks: s.project.tracks.length, takes: s.project.tracks[0].takes.length, recovered: s.state.recovered }
  })
  check(once.tracks === 1 && once.takes === 1 && !once.recovered && once.ending < 0.02, 'a take written before its project does not come back twice, and ends softly')

  const closed = await page.evaluate(async () => {
    const s = window.studio
    await s.createProject()
    addVoice()
    await s.record(s.project.tracks[0].id)
    await sleep(1500)
    s.storage.db.close() // What the browser does by itself when the disk is really full.
    await s.stop()
    return { saving: s.state.saving, problem: s.state.problem, unsaved: s.state.unsavedTakes.length, stored: (await s.storage.loadProject(s.project.id)).tracks[0].takes.length }
  })
  check(closed.saving === 'saved' && !closed.unsaved && !closed.problem && closed.stored === 1, 'saving goes on after the browser has closed the database')

  const mixed = await page.evaluate(async () => {
    const s = window.studio
    await s.createProject('A')
    const idA = s.project.id
    const importing = s.importFiles(Array.from({ length: 6 }, (_, i) => tone(`stem ${i}.wav`, 20)))
    await sleep(100)
    await s.createProject('B')
    const inB = s.project.tracks.length
    const { imported } = await importing
    await s.openProject(idA)
    const many = await s.importFiles(Array.from({ length: 28 }, (_, i) => tone(`${i}.wav`, 0.1)))
    return { inB, imported, inA: s.project.tracks.length, problem: s.state.problem, many: [many.imported, many.failed.length] }
  })
  console.log(JSON.stringify(mixed))
  check(mixed.inB === 0 && mixed.imported === 6 && mixed.many[0] === 26 && !mixed.problem, 'an import stays in its project, even when another one opens')
  check(mixed.inA === 32 && mixed.many[1] === 2, 'files beyond the track limit are listed, the others are imported')

  const long = await page.evaluate(async () => {
    const s = window.studio
    await s.createProject('Long')
    await s.importFiles([tone('concert.wav', 65 * 60, 8000)])
    await s.importFiles([tone('late.wav', 2)], 62 * 60)
    const warned = [s.state.problem]
    Object.defineProperty(navigator, 'deviceMemory', { value: 2, configurable: true }) // A small computer.
    await s.importFiles([tone('later.wav', 2)], 63 * 60)
    warned.push(s.state.problem)
    delete navigator.deviceMemory
    const layout = () => s.project.tracks.map((t) => t.clips.map((c) => [c.start, Math.round(c.duration)]).join())
    const before = layout().join(' ')
    await s.flush()
    const id = s.project.id
    const files = async () => (await audioKeys()).filter((k) => k[0] === id).length
    // Something the reader would drop must not cost its audio.
    const raw = await s.storage.loadProject(id)
    await s.createProject()
    await s.openProject(id)
    const after = layout().join(' ')
    await s.createProject()
    await s.storage.saveProject({ ...raw, tracks: raw.tracks.map((t, i) => (i === 1 ? { ...t, clips: [{ ...t.clips[0], duration: 0 }] } : t)) })
    await s.openProject(id)
    const dropped = await files()
    // Unused audio goes only after two weeks.
    s.edit((p) => edit.removeTrack(p, p.tracks[2].id))
    const used = new Set(s.project.tracks.flatMap((t) => t.clips.map((c) => c.assetId)))
    await s.storage.pruneAudio(id, used)
    const kept = await files()
    await s.storage.pruneAudio(id, used, Date.now() + 15 * 864e5)
    return { warned, before, after, dropped, kept, pruned: await files(), tooLong: (await s.importFiles([tone('x.wav', 1)], 24 * 3600)).failed[0]?.reason }
  })
  console.log(JSON.stringify(long))
  check(long.warned[0] === null && long.warned[1]?.includes('memory'), 'a project too large for the memory of the computer says so')
  check(long.before === long.after && long.dropped === 3 && long.kept === 3 && long.pruned === 1 && long.tooLong, 'long projects reopen whole, and audio is not deleted in haste')

  const hurt = await page.evaluate(async () => {
    const s = window.studio
    await s.createProject('Hurt')
    await s.importFiles(['good.wav', 'damaged.wav', 'gone.wav'].map((n) => tone(n, 1)))
    await s.flush()
    const [, damaged, gone] = Object.values(s.project.assets)
    await breakAudio(damaged, (store, key) => store.put(new Blob([new Uint8Array(5000)]), key))
    await breakAudio(gone, (store, key) => store.delete(key))
    const id = s.project.id
    await s.createProject()
    await s.openProject(id)
    const { problem } = s.state
    const backup = await s.exportProject()
    const warned = s.state.problem
    const added = await s.importProject(backup)
    return { problem, warned, added, tracks: s.project.tracks.length, plays: (await s.render()).duration }
  })
  console.log(JSON.stringify(hurt))
  check(hurt.problem.includes('gone') && hurt.problem.includes('damaged'), 'a project opens despite damaged or missing audio, and says so')
  check(hurt.warned.includes('gone') && hurt.added === 'added' && hurt.tracks === 3 && hurt.plays >= 1, 'it can still be backed up')

  // A crash after the browser has inserted two gaps: before the first sound, then during the take.
  const gaps = await page.evaluate(async () => {
    const s = window.studio
    await s.createProject()
    addVoice()
    await s.flush()
    const id = s.project.id
    const samples = Float32Array.from({ length: SR * 2 }, (_, i) => 0.3 * Math.sin(i / 20))
    const received = new Float32Array(samples.length + 1024)
    received.set(samples.subarray(0, SR))
    received.set(samples.subarray(SR), SR + 1024)
    await s.createProject()
    await s.storage.startSession({ id: 'crashed', projectId: id, trackId: (await s.storage.loadProject(id)).tracks[0].id, sampleRate: SR, start: 0, latency: 0.05, loop: null, slips: [{ frame: -500, frames: 1024 }, { frame: SR, frames: 1024 }] })
    await s.storage.appendChunk('crashed', 0, received)
    await s.openProject(id)
    const [take] = s.project.tracks[0].takes
    const got = s.buffers.get(take.assetId).getChannelData(0)
    return { recovered: s.state.recovered, offset: take.offset - 0.05 - 1024 / SR, length: got.length - samples.length, same: got.every((v, i) => i > samples.length - 200 || v === samples[i]) }
  })
  console.log(JSON.stringify(gaps))
  check(gaps.recovered === 1 && Math.abs(gaps.offset) < 1e-6 && gaps.length === 0 && gaps.same, 'a take recovered after a crash is in time too')

  const clipped = await page.evaluate(async () => {
    const s = window.studio
    await s.createProject('Loud')
    addVoice()
    // A two-channel interface with a microphone on the first input only.
    const tone = s.ctx.createOscillator(), level = s.ctx.createGain(), both = s.ctx.createChannelMerger(2), out = s.ctx.createMediaStreamDestination()
    const shape = s.ctx.createWaveShaper()
    shape.curve = new Float32Array([-1, 0, 1]) // Cuts at full scale, like a converter.
    tone.connect(level).connect(shape).connect(both, 0, 0)
    both.connect(out)
    tone.start()
    navigator.mediaDevices.getUserMedia = async () => out.stream.clone()
    await s.openMicrophone()
    level.gain.value = 0.5
    await sleep(1500)
    await s.record(s.project.tracks[0].id, { countInBars: 1 })
    const before = performance.now()
    await s.stop()
    const countIn = { wait: performance.now() - before, takes: s.project.tracks[0].takes.length, state: s.state.recordingTrackId, sessions: (await s.storage.listSessions(s.project.id)).length }
    await s.record(s.project.tracks[0].id)
    await sleep(700)
    await s.stop()
    const automatic = [s.state.inputChannel, Math.max(...s.recordingPeaks)]
    // Somebody sings in the other input, silent until then, once the take has begun.
    const voice = s.ctx.createGain()
    voice.gain.value = 0
    tone.connect(voice).connect(both, 0, 1)
    await s.record(s.project.tracks[0].id)
    await sleep(700)
    level.gain.value = 0
    voice.gain.value = 0.3
    await sleep(700)
    await s.stop()
    const other = Math.max(...s.recordingPeaks.slice(-40))
    voice.gain.value = 0
    const results = []
    for (const [gain, channel] of [[0.9, null], [2, null], [2, 1], [0.9, 0], [2, 0]]) {
      level.gain.value = gain
      if (channel === null || s.state.inputChannels > 1) s.setInputChannel(channel)
      await sleep(300)
      await s.record(s.project.tracks[0].id)
      await sleep(700)
      await s.stop()
      results.push(s.state.inputClipped)
    }
    return { countIn, automatic, other, results, channels: s.state.inputChannels }
  })
  console.log(JSON.stringify(clipped))
  check(clipped.countIn.wait < 1000 && !clipped.countIn.takes && !clipped.countIn.state && !clipped.countIn.sessions, 'stopping during the count-in is immediate, and leaves nothing')
  check(clipped.automatic[0] === null && clipped.automatic[1] > 0.45 && Math.abs(clipped.other - 0.3) < 0.03, 'the only input in use is recorded at its full level, and a voice that comes in on the other one is recorded too')
  check(clipped.results.join() === 'false,true,false,false,true', 'an overloaded input is reported, on the recorded channel only')
} finally {
  clearInterval(hissTimer)
  noise.kill()
  await browser.close()
  await server.close()
  for (const m of modules.reverse()) pactl('unload-module', m)
}
process.exit(failed ? 1 : 0)
