/**
 * Finds the tempo of a finished song and where its bars start, assuming a steady tempo.
 *
 * 1. Measure how much new sound appears every few milliseconds (spectral flux).
 * 2. Look for the spacing at which these attacks repeat, then refine it over the whole song.
 * 3. Slide a grid of beats over the attacks, and pick the beat that sounds most like a "one".
 */

export interface TempoGuess {
  bpm: number
  /** Half or double the tempo: an ear may prefer one of them. */
  alternatives: number[]
  /** Time of the first "one", in seconds from the start of the recording. */
  firstBar: number
  /** 0 to 1. Below about 0.3 the song has no steady beat, or was not played to a click. */
  confidence: number
}

const SIZE = 1024
const FRAMES_PER_SECOND = 200
const BANDS = 24
const SLOWEST = 55
const FASTEST = 210
/** Listening to more than this brings nothing. */
const LONGEST_S = 300
/** An attack is noticed slightly before it reaches the middle of the analysis window. */
const EARLY_S = 0.008
/** Most songs are tapped around this pace, within this many octaves. */
const USUAL = 120
const SPREAD = 0.8
/** How much the strongest hundredth of a song with drums rises above the rest, at least. */
const CLEAR_ATTACK = 3

export function findTempo(samples: Float32Array, sampleRate: number, beatsPerBar = 4): TempoGuess | null {
  const { all, low } = attacks(samples.subarray(0, LONGEST_S * sampleRate), sampleRate)
  if (all.length < 6 * FRAMES_PER_SECOND || !all.some((v) => v > 0)) return null

  // The spacing that explains the attacks best. It may be the half beats of the hi-hats, or their thirds.
  let pulse = { bpm: 0, score: 0 }
  for (const rough of candidates(all)) {
    const fine = refine(all, rough)
    if (fine.score > pulse.score) pulse = fine
  }
  if (!pulse.bpm) return null

  // The beat is what people tap: strong attacks, equally strong from one to the next, at a comfortable pace.
  const family = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 1, 3 / 2, 2]
    .map((ratio) => ({ bpm: pulse.bpm * ratio, simple: ratio !== 2 / 3 && ratio !== 3 / 2 }))
    .filter(({ bpm }) => bpm >= SLOWEST && bpm <= FASTEST)
    .map(({ bpm, simple }) => {
      const period = (60 / bpm) * FRAMES_PER_SECOND
      const phase = findPhase(all, period)
      const [even, odd] = [0, 1].map((beat) => onGrid(all, phase + beat * period, period * 2))
      const regular = Math.min(even, odd) / Math.max(even, odd, 1e-9)
      const pace = Math.exp(-0.5 * (Math.log2(bpm / USUAL) / SPREAD) ** 2)
      return { bpm, period, phase, rank: onGrid(all, phase, period) ** 2 * regular ** 3 * pace * (simple ? 1 : 0.8) }
    })
  const best = family.reduce((a, b) => (b.rank > a.rank ? b : a))
  const { period, phase } = best
  let one = 0
  let strongest = -1
  for (let b = 0; b < beatsPerBar; b++) {
    const weight = onGrid(low, phase + b * period, period * beatsPerBar)
    if (weight > strongest) [strongest, one] = [weight, b]
  }
  const bar = period * beatsPerBar
  const firstBar = (((phase + one * period) / FRAMES_PER_SECOND + EARLY_S) % (bar / FRAMES_PER_SECOND))
  return {
    bpm: best.bpm,
    alternatives: [best.bpm / 2, best.bpm * 2].filter((b) => b >= 40 && b <= 240),
    firstBar,
    confidence: Math.min(1, pulse.score) * clearness(all),
  }
}

/** Low for a sound whose attacks barely stand out, such as a long held chord: its "beat" would be a chance. */
function clearness(flux: Float32Array): number {
  const sorted = flux.slice().sort()
  return Math.min(1, sorted[Math.floor(sorted.length * 0.99)] / CLEAR_ATTACK)
}

function findPhase(flux: Float32Array, period: number): number {
  let phase = 0
  let most = -1
  for (let p = 0; p < period; p += 0.5) {
    const sum = onGrid(flux, p, period)
    if (sum > most) [most, phase] = [sum, p]
  }
  return phase
}

/** Average strength of the attacks that fall on a regular grid. */
function onGrid(flux: Float32Array, start: number, period: number): number {
  let sum = 0
  let count = 0
  for (let at = start; at < flux.length - 1; at += period) {
    const i = Math.floor(at)
    sum += Math.max(flux[i], flux[i + 1], flux[i - 1] ?? 0)
    count++
  }
  return count ? sum / count : 0
}

/** The most likely tempos, from how much the attacks resemble themselves a little later. */
function candidates(flux: Float32Array): number[] {
  const longest = Math.ceil((60 / SLOWEST) * FRAMES_PER_SECOND) * 4
  const same = new Float32Array(longest + 2)
  for (let lag = 1; lag <= longest + 1; lag++) {
    let dot = 0
    for (let i = lag; i < flux.length; i++) dot += flux[i] * flux[i - lag]
    same[lag] = dot / Math.max(1, flux.length - lag)
  }
  const scored: { bpm: number; score: number }[] = []
  for (let bpm = SLOWEST; bpm <= FASTEST; bpm += 0.5) {
    const lag = (60 / bpm) * FRAMES_PER_SECOND
    let score = 0
    for (let k = 1; k <= 4; k++) {
      const at = Math.round(lag * k)
      score += Math.max(same[at - 1], same[at], same[at + 1])
    }
    scored.push({ bpm, score })
  }
  return scored
    .filter(({ score }, i) => score >= (scored[i - 1]?.score ?? 0) && score > (scored[i + 1]?.score ?? 0))
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((c) => c.bpm)
}

/** Follows the beat through the whole song: over minutes, a hundredth of a BPM makes a difference. */
function refine(flux: Float32Array, rough: number): { bpm: number; score: number } {
  const total = flux.reduce((a, b) => a + b, 0)
  /** 1 when every attack is exactly on a beat or halfway between two, 0 when they fall anywhere. */
  const score = (bpm: number) => {
    let sum = 0
    for (const harmonic of [1, 2]) {
      const angle = (2 * Math.PI * bpm * harmonic) / 60 / FRAMES_PER_SECOND
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
      let [x, y, re, im] = [1, 0, 0, 0]
      for (let i = 0; i < flux.length; i++) {
        re += flux[i] * x
        im += flux[i] * y
        ;[x, y] = [x * cos - y * sin, x * sin + y * cos]
      }
      sum += Math.hypot(re, im) / total / 2
    }
    return sum
  }
  let best = { bpm: rough, score: 0 }
  // The peak gets narrower as the song gets longer.
  const step = 60 / (flux.length / FRAMES_PER_SECOND) / 8
  for (let bpm = rough - 1.5; bpm <= rough + 1.5; bpm += step) {
    const s = score(bpm)
    if (s > best.score) best = { bpm, score: s }
  }
  for (let d = step / 2; d > 0.002; d /= 2) {
    for (const bpm of [best.bpm - d, best.bpm + d]) {
      const s = score(bpm)
      if (s > best.score) best = { bpm, score: s }
    }
  }
  // Most songs are made at a whole number of beats per minute.
  const whole = Math.round(best.bpm)
  if (Math.abs(whole - best.bpm) < 0.1) {
    const s = score(whole)
    if (s > best.score * 0.97) return { bpm: whole, score: s }
  }
  return { bpm: Math.round(best.bpm * 100) / 100, score: best.score }
}

/** How much louder each moment is than the one before, over the whole range and in the bass alone. */
function attacks(samples: Float32Array, sampleRate: number) {
  const hop = sampleRate / FRAMES_PER_SECOND
  const count = Math.floor(samples.length / hop)
  const all = new Float32Array(count)
  const low = new Float32Array(count)
  const window = Float32Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE))
  const edges = Array.from({ length: BANDS + 1 }, (_, b) => Math.round(((60 * (12000 / 60) ** (b / BANDS)) / sampleRate) * SIZE))
  for (let b = 1; b <= BANDS; b++) edges[b] = Math.max(edges[b], edges[b - 1] + 1)
  const re = new Float32Array(SIZE)
  const im = new Float32Array(SIZE)
  let before = new Float32Array(BANDS)
  for (let n = 0; n < count; n++) {
    const start = Math.round(n * hop) - SIZE / 2
    for (let i = 0; i < SIZE; i++) {
      re[i] = (samples[start + i] ?? 0) * window[i]
      im[i] = 0
    }
    fft(re, im)
    const now = new Float32Array(BANDS)
    for (let b = 0; b < BANDS; b++) {
      let power = 0
      for (let k = edges[b]; k < edges[b + 1]; k++) power += re[k] ** 2 + im[k] ** 2
      now[b] = Math.log1p(100 * Math.sqrt(power / (edges[b + 1] - edges[b])))
      const more = n ? Math.max(0, now[b] - before[b]) : 0
      all[n] += more
      if (edges[b] * sampleRate < 160 * SIZE) low[n] += more
    }
    before = now
  }
  return { all: sharpen(all), low: sharpen(low) }
}

/** Keeps only what stands out from its surroundings, so that a loud chorus does not decide alone. */
function sharpen(flux: Float32Array): Float32Array {
  const reach = FRAMES_PER_SECOND / 4
  const out = new Float32Array(flux.length)
  let sum = 0
  for (let i = -reach; i < flux.length; i++) {
    sum += (flux[i + reach] ?? 0) - (flux[i - reach - 1] ?? 0)
    if (i >= 0) out[i] = Math.max(0, flux[i] - (1.5 * sum) / (2 * reach + 1))
  }
  return out
}

/** In-place radix-2 Fourier transform. */
function fft(re: Float32Array, im: Float32Array) {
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
  for (let size = 2; size <= n; size *= 2) {
    const angle = (-2 * Math.PI) / size
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
    for (let start = 0; start < n; start += size) {
      let [x, y] = [1, 0]
      for (let k = start; k < start + size / 2; k++) {
        const m = k + size / 2
        const a = re[m] * x - im[m] * y
        const b = re[m] * y + im[m] * x
        re[m] = re[k] - a
        im[m] = im[k] - b
        re[k] += a
        im[k] += b
        ;[x, y] = [x * cos - y * sin, x * sin + y * cos]
      }
    }
  }
}
