/** Moves a sung part onto the beat: finds where its syllables start, and by how much they all miss. */

const HOP = 0.01

/** The moments where the sound suddenly gets louder, in seconds. */
export function onsets(samples: Float32Array, sampleRate: number): number[] {
  const hop = Math.round(sampleRate * HOP)
  const levels = new Float64Array(Math.floor(samples.length / hop))
  let top = -Infinity
  for (let i = 0; i < levels.length; i++) {
    let sum = 0
    for (let j = i * hop; j < (i + 1) * hop; j++) sum += samples[j] * samples[j]
    levels[i] = 10 * Math.log10(sum / hop + 1e-12)
    top = Math.max(top, levels[i])
  }
  const found: number[] = []
  for (let i = 5; i < levels.length; i++) {
    const before = (levels[i - 5] + levels[i - 4] + levels[i - 3] + levels[i - 2]) / 4
    if (levels[i] > top - 25 && levels[i] - before > 9 && (!found.length || i * HOP - found[found.length - 1] > 0.12)) found.push(i * HOP)
  }
  return found
}

/**
 * The shift, in seconds, that puts these moments on a grid of `step` seconds. Null when they do not
 * agree well enough on one: free singing must not be moved on a guess.
 */
export function gridShift(times: number[], step: number): number | null {
  if (times.length < 8) return null
  let x = 0
  let y = 0
  for (const time of times) {
    const angle = (2 * Math.PI * time) / step
    x += Math.cos(angle)
    y += Math.sin(angle)
  }
  if (Math.hypot(x, y) / times.length < 0.6) return null
  return (-Math.atan2(y, x) / (2 * Math.PI)) * step
}
