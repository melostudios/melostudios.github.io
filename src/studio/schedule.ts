import { clipEnd, type Clip, type Point } from './model'

/** Cutting a sound in the middle of a wave makes a click: every cut gets a fade this short, in seconds. */
const EDGE = 0.003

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
 * The clip as it should be played. Where it cuts into a recording, it gets a very short fade. Where
 * another sound follows at once, it lasts a little longer so that the two cross without a dip. The
 * natural start and end of a file, and two clips that continue the same sound, are left untouched.
 */
export function withSoftEdges(clip: Clip, others: Clip[], audioDuration: number, sampleRate: number): Clip {
  const same = (a: number, b: number) => Math.abs(a - b) < 0.6 / sampleRate
  const continues = (a: Clip, b: Clip) =>
    a.assetId === b.assetId && a.gain === b.gain && !a.fadeOut && !b.fadeIn && same(a.offset + a.duration, b.offset)
  const end = clipEnd(clip)
  const before = others.find((c) => same(clipEnd(c), clip.start))
  const after = others.find((c) => c !== clip && same(c.start, end))
  let { fadeIn, fadeOut, duration } = clip
  if (!fadeIn && clip.offset * sampleRate > 0.6 && !(before && continues(before, clip))) {
    fadeIn = Math.min(EDGE, (duration - fadeOut) / 2)
  }
  const left = audioDuration - clip.offset - duration
  if (!fadeOut && left * sampleRate > 2 && !(after && continues(clip, after))) {
    if (after && left > EDGE) duration += fadeOut = EDGE
    else fadeOut = Math.min(EDGE, duration - fadeIn)
  }
  return { ...clip, fadeIn, fadeOut, duration }
}

/** Time to move to a new value, so that it does not click. */
const GLIDE = 0.005

/** Value of a curve at a moment of the song. */
export function valueAt(points: Point[], time: number, rest: number): number {
  const next = points.findIndex((p) => p.time >= time)
  if (next === -1) return points.at(-1)?.value ?? rest
  if (next === 0) return points[0].value
  const [a, b] = [points[next - 1], points[next]]
  return b.time === a.time ? b.value : a.value + ((b.value - a.value) * (time - a.time)) / (b.time - a.time)
}

/**
 * Makes a setting follow a curve over a segment. With `glide`, the setting moves over to it from the
 * value it has; without, it starts right on it.
 */
export function scheduleCurve(param: AudioParam, points: Point[], rest: number, segment: Segment, notBefore = segment.at, glide = false) {
  const origin = segment.at - segment.from
  const from = Math.max(segment.from, notBefore - origin)
  if (from >= segment.to) return
  const start = glide ? Math.min(segment.to, from + GLIDE) : from
  if (glide) param.linearRampToValueAtTime(valueAt(points, start, rest), origin + start)
  else param.setValueAtTime(valueAt(points, from, rest), origin + from)
  for (const point of points) if (point.time > start && point.time < segment.to) param.linearRampToValueAtTime(point.value, origin + point.time)
  if (segment.to !== Infinity && segment.to > start) param.linearRampToValueAtTime(valueAt(points, segment.to, rest), origin + segment.to)
}

/**
 * Schedules the clips of a track for one segment, ignoring what falls before `notBefore`. A clip that
 * cannot be played is reported and does not prevent the others from playing.
 */
export function scheduleTrack(
  ctx: BaseAudioContext,
  destination: AudioNode,
  clips: Clip[],
  buffers: (assetId: string) => AudioBuffer | undefined,
  segment: Segment,
  onError: (e: unknown) => void,
  notBefore = segment.at,
): Voice[] {
  return clips.flatMap((clip) => {
    const buffer = buffers(clip.assetId)
    if (!buffer) return []
    try {
      const soft = withSoftEdges(clip, clips, buffer.duration, ctx.sampleRate)
      return scheduleClip(ctx, destination, soft, buffer, segment, notBefore) ?? []
    } catch (e) {
      onError(e)
      return []
    }
  })
}

/** Returns null when there is nothing to hear. If it throws, nothing has started. */
function scheduleClip(
  ctx: BaseAudioContext,
  destination: AudioNode,
  clip: Clip,
  buffer: AudioBuffer,
  segment: Segment,
  notBefore: number,
): Voice | null {
  // Whole frames only: a fractional start would make the browser interpolate and blur the audio.
  const q = (t: number) => Math.round(t * ctx.sampleRate) / ctx.sampleRate
  const origin = segment.at - segment.from
  const end = clipEnd(clip)
  const from = q(Math.max(clip.start, segment.from, notBefore - origin))
  const to = q(Math.min(end, segment.to))
  if (to <= from) return null

  // Starting or looping in the middle of a sound cuts it too. Edits made while it plays do not
  // (`notBefore`): the same sound goes on.
  const edge = Math.min(EDGE, (to - from) / 2)
  const cutIn = segment.from > clip.start && notBefore <= segment.at
  const cutOut = segment.to < end
  const gainAt = (t: number) =>
    levelAt(clip, t - clip.start) *
    (cutIn ? Math.min(1, Math.max(0, t - from) / edge) : 1) *
    (cutOut ? Math.min(1, Math.max(0, to - t) / edge) : 1)
  const corners = [clip.start + clip.fadeIn, end - clip.fadeOut, end]
  if (cutIn) corners.push(from + edge)
  if (cutOut) corners.push(to - edge, to)

  const source = ctx.createBufferSource()
  const envelope = ctx.createGain()
  source.buffer = buffer
  const at = q(origin + from)
  envelope.gain.value = gainAt(from) // Rounding can let one sample out before the first event.
  envelope.gain.setValueAtTime(gainAt(from), at)
  for (const corner of corners.sort((a, b) => a - b)) {
    if (corner > from && (corner <= to || !cutOut)) envelope.gain.linearRampToValueAtTime(gainAt(corner), origin + corner)
  }
  source.connect(envelope).connect(destination)
  source.start(at, q(clip.offset) + (from - q(clip.start)), to - from)
  return { source, envelope }
}
