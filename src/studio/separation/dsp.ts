/**
 * Everything around the neural networks that split a song into its parts. A network
 * looks at the spectrum of a song and answers, for each moment and each frequency, which share
 * belongs to the voice, the drums or the bass. This file computes that spectrum and turns the answer back into sound.
 */

/** What the network was trained with: these numbers cannot change. */
export const MODEL_RATE = 44100
export const FRAMES = 512
const WINDOW = 4096
const HOP = 1024

/** Frequencies given to the network. Twice 512, plus half: up to 16.5 kHz. Above, everything stays with the instruments. */
export const BINS = 1536
export const MODEL_SHAPE = [1, 2, FRAMES, BINS]

/** A song is processed in blocks of this many seconds, each heard with some context on both sides. */
export const STEP = 10
/** Neighbouring blocks blend into each other over this duration. */
export const BLEND = 0.1
const MODEL_LENGTH = (FRAMES - 1) * HOP + WINDOW
const CONTEXT = (MODEL_LENGTH / MODEL_RATE - STEP) / 2

/** The samples that a block needs, and those that it gives. All may go past the ends of the song. */
export function block(index: number, sampleRate: number) {
  const start = index * STEP * sampleRate
  const context = Math.floor(CONTEXT * sampleRate)
  const blend = Math.round((BLEND / 2) * sampleRate)
  return { from: start - context, to: start + STEP * sampleRate + context, start: start - blend, end: start + STEP * sampleRate + blend }
}

export const blockCount = (length: number, sampleRate: number) => Math.max(1, Math.ceil(length / (STEP * sampleRate)))

/** Adds a block to the song, from `start` of `block()`. Neighbours fade into each other: their shares add up to 1. */
export function addBlock(song: Float32Array, part: Float32Array, index: number, count: number, sampleRate: number) {
  const { start } = block(index, sampleRate)
  const ramp = 2 * Math.round((BLEND / 2) * sampleRate)
  const last = Math.min(part.length, song.length - start)
  for (let i = Math.max(0, -start); i < last; i++) {
    let gain = 1
    if (i < ramp && index > 0) gain = (i + 0.5) / ramp
    else if (i >= part.length - ramp && index < count - 1) gain = (part.length - i - 0.5) / ramp
    song[start + i] += part[i] * gain
  }
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
const LOBES = 24

/** Changes the sample rate, without any delay. `length` is the number of samples wanted. */
export function resample(input: Float32Array, from: number, to: number, length: number): Float32Array {
  if (from === to) return input.slice(0, length)
  const divisor = gcd(from, to)
  const up = to / divisor
  const down = from / divisor
  // Just below the highest frequency that both rates can hold.
  const cutoff = 0.95 * Math.min(1, to / from)
  const half = Math.ceil(LOBES / cutoff)
  const taps = 2 * half
  const filters = new Float32Array(up * taps)
  for (let phase = 0; phase < up; phase++) {
    let sum = 0
    for (let k = 0; k < taps; k++) {
      const x = k - half + 1 - phase / up
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * cutoff * x) / (Math.PI * cutoff * x)
      const window = Math.abs(x) >= half ? 0 : 0.42 + 0.5 * Math.cos((Math.PI * x) / half) + 0.08 * Math.cos((2 * Math.PI * x) / half)
      sum += filters[phase * taps + k] = sinc * window
    }
    for (let k = 0; k < taps; k++) filters[phase * taps + k] /= sum
  }
  const output = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    const at = i * down
    const phase = at % up
    const first = (at - phase) / up - half + 1
    let sum = 0
    for (let k = Math.max(0, -first), end = Math.min(taps, input.length - first); k < end; k++) sum += input[first + k] * filters[phase * taps + k]
    output[i] = sum
  }
  return output
}

const HALF = WINDOW / 2
const cosine = Float64Array.from({ length: HALF }, (_, i) => Math.cos((2 * Math.PI * i) / WINDOW))
const sine = Float64Array.from({ length: HALF }, (_, i) => Math.sin((2 * Math.PI * i) / WINDOW))
const hann = Float64Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW))
const reversed = Uint16Array.from({ length: WINDOW }, (_, i) => {
  let r = 0
  for (let bit = 1; bit < WINDOW; bit <<= 1) r = (r << 1) | (i & bit ? 1 : 0)
  return r
})

/** Fourier transform, in place. The inverse one is the same with `re` and `im` swapped, divided by the size. */
export function fft(re: Float64Array, im: Float64Array) {
  for (let i = 0; i < WINDOW; i++) {
    const j = reversed[i]
    if (j <= i) continue
    const r = re[i]
    re[i] = re[j]
    re[j] = r
    const m = im[i]
    im[i] = im[j]
    im[j] = m
  }
  for (let size = 2; size <= WINDOW; size *= 2) {
    const half = size / 2
    const step = WINDOW / size
    for (let start = 0; start < WINDOW; start += size) {
      for (let k = 0; k < half; k++) {
        const c = cosine[k * step]
        const s = sine[k * step]
        const a = start + k
        const b = a + half
        const r = re[b] * c + im[b] * s
        const m = im[b] * c - re[b] * s
        re[b] = re[a] - r
        im[b] = im[a] - m
        re[a] += r
        im[a] += m
      }
    }
  }
}

export interface Spectrum {
  /** Left and right share one transform: left is its real part, right its imaginary part. */
  frames: { re: Float64Array; im: Float64Array }[]
  /** Loudness by channel, frame and frequency: what the network reads. */
  magnitude: Float32Array<ArrayBuffer>
}

export function analyse(left: Float32Array, right: Float32Array): Spectrum {
  const magnitude = new Float32Array(2 * FRAMES * BINS)
  const frames = Array.from({ length: FRAMES }, (_, f) => {
    const re = new Float64Array(WINDOW)
    const im = new Float64Array(WINDOW)
    const at = f * HOP
    for (let i = 0; i < WINDOW; i++) {
      re[i] = (left[at + i] ?? 0) * hann[i]
      im[i] = (right[at + i] ?? 0) * hann[i]
    }
    fft(re, im)
    for (let k = 0; k < BINS; k++) {
      const n = (WINDOW - k) % WINDOW
      magnitude[f * BINS + k] = Math.hypot(re[k] + re[n], im[k] - im[n]) / 2
      magnitude[(FRAMES + f) * BINS + k] = Math.hypot(im[k] + im[n], re[n] - re[k]) / 2
    }
    return { re, im }
  })
  return { frames, magnitude }
}

/** The sound left once only the share given by `mask`, laid out like `magnitude`, is kept. */
export function synthesise({ frames }: Spectrum, mask: Float32Array): [Float32Array, Float32Array] {
  const left = new Float32Array(MODEL_LENGTH)
  const right = new Float32Array(MODEL_LENGTH)
  const re = new Float64Array(WINDOW)
  const im = new Float64Array(WINDOW)
  frames.forEach((frame, f) => {
    re.set(frame.re)
    im.set(frame.im)
    for (let k = 0; k <= HALF; k++) {
      const n = (WINDOW - k) % WINDOW
      const l = k < BINS ? mask[f * BINS + k] / 2 : 0
      const r = k < BINS ? mask[(FRAMES + f) * BINS + k] / 2 : 0
      const leftRe = (re[k] + re[n]) * l
      const leftIm = (im[k] - im[n]) * l
      const rightRe = (im[k] + im[n]) * r
      const rightIm = (re[n] - re[k]) * r
      re[k] = leftRe - rightIm
      im[k] = leftIm + rightRe
      re[n] = leftRe + rightIm
      im[n] = rightRe - leftIm
    }
    fft(im, re)
    const at = f * HOP
    for (let i = 0; i < WINDOW; i++) {
      // Four windows overlap everywhere: their squares add up to 1.5.
      const gain = hann[i] / (1.5 * WINDOW)
      left[at + i] += re[i] * gain
      right[at + i] += im[i] * gain
    }
  })
  return [left, right]
}

/** The network gives one mask per part that it finds, one after the other. */
const MASK = 2 * FRAMES * BINS

/**
 * Finds the parts of one block: the voice, or the voice, drums and bass. `channels` holds the
 * samples `from`..`to` of `block()`, and each part of the result those from `start` to `end`.
 */
export async function separateBlock(
  channels: Float32Array[],
  sampleRate: number,
  run: (magnitude: Float32Array<ArrayBuffer>) => Promise<Float32Array>,
): Promise<Float32Array<ArrayBuffer>[][]> {
  const [left, right = left] = channels.map((c) => resample(c, sampleRate, MODEL_RATE, MODEL_LENGTH))
  const spectrum = analyse(left, right)
  const masks = await run(spectrum.magnitude)
  const { from, start, end } = block(0, sampleRate)
  return Array.from({ length: masks.length / MASK }, (_, part) => {
    const sound = synthesise(spectrum, masks.subarray(part * MASK, (part + 1) * MASK))
    return channels.map((c, i) => new Float32Array(resample(sound[i], MODEL_RATE, sampleRate, c.length).subarray(start - from, end - from)))
  })
}

/** In minutes, for all the sounds of a track together. Beyond, the page could run out of memory on a computer with 8 GB. */
export const MAX_MINUTES = 15
/** Four parts take twice the memory of two. */
export const MAX_BAND_MINUTES = 8

export function refuseTooLong(seconds: number[], minutes = MAX_MINUTES) {
  if (seconds.reduce((sum, s) => sum + s, 0) > minutes * 60) {
    throw new Error(`Up to ${minutes} minutes of sound can be separated at once. Cut out the part you want, export it, then import that file.`)
  }
}
