import { agreeing, findProbe, makeProbe, median } from './dsp'
import type { Microphone } from './microphone'

/** Not a steady beat, so that music playing in the room never keeps time with the test. */
const STARTS_S = [0, 0.74, 1.41, 2.19]
const ROUND_S = 2.9
const MAX_LATENCY_S = 0.6
const MAX_ROUNDS = 6
/** Loudness of each round: gentle at first, for those who already have their headphones on. */
const LOUDNESS = [0.35, 0.7, 1]
/** Rarely reached by noise. Several sounds that also agree with each other leave no doubt. */
const CLEAR = 7
const CERTAIN = 12
const AGREE_MS = 2
/** Largest acceptable gap between a take and the music. */
export const TARGET_MS = 10
/** Phones and tablets never get as steady as `AGREE_MS`: the latest sounds then decide. */
const LATEST = 3 * STARTS_S.length

export interface Measurement {
  latencyMs: number
  /** Gap between the earliest and latest probe: how stable the latency is. */
  spreadMs: number
  detected: number
  sent: number
}

export interface Verification {
  meanErrorMs: number
  maxErrorMs: number
  detected: number
  sent: number
  passed: boolean
}

interface Heard {
  lagMs: number
  clarity: number
}

/**
 * Plays test sweeps and returns the delay of each one that may have come back through the microphone,
 * without the delay the browser has added since the microphone was opened (`mic.slipped`).
 */
async function listen(mic: Microphone, rounds: number, loudness: number, signal?: AbortSignal): Promise<{ heard: Heard[]; silent: boolean }> {
  const { ctx } = mic
  const sr = ctx.sampleRate
  const probe = makeProbe(sr)
  const starts = Array.from({ length: rounds }, (_, r) => STARTS_S.map((s) => Math.round((r * ROUND_S + s) * sr))).flat()
  const length = Math.round(rounds * ROUND_S * sr)
  const buffer = ctx.createBuffer(1, length, sr)
  for (const at of starts) buffer.getChannelData(0).set(probe, at)

  const start = Math.ceil((ctx.currentTime + 0.25) * sr)
  const end = start + length
  const capture = mic.record(start, end)
  const source = ctx.createBufferSource()
  const volume = ctx.createGain()
  volume.gain.value = loudness
  source.buffer = buffer
  source.connect(volume).connect(ctx.destination)
  source.start(start / sr)
  const cancel = () => {
    source.stop()
    mic.stop(Math.round(ctx.currentTime * sr))
  }
  signal?.addEventListener('abort', cancel)
  // An output that disappears stops the audio clock, and the recording would never end.
  const late = setTimeout(() => mic.stop(end), (length / sr + 1.5) * 1000)
  const { samples, slippedBefore } = await capture
  clearTimeout(late)
  signal?.removeEventListener('abort', cancel)
  signal?.throwIfAborted()
  const matches = starts.map((at) => findProbe(samples, probe, at, Math.round(MAX_LATENCY_S * sr), sr))
  return {
    heard: matches.filter((m) => m.clarity >= CLEAR).map((m) => ({ lagMs: ((m.lag - slippedBefore) / sr) * 1000, clarity: m.clarity })),
    silent: samples.every((v) => v === 0),
  }
}

/**
 * Right after a microphone opens, its delay can jump by 20 ms or more for a few seconds before it
 * settles for good. So measure in rounds until two in a row agree. In a noisy room or with a quiet
 * speaker, some sounds are missed or mistaken: those that agree with each other are the right ones.
 */
export async function calibrate(mic: Microphone, signal?: AbortSignal): Promise<Measurement> {
  let previous: Heard[] = []
  const sure: number[] = []
  let silent = true
  let certain = 0
  let loudness = 0
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const latest = await listen(mic, 1, LOUDNESS[loudness], signal)
    silent &&= latest.silent
    const clear = latest.heard.filter((h) => h.clarity >= CERTAIN)
    certain += clear.length
    sure.push(...clear.map((h) => h.lagMs))
    const lags = agreeing([...previous, ...latest.heard].map((h) => h.lagMs), AGREE_MS)
    const now = latest.heard.filter((h) => lags.includes(h.lagMs)).length
    // Six out of eight, or fewer once everything has been tried, but never by chance.
    if (now >= 2 && lags.length >= (round < MAX_ROUNDS - 1 ? 6 : 4)) {
      return { latencyMs: median(lags) + slippedMs(mic), spreadMs: spread(lags), detected: lags.length, sent: 2 * STARTS_S.length }
    }
    if (latest.heard.length < STARTS_S.length) loudness = Math.min(loudness + 1, LOUDNESS.length - 1)
    if (round === 1 && silent) break // Louder would change nothing.
    if (round === 3 && !certain) break
    previous = latest.heard
  }
  if (silent) throw new Error('The microphone sends no sound. Check that it is on, not muted, and chosen as the input.')
  if (certain >= 2 * STARTS_S.length) {
    // Most of the latest sounds within the accepted gap: the middle one is right to a few milliseconds.
    const latest = sure.slice(-LATEST)
    const lags = agreeing(latest, TARGET_MS)
    if (lags.length >= latest.length / 2 && lags.length >= STARTS_S.length) {
      return { latencyMs: median(lags) + slippedMs(mic), spreadMs: spread(lags), detected: lags.length, sent: latest.length }
    }
    throw new Error(`The delay keeps changing from one sound to the next (${Math.round(spread(latest))} ms apart). Stay still in a quiet room, then measure again. Bluetooth headphones cannot be measured.`)
  }
  throw new Error('The test sounds did not come back to the microphone. Turn up the volume, then hold one earcup against the microphone, or play through your speakers.')
}

const slippedMs = (mic: Microphone) => (mic.slipped / mic.ctx.sampleRate) * 1000

const spread = (lags: number[]) => (lags.length ? Math.max(...lags) - Math.min(...lags) : 0)

/** Repeats the measurement and reports what is left once `latencyMs` is compensated. */
export async function verify(mic: Microphone, latencyMs: number, signal?: AbortSignal, rounds = 5): Promise<Verification> {
  const expected = latencyMs - slippedMs(mic)
  const { heard } = await listen(mic, rounds, LOUDNESS.at(-1)!, signal)
  const errors = heard.filter((h) => h.clarity >= CERTAIN).map((h) => h.lagMs - expected)
  if (!errors.length) throw new Error('No test signal detected. Check the volume and the microphone.')
  const maxErrorMs = Math.max(...errors.map(Math.abs))
  const sent = rounds * STARTS_S.length
  return {
    meanErrorMs: errors.reduce((a, b) => a + b, 0) / errors.length,
    maxErrorMs,
    detected: errors.length,
    sent,
    passed: errors.length >= sent * 0.75 && maxErrorMs < TARGET_MS,
  }
}
