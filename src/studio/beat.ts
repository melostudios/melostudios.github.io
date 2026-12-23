/**
 * The beat machine: a pattern of steps, and the drums that play it. Every sound is computed here,
 * so there is nothing to download and no license to respect. A beat is stored as its pattern only.
 */
export const STEPS_PER_BEAT = 4
/** Long enough for a whole song read from a MIDI file. */
export const MAX_STEPS = 8192

export const DRUMS = ['kick', 'snare', 'clap', 'hat', 'open', 'tom', 'rim', 'shaker'] as const
export type Drum = (typeof DRUMS)[number]

/** Projects store the name of a kit, not its sounds: never change a published kit, add another one. */
export const KITS = ['punch', 'deep', 'dust'] as const
export type Kit = (typeof KITS)[number]

export interface Row {
  /** Strength of each step, from 0 (silent) to 1. */
  steps: number[]
  level: number
}

export interface Beat {
  kit: Kit
  /** Delays every other step: 0 is straight, 1 is a full shuffle. */
  swing: number
  /** Number of steps before the pattern starts again. */
  length: number
  rows: Record<Drum, Row>
}

const forDrums = <T>(make: (drum: Drum) => T) => Object.fromEntries(DRUMS.map((d) => [d, make(d)])) as Record<Drum, T>

export function newBeat(length = 16): Beat {
  return { kit: 'punch', swing: 0, length, rows: forDrums(() => ({ steps: new Array<number>(length).fill(0), level: 1 })) }
}

export function setStep(beat: Beat, drum: Drum, step: number, strength: number): Beat {
  const row = beat.rows[drum]
  if (step < 0 || step >= beat.length || row.steps[step] === strength) return beat
  return { ...beat, rows: { ...beat.rows, [drum]: { ...row, steps: row.steps.map((s, i) => (i === step ? strength : s)) } } }
}

/** Makes the pattern longer by repeating it, or shorter by cutting its end. */
export function resizeBeat(beat: Beat, length: number): Beat {
  if (length === beat.length) return beat
  return {
    ...beat,
    length,
    rows: forDrums((d) => ({ ...beat.rows[d], steps: Array.from({ length }, (_, i) => beat.rows[d].steps[i % beat.length]) })),
  }
}

/** Rebuilds a beat from untrusted JSON. */
export function parseBeat(data: unknown): Beat {
  const raw = record(data)
  const length = Math.round(number(raw.length, 1, MAX_STEPS, 16))
  const rows = record(raw.rows)
  return {
    kit: KITS.find((k) => k === raw.kit) ?? 'punch',
    swing: number(raw.swing, 0, 1, 0),
    length,
    rows: forDrums((d) => {
      const row = record(rows[d])
      const steps = Array.isArray(row.steps) ? row.steps : []
      return { steps: Array.from({ length }, (_, i) => number(steps[i], 0, 1, 0)), level: number(row.level, 0, 2, 1) }
    }),
  }
}

const record = (v: unknown) => (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
const number = (v: unknown, min: number, max: number, otherwise: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : otherwise

export const stepSeconds = (tempo: number) => 60 / tempo / STEPS_PER_BEAT
export const beatSeconds = (beat: Beat, tempo: number) => beat.length * stepSeconds(tempo)

/** When a step sounds, in seconds from the start of the pattern. */
export const stepTime = (beat: Beat, step: number, tempo: number) =>
  (step + (step % 2 ? beat.swing / 3 : 0)) * stepSeconds(tempo)

/** Plays the beat again and again for `seconds`, in mono. */
export const renderBeat = (beat: Beat, tempo: number, seconds: number, sampleRate: number) =>
  repeat(renderOnce(beat, tempo, sampleRate, seconds), beatSeconds(beat, tempo), seconds, sampleRate)

/** Plays a sound every `period` seconds, for `seconds`. Its end may ring over the next one. */
export function repeat(once: Float32Array, period: number, seconds: number, sampleRate: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.round(seconds * sampleRate))
  for (let round = 0; round * period < seconds; round++) {
    const at = Math.round(round * period * sampleRate)
    const count = Math.min(once.length, out.length - at)
    for (let i = 0; i < count; i++) out[at + i] += once[i]
  }
  // The last sounds end with the pattern, without a click.
  const fade = Math.min(out.length, Math.round(0.005 * sampleRate))
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade
  return out
}

/** The pattern played once, until its last sound has faded. Sounds that start after `limit` seconds are left out. */
function renderOnce(beat: Beat, tempo: number, sampleRate: number, limit: number): Float32Array {
  const period = beatSeconds(beat, tempo)
  // The closed hat stops the open one, as on a real pair of cymbals.
  const closing = beat.rows.hat.level > 0 ? hits(beat, 'hat', tempo).map((h) => h.time) : []
  const played = DRUMS.flatMap((drum) => {
    const { level } = beat.rows[drum]
    if (level === 0) return []
    const sound = drumSound(beat.kit, drum, sampleRate)
    return hits(beat, drum, tempo).filter((h) => h.time < limit).map(({ time, strength }) => {
      const next = drum === 'open' && closing.length ? (closing.find((c) => c > time) ?? closing[0] + period) - time : Infinity
      return { sound, gain: level * strength, at: Math.round(time * sampleRate), count: Math.min(sound.length, Math.round(next * sampleRate)) }
    })
  })
  const out = new Float32Array(played.reduce((end, h) => Math.max(end, h.at + h.count), 0))
  for (const { sound, gain, at, count } of played) {
    const fade = count < sound.length ? Math.min(count, Math.round(0.005 * sampleRate)) : 1
    for (let i = 0; i < count; i++) out[at + i] += sound[i] * gain * Math.min(1, (count - i) / fade)
  }
  return out
}

const hits = (beat: Beat, drum: Drum, tempo: number) =>
  beat.rows[drum].steps.flatMap((strength, step) => (strength > 0 ? [{ time: stepTime(beat, step, tempo), strength }] : []))

// --- Drums ---------------------------------------------------------------------------------------

interface Character {
  kick: { from: number; to: number; drop: number; decay: number; click: number }
  snare: { tone: number; decay: number; noise: number }
  hat: { decay: number; open: number }
  tom: number
  /** Everything above this frequency is softened. */
  ceiling: number
  drive: number
}

const CHARACTERS: Record<Kit, Character> = {
  punch: { kick: { from: 190, to: 52, drop: 0.028, decay: 0.16, click: 0.35 }, snare: { tone: 190, decay: 0.09, noise: 0.9 }, hat: { decay: 0.022, open: 0.16 }, tom: 120, ceiling: 20000, drive: 1.4 },
  deep: { kick: { from: 130, to: 43, drop: 0.045, decay: 0.42, click: 0.08 }, snare: { tone: 170, decay: 0.12, noise: 0.7 }, hat: { decay: 0.03, open: 0.24 }, tom: 90, ceiling: 16000, drive: 1.1 },
  dust: { kick: { from: 150, to: 58, drop: 0.022, decay: 0.12, click: 0.2 }, snare: { tone: 210, decay: 0.075, noise: 1 }, hat: { decay: 0.018, open: 0.12 }, tom: 135, ceiling: 6000, drive: 2.6 },
}

/** Loudest point of each drum: a plain pattern is balanced, and leaves room for a voice on top. */
const PEAKS: Record<Drum, number> = { kick: 0.4, snare: 0.28, clap: 0.23, hat: 0.1, open: 0.11, tom: 0.25, rim: 0.18, shaker: 0.08 }

const sounds = new Map<string, Float32Array<ArrayBuffer>>()

/** One hit of a drum. Kept in memory: a beat plays the same few sounds hundreds of times. */
export function drumSound(kit: Kit, drum: Drum, sampleRate: number): Float32Array<ArrayBuffer> {
  const name = `${kit} ${drum} ${sampleRate}`
  let sound = sounds.get(name)
  if (!sound) sounds.set(name, (sound = makeDrum(CHARACTERS[kit], drum, sampleRate)))
  return sound
}

function makeDrum(kit: Character, drum: Drum, rate: number): Float32Array<ArrayBuffer> {
  const raw = synthesize(kit, drum, rate)
  const soften = onePole(Math.min(kit.ceiling, rate * 0.45), rate)
  let peak = 0
  for (let i = 0; i < raw.length; i++) {
    raw[i] = soften(Math.tanh(raw[i] * kit.drive))
    peak = Math.max(peak, Math.abs(raw[i]))
  }
  const fade = Math.round(0.01 * rate)
  for (let i = 0; i < raw.length; i++) raw[i] *= (PEAKS[drum] / peak) * Math.min(1, (raw.length - 1 - i) / fade)
  return raw
}

function synthesize(kit: Character, drum: Drum, rate: number): Float32Array<ArrayBuffer> {
  const noise = randomNoise()
  const fill = (seconds: number, at: (t: number) => number) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => at(i / rate))
  const decay = (t: number, time: number) => Math.exp(-t / time)
  // A pitch that falls from one note to another, as a skin does when it is hit.
  const falling = (from: number, to: number, drop: number) => (t: number) =>
    Math.sin(2 * Math.PI * (to * t + (from - to) * drop * (1 - Math.exp(-t / drop))))

  switch (drum) {
    case 'kick': {
      const { from, to, drop, decay: length, click } = kit.kick
      const body = falling(from, to, drop)
      const tick = onePole(4000, rate)
      return fill(length * 6, (t) => body(t) * decay(t, length) + tick(noise()) * click * decay(t, 0.003))
    }
    case 'tom': {
      const body = falling(kit.tom * 1.7, kit.tom, 0.05)
      return fill(1, (t) => body(t) * decay(t, 0.15))
    }
    case 'snare': {
      const { tone, decay: length, noise: amount } = kit.snare
      const body = falling(tone * 1.6, tone, 0.012)
      const wires = highPass(1400, rate)
      return fill(length * 7, (t) => body(t) * 0.7 * decay(t, 0.06) + wires(noise()) * amount * decay(t, length))
    }
    case 'clap': {
      const low = highPass(900, rate)
      const high = onePole(3800, rate)
      // Several hands, never quite together.
      return fill(0.6, (t) => {
        const hands = [0, 0.011, 0.023].reduce((sum, at) => sum + (t >= at ? decay(t - at, 0.004) : 0), 0)
        return high(low(noise())) * (hands + (t >= 0.031 ? decay(t - 0.031, 0.075) : 0))
      })
    }
    case 'hat':
    case 'open': {
      const thin = highPass(7000, rate)
      const partials = [4127, 5321, 6143, 7411, 8623, 10177].filter((f) => f < rate / 2)
      const length = drum === 'hat' ? kit.hat.decay : kit.hat.open
      return fill(length * 7, (t) =>
        thin(noise() * 0.8 + partials.reduce((sum, f) => sum + Math.sin(2 * Math.PI * f * t), 0) * 0.22) * decay(t, length))
    }
    case 'rim':
      return fill(0.12, (t) => (Math.sin(2 * Math.PI * 1710 * t) + 0.7 * Math.sin(2 * Math.PI * 487 * t)) * decay(t, 0.011) + noise() * 0.3 * decay(t, 0.002))
    case 'shaker': {
      const thin = highPass(5200, rate)
      return fill(0.22, (t) => thin(noise()) * Math.min(1, t / 0.018) * decay(Math.max(0, t - 0.018), 0.032))
    }
  }
}

/** The same noise every time, so that a beat sounds the same after it is reopened. */
function randomNoise(): () => number {
  let seed = 0x9e3779b9
  return () => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return seed / 0x80000000
  }
}

function onePole(hz: number, rate: number): (x: number) => number {
  const k = 1 - Math.exp((-2 * Math.PI * hz) / rate)
  let y = 0
  return (x) => (y += k * (x - y))
}

function highPass(hz: number, rate: number): (x: number) => number {
  const first = onePole(hz, rate)
  const second = onePole(hz, rate)
  return (x) => {
    const y = x - first(x)
    return y - second(y)
  }
}
