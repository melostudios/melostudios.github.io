import type { Note } from './notes'
import { findPitch } from './tune'

/**
 * Writes down the notes of a melody, sung or played one note at a time.
 *
 * 1. `findPitch` gives the pitch every 5 ms. A voice glides, trembles and starts a little under its
 *    notes, so rounding each value would give dozens of notes that nobody meant to sing.
 * 2. `followNotes` finds the simplest series of notes that explains the whole curve (Viterbi): a new
 *    note must be worth it.
 * 3. A note sung again on the same pitch, as in "la la la", shows as a dip in the loudness.
 */

const HOP_S = 0.005
const FRAMES = 1 / HOP_S
/** What one more note costs. Higher means fewer notes, and fast runs that get lost. */
const NEW_NOTE = 14
/** How far a frame may be from its note, in semitones, before it stops mattering. */
const FAR = 1.5
/** Above this speed, in semitones per second, the voice is on its way to a note rather than on it. */
const GLIDE = 12
const SHORTEST_S = 0.07
/** More tolerant than pitch correction: a hoarse or low voice still sings a note. */
const BLUR = 0.3
/** A hole in the pitch shorter than this belongs to the note. */
const BRIDGE_S = 0.04
/** How much the loudness must dip, in decibels, to hear the same note sung again. */
const DIP_DB = 6
const DIP_WITHIN_S = 0.12
/** How fast the brightness must rise, in decibels in 30 ms, to hear a string or a key struck again. */
const ATTACK_DB = 8
/** The loudness tells better than the pitch when a note begins, up to this much earlier. */
const EARLY_S = 0.04
const EARLY_DB = 12
/** Many notes are reached from just below or above. Shorter than this, the approach is not a note. */
const APPROACH_S = 0.12
/** What is this far below the loud parts is the sound of the headphones, or of the room. */
const QUIET_DB = 35

export interface SungNote {
  /** MIDI number: 60 is middle C. */
  pitch: number
  /** In seconds, like `length`. */
  start: number
  length: number
  /** 0 to 1. */
  strength: number
}

export interface Melody {
  notes: SungNote[]
  /** 0 to 1: how much of the sound has a clear pitch. Low for chords, drums, speech or a whole song. */
  clarity: number
}

/** One note, in frames. */
interface Stretch {
  pitch: number
  from: number
  to: number
}

export function findMelody(samples: Float32Array, sampleRate: number): Melody {
  // A damaged file may hold values that are not numbers, which would spread to everything after them.
  if (!samples.every(Number.isFinite)) samples = samples.map((v) => (Number.isFinite(v) ? v : 0))
  const pitch = findPitch(samples, sampleRate, BLUR)
  const level = loudness(samples, sampleRate, pitch.length)
  // Differences between neighbouring samples keep the high frequencies.
  const bright = loudness(samples.map((v, i) => v - (samples[i - 1] ?? 0)), sampleRate, pitch.length)
  const audible = [...level].filter((v) => v > -70).sort((a, b) => a - b)
  if (!audible.length) return { notes: [], clarity: 0 }
  const floor = audible[Math.floor(audible.length * 0.95)] - QUIET_DB
  let loud = 0
  let clear = 0
  for (let i = 0; i < pitch.length; i++) {
    if (level[i] < floor) pitch[i] = 0
    else loud++
    if (pitch[i]) clear++
  }

  const found: Stretch[] = []
  const parts = sungParts(pitch)
  const offset = tuning(pitch, parts.flatMap(([from, to]) => followNotes(pitch, from, to, 0)))
  for (const [from, to] of parts) {
    for (const note of withoutApproaches(followNotes(pitch, from, to, offset))) {
      const cuts = [note.from, ...repeats(level, bright, note.from, note.to), note.to]
      for (let i = 1; i < cuts.length; i++) {
        const to = cuts[i]
        let from = cuts[i - 1]
        if (to - from < SHORTEST_S * FRAMES) continue
        const enough = largest(level.subarray(from, to)) - EARLY_DB
        const earliest = Math.max(found.at(-1)?.to ?? 0, from - EARLY_S * FRAMES)
        while (from > earliest && level[from - 1] > enough) from--
        found.push({ pitch: note.pitch, from, to })
      }
    }
  }
  const levels = found.map(({ from, to }) => largest(level.subarray(from, to)))
  const usual = [...levels].sort((a, b) => a - b)[levels.length >> 1]
  return {
    clarity: loud ? clear / loud : 0,
    notes: found.map((n, i) => ({
      pitch: n.pitch,
      start: n.from * HOP_S,
      length: (n.to - n.from) * HOP_S,
      strength: Math.min(1, Math.max(0.3, 0.8 + (levels[i] - usual) / 40)),
    })),
  }
}

/** Places sung notes in a part that starts at `from` seconds, at their exact time. */
export const toBeats = (notes: SungNote[], tempo: number, from = 0): Note[] =>
  notes.map((n) => ({ ...n, start: ((n.start - from) * tempo) / 60, length: (n.length * tempo) / 60 }))

// Spreading a long note into the arguments of `Math.max` would overflow the stack.
const largest = (values: ArrayLike<number>) => {
  let most = -Infinity
  for (let i = 0; i < values.length; i++) if (values[i] > most) most = values[i]
  return most
}
const smallest = (values: ArrayLike<number>) => {
  let least = Infinity
  for (let i = 0; i < values.length; i++) if (values[i] < least) least = values[i]
  return least
}

/** Loudness every 5 ms, in decibels. */
function loudness(samples: Float32Array, sampleRate: number, length: number): Float32Array {
  const half = Math.round(0.0125 * sampleRate) // Longer than a vibration of the lowest voices.
  const sums = new Float64Array(samples.length + 1)
  for (let i = 0; i < samples.length; i++) sums[i + 1] = sums[i] + samples[i] ** 2
  return Float32Array.from({ length }, (_, n) => {
    const at = Math.round(n * HOP_S * sampleRate)
    const from = Math.min(samples.length, Math.max(0, at - half))
    const to = Math.min(samples.length, at + half)
    return 10 * Math.log10((sums[to] - sums[from]) / (2 * half) + 1e-12)
  })
}

/** How far the singer is from a piano, in semitones: many sing a little under or over it. */
function tuning(pitch: Float32Array, notes: Stretch[]): number {
  let x = 0
  let y = 0
  let total = 0
  for (const { from, to } of notes) {
    // The middle value of a note ignores its vibrato and the slide that led to it.
    const sung = pitch.subarray(from, to).filter((p) => p > 0).sort()
    const middle = sung[sung.length >> 1]
    x += sung.length * Math.cos(2 * Math.PI * middle)
    y += sung.length * Math.sin(2 * Math.PI * middle)
    total += sung.length
  }
  // Without a clear tendency, trust the piano.
  return Math.hypot(x, y) > 0.3 * total ? Math.atan2(y, x) / (2 * Math.PI) : 0
}

/** Stretches of sound with a pitch, as [from, to) in frames. */
function sungParts(pitch: Float32Array): [from: number, to: number][] {
  const parts: [number, number][] = []
  for (let i = 0; i < pitch.length; i++) {
    if (!pitch[i]) continue
    let end = i
    while (end < pitch.length && pitch[end]) end++
    const last = parts.at(-1)
    if (last && i - last[1] <= BRIDGE_S * FRAMES) last[1] = end
    else parts.push([i, end])
    i = end
  }
  return parts
}

function followNotes(pitch: Float32Array, from: number, to: number, offset: number) {
  let lowest = Infinity
  let highest = -Infinity
  for (let i = from; i < to; i++) {
    if (!pitch[i]) continue
    lowest = Math.min(lowest, Math.round(pitch[i] - offset))
    highest = Math.max(highest, Math.round(pitch[i] - offset))
  }
  const count = highest - lowest + 1
  let cost = new Float64Array(count)
  /** For each frame and note, the note just before. */
  const came = new Uint8Array((to - from) * count)
  for (let i = from; i < to; i++) {
    let best = 0
    for (let n = 1; n < count; n++) if (cost[n] < cost[best]) best = n
    const p = pitch[i]
    const speed = Math.abs((pitch[i + 3] || p) - (pitch[i - 3] || p)) / (6 * HOP_S)
    const weight = p ? 1 / (1 + (speed / GLIDE) ** 2) : 0
    const next = new Float64Array(count)
    for (let n = 0; n < count; n++) {
      const change = cost[best] + NEW_NOTE < cost[n]
      came[(i - from) * count + n] = change ? best : n
      const distance = Math.min(FAR, Math.abs(p - offset - lowest - n))
      next[n] = (change ? cost[best] + NEW_NOTE : cost[n]) + weight * distance ** 2
    }
    cost = next
  }
  let note = cost.indexOf(smallest(cost))
  const notes: Stretch[] = []
  for (let i = to - 1, end = to; i >= from; i--) {
    const before = came[(i - from) * count + note]
    if (before === note && i > from) continue
    notes.unshift({ pitch: lowest + note, from: i, to: end })
    end = i
    note = before
  }
  return notes
}

/** Joins the short slide that leads to a note with that note. */
function withoutApproaches(notes: Stretch[]): Stretch[] {
  const kept: Stretch[] = []
  notes.forEach((note, i) => {
    const next = notes[i + 1]
    const short = next && note.to - note.from < APPROACH_S * FRAMES && next.to - next.from > note.to - note.from
    const apart = short ? Math.abs(next.pitch - note.pitch) : 0
    // While the previous note still rings, the two together can also pass for a note octaves away.
    if (short && (apart <= (i ? 1 : 2) || apart % 12 === 0)) next.from = note.from
    else kept.push(note)
  })
  return kept
}

/** Frames where the same note starts again. */
function repeats(level: Float32Array, bright: Float32Array, from: number, to: number): number[] {
  const reach = DIP_WITHIN_S * FRAMES
  const cuts: number[] = []
  const cut = (at: number) => {
    if (at - (cuts.at(-1) ?? from) >= APPROACH_S * FRAMES) cuts.push(at)
  }
  for (let i = from + 1; i < to - 1; i++) {
    if (bright[i + 3] - smallest(bright.subarray(Math.max(from, i - 3), i + 1)) >= ATTACK_DB) {
      cut(i + 1)
      continue
    }
    const near = level.subarray(Math.max(from, i - reach / 2), Math.min(to, i + reach / 2))
    if (level[i] > smallest(near) || level[i] === level[i - 1]) continue
    const before = largest(level.subarray(Math.max(from, i - reach), i))
    const after = largest(level.subarray(i, Math.min(to, i + reach)))
    if (before - level[i] < DIP_DB || after - level[i] < DIP_DB) continue
    // The note is heard once the sound is back.
    let start = i
    while (level[start] < level[i] + (after - level[i]) / 2) start++
    cut(start)
  }
  return cuts
}
