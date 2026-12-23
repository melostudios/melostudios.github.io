import { findPitch, type Scale } from './tune'

/** Finds the key of a song or of a voice. */

const RATE = 11025
const SIZE = 8192 // About 0.7 s: long enough to tell neighbouring low notes apart.
const LOWEST_HZ = 60
const HIGHEST_HZ = 1800
const BASS_HZ = 180
/** A sound with this much sung or played as single notes is treated as a melody. */
const MELODY = 0.5
const LOWEST_VOICE = 45
const EXCERPT_S = 5
const EXCERPTS = 16

export interface KeyGuess {
  /** 0 is C, 1 is C sharp, up to 11 for B. */
  key: number
  scale: Extract<Scale, 'major' | 'minor'>
}

export interface KeyResult extends KeyGuess {
  /** 0 to 1, for the notes of the key. Below about 0.5, let the artist choose between this and the alternatives. */
  confidence: number
  /** The next most likely keys, the best first. */
  alternatives: KeyGuess[]
  /** How far the song is from the usual tuning (A at 440 Hz), in hundredths of a semitone. */
  cents: number
}

/** How much each note is heard in music of that key, from the tonic up (Albrecht and Shanahan, 2013). */
const PROFILES = {
  major: [0.238, 0.006, 0.111, 0.006, 0.137, 0.094, 0.016, 0.214, 0.009, 0.08, 0.008, 0.081],
  minor: [0.22, 0.006, 0.104, 0.123, 0.019, 0.103, 0.012, 0.214, 0.062, 0.022, 0.061, 0.052],
}

/** Returns null when there are not enough notes to tell. */
export function detectKey(samples: Float32Array, sampleRate: number): KeyResult | null {
  const melody = melodyNotes(samples, sampleRate)
  return rank(melody ?? harmonyNotes(resample(samples, sampleRate), sampleRate / Math.max(1, Math.round(sampleRate / RATE))))
}

interface Notes {
  /** Share of each of the 12 notes, C first. */
  notes: Float64Array
  bass: Float64Array
  cents: number
}

/** The notes of a single voice, whose overtones would only confuse the count. */
function melodyNotes(samples: Float32Array, sampleRate: number): Notes | null {
  let loud = 0
  let sung = 0
  let x = 0
  let y = 0
  const found: number[] = []
  // Following a pitch is slow: listen to a few seconds here and there.
  const length = Math.min(samples.length, EXCERPT_S * sampleRate)
  const count = Math.min(EXCERPTS, Math.ceil(samples.length / length))
  for (let e = 0; e < count; e++) {
    const from = Math.round(((samples.length - length) * e) / Math.max(1, count - 1))
    const excerpt = samples.subarray(from, from + length)
    const pitch = findPitch(excerpt, sampleRate)
    const hop = excerpt.length / pitch.length
    for (let n = 0; n < pitch.length; n++) {
      const at = Math.round(n * hop)
      let energy = 0
      for (let i = at; i < at + 64 && i < excerpt.length; i++) energy += excerpt[i] ** 2
      if (energy / 64 > 1e-5) loud++
      if (!pitch[n]) continue
      sung++
      found.push(pitch[n])
      x += Math.cos(2 * Math.PI * pitch[n])
      y += Math.sin(2 * Math.PI * pitch[n])
    }
    if (e === 2 && sung < (MELODY / 2) * loud) return null // Clearly not a single voice.
  }
  if (sung < 400 || sung < MELODY * loud) return null // At least 2 seconds of notes.
  // A chord repeats itself too, but as if it were a very low note.
  if ([...found].sort((a, b) => a - b)[found.length >> 1] < LOWEST_VOICE) return null
  const shift = Math.atan2(y, x) / (2 * Math.PI)
  const notes = new Float64Array(12)
  for (const p of found) spread(notes, p - shift, 1)
  return { notes, bass: new Float64Array(12), cents: 100 * shift }
}

/** The notes of a full song, from the peaks of its spectrum. */
function harmonyNotes(samples: Float32Array, rate: number): Notes | null {
  const window = Float32Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE))
  const re = new Float64Array(SIZE)
  const im = new Float64Array(SIZE)
  const level = new Float64Array(SIZE / 2)
  const first = Math.ceil((LOWEST_HZ * SIZE) / rate)
  const last = Math.floor((HIGHEST_HZ * SIZE) / rate)
  const frames: { midi: number; weight: number }[][] = []
  let x = 0
  let y = 0
  for (let at = 0; at + SIZE <= Math.max(samples.length, SIZE); at += SIZE / 2) {
    for (let i = 0; i < SIZE; i++) re[i] = (samples[at + i] ?? 0) * window[i]
    im.fill(0)
    fft(re, im)
    let top = 0
    for (let k = first - 2; k <= last + 2; k++) top = Math.max(top, (level[k] = Math.hypot(re[k], im[k])))
    if (top < 0.5) continue // Silence.
    const peaks: { midi: number; weight: number }[] = []
    for (let k = first; k <= last; k++) {
      const v = level[k]
      if (v < top * 0.02 || v < level[k - 1] || v <= level[k + 1] || v < 2 * Math.min(level[k - 2], level[k + 2])) continue
      const [a, b, c] = [level[k - 1], v, level[k + 1]].map(Math.log)
      const bin = k + (a - c) / (2 * (a - 2 * b + c) || 1)
      const midi = 69 + 12 * Math.log2((bin * rate) / SIZE / 440)
      const weight = Math.sqrt(v / top)
      peaks.push({ midi, weight })
      x += weight * Math.cos(2 * Math.PI * midi)
      y += weight * Math.sin(2 * Math.PI * midi)
    }
    if (peaks.length) frames.push(peaks)
  }
  if (frames.length < 3) return null
  const shift = Math.atan2(y, x) / (2 * Math.PI)
  const notes = new Float64Array(12)
  const bass = new Float64Array(12)
  const lowest = 69 + 12 * Math.log2(BASS_HZ / 440)
  for (const peaks of frames) {
    const heard = new Float64Array(12)
    for (const { midi, weight } of peaks) {
      // A peak may be an overtone: share it with the notes it could come from.
      let part = weight
      for (const overtone of [0, 12, 19.02, 24, 27.86]) {
        spread(heard, midi - shift - overtone, part)
        part *= 0.35
      }
      if (midi < lowest) {
        spread(bass, midi - shift, weight / frames.length)
      }
    }
    const most = Math.max(...heard)
    for (let i = 0; i < 12; i++) notes[i] += heard[i] / most
  }
  return { notes, bass, cents: 100 * shift }
}

function spread(notes: Float64Array, midi: number, weight: number) {
  const nearest = Math.round(midi)
  const off = Math.abs(midi - nearest)
  notes[((nearest % 12) + 12) % 12] += weight * Math.cos(Math.PI * off) ** 2
}

function rank(found: Notes | null): KeyResult | null {
  if (!found) return null
  const { notes, bass, cents } = found
  const guesses = (['major', 'minor'] as const).flatMap((scale) =>
    Array.from({ length: 12 }, (_, key) => {
      const profile = notes.map((_, i) => PROFILES[scale][(i - key + 12) % 12])
      const score = likeness(notes, profile) + 0.2 * likeness(bass, profile)
      return { key, scale, score }
    }),
  )
  guesses.sort((a, b) => b.score - a.score)
  const [best] = guesses
  // C major and A minor share the same notes: taking one for the other changes nothing to a correction.
  const home = (g: KeyGuess) => (g.scale === 'minor' ? (g.key + 3) % 12 : g.key)
  const second = guesses.find((g) => home(g) !== home(best))!
  if (!(best.score > 0.3)) return null
  return {
    key: best.key,
    scale: best.scale,
    confidence: Math.min(1, Math.max(0, (best.score - second.score) / 0.2)),
    alternatives: guesses.slice(1, 4).map(({ key, scale }) => ({ key, scale })),
    cents: Math.round(cents),
  }
}

/** Correlation, from -1 to 1. */
function likeness(a: Float64Array, b: Float64Array): number {
  const mean = (v: Float64Array) => v.reduce((s, x) => s + x, 0) / v.length
  const [ma, mb] = [mean(a), mean(b)]
  let ab = 0
  let aa = 0
  let bb = 0
  for (let i = 0; i < a.length; i++) {
    ab += (a[i] - ma) * (b[i] - mb)
    aa += (a[i] - ma) ** 2
    bb += (b[i] - mb) ** 2
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0
}

/** Averages neighbouring samples: a gentle filter is enough, only low notes are used. */
function resample(samples: Float32Array, sampleRate: number): Float32Array {
  const factor = Math.max(1, Math.round(sampleRate / RATE))
  const out = new Float32Array(Math.floor(samples.length / factor))
  for (let i = 0; i < out.length; i++) {
    let sum = 0
    for (let k = 0; k < factor; k++) sum += samples[i * factor + k]
    out[i] = sum / factor
  }
  return out
}

let cos = new Float64Array(0)
let sin = new Float64Array(0)

/** In place, for a power of two. */
export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  if (cos.length !== n / 2) {
    cos = Float64Array.from({ length: n / 2 }, (_, k) => Math.cos((-2 * Math.PI * k) / n))
    sin = Float64Array.from({ length: n / 2 }, (_, k) => Math.sin((-2 * Math.PI * k) / n))
  }
  for (let half = 1; half < n; half *= 2) {
    const step = n / (2 * half)
    for (let at = 0; at < n; at += 2 * half) {
      for (let k = 0; k < half; k++) {
        const [a, b] = [at + k, at + k + half]
        const [c, s] = [cos[k * step], sin[k * step]]
        const r = re[b] * c - im[b] * s
        const i = re[b] * s + im[b] * c
        re[b] = re[a] - r
        im[b] = im[a] - i
        re[a] += r
        im[a] += i
      }
    }
  }
}
