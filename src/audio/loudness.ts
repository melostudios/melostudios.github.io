/**
 * How loud a song is for the ear, as music sites measure it (ITU-R BS.1770, "LUFS"), and how high its
 * wave really climbs between two samples ("true peak").
 */

type Biquad = [b0: number, b1: number, b2: number, a1: number, a2: number]

/** The ear hears highs a little louder and deep lows less: a shelf, then a high-pass. */
function hearing(sampleRate: number): [Biquad, Biquad] {
  const k = Math.tan((Math.PI * 1681.974450955533) / sampleRate)
  const q = 0.7071752369554196
  const high = 10 ** (3.999843853973347 / 20)
  const band = high ** 0.4996667741545416
  const a0 = 1 + k / q + k * k
  const shelf: Biquad = [
    (high + (band * k) / q + k * k) / a0, (2 * (k * k - high)) / a0, (high - (band * k) / q + k * k) / a0,
    (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0,
  ]
  const c = Math.tan((Math.PI * 38.13547087602444) / sampleRate)
  const p = 0.5003270373238773
  const d0 = 1 + c / p + c * c
  return [shelf, [1, -2, 1, (2 * (c * c - 1)) / d0, (1 - c / p + c * c) / d0]]
}

const toLufs = (energy: number) => -0.691 + 10 * Math.log10(energy)
const fromLufs = (lufs: number) => 10 ** ((lufs + 0.691) / 10)
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

/** Loudness of the whole song in LUFS. Silences and very quiet parts do not count. -Infinity when there is nothing to hear. */
export function loudness(channels: Float32Array[], sampleRate: number): number {
  const step = Math.round(sampleRate / 10)
  const steps = new Float64Array(Math.floor(channels[0].length / step))
  const [f, g] = hearing(sampleRate)
  for (const samples of channels) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0
    for (let s = 0, i = 0; s < steps.length; s++) {
      let sum = 0
      for (const end = i + step; i < end; i++) {
        const x = samples[i]
        const y = f[0] * x + f[1] * x1 + f[2] * x2 - f[3] * y1 - f[4] * y2
        const z = y - 2 * y1 + y2 - g[3] * z1 - g[4] * z2
        x2 = x1
        x1 = x
        y2 = y1
        y1 = y
        z2 = z1
        z1 = z
        sum += z * z
      }
      steps[s] += sum / step
    }
  }
  // Blocks of 0.4 s, one every 0.1 s.
  const blocks: number[] = []
  for (let s = 3; s < steps.length; s++) blocks.push((steps[s] + steps[s - 1] + steps[s - 2] + steps[s - 3]) / 4)
  const heard = blocks.filter((e) => e > fromLufs(-70))
  if (!heard.length) return -Infinity
  const quiet = mean(heard) / 10
  return toLufs(mean(heard.filter((e) => e > quiet)))
}

const TAPS = 12
/** The three points between two samples, each computed from the twelve samples around them. */
const BETWEEN = [1, 2, 3].map((quarter) => {
  const taps = Float64Array.from({ length: TAPS }, (_, i) => {
    const t = i - (TAPS / 2 - 1) - quarter / 4
    return (Math.sin(Math.PI * t) / (Math.PI * t)) * Math.cos((Math.PI * t) / TAPS) ** 2
  })
  const sum = taps.reduce((total, v) => total + v, 0)
  return taps.map((v) => v / sum)
})

/** The highest point of the wave, also between the samples, where a converter or an MP3 would reach it. */
export function truePeak(channels: Float32Array[]): number {
  let top = 0
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i++) {
      top = Math.max(top, Math.abs(samples[i]))
      // Far from the top, the points in between cannot reach it.
      if (Math.abs(samples[i]) < top / 4) continue
      for (const taps of BETWEEN) {
        for (const from of [i - TAPS / 2, i - TAPS / 2 + 1]) {
          let sum = 0
          for (let n = 0; n < TAPS; n++) sum += (samples[from + n] ?? 0) * taps[n]
          top = Math.max(top, Math.abs(sum))
        }
      }
    }
  }
  return top
}
