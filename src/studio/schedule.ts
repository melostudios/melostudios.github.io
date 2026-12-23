import { clipEnd, type Clip } from './model'

/** A stretch of the song, [from, to), that starts playing at `at` on the audio clock. */
export interface Segment {
  at: number
  from: number
  to: number
}

export interface Voice {
  source: AudioBufferSourceNode
  envelope: GainNode
}

/** Gain of a clip at a moment counted from its start. */
export function levelAt(c: Clip, time: number): number {
  const t = Math.max(0, time)
  if (t < c.fadeIn) return (c.gain * t) / c.fadeIn
  const left = c.duration - t
  // Rounding can put the end of a clip a hair past its duration: without a fade, that is not zero over zero.
  if (c.fadeOut > 0 && left < c.fadeOut) return (c.gain * Math.max(0, left)) / c.fadeOut
  return c.gain
}

/**
 * Schedules one clip for one segment, ignoring what falls before `notBefore`. Returns null when
 * there is nothing to hear. If it throws, nothing has started.
 */
export function scheduleClip(
  ctx: BaseAudioContext,
  destination: AudioNode,
  clip: Clip,
  buffer: AudioBuffer | undefined,
  segment: Segment,
  notBefore = segment.at,
): Voice | null {
  // Whole frames only: a fractional start would make the browser interpolate and blur the audio.
  const q = (t: number) => Math.round(t * ctx.sampleRate) / ctx.sampleRate
  const origin = segment.at - segment.from
  const from = q(Math.max(clip.start, segment.from, notBefore - origin))
  const to = q(Math.min(clipEnd(clip), segment.to))
  if (!buffer || to <= from) return null

  const source = ctx.createBufferSource()
  const envelope = ctx.createGain()
  source.buffer = buffer
  const local = (t: number) => t - clip.start
  const at = (t: number) => q(origin + t)
  envelope.gain.setValueAtTime(levelAt(clip, local(from)), at(from))
  for (const corner of [clip.start + clip.fadeIn, clipEnd(clip) - clip.fadeOut, clipEnd(clip)]) {
    if (corner > from) envelope.gain.linearRampToValueAtTime(levelAt(clip, local(corner)), origin + corner)
  }
  source.connect(envelope).connect(destination)
  source.start(at(from), q(clip.offset) + (from - q(clip.start)), to - from)
  return { source, envelope }
}
