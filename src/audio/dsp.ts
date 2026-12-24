import { fft } from '../studio/key'

/** Windowed sine sweep, long enough to stand out of the noise of a room without having to be loud. */
export function makeProbe(sampleRate: number, durationS = 0.08, f0 = 800, f1 = 8000): Float32Array {
  const n = Math.round(sampleRate * durationS)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate
    const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))
    out[i] = window * Math.sin(2 * Math.PI * (f0 * t + ((f1 - f0) * t * t) / (2 * durationS)))
  }
  return out
}

export interface Match {
  /** Offset of the probe, in samples from `from`. */
  lag: number
  /** How far the probe stands out of everything else that was heard. Noise alone rarely reaches 7. */
  clarity: number
}

/** Walls send the sound back, sometimes louder than it came: the first arrival within this time is the true one. */
const ECHOES_S = 0.012
const FIRST_ARRIVAL = 0.6
const WIDTH_S = 0.0005
const SILENCE = 1e-3

/** Finds where `probe` best matches `signal`, for lags 0..maxLag after `from`. */
export function findProbe(signal: Float32Array, probe: Float32Array, from: number, maxLag: number, sampleRate: number): Match {
  const lags = Math.min(maxLag, signal.length - probe.length - from) + 1
  if (lags <= 0) return { lag: 0, clarity: 0 }
  const likeness = correlate(signal.subarray(from, from + lags + probe.length), probe, lags)
  let best = 0
  for (let l = 1; l < lags; l++) if (likeness[l] > likeness[best]) best = l
  const usual = [...likeness.filter((_, i) => i % 8 === 0)].sort((a, b) => a - b)[lags >> 4]
  if (likeness[best] < SILENCE) return { lag: 0, clarity: 0 }
  // The likeness itself is a short wave, about as long as WIDTH_S.
  const width = Math.round(WIDTH_S * sampleRate)
  let lag = best
  for (let l = Math.max(0, best - Math.round(ECHOES_S * sampleRate)); l < best - width; l++) {
    if (likeness[l] < FIRST_ARRIVAL * likeness[best]) continue
    lag = l
    for (let k = l + 1; k <= l + width; k++) if (likeness[k] > likeness[lag]) lag = k
    break
  }
  return { lag, clarity: likeness[best] / (usual + 1e-9) }
}

/** Likeness of the probe and of the signal at each lag, whatever the polarity of the microphone. */
function correlate(signal: Float32Array, probe: Float32Array, lags: number): Float32Array {
  const size = 2 ** Math.ceil(Math.log2(signal.length + probe.length))
  const [re, im] = [new Float64Array(size), new Float64Array(size)]
  // Two real signals in one transform.
  re.set(signal)
  im.set(probe)
  fft(re, im)
  const [outRe, outIm] = [new Float64Array(size), new Float64Array(size)]
  for (let k = 0; k < size; k++) {
    const m = (size - k) % size
    const [ar, ai] = [(re[k] + re[m]) / 2, (im[k] - im[m]) / 2]
    const [br, bi] = [(im[k] + im[m]) / 2, (re[m] - re[k]) / 2]
    // signal x conjugate(probe), conjugated so that a second forward transform inverts it.
    outRe[k] = ar * br + ai * bi
    outIm[k] = -(ai * br - ar * bi)
  }
  fft(outRe, outIm)
  return Float32Array.from({ length: lags }, (_, l) => Math.abs(outRe[l]) / size)
}

/** The largest group of values within `width` of each other. */
export function agreeing(values: number[], width: number): number[] {
  const sorted = [...values].sort((a, b) => a - b)
  let best: number[] = []
  let from = 0
  for (let to = 0; to < sorted.length; to++) {
    while (sorted[to] - sorted[from] > width) from++
    if (to - from + 1 >= best.length) best = sorted.slice(from, to + 1)
  }
  return best
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Shifts a recording earlier by `latency` samples, so it lines up with what was heard. */
export function alignTake(raw: Float32Array, latency: number, length: number): Float32Array {
  const out = new Float32Array(length)
  const start = Math.round(latency)
  const from = Math.max(0, start)
  const to = Math.min(raw.length, start + length)
  if (to > from) out.set(raw.subarray(from, to), from - start)
  return out
}
