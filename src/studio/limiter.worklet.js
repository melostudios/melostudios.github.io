// Last step of the mix: brings peaks above the ceiling back under it. Below, the sound comes out
// exactly as it went in, only later by the look-ahead, which lets the volume move smoothly before
// a peak instead of cutting it off. The studio takes this delay into account.
// The ceiling is full scale, or lower for a mastered song: the wave is then also watched between its
// samples, where it can climb higher.
const HOLD = Math.round(0.03 * sampleRate) // Longer than half a wave of the lowest notes, or they would be distorted.
const RELEASE = Math.exp(-1 / (0.08 * sampleRate))

// The three points between two samples, each computed from the twelve samples around them.
const TAPS = 12
const BETWEEN = [1, 2, 3].map((quarter) => {
  const taps = Float64Array.from({ length: TAPS }, (_, i) => {
    const t = i - (TAPS / 2 - 1) - quarter / 4
    return (Math.sin(Math.PI * t) / (Math.PI * t)) * Math.cos((Math.PI * t) / TAPS) ** 2
  })
  const sum = taps.reduce((total, v) => total + v, 0)
  return taps.map((v) => v / sum)
})

class Limiter extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'ceiling', defaultValue: 1, minValue: 0.1, maxValue: 1, automationRate: 'k-rate' }]
  }

  constructor({ processorOptions }) {
    super()
    const ahead = processorOptions.lookAhead
    this.ahead = ahead
    this.delay = [new Float32Array(ahead), new Float32Array(ahead)]
    this.at = 0
    this.frame = 0
    // Lowest gain needed over the last frames: a queue of rising values, the lowest first.
    this.window = ahead + HOLD
    this.gains = new Float64Array(this.window + 1)
    this.frames = new Float64Array(this.window + 1)
    this.first = 0
    this.count = 0
    this.released = 1
    // Average of the last values, which reaches the needed gain just before the peak comes out: points
    // between samples are only known half a filter later.
    this.span = ahead - TAPS / 2
    this.recent = new Float64Array(this.span).fill(1)
    this.recentAt = 0
    this.sum = this.span
    this.quiet = this.span
    // The last samples of each side, written twice so that they can always be read in one go.
    this.last = [new Float64Array(2 * TAPS), new Float64Array(2 * TAPS)]
    this.lastAt = 0
  }

  /** Highest of the points between the two samples in the middle of the last ones. */
  between() {
    let top = 0
    for (const last of this.last) {
      for (const taps of BETWEEN) {
        let sum = 0
        for (let n = 0; n < TAPS; n++) sum += last[this.lastAt + n] * taps[n]
        top = Math.max(top, Math.abs(sum))
      }
    }
    return top
  }

  lowest(needed) {
    const size = this.gains.length
    if (this.count && this.frames[this.first] <= this.frame - this.window) {
      this.first = (this.first + 1) % size
      this.count--
    }
    if (needed < 1) {
      while (this.count && this.gains[(this.first + this.count - 1) % size] >= needed) this.count--
      const last = (this.first + this.count++) % size
      this.gains[last] = needed
      this.frames[last] = this.frame
    }
    return this.count ? this.gains[this.first] : 1
  }

  process([input], [output], params) {
    const ceiling = params.ceiling[0]
    const [left, right] = output
    const inL = input[0]
    const inR = input[1] ?? inL
    for (let i = 0; i < left.length; i++) {
      // A single invalid number would otherwise silence everything that follows.
      const l = inL && Number.isFinite(inL[i]) ? inL[i] : 0
      const r = inR && Number.isFinite(inR[i]) ? inR[i] : 0
      let peak = Math.max(Math.abs(l), Math.abs(r))
      if (ceiling < 1) {
        const n = this.lastAt
        this.last[0][n] = this.last[0][n + TAPS] = l
        this.last[1][n] = this.last[1][n + TAPS] = r
        this.lastAt = (n + 1) % TAPS
        peak = Math.max(peak, this.between())
      }
      const low = this.lowest(peak > ceiling ? ceiling / peak : 1)
      this.released = low < this.released ? low : low + RELEASE * (this.released - low)
      if (this.released > 0.99999) this.released = 1

      const { at, recentAt } = this
      this.sum += this.released - this.recent[recentAt]
      this.recent[recentAt] = this.released
      this.recentAt = (recentAt + 1) % this.span
      this.quiet = this.released === 1 ? this.quiet + 1 : 0
      if (this.quiet >= this.span) this.sum = this.span // Exactly 1 again, whatever the rounding.
      const gain = this.sum / this.span

      left[i] = this.delay[0][at] * gain
      right[i] = this.delay[1][at] * gain
      this.delay[0][at] = l
      this.delay[1][at] = r
      this.at = (at + 1) % this.ahead
      this.frame++
    }
    return true
  }
}

registerProcessor('melo-limiter', Limiter)
