/** The sampler: any sound, played higher or lower by the notes of a part. */

/** Which piece of which sound the keys play. */
export interface Sample {
  assetId: string
  /** The piece that is played, in seconds. */
  from: number
  length: number
  /** The key at which the sound plays as it was recorded. */
  root: number
  /** Each note plays the whole sound, as a drum does, instead of stopping when the key is let go. */
  whole: boolean
}

/** A longer sound is a song, not an instrument. */
export const LONGEST_SAMPLE = 30
/** How fast a note fades once the key is let go: a time constant in seconds. */
export const SAMPLE_RELEASE = 0.03

export const sampleSpeed = (pitch: number, root: number) => 2 ** ((pitch - root) / 12)

/** The piece of a recording, in one channel, without the silence before the first sound. */
export function cutSample(mono: Float32Array, sampleRate: number, { from, length }: Sample): Float32Array {
  const start = Math.min(mono.length, Math.round(from * sampleRate))
  const piece = mono.subarray(start, Math.min(mono.length, start + Math.round(length * sampleRate)))
  // A key answers at once: what is below -40 dB before the sound starts is left out.
  const first = piece.findIndex((v) => Math.abs(v) > 0.01)
  return first <= 0 ? piece : piece.subarray(Math.max(0, first - Math.round(0.002 * sampleRate)))
}

/** Adds one note of a sample to a recording. */
export function addSampleNote(out: Float32Array, at: number, sound: Float32Array, speed: number, length: number, sampleRate: number, whole: boolean, gain: number) {
  const full = Math.floor((sound.length - 1) / speed)
  const tail = whole ? 0 : Math.round(SAMPLE_RELEASE * 5 * sampleRate)
  const count = Math.min(whole ? full : Math.min(full, length + tail), out.length - at)
  const rise = Math.round(0.002 * sampleRate)
  const fall = Math.round(0.005 * sampleRate)
  const released = whole ? Infinity : length
  const falling = Math.exp(-1 / (SAMPLE_RELEASE * sampleRate))
  let level = gain
  for (let i = 0; i < count; i++) {
    const place = i * speed
    const n = Math.floor(place)
    const value = sound[n] + (place - n) * (sound[n + 1] - sound[n])
    if (i >= released) level *= falling
    // No click at either end.
    out[at + i] += value * level * Math.min(1, i / rise, (count - 1 - i) / fall)
  }
}

export function parseSample(data: unknown): Sample | undefined {
  const raw = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
  const number = (v: unknown, min: number, max: number, otherwise: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : otherwise)
  if (typeof raw.assetId !== 'string' || !/^[\w-]{1,64}$/.test(raw.assetId)) return undefined
  return {
    assetId: raw.assetId,
    from: number(raw.from, 0, 4 * 3600, 0),
    length: number(raw.length, 0.01, LONGEST_SAMPLE, LONGEST_SAMPLE),
    root: Math.round(number(raw.root, 21, 108, 60)),
    whole: raw.whole === true,
  }
}
