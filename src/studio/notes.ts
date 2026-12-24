/**
 * Instruments: notes on a grid of beats, and the synthesizers that play them. As with the beat
 * machine, only the notes are stored; the sound is computed here.
 */

import { addSampleNote, parseSample, SAMPLE_RELEASE, sampleSpeed, type Sample } from './sample'

/** Projects store the name of an instrument, not its sound: never change a published one, add another. */
export const INSTRUMENTS = ['keys', 'organ', 'bells', 'pluck', 'pad', 'lead', 'bass', 'sample'] as const
export type Instrument = (typeof INSTRUMENTS)[number]

export const LOWEST = 21
export const HIGHEST = 108
/** Beats: long enough for a whole song read from a MIDI file. */
export const MAX_PART = 2048
export const MAX_NOTES = 20000
export const SHORTEST_NOTE = 1 / 16

export interface Note {
  /** MIDI number: 60 is middle C. */
  pitch: number
  /** In beats from the start of the part, like `length`. */
  start: number
  length: number
  /** 0 to 1. */
  strength: number
}

export interface Part {
  instrument: Instrument
  /** What the keys play when the instrument is `sample`. */
  sample?: Sample
  /** Beats before the part starts again. */
  length: number
  notes: Note[]
}

export const newPart = (length = 16): Part => ({ instrument: 'keys', length, notes: [] })

const SAME = 1e-6
const byStart = (a: Note, b: Note) => a.start - b.start || a.pitch - b.pitch

/** Adds notes. One key plays one note at a time: earlier notes of the same pitch are shortened or replaced. */
export function addNotes(part: Part, added: Note[]): Part {
  // The notes of each key, in order. They never overlap, so only the neighbors of a new note may change.
  const keys = new Map<number, Note[]>()
  const keyOf = (pitch: number) => {
    const key = keys.get(pitch) ?? []
    keys.set(pitch, key)
    return key
  }
  for (const n of part.notes) keyOf(n.pitch).push(n)
  let changed = false
  for (const raw of added) {
    const note = fit(raw, part.length)
    if (!note) continue
    const key = keyOf(note.pitch)
    const end = note.start + note.length
    let first = 0
    for (let last = key.length; first < last; ) {
      const middle = (first + last) >> 1
      if (key[middle].start + key[middle].length > note.start + SAME) last = middle
      else first = middle + 1
    }
    let next = first
    while (next < key.length && key[next].start < end - SAME) next++
    const length = next > first ? note.start - key[first].start : 0
    const shortened = length >= SHORTEST_NOTE ? [{ ...key[first], length }] : []
    key.splice(first, next - first, ...shortened, note)
    changed = true
  }
  return changed ? { ...part, notes: [...keys.values()].flat().sort(byStart).slice(0, MAX_NOTES) } : part
}

const place = (n: Note) => Math.round(n.start / SAME) * 128 + n.pitch

export function removeNotes(part: Part, removed: Note[]): Part {
  const places = new Set(removed.map(place))
  return { ...part, notes: part.notes.filter((n) => !places.has(place(n))) }
}

/** Replaces notes with changed versions, as at the end of a drag. */
export const changeNotes = (part: Part, before: Note[], change: (n: Note) => Note): Part => addNotes(removeNotes(part, before), before.map(change))

/** Moves the start and the end of every note to the nearest line of a grid, in beats. */
export function snapNotes(part: Part, grid: number): Part {
  const line = (beat: number) => Math.round(beat / grid) * grid
  return addNotes({ ...part, notes: [] }, part.notes.map((n) => {
    const start = Math.min(line(n.start), Math.max(0, part.length - grid))
    return { ...n, start, length: Math.max(grid, line(n.start + n.length) - start) }
  }))
}

/** Makes the part longer by repeating it, or shorter by cutting its end. */
export function resizePart(part: Part, length: number): Part {
  const notes: Note[] = []
  for (let from = 0; from < length && notes.length < MAX_NOTES; from += part.length) {
    for (const n of part.notes) {
      const note = fit({ ...n, start: n.start + from }, length)
      if (note) notes.push(note)
    }
  }
  return { ...part, length, notes: notes.slice(0, MAX_NOTES) }
}

/** Keeps a note inside its part, or drops it. */
function fit(n: Note, length: number): Note | null {
  const start = Math.max(0, n.start)
  const kept = Math.min(Math.max(SHORTEST_NOTE, n.length), length - start)
  if (kept < SHORTEST_NOTE) return null
  return { pitch: Math.min(HIGHEST, Math.max(LOWEST, Math.round(n.pitch))), start, length: kept, strength: Math.min(1, Math.max(0.05, n.strength)) }
}

/** Rebuilds a part from untrusted JSON. */
export function parsePart(data: unknown): Part {
  const raw = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
  const number = (v: unknown, otherwise: number) => (typeof v === 'number' && Number.isFinite(v) ? v : otherwise)
  const length = Math.min(MAX_PART, Math.max(1, number(raw.length, 16)))
  const notes = (Array.isArray(raw.notes) ? raw.notes.slice(0, MAX_NOTES) : []).map((n: unknown) => {
    const v = (typeof n === 'object' && n !== null ? n : {}) as Record<string, unknown>
    return { pitch: number(v.pitch, 60), start: number(v.start, 0), length: number(v.length, 1), strength: number(v.strength, 0.8) }
  })
  const sample = parseSample(raw.sample)
  return addNotes({ instrument: INSTRUMENTS.find((i) => i === raw.instrument) ?? 'keys', length, notes: [], ...(sample && { sample }) }, notes)
}

export const partSeconds = (part: Part, tempo: number) => (part.length * 60) / tempo

/** The part played once, with room for its last note to fade. Stops after `limit` seconds, if it is longer. */
export function renderPart(part: Part, tempo: number, sampleRate: number, limit = Infinity, sound?: Float32Array): Float32Array<ArrayBuffer> {
  // The lowest key plays a sample slowest, and so longest.
  const ringing = part.sample?.whole && sound ? part.notes.reduce((longest, n) => Math.max(longest, sound.length / sampleRate / sampleSpeed(n.pitch, part.sample!.root)), 0) : 0
  const seconds = Math.min(limit, partSeconds(part, tempo)) + Math.max(releaseOf(part.instrument) * 5, Math.min(ringing, LONGEST_KEY))
  const out = new Float32Array(Math.ceil(seconds * sampleRate) + 2)
  mixNotes(out, part, part.notes, tempo, sampleRate, 1, sound)
  return out
}

/**
 * Turns the sound of `before` into the sound of `after`, by taking out the notes that left and adding
 * those that came. In a long song, moving one note is then immediate. False if all must be computed again.
 */
export function updatePart(out: Float32Array, before: Part, after: Part, tempo: number, sampleRate: number, sound?: Float32Array): boolean {
  if (before.instrument !== after.instrument || before.length !== after.length || before.sample !== after.sample) return false
  // A whole sound may ring past the end of what was computed before.
  if (after.sample?.whole) return false
  const old = new Set(before.notes)
  const now = new Set(after.notes)
  const left = before.notes.filter((n) => !now.has(n))
  const came = after.notes.filter((n) => !old.has(n))
  if (left.length + came.length > after.notes.length / 2) return false
  mixNotes(out, before, left, tempo, sampleRate, -1, sound)
  mixNotes(out, after, came, tempo, sampleRate, 1, sound)
  return true
}

function mixNotes(out: Float32Array, { instrument, sample }: Part, notes: Note[], tempo: number, sampleRate: number, sign: 1 | -1, sound?: Float32Array) {
  const beat = (60 / tempo) * sampleRate
  // Key after key, so that each one is computed only once, however long the song is.
  const sorted = [...notes].sort((a, b) => a.pitch - b.pitch)
  for (const n of sorted) {
    const [at, length, gain] = [Math.round(n.start * beat), Math.round(n.length * beat), sign * loudness(n.strength)]
    if (instrument !== 'sample') addNote(out, at, instrument, n.pitch, length, sampleRate, gain)
    // Without its sound, as when a file is missing, a sampler is silent.
    else if (sample && sound && at < out.length) addSampleNote(out, at, sound, sampleSpeed(n.pitch, sample.root), length, sampleRate, sample.whole, gain)
  }
}

export const loudness = (strength: number) => 0.3 + 0.7 * strength

// --- Synthesizers --------------------------------------------------------------------------------

interface Voice {
  attack: number
  /** Time constants. A `sustain` of 0 lets the note die away while it is held. */
  decay: number
  sustain: number
  release: number
  /** Low enough for a chord played with both hands to leave room for a voice. */
  level: number
  /** Makes the sound of one note, sample after sample. `held` is the length of the note. */
  start: (hz: number, rate: number) => (t: number) => number
}

const { sin, exp, PI } = Math
const TURN = 2 * PI

type Synth = Exclude<Instrument, 'sample'>

const VOICES: Record<Synth, Voice> = {
  keys: {
    attack: 0.002, decay: 1.4, sustain: 0, release: 0.09, level: 0.15,
    start: (hz) => {
      const bright = Math.min(1.4, 330 / hz)
      return (t) => {
        const w = TURN * hz * t
        return sin(w + bright * exp(-t / 0.7) * sin(w)) + 0.16 * exp(-t / 0.05) * (hz < 1400 ? sin(9 * w) : 0)
      }
    },
  },
  organ: {
    attack: 0.006, decay: 1, sustain: 1, release: 0.03, level: 0.085,
    start: (hz, rate) => {
      // Every pipe is a multiple of the lowest: one turn of the whole sound fits in a table.
      const pipes = [[1, 0.6], [2, 1], [4, 0.6], [6, 0.35], [8, 0.3], [12, 0.12], [16, 0.12]].filter(([n]) => (n * hz) / 2 < rate * 0.45)
      const size = 4096
      const table = Float32Array.from({ length: size + 1 }, (_, i) => pipes.reduce((sum, [n, gain]) => sum + gain * sin((TURN * n * i) / size), 0))
      return (t) => {
        const x = ((((hz / 2) * t + 0.01 * sin(TURN * 6.2 * t) + 1) % 1) * size)
        const i = Math.floor(x)
        return table[i] + (x - i) * (table[i + 1] - table[i])
      }
    },
  },
  bells: {
    attack: 0.001, decay: 1.6, sustain: 0, release: 0.5, level: 0.12,
    start: (hz) => (t) => sin(TURN * hz * t + Math.min(2, 900 / hz) * exp(-t / 0.6) * sin(TURN * hz * 3.5 * t)) + 0.3 * sin(TURN * hz * 2 * t) * exp(-t / 0.3),
  },
  pluck: {
    attack: 0.001, decay: 3, sustain: 0, release: 0.06, level: 0.225,
    start: (hz, rate) => {
      // A burst of noise that goes round and loses its brightness, as a string does.
      const period = rate / hz - 0.5
      const line = new Float32Array(Math.ceil(period) + 2)
      let seed = 1
      let smooth = 0
      for (let i = 0; i < line.length; i++) {
        seed = (seed * 16807) % 2147483647
        smooth += 0.5 * (seed / 1073741823.5 - 1 - smooth)
        line[i] = smooth
      }
      const loss = exp(-6 / (hz * 2.2 * Math.min(1, 440 / hz + 0.25)))
      let write = 0
      let last = 0
      return () => {
        let from = write - period
        if (from < 0) from += line.length
        const i = Math.floor(from)
        const a = line[i % line.length]
        const now = a + (from - i) * (line[(i + 1) % line.length] - a)
        const next = loss * 0.5 * (now + last)
        last = now
        line[write] = next
        write = (write + 1) % line.length
        return now
      }
    },
  },
  pad: {
    attack: 0.35, decay: 1, sustain: 1, release: 0.45, level: 0.1,
    start: (hz, rate) => {
      const saws = [saw(hz * 0.995, rate, 0.1), saw(hz, rate, 0.6), saw(hz * 1.005, rate, 0.3)]
      const soft = lowPass(rate)
      return (t) => soft(0.7 * saws[0]() + saws[1]() + 0.7 * saws[2](), () => Math.min(5000, 3 * hz + 500 + 200 * sin(TURN * 0.3 * t)))
    },
  },
  lead: {
    attack: 0.008, decay: 0.3, sustain: 0.75, release: 0.07, level: 0.13,
    start: (hz, rate) => {
      const a = saw(hz, rate, 0)
      const b = saw(hz * 1.002, rate, 0.5)
      const soft = lowPass(rate)
      return (t) => soft(a() - 0.5 * b(), () => Math.min(9000, hz * (4 + 5 * exp(-t / 0.12)) + 800))
    },
  },
  bass: {
    attack: 0.004, decay: 0.5, sustain: 0.6, release: 0.05, level: 0.21,
    start: (hz, rate) => {
      const body = saw(hz, rate, 0)
      const soft = lowPass(rate)
      return (t) => 0.8 * sin(TURN * hz * t) + soft(body(), () => Math.min(4000, 180 + hz * (1.5 + 8 * exp(-t / 0.11))))
    },
  },
}

/** A sawtooth without the harsh reflections of a naive one: its jump is rounded over two samples. */
function saw(hz: number, rate: number, phase: number): () => number {
  const step = hz / rate
  return () => {
    let v = 2 * phase - 1
    if (phase < step) {
      const x = phase / step
      v -= 2 * x - x * x - 1
    } else if (phase > 1 - step) {
      const x = (phase - 1) / step
      v -= x * x + 2 * x + 1
    }
    phase += step
    if (phase >= 1) phase -= 1
    return v
  }
}

/** Two gentle low-pass filters in a row, whose frequency may move. */
function lowPass(rate: number): (x: number, hz: () => number) => number {
  let a = 0
  let b = 0
  let k = 0
  let count = 0
  return (x, hz) => {
    // Nobody hears the frequency move sixteen samples at a time.
    if (count++ % 16 === 0) k = 1 - exp((-TURN * hz()) / rate)
    a += k * (x - a)
    return (b += k * (a - b))
  }
}

/** Keys held down, by instrument and pitch. A longer version replaces a shorter one. */
const tones = new Map<string, Float32Array<ArrayBuffer>>()
let cached = 0
/** In seconds. A note held longer ends there. */
export const LONGEST_KEY = 30
/** About 120 MB. */
const CACHE_SAMPLES = 30e6

/** Time constant of the end of a note, in seconds. */
export const releaseOf = (instrument: Instrument) => (instrument === 'sample' ? SAMPLE_RELEASE : VOICES[instrument].release)
const releaseSamples = (instrument: Synth, rate: number) => Math.round(releaseOf(instrument) * 5 * rate)

/** A key held for at least `samples`. Kept in memory: the notes of a song share a few dozen keys. */
export function heldKey(instrument: Synth, pitch: number, samples: number, rate: number): Float32Array<ArrayBuffer> {
  const name = `${instrument} ${pitch} ${rate}`
  const known = tones.get(name)
  if (known && known.length >= samples) return known
  const { attack, decay, sustain, level, start } = VOICES[instrument]
  const next = start(440 * 2 ** ((pitch - 69) / 12), rate)
  const longest = LONGEST_KEY * rate + releaseSamples(instrument, rate)
  const out = new Float32Array(Math.max(samples, Math.min(longest, rate * 2 ** Math.max(0, Math.ceil(Math.log2(samples / rate))))))
  const fading = exp(-1 / (decay * rate))
  let above = 1 - sustain
  for (let i = 0; i < out.length; i++) {
    const t = i / rate
    out[i] = next(t) * level * (t < attack ? t / attack : 1) * (sustain + above)
    above *= fading
  }
  if (cached + out.length > CACHE_SAMPLES) {
    tones.clear()
    cached = 0
  }
  tones.set(name, out)
  cached += out.length
  return out
}

/** Adds one note to a recording: the key held, then released. */
function addNote(out: Float32Array, at: number, instrument: Synth, pitch: number, length: number, rate: number, gain: number) {
  if (at >= out.length) return
  const held = Math.min(length, LONGEST_KEY * rate, out.length - at)
  const tail = releaseSamples(instrument, rate)
  const key = heldKey(instrument, pitch, held + tail, rate)
  for (let i = 0; i < held; i++) out[at + i] += key[i] * gain
  const falling = exp(-1 / (releaseOf(instrument) * rate))
  const last = Math.round(0.01 * rate)
  let left = gain
  const count = Math.min(tail, out.length - at - held)
  for (let i = 0; i < count; i++) {
    // The very end goes to zero, without a click.
    out[at + held + i] += key[held + i] * left * Math.min(1, (tail - 1 - i) / last)
    left *= falling
  }
}
