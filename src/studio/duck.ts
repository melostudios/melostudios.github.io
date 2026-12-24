/** A song that steps back while somebody sings: its volume follows the voices, worked out from their sound. */
import { clipEnd, isAudible, voiceTracks, type Point, type Project, type Track } from './model'

/** What is left of the volume under a voice, about -7 dB. */
export const DUCKED = 0.45
/** Below this, about -40 dB, nothing is being sung. */
const THRESHOLD = 0.01
const BLOCK = 0.05
/** The song steps back just before the voice, and returns slowly after it, in seconds. */
const DOWN = 0.15
const UP = 0.5
/** Shorter silences between two words do not bring the song back. */
const BREATH = 0.8

const loudness = new WeakMap<AudioBuffer, Float32Array>()

/** Which blocks of a recording hold sound. */
function levels(buffer: AudioBuffer): Float32Array {
  let found = loudness.get(buffer)
  if (found) return found
  const data = buffer.getChannelData(0)
  const size = Math.round(BLOCK * buffer.sampleRate)
  found = new Float32Array(Math.ceil(data.length / size))
  for (let i = 0; i < found.length; i++) {
    let sum = 0
    const end = Math.min(data.length, (i + 1) * size)
    for (let j = i * size; j < end; j++) sum += data[j] * data[j]
    found[i] = Math.sqrt(sum / (end - i * size))
  }
  loudness.set(buffer, found)
  return found
}

/** The volume of a track along the song, on top of everything else. Empty when it does not step back. */
export function duckCurve(p: Project, track: Track, buffer: (assetId: string) => AudioBuffer | undefined): Point[] {
  if (!track.duck) return []
  const sung: [number, number][] = []
  for (const voice of voiceTracks(p)) {
    if (voice.id === track.id || voice.duck || !isAudible(p, voice) || voice.gain === 0) continue
    for (const clip of voice.clips) {
      const sound = buffer(clip.assetId)
      if (!sound) continue
      const found = levels(sound)
      for (let i = Math.floor(clip.offset / BLOCK); i < found.length && i * BLOCK < clip.offset + clip.duration; i++) {
        if (found[i] < THRESHOLD) continue
        const from = clip.start + Math.max(0, i * BLOCK - clip.offset)
        sung.push([from, Math.min(clipEnd(clip), from + BLOCK)])
      }
    }
  }
  sung.sort((a, b) => a[0] - b[0])
  const phrases: [number, number][] = []
  for (const [from, to] of sung) {
    const last = phrases.at(-1)
    if (last && from - last[1] < BREATH) last[1] = Math.max(last[1], to)
    else phrases.push([from, to])
  }
  return phrases.flatMap(([from, to]) => [
    // A voice right at the start finds the song already lowered.
    ...(from > DOWN ? [{ time: from - DOWN, value: 1 }] : []),
    { time: from, value: DUCKED }, { time: to, value: DUCKED }, { time: to + UP, value: 1 },
  ])
}
