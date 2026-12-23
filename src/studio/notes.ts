/**
 * Instruments: notes on a grid of beats, and the synthesizers that play them. As with the beat
 * machine, only the notes are stored; the sound is computed here.
 */

/** Projects store the name of an instrument, not its sound: never change a published one, add another. */
export const INSTRUMENTS = ['keys', 'organ', 'bells', 'pluck', 'pad', 'lead', 'bass'] as const
export type Instrument = (typeof INSTRUMENTS)[number]

export const LOWEST = 21
export const HIGHEST = 108
/** Beats. */
export const MAX_PART = 256
export const MAX_NOTES = 4000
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
  /** Beats before the part starts again. */
  length: number
  notes: Note[]
}

export const newPart = (length = 16): Part => ({ instrument: 'keys', length, notes: [] })

const sameNote = (a: Note, b: Note) => a.pitch === b.pitch && Math.abs(a.start - b.start) < 1e-6

/** Adds notes. One key plays one note at a time: earlier notes of the same pitch are shortened or replaced. */
export function addNotes(part: Part, added: Note[]): Part {
  let notes = part.notes
  for (const raw of added) {
    const note = fit(raw, part.length)
    if (!note) continue
    const end = note.start + note.length
    notes = notes.flatMap((n) => {
      if (n.pitch !== note.pitch || n.start >= end - 1e-6 || n.start + n.length <= note.start + 1e-6) return [n]
      const length = note.start - n.start
      return length >= SHORTEST_NOTE ? [{ ...n, length }] : []
    })
    notes = [...notes, note]
  }
  return notes === part.notes ? part : { ...part, notes: notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch).slice(0, MAX_NOTES) }
}

export const removeNotes = (part: Part, removed: Note[]): Part =>
  ({ ...part, notes: part.notes.filter((n) => !removed.some((r) => sameNote(n, r))) })

/** Replaces notes with changed versions, as at the end of a drag. */
export const changeNotes = (part: Part, before: Note[], change: (n: Note) => Note): Part => addNotes(removeNotes(part, before), before.map(change))

/** Makes the part longer by repeating it, or shorter by cutting its end. */
export function resizePart(part: Part, length: number): Part {
  const notes: Note[] = []
  for (let from = 0; from < length; from += part.length) {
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
  const notes = (Array.isArray(raw.notes) ? raw.notes.slice(0, MAX_NOTES) : []).flatMap((n: unknown) => {
    const v = (typeof n === 'object' && n !== null ? n : {}) as Record<string, unknown>
    const note = fit({ pitch: number(v.pitch, 60), start: number(v.start, 0), length: number(v.length, 1), strength: number(v.strength, 0.8) }, length)
    return note ? [note] : []
  })
  return { instrument: INSTRUMENTS.find((i) => i === raw.instrument) ?? 'keys', length, notes }
}

export const partSeconds = (part: Part, tempo: number) => (part.length * 60) / tempo

/** The part played once, until its last note has faded. */
export function renderPart(part: Part, tempo: number, sampleRate: number): Float32Array<ArrayBuffer> {
  const beat = 60 / tempo
  const played = part.notes.map((n) => ({
    sound: noteSound(part.instrument, n.pitch, n.length * beat, sampleRate), at: Math.round(n.start * beat * sampleRate), gain: 0.3 + 0.7 * n.strength,
  }))
  const out = new Float32Array(played.reduce((end, p) => Math.max(end, p.at + p.sound.length), 0))
  for (const { sound, at, gain } of played) for (let i = 0; i < sound.length; i++) out[at + i] += sound[i] * gain
  return out
}

// --- Synthesizers --------------------------------------------------------------------------------

interface Voice {
  attack: number
  /** Time constants. A `sustain` of 0 lets the note die away while it is held. */
  decay: number
  sustain: number
  release: number
  level: number
  /** Makes the sound of one note, sample after sample. `held` is the length of the note. */
  start: (hz: number, rate: number) => (t: number) => number
}

const { sin, exp, PI } = Math
const TURN = 2 * PI

const VOICES: Record<Instrument, Voice> = {
  keys: {
    attack: 0.002, decay: 1.4, sustain: 0, release: 0.09, level: 0.3,
    start: (hz) => {
      const bright = Math.min(1.4, 330 / hz)
      return (t) => {
        const w = TURN * hz * t
        return sin(w + bright * exp(-t / 0.7) * sin(w)) + 0.16 * exp(-t / 0.05) * (hz < 1400 ? sin(9 * w) : 0)
      }
    },
  },
  organ: {
    attack: 0.006, decay: 1, sustain: 1, release: 0.03, level: 0.17,
    start: (hz, rate) => {
      const pipes = [[0.5, 0.6], [1, 1], [2, 0.6], [3, 0.35], [4, 0.3], [6, 0.12], [8, 0.12]].filter(([n]) => n * hz < rate * 0.45)
      return (t) => {
        const w = TURN * hz * t + 0.12 * sin(TURN * 6.2 * t)
        let sum = 0
        for (const [n, gain] of pipes) sum += gain * sin(n * w)
        return sum
      }
    },
  },
  bells: {
    attack: 0.001, decay: 1.6, sustain: 0, release: 0.5, level: 0.24,
    start: (hz) => (t) => sin(TURN * hz * t + Math.min(2, 900 / hz) * exp(-t / 0.6) * sin(TURN * hz * 3.5 * t)) + 0.3 * sin(TURN * hz * 2 * t) * exp(-t / 0.3),
  },
  pluck: {
    attack: 0.001, decay: 3, sustain: 0, release: 0.06, level: 0.45,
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
    attack: 0.35, decay: 1, sustain: 1, release: 0.45, level: 0.2,
    start: (hz, rate) => {
      const saws = [saw(hz * 0.995, rate, 0.1), saw(hz, rate, 0.6), saw(hz * 1.005, rate, 0.3)]
      const soft = lowPass(rate)
      return (t) => soft(0.7 * saws[0]() + saws[1]() + 0.7 * saws[2](), Math.min(5000, 3 * hz + 500 + 200 * sin(TURN * 0.3 * t)))
    },
  },
  lead: {
    attack: 0.008, decay: 0.3, sustain: 0.75, release: 0.07, level: 0.26,
    start: (hz, rate) => {
      const a = saw(hz, rate, 0)
      const b = saw(hz * 1.002, rate, 0.5)
      const soft = lowPass(rate)
      return (t) => soft(a() - 0.5 * b(), Math.min(9000, hz * (4 + 5 * exp(-t / 0.12)) + 800))
    },
  },
  bass: {
    attack: 0.004, decay: 0.5, sustain: 0.6, release: 0.05, level: 0.42,
    start: (hz, rate) => {
      const body = saw(hz, rate, 0)
      const soft = lowPass(rate)
      return (t) => 0.8 * sin(TURN * hz * t) + soft(body(), Math.min(4000, 180 + hz * (1.5 + 8 * exp(-t / 0.11))))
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
function lowPass(rate: number): (x: number, hz: number) => number {
  let a = 0
  let b = 0
  return (x, hz) => {
    const k = 1 - exp((-TURN * hz) / rate)
    a += k * (x - a)
    return (b += k * (a - b))
  }
}

const sounds = new Map<string, Float32Array<ArrayBuffer>>()
let cached = 0
/** About 80 MB. */
const CACHE_SAMPLES = 20e6

/** One note, with its release. Kept in memory, so that an edit only computes the notes it changes. */
export function noteSound(instrument: Instrument, pitch: number, seconds: number, rate: number): Float32Array<ArrayBuffer> {
  const held = Math.round(seconds * rate)
  const name = `${instrument} ${pitch} ${held} ${rate}`
  const known = sounds.get(name)
  if (known) return known
  const { attack, decay, sustain, release, level, start } = VOICES[instrument]
  const next = start(440 * 2 ** ((pitch - 69) / 12), rate)
  const envelope = (t: number) => Math.min(1, t / attack) * (sustain + (1 - sustain) * exp(-t / decay))
  const out = new Float32Array(held + Math.round(release * 5 * rate))
  const atRelease = envelope(held / rate)
  for (let i = 0; i < out.length; i++) {
    const t = i / rate
    // The very end of the release goes to zero, without a click.
    const gain = i < held ? envelope(t) : atRelease * exp((held - i) / rate / release) * Math.min(1, (out.length - 1 - i) / (0.01 * rate))
    out[i] = next(t) * gain * level
  }
  if (cached + out.length > CACHE_SAMPLES) {
    sounds.clear()
    cached = 0
  }
  sounds.set(name, out)
  cached += out.length
  return out
}
