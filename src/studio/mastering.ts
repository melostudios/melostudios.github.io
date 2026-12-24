import { loudness, truePeak } from '../audio/loudness'

/** The loudness at which music sites play songs. Louder, they turn it down; quieter, it sounds weak next to the others. */
export const TARGET_LUFS = -14
/** Music sites ask for peaks under -1 dB, because MP3 and the like push them up. The rest is for what our limiter cannot foresee. */
export const PEAK_DB = -1
export const CEILING = 10 ** ((PEAK_DB - 0.1) / 20)
/** Under this frequency there is no music, only rumble that takes the place of the bass. */
export const LOW_CUT_HZ = 25
/** Slow and gentle: it holds the tracks together, and lets the drums through. */
export const GLUE = { on: 1, threshold: -10, ratio: 1.3, attack: 0.03, release: 0.12, makeup: 0 }
/** How far peaks may be pushed down, in dB. Very dynamic music stays quieter instead of being crushed. */
const MOST_LIMITING = 6

export interface Mastering {
  /** Applied to the whole mix before the glue and the limiter, instead of the master volume. Linear. */
  gain: number
  /** What the song reaches with it, in LUFS. */
  loudness: number
}

const db = (gain: number) => 20 * Math.log10(gain)

/**
 * Finds the gain that brings a mix to the loudness of music sites. `measure` gives the loudness of the
 * mix once mastered with a gain. Null when there is nothing to hear.
 * `guess` is the gain found last time: after a small change to the song it is right, or nearly so,
 * and each try saved is a pass over the whole song.
 */
export async function findMastering(mix: Float32Array[], sampleRate: number, measure: (gain: number) => Promise<number>, guess?: number): Promise<Mastering | null> {
  const before = loudness(mix, sampleRate)
  if (before === -Infinity) return null
  const most = PEAK_DB - db(truePeak(mix)) + MOST_LIMITING
  let at = Math.min(most, guess && guess > 0 ? db(guess) : TARGET_LUFS - before)
  let slope = 0.8
  let last: { at: number; reached: number } | null = null
  for (let tries = 1; ; tries++) {
    const gain = 10 ** (at / 20)
    const reached = await measure(gain)
    const missing = TARGET_LUFS - reached
    if (Math.abs(missing) < 0.1 || tries === 6 || (at === most && missing > 0)) return { gain, loudness: reached }
    // The compressor and the limiter take back a part of each step: learn which one.
    if (last && last.at !== at) slope = Math.min(1, Math.max(0.2, (reached - last.reached) / (at - last.at)))
    last = { at, reached }
    at = Math.min(most, at + missing / slope)
  }
}
