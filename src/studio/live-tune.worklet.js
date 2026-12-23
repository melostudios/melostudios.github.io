// Pitch correction while singing. The recording itself is never changed: this is only for the ears of
// the singer. The corrected take, computed afterwards by tune.ts with the same settings, is better:
// it knows what comes next and keeps the character of the voice.
//
// The voice is read from a short memory, slightly faster or slower than it is written. When the reader
// gets too close to the present, or too far from it, it jumps by exactly one vibration of the voice,
// which cannot be heard. The delay therefore stays below one vibration: 2 to 9 ms.

const LOWEST_HZ = 75
const HIGHEST_HZ = 1000
const HOP = 256 // Frames between two searches for the pitch, about 5 ms.
const VOICED = 0.15
const STICKINESS = 0.3 // The same as in tune.ts.
const NEAREST = 16 // Smallest delay, in frames.
const FADE = 96
const MEMORY = 8192 // A power of two.
const ROUGH = Math.max(1, Math.floor(sampleRate / 12000))
const LONGEST = Math.ceil(sampleRate / ROUGH / LOWEST_HZ)
const SHORTEST = Math.floor(sampleRate / ROUGH / HIGHEST_HZ)

class LiveTune extends AudioWorkletProcessor {
  constructor() {
    super()
    this.memory = new Float32Array(MEMORY)
    this.written = 0
    this.recent = new Float32Array(LONGEST * 2 + 2) // The latest sound, at a low rate.
    this.differences = new Float32Array(LONGEST + 2)
    this.delay = NEAREST
    this.fading = 0 // Frames left in the jump in progress,
    this.oldDelay = NEAREST // and where it comes from.
    this.period = 0
    this.previous = 0
    this.note = 0
    this.moved = 0
    this.ratio = 1
    this.settings = { notes: null, amount: 1, speedMs: 40, cents: 0 }
    this.port.onmessage = ({ data }) => {
      this.settings = data
      this.note = 0 // It may not belong to the new key.
    }
  }

  at(delay) {
    const position = this.written - delay
    const whole = Math.floor(position)
    const t = position - whole
    const m = this.memory
    const b = m[whole & (MEMORY - 1)]
    if (t === 0) return b
    const a = m[(whole - 1) & (MEMORY - 1)]
    const c = m[(whole + 1) & (MEMORY - 1)]
    const d = m[(whole + 2) & (MEMORY - 1)]
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
  }

  jump(delay) {
    this.oldDelay = this.delay
    this.delay = delay
    this.fading = FADE
  }

  /** The length of a vibration in frames, or 0 without a clear note. */
  findPeriod() {
    const { recent, differences: diff } = this
    const size = LONGEST
    const from = this.written - recent.length * ROUGH
    let energy = 0
    for (let i = 0; i < recent.length; i++) {
      let sum = 0
      for (let k = 0; k < ROUGH; k++) sum += this.memory[(from + i * ROUGH + k) & (MEMORY - 1)]
      recent[i] = sum / ROUGH
      energy += recent[i] ** 2
    }
    if (energy / recent.length < 1e-6) return 0
    // Compare the end of the sound with what came just before.
    const end = recent.length - size
    let total = 0
    for (let lag = 1; lag <= LONGEST + 1; lag++) {
      let d = 0
      for (let i = end; i < recent.length; i++) d += (recent[i] - recent[i - lag]) ** 2
      total += d
      diff[lag] = total > 0 ? (d * lag) / total : 1
    }
    let rough = 0
    for (let lag = SHORTEST; lag <= LONGEST; lag++) {
      if (diff[lag] < VOICED && diff[lag] <= diff[lag + 1]) {
        rough = lag * ROUGH
        break
      }
    }
    if (!rough) return 0
    // To a fraction of a frame.
    const span = Math.max(256, Math.min(1024, rough * 2))
    const at = (lag) => {
      let d = 0
      for (let i = 1; i <= span; i++) d += (this.memory[(this.written - i) & (MEMORY - 1)] - this.memory[(this.written - i - lag) & (MEMORY - 1)]) ** 2
      return d
    }
    let best = rough
    let least = Infinity
    for (let lag = rough - ROUGH; lag <= rough + ROUGH; lag++) {
      const d = at(lag)
      if (d < least) {
        least = d
        best = lag
      }
    }
    const before = at(best - 1)
    const after = at(best + 1)
    const curve = before - 2 * least + after
    return curve > 0 ? best + Math.max(-0.5, Math.min(0.5, (before - after) / (2 * curve))) : best
  }

  follow() {
    const { notes, amount, speedMs, cents } = this.settings
    const period = notes ? this.findPeriod() : 0
    const midi = period ? 69 + 12 * Math.log2(sampleRate / period / 440) - cents / 100 : 0
    // A sudden leap must be confirmed: it is often a mistake at the start or the end of a note.
    const sure = midi && Math.abs(midi - this.previous) < 3
    this.previous = midi
    if (!sure) {
      if (!midi && this.period) {
        this.period = 0
        this.note = 0
        this.moved = 0
        this.ratio = 1
      }
      return
    }
    this.period = period
    let nearest = Infinity
    for (let n = Math.floor(midi) - 3; n <= midi + 4; n++) {
      if (notes.includes(((n % 12) + 12) % 12) && Math.abs(n - midi) < Math.abs(nearest - midi)) nearest = n
    }
    if (!this.note || Math.abs(midi - this.note) > Math.abs(midi - nearest) + STICKINESS) this.note = nearest
    const pace = speedMs > 0 ? 1 - Math.exp((-HOP * 1000) / sampleRate / speedMs) : 1
    this.moved += pace * (this.note - midi - this.moved)
    this.ratio = 2 ** ((this.moved * amount) / 12)
  }

  process([input], [output]) {
    const [out] = output
    const sound = input[0]
    for (let i = 0; i < out.length; i++) {
      const v = sound ? sound[i] : 0
      this.memory[this.written & (MEMORY - 1)] = Number.isFinite(v) ? v : 0
      if (this.written % HOP === 0) this.follow()

      if (this.fading) {
        const share = this.fading-- / (FADE + 1)
        out[i] = share * this.at(this.oldDelay) + (1 - share) * this.at(this.delay)
        this.oldDelay += 1 - this.ratio
      } else {
        out[i] = this.at(this.delay)
        if (!this.period) {
          if (this.delay !== NEAREST) this.jump(NEAREST)
        } else if (this.delay < NEAREST) this.jump(this.delay + this.period)
        else if (this.delay > NEAREST + this.period + 1) this.jump(this.delay - this.period)
      }
      this.delay += 1 - this.ratio
      this.written++
    }
    return true
  }
}

registerProcessor('melo-live-tune', LiveTune)
