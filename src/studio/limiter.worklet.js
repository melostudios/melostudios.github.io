// Last step of the mix: brings peaks above full scale back under it. Below full scale, the sound comes
// out exactly as it went in, only later by the look-ahead, which lets the volume move smoothly before
// a peak instead of cutting it off. The studio takes this delay into account.
const HOLD = Math.round(0.03 * sampleRate) // Longer than half a wave of the lowest notes, or they would be distorted.
const RELEASE = Math.exp(-1 / (0.08 * sampleRate))

class Limiter extends AudioWorkletProcessor {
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
    // Average of the last `ahead` values, which reaches the needed gain just as the peak comes out.
    this.recent = new Float64Array(ahead).fill(1)
    this.sum = ahead
    this.quiet = ahead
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

  process([input], [output]) {
    const [left, right] = output
    const inL = input[0]
    const inR = input[1] ?? inL
    for (let i = 0; i < left.length; i++) {
      // A single invalid number would otherwise silence everything that follows.
      const l = inL && Number.isFinite(inL[i]) ? inL[i] : 0
      const r = inR && Number.isFinite(inR[i]) ? inR[i] : 0
      const peak = Math.max(Math.abs(l), Math.abs(r))
      const low = this.lowest(peak > 1 ? 1 / peak : 1)
      this.released = low < this.released ? low : low + RELEASE * (this.released - low)
      if (this.released > 0.99999) this.released = 1

      const { at } = this
      this.sum += this.released - this.recent[at]
      this.recent[at] = this.released
      this.quiet = this.released === 1 ? this.quiet + 1 : 0
      if (this.quiet >= this.ahead) this.sum = this.ahead // Exactly 1 again, whatever the rounding.
      const gain = this.sum / this.ahead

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
