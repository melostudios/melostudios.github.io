// Tests the quality of the sound that comes out, in a real Chrome, with its output looped back into the microphone.
// Requires pulseaudio, pactl and Chrome (CHROME_PATH). Linux only.
import { execFileSync, spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'

const pactl = (...args) => execFileSync('pactl', args, { encoding: 'utf8' }).trim()
const modules = [
  pactl('load-module', 'module-null-sink', 'sink_name=melo_sound_loop', 'rate=48000'),
  pactl('load-module', 'module-remap-source', 'master=melo_sound_loop.monitor', 'source_name=melo_sound_mic'),
]
pactl('set-default-sink', 'melo_sound_loop')
pactl('set-default-source', 'melo_sound_mic')
// Every real microphone has a little noise. The engine relies on it to notice gaps in the signal.
const noise = spawn('pacat', ['--device=melo_sound_loop', '--rate=48000', '--channels=2', '--format=s16le'])
noise.stdin.on('error', () => {}) // Closing it at the end is not a failure.
const hiss = Buffer.from(Int16Array.from({ length: 96000 }, () => (Math.random() < 0.5 ? -4 : 4)).buffer)
const hissTimer = setInterval(() => noise.stdin.writableLength < hiss.length && noise.stdin.write(hiss), 200)
const server = await createServer({ server: { port: 4188 }, logLevel: 'error', optimizeDeps: { include: ['mediabunny', '@mediabunny/mp3-encoder', '@mediabunny/flac-encoder'] } })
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
  await page.goto('http://localhost:4188/e2e/harness.html')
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
    window.studio = await Studio.create({ database: 'e2e-sound' })
    window.addVoice = () => studio.edit((p) => edit.addTrack(p, model.newTrack('Voice')))
    window.tone = (name, seconds, sr = SR) => {
      const samples = Float32Array.from({ length: Math.round(seconds * sr) }, (_, i) => 0.3 * Math.sin(i / 20))
      return new File([encodeWav([samples], sr, 16)], name, { type: 'audio/wav' })
    }
    window.audioKeys = () => studio.storage.run(['audio'], 'readonly', (tx) => new Promise((done) => { const r = tx.objectStore('audio').getAllKeys(); r.onsuccess = () => done(r.result) }))
    window.breakAudio = (asset, work) => studio.storage.run(['audio'], 'readwrite', (tx) => void work(tx.objectStore('audio'), [studio.project.id, asset.id]))
  })

  await page.evaluate(() => {
    window.sine = (hz, seconds, gain) => Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => gain * Math.sin((2 * Math.PI * hz * i) / SR))
    window.wavFile = (samples) => new File([encodeWav([samples], SR, 32)], 'x.wav', { type: 'audio/wav' })
    window.solo = async (samples) => {
      await studio.createProject()
      const { failed } = await studio.importFiles([wavFile(samples)])
      if (failed.length) throw new Error(failed[0].reason)
    }
    // On the audio thread: a busy page loses none of it.
    window.listen = async () => {
      if (!window.listening) {
        window.listening = true
        const code = `registerProcessor('tap', class extends AudioWorkletProcessor {
          process([[x]]) { this.port.postMessage(x ? x.slice() : new Float32Array(128)); return true }
        })`
        await studio.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
      }
      const tap = new AudioWorkletNode(studio.ctx, 'tap', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })
      const heard = []
      tap.port.onmessage = (e) => heard.push(e.data)
      const all = () => {
        const x = new Float32Array(heard.length * 128)
        heard.forEach((h, i) => x.set(h, i * 128))
        return x
      }
      return { heard, tap, all }
    }
    window.left = async () => (await studio.render()).getChannelData(0)
    window.peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
    window.jump = (x) => x.reduce((m, v, i) => (i ? Math.max(m, Math.abs(v - x[i - 1])) : 0), 0)
    // What remains once the tone itself is removed, in dB below it.
    window.distortion = (x, hz) => {
      const from = SR / 2, n = SR
      let a = 0, b = 0
      for (let i = 0; i < n; i++) {
        a += (x[from + i] * Math.sin((2 * Math.PI * hz * i) / SR) * 2) / n
        b += (x[from + i] * Math.cos((2 * Math.PI * hz * i) / SR) * 2) / n
      }
      let rest = 0
      for (let i = 0; i < n; i++) rest += (x[from + i] - a * Math.sin((2 * Math.PI * hz * i) / SR) - b * Math.cos((2 * Math.PI * hz * i) / SR)) ** 2
      return 20 * Math.log10(Math.sqrt((2 * rest) / n) / Math.hypot(a, b) + 1e-9)
    }
  })

  const limiter = await page.evaluate(async () => {
    // A loud, dense song that reaches full scale.
    const song = Float32Array.from({ length: SR * 3 }, (_, i) => Math.tanh(3 * Math.sin(i / 97) + 2 * Math.sin(i / 7.3) * Math.sin(i / 9000)))
    const top = peak(song)
    for (let i = 0; i < song.length; i++) song[i] /= top
    await solo(song)
    const out = await left()
    const exact = out.length === song.length && out.every((v, i) => v === song[i])
    const loud = {}
    for (const hz of [60, 1000]) {
      await solo(sine(hz, 2, 1.5))
      const x = await left()
      loud[hz] = [distortion(x, hz), peak(x)]
    }
    // A sudden peak in a quiet sound.
    const hit = sine(200, 2, 0.5)
    for (let i = 0; i < 400; i++) hit[SR + i] *= 5
    await solo(hit)
    const x = await left()
    return { exact, loud, hit: peak(x), after: Math.max(...x.slice(-2000)) }
  })
  console.log(JSON.stringify(limiter))
  check(limiter.exact, 'a mastered song comes out bit for bit')
  check(Object.values(limiter.loud).every(([d, p]) => d < -80 && p < 1.0001) && limiter.hit < 1.0001 && limiter.after > 0.495, 'a mix that is too loud is turned down without distortion')

  const mastering = await page.evaluate(async () => {
    const { loudness, truePeak } = await import('/src/audio/loudness.ts')
    const heard = (mix) => [mix.getChannelData(0), mix.getChannelData(1)]
    const read = async (file) => heard(await new OfflineAudioContext(2, 1, SR).decodeAudioData(await file.arrayBuffer()))
    const s = studio
    // Drums over a chord, much too quiet, with peaks far above the rest.
    const song = Float32Array.from({ length: SR * 12 }, (_, i) => {
      const hit = Math.exp(-((i % (SR / 2)) / SR) * 40)
      return 0.03 * (Math.sin(i / 35) + Math.sin(i / 28) + Math.sin(i / 23.3)) + 0.16 * hit * Math.sin(i / (3 + 60 * (1 - hit)))
    })
    await solo(song)
    const before = heard(await s.render())
    await s.setMastering(true)
    const { loudness: said } = s.project.mastering
    const file = await read(await s.exportMix('wav32'))
    const excerpt = await read(await s.exportExcerpt('wav32', { start: 2, end: 6 }))
    const excerptOff = maxDiff(file[0].slice(3 * SR, 5 * SR), excerpt[0].slice(SR, 3 * SR))
    // One percent of a sample is far below what a compressor changes: compare the time of the beats.
    const late = lag(before[0], file[0], 200)
    // The mix changes: the file is measured again, whatever was found before.
    s.edit((p) => edit.updateTrack(p, p.tracks[0].id, { gain: 0.3 }))
    const quieter = loudness(await read(await s.exportMix('wav32')), SR)
    const stems = await s.exportStems('wav32')
    s.edit((p) => ({ ...p, masterGain: 0.5 }))
    await s.setMastering(false)
    const off = heard(await s.render())
    return {
      before: loudness(before, SR), said, after: loudness(file, SR), peak: 20 * Math.log10(truePeak(file)), late, excerptOff, quieter, stems: stems.size > 0,
      off: maxDiff(off[0], song.map((v) => v * Math.fround(0.3) * 0.5)), seconds: file[0].length / SR,
    }
  })
  console.log(JSON.stringify(mastering))
  check(mastering.before < -20 && Math.abs(mastering.said + 14) < 0.2 && Math.abs(mastering.after + 14) < 0.2 && mastering.peak < -0.99, 'one click brings a quiet mix to the loudness of music sites, under -1 dB')
  check(mastering.late === 0 && mastering.seconds === 12 && mastering.excerptOff < 1e-6, 'a mastered song keeps its time, and an excerpt sounds like it')
  check(Math.abs(mastering.quieter + 14) < 0.2, 'a mix changed since is measured again for the file')
  check(mastering.off < 1e-6, 'without mastering, the mix and its volume are as they were')

  const mastered = await page.evaluate(async () => {
    const s = studio
    await solo(sine(100, 30, 0.2))
    await s.setMastering(true)
    await s.setMastering(false)
    const { heard, tap, all } = await listen()
    s.mixer.meterNode.connect(tap)
    await s.play()
    await sleep(500)
    heard.length = 0
    for (let n = 0; n < 6; n++) {
      await s.setMastering(n % 2 === 0)
      await sleep(400 + n * 7)
    }
    const x = all()
    await s.setMastering(true)
    await sleep(300)
    heard.length = 0
    await sleep(300)
    const loud = peak(all())
    await s.stop()
    s.mixer.meterNode.disconnect(tap)
    return { jump: jump(x), loud, seconds: x.length / SR }
  })
  console.log(JSON.stringify(mastered))
  // Alone, a 100 Hz wave at this level moves by 0.0033 at most from one sample to the next.
  check(mastered.loud > 0.23 && mastered.seconds > 2 && mastered.jump < 0.005, 'mastering is turned on and off while playing, without a click')

  const automated = await page.evaluate(async () => {
    const s = studio
    await solo(sine(100, 4, 0.4))
    const { id } = s.project.tracks[0]
    s.edit((p) => edit.setPoints(p, id, 'volume', [{ time: 1, value: 1 }, { time: 2, value: 0 }, { time: 3, value: 2 }]))
    const out = await left()
    const around = (t) => peak(out.slice(Math.round((t - 0.05) * SR), Math.round((t + 0.05) * SR)))
    const levels = [0.5, 1.5, 2.02, 3.5].map(around)
    const stored = model.toStored(s.project).version
    // While it plays, then over the end of a loop.
    s.edit((p) => ({ ...p, loop: { on: true, start: 0.5, end: 2.5 } }))
    const { heard, tap, all } = await listen()
    s.mixer.meterNode.connect(tap)
    s.seek(0.5)
    await s.play()
    await sleep(1400)
    const faded = peak(all().slice(-Math.round(0.02 * SR)))
    await sleep(1200)
    s.edit((p) => edit.setPoints(p, id, 'volume', [{ time: 0, value: 0.5 }]))
    await sleep(600)
    const x = all()
    await s.stop()
    s.mixer.meterNode.disconnect(tap)
    s.edit((p) => edit.setPoints({ ...p, loop: { ...p.loop, on: false } }, id, 'volume', []))
    const back = await left()
    return { levels, stored, faded, jump: jump(x), after: peak(x.slice(-Math.round(0.1 * SR))), back: maxDiff(back, sine(100, 4, 0.4)) }
  })
  console.log(JSON.stringify(automated))
  // Peaks of 0.1 s windows: a window in a slope gives its highest end.
  const [full, half, gone, doubled] = automated.levels
  check(Math.abs(full - 0.4) < 0.01 && Math.abs(half - 0.22) < 0.01 && gone < 0.06 && Math.abs(doubled - 0.8) < 0.02 && automated.stored === 8, 'the volume follows its curve in an export')
  check(automated.faded < 0.25 && automated.jump < 0.02 && Math.abs(automated.after - 0.2) < 0.02, 'it follows it while playing, without a click, and changes at once')
  check(automated.back < 1e-6, 'without points, the mix is as before')

  const cuts = await page.evaluate(async () => {
    const wave = sine(100, 3, 0.5)
    await solo(wave)
    const s = studio
    const { id } = s.project.tracks[0].clips[0]
    const normal = jump(wave)
    const whole = await left()
    s.edit((p) => edit.splitClips(p, [id], 1.2345))
    const split = (await left()).every((v, i) => v === whole[i])
    s.edit((p) => edit.trimClip(p, id, 'start', 0.5025))
    s.edit((p) => edit.trimClip(p, p.tracks[0].clips[1].id, 'end', 2.5025))
    const trimmed = jump(await left())
    // Another recording in the middle: both sounds cross at each side.
    s.edit((p) => {
      const asset = Object.values(p.assets)[0]
      return edit.addClip(p, p.tracks[0].id, { assetId: asset.id, start: 1.5, offset: 0.5, duration: 0.5 })
    })
    const x = await left()
    const seam = x.slice(Math.round(1.49 * SR), Math.round(1.51 * SR))
    return { normal, split, trimmed, seams: jump(x), seam: peak(seam) }
  })
  console.log(JSON.stringify(cuts))
  check(cuts.split, 'splitting a clip changes nothing')
  check(cuts.trimmed < 3 * cuts.normal && cuts.seams < 3 * cuts.normal && cuts.seam > 0.45, 'cuts and seams do not click')

  // The live sound, where playback loops, stops and starts in the middle of a wave.
  const live = await page.evaluate(async () => {
    const s = studio
    await solo(sine(100, 3, 0.5))
    const { heard, tap, all } = await listen()
    s.mixer.bus.connect(tap)
    s.edit((p) => ({ ...p, loop: { on: true, start: 0.5025, end: 1.0075 } }))
    s.seek(0.5025)
    await s.play()
    await sleep(1500)
    await s.stop()
    await sleep(300)
    const x = all()
    // The browser makes sound in blocks: stop at many different moments of a block.
    s.edit((p) => ({ ...p, loop: { ...p.loop, on: false } }))
    const stops = []
    for (let n = 0; n < 30; n++) {
      heard.length = 0
      s.seek(0)
      await s.play()
      await sleep(200 + n * 1.7)
      await s.stop()
      await sleep(80)
      stops.push(jump(all()))
    }
    return { stops: Math.max(...stops), jump: jump(x), peak: peak(x), seconds: x.length / SR }
  })
  console.log(JSON.stringify(live))
  check(live.peak > 0.45 && live.jump < 0.03 && live.stops < 0.03, 'playing, looping and stopping do not click')

  const switched = await page.evaluate(async () => {
    const s = studio
    await solo(sine(100, 30, 0.5))
    const { id, effects } = s.project.tracks[0]
    const { heard, tap, all } = await listen()
    s.mixer.bus.connect(tap)
    await s.play()
    await sleep(500)
    // First a compressor that does nothing: only its insertion could be heard. Then real settings, each
    // effect alone, and next to another one that stays on.
    const { compressor, saturation, deEsser, gate } = effects
    const strong = { ...compressor, thresholdDb: -24, ratio: 4, makeupDb: 6 }
    const phases = [
      (on) => ({ compressor: { ...compressor, on, ratio: 1 } }),
      (on) => ({ compressor: { ...strong, on } }),
      (on) => ({ saturation: { ...saturation, on, drive: 0.6 } }),
      (on) => ({ deEsser: { ...deEsser, on } }),
      (on) => ({ gate: { ...gate, on: true, thresholdDb: -90 }, compressor: { ...strong, on }, saturation: { ...saturation, on: !on, drive: 0.6 } }),
      // Settings changed while it is on, as when choosing another style.
      (on) => ({ compressor: { ...strong, on: true, makeupDb: on ? 6 : 0 }, saturation: { ...saturation, on: true, drive: on ? 0.8 : 0.2 } }),
    ]
    const jumps = []
    for (const phase of phases) {
      heard.length = 0
      for (let n = 0; n < 30; n++) {
        s.edit((p) => edit.updateTrack(p, id, { effects: { ...effects, ...phase(n % 2 === 0) } }))
        await sleep(40 + (n % 7) * 9)
      }
      jumps.push(+jump(all()).toFixed(4))
    }
    const x = all()
    await s.stop()
    return { jumps, seconds: x.length / SR }
  })
  console.log(JSON.stringify(switched))
  check(switched.jumps[0] < 0.0075 && Math.max(...switched.jumps) < 0.03 && switched.seconds > 0.5, 'turning an effect on or off while playing does not click')

  const invalid = await page.evaluate(async () => {
    const bad = sine(440, 1, 0.3)
    bad[1000] = NaN
    bad[2000] = Infinity
    await solo(bad)
    const x = await left()
    return { finite: x.every(Number.isFinite), peak: peak(x) }
  })
  check(invalid.finite && Math.abs(invalid.peak - 0.3) < 0.01, 'invalid values in a file do not ruin the mix')

  const key = await page.evaluate(async () => {
    // D minor: Dm, Gm, A, Dm, under a voice that is left out of tune.
    const notes = [[50, 62, 65, 69], [55, 62, 67, 70], [57, 61, 64, 69], [50, 62, 65, 69]]
    const music = new Float32Array(SR * 8)
    notes.forEach((chord, i) => {
      for (const midi of chord) for (let k = 0; k < 2 * SR; k++) {
        const phase = (2 * Math.PI * 440 * 2 ** ((midi - 69) / 12) * k) / SR
        music[i * 2 * SR + k] += 0.05 * (Math.sin(phase) + Math.sin(2 * phase) / 2 + Math.sin(3 * phase) / 3) * Math.min(1, k / 500, (2 * SR - k) / 500)
      }
    })
    await solo(music)
    const song = await studio.findKey()
    const track = await studio.findKey(studio.project.tracks[0].id)
    studio.edit((p) => edit.setKey(p, song))
    const { tune } = studio.project.tracks[0]
    await studio.createProject()
    addVoice()
    return { song, track, tune, empty: await studio.findKey(studio.project.tracks[0].id) }
  })
  console.log(JSON.stringify(key))
  check([key.song, key.track, key.tune].every((k) => k?.key === 2 && k.scale === 'minor') && key.empty === null, 'the key of a song is found and applied')

  // The computer sleeps during a take, then while the studio waits for the end of one.
  const asleep = await page.evaluate(async () => {
    const s = studio
    await s.createProject()
    addVoice()
    await s.openMicrophone()
    while (s.ctx.currentTime < 0.5) await sleep(50)
    const seconds = []
    await s.record(s.project.tracks[0].id)
    await sleep(1500)
    await s.ctx.suspend()
    // The end of the take is written to the disk, which can be slow.
    for (let i = 0; i < 100 && s.state.recordingTrackId; i++) await sleep(30)
    const { recordingTrackId, playing, problem } = s.state
    seconds.push(s.project.tracks[0].takes[0]?.duration)
    await s.record(s.project.tracks[0].id)
    await sleep(1500)
    const real = s.ctx.suspend()
    await Promise.race([Promise.all([real, s.stop()]), sleep(3000).then(() => seconds.push('stuck'))])
    seconds.push(s.project.tracks[0].takes[1]?.duration)
    await s.record(s.project.tracks[0].id)
    await sleep(1500)
    await s.stop()
    seconds.push(s.project.tracks[0].takes[2]?.duration)
    return { recordingTrackId, playing, problem, seconds, state: s.state.recordingTrackId }
  })
  console.log(JSON.stringify(asleep))
  check(asleep.recordingTrackId === null && !asleep.playing && asleep.problem?.includes('interrupted'), 'a take ends when the computer sleeps, and says so')
  check(asleep.seconds.length === 3 && asleep.seconds.every((d) => d > 1 && d < 2) && asleep.state === null, 'the takes are kept, and the next one is clean')

  // Pitch correction in the headphones: a voice between A and A sharp, in C major.
  const ears = await page.evaluate(async () => {
    const s = studio
    await s.createProject()
    addVoice()
    const { ctx } = s
    const out = ctx.createMediaStreamDestination()
    const voice = new OscillatorNode(ctx, { type: 'sawtooth', frequency: 220 * 2 ** (0.4 / 12) })
    const level = new GainNode(ctx, { gain: 0.2 })
    voice.connect(level).connect(out)
    voice.start()
    const real = navigator.mediaDevices.getUserMedia
    navigator.mediaDevices.getUserMedia = async () => out.stream.clone()
    await s.openMicrophone()
    const { id, tune } = s.project.tracks[0]
    const tap = ctx.createScriptProcessor(4096, 1, 1)
    s.mixer.input(id).connect(tap).connect(ctx.destination)
    let heard = []
    tap.onaudioprocess = (e) => heard.push(...e.inputBuffer.getChannelData(0))
    const { findPitch } = await import('/src/studio/tune.ts')
    const pitch = async () => {
      await sleep(500)
      heard = []
      await sleep(700)
      const found = [...findPitch(Float32Array.from(heard), SR)].filter((p) => p > 0)
      return +(found.reduce((a, b) => a + b, 0) / found.length).toFixed(2)
    }
    s.setMonitoring(id)
    // What the browser says about its own delay moves a little: compare at the same moment.
    const delay = () => s.monitoringDelayMs - s.latencyMs(s.mic) - 66000 / SR
    const plain = [await pitch(), delay()]
    s.edit((p) => edit.updateTrack(p, id, { tune: { ...tune, on: true } }))
    const tuned = [await pitch(), delay()]
    s.edit((p) => edit.setKey(p, { key: 11, scale: 'major' })) // B major has A sharp, but no A.
    const other = await pitch()
    await s.record(id)
    await sleep(1500)
    await s.stop()
    s.edit((p) => edit.updateTrack(p, id, { tune }))
    const again = await pitch()
    s.canTuneLive = false // Its file could not be loaded.
    s.edit((p) => edit.updateTrack(p, id, { tune: { ...tune, on: true } }))
    const without = await pitch()
    s.setMonitoring(null)
    const take = findPitch(s.buffers.get(s.project.tracks[0].takes[0].assetId).getChannelData(0), SR).filter((p) => p > 0)
    s.closeMicrophone()
    navigator.mediaDevices.getUserMedia = real
    return { without, plain, tuned, other, again, recorded: take.reduce((a, b) => a + b, 0) / take.length }
  })
  console.log(JSON.stringify(ears))
  check(Math.abs(ears.plain[0] - 57.4) < 0.05 && Math.abs(ears.tuned[0] - 57) < 0.05 && Math.abs(ears.other - 58) < 0.05 && Math.abs(ears.again - 57.4) < 0.05 && Math.abs(ears.without - 57.4) < 0.05, 'singers hear the pitch correction, and its changes, at once')
  check(Math.abs(ears.recorded - 57.4) < 0.05 && Math.abs(ears.tuned[1] - ears.plain[1] - 3) < 0.5, 'the recording stays untouched, and the added delay is counted')

  // The files of this version are gone from the site.
  const updated = await page.evaluate(async () => {
    const s = studio
    await solo(sine(220, 1, 0.3))
    const { Worker } = window
    window.Worker = class extends Worker {
      constructor() {
        super('/missing.js', { type: 'module' })
      }
    }
    s.tuner.dismiss()
    const { id, tune } = s.project.tracks[0]
    s.edit((p) => edit.updateTrack(p, id, { tune: { ...tune, on: true } }))
    const refused = await s.render().then(() => null, (e) => e.message)
    window.Worker = Worker
    return { refused, retried: await s.render().then((b) => b.duration, (e) => e.message) }
  })
  console.log(JSON.stringify(updated))
  check(updated.refused?.includes('reload') && updated.retried === 1, 'an export never leaves out the pitch correction, and can be tried again')
} finally {
  clearInterval(hissTimer)
  noise.kill()
  await browser.close()
  await server.close()
  for (const m of modules.reverse()) pactl('unload-module', m)
}
process.exit(failed ? 1 : 0)
