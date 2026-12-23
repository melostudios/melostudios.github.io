// Noise gate, de-esser, compressor and saturation. The browser's own compressor delays the signal by about 6 ms, which
// would put a compressed track out of time with the others: these add no delay.
// log(cosh(x)), the integral of tanh, without overflow.
const area = (x) => {
  const size = Math.abs(x)
  return size + Math.log1p(Math.exp(-2 * size)) - Math.LN2
}

const alike = (a, b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

// Frames between two computations of the volume of the compressor, which moves in a straight line in between.
const STEP = 8

// An effect that starts or stops passes from the untouched sound to its own over this time, in seconds.
const PASSAGE = 0.012
// And a setting that changes follows with this time constant. A jump of either would click.
const GLIDE = 0.05
const GLIDING = ['threshold', 'ratio', 'knee', 'makeup', 'deEss', 'drive']

class Dynamics extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const p = (name, defaultValue, minValue, maxValue) => ({ name, defaultValue, minValue, maxValue, automationRate: 'k-rate' })
    return [
      p('on', 0, 0, 1),
      p('threshold', -18, -60, 0),
      p('ratio', 3, 1, 1000),
      p('knee', 6, 0, 24),
      p('attack', 0.01, 0, 1),
      p('release', 0.15, 0.001, 5),
      p('makeup', 0, 0, 24),
      p('gateOn', 0, 0, 1),
      p('gateThreshold', -50, -90, 0),
      p('gateRelease', 0.15, 0.001, 5),
      p('deEss', 0, 0, 1),
      p('drive', 0, 0, 1),
    ]
  }

  constructor() {
    super()
    this.settings = {}
    /** How much of each effect is heard, from 0 to 1. Unknown until the first sound. */
    this.amounts = {}
    this.dry = [new Float32Array(128), new Float32Array(128)]
    this.reset()
    this.port.postMessage('ready')
  }

  reset() {
    this.envelope = 0
    this.volume = 1
    this.gateLevel = 0
    this.gateGain = 1
    this.gateHold = 0
    this.previous = [0, 0]
    this.sibilance = 0
    this.body = 0
    // High-pass at 5.5 kHz, one state per channel.
    const w = (2 * Math.PI * 5500) / sampleRate
    const alpha = Math.sin(w) / Math.SQRT2
    const cos = Math.cos(w)
    this.hp = [(1 + cos) / 2 / (1 + alpha), (-2 * cos) / (1 + alpha), (1 - alpha) / (1 + alpha)]
    this.shelfG = Math.tan(w / 2)
    this.shelfState = [new Float64Array(2), new Float64Array(2)]
    this.hpState = [new Float64Array(4), new Float64Array(4)]
  }

  highPass(channel, x) {
    const [b, a1, a2] = this.hp
    const s = this.hpState[channel]
    const y = b * (x - 2 * s[0] + s[1]) - a1 * s[2] - a2 * s[3]
    s[1] = s[0]
    s[0] = x
    s[3] = s[2]
    s[2] = y
    return y
  }

  // High shelf at 5.5 kHz whose gain can change on every sample (state-variable filter).
  shelf(channel, x, gain) {
    const s = this.shelfState[channel]
    const a = gain === 1 ? 1 : Math.sqrt(gain)
    const g = gain === 1 ? this.shelfG : this.shelfG * Math.sqrt(a)
    const k = Math.SQRT2
    const v3 = x - s[1]
    const band = (s[0] + g * v3) / (1 + g * (g + k))
    const low = s[1] + g * band
    s[0] = 2 * band - s[0]
    s[1] = 2 * low - s[1]
    return gain * x + k * (1 - a) * a * band + (1 - gain) * low
  }

  gate(left, right, settings) {
    const open = 10 ** (settings.gateThreshold / 20)
    const close = open * 0.5 // 6 dB lower, so that the gate does not flutter around the threshold.
    const fall = Math.exp(-1 / (0.02 * sampleRate))
    const attack = Math.exp(-1 / (0.0005 * sampleRate))
    const release = Math.exp(-1 / (settings.gateRelease * sampleRate))
    for (let i = 0; i < left.length; i++) {
      this.gateLevel = Math.max(Math.abs(left[i]), Math.abs(right[i]), this.gateLevel * fall)
      if (this.gateLevel > open) this.gateHold = 0.05 * sampleRate
      else if (this.gateLevel < close) this.gateHold--
      const target = this.gateHold > 0 ? 1 : 0
      this.gateGain = target + (target ? attack : release) * (this.gateGain - target)
      left[i] *= this.gateGain
      right[i] *= this.gateGain
    }
  }

  // Soft clipping, slightly uneven like a tube. Averaging the curve between two samples keeps most of
  // the harsh, false harmonics of digital distortion away, for a delay of half a sample.
  saturate(samples, channel, drive) {
    const push = 1 + 11 * drive * drive
    const bias = 0.15 * drive
    const rest = Math.tanh(bias)
    // Same loudness for a voice around -12 dB, whatever the drive.
    const level = 0.25 / (Math.tanh(0.25 * push + bias) - rest)
    let last = this.previous[channel] * push + bias
    let lastArea = area(last)
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i] * push + bias
      const nextArea = area(x)
      const curve = Math.abs(x - last) > 1e-4 ? (nextArea - lastArea) / (x - last) : Math.tanh((x + last) / 2)
      this.previous[channel] = samples[i]
      last = x
      lastArea = nextArea
      samples[i] = (curve - rest) * level
    }
  }

  // Lowers only the high band, and only while it dominates the voice.
  deEss(left, right, amount, same) {
    const mono = same && alike(this.hpState[0], this.hpState[1]) && alike(this.shelfState[0], this.shelfState[1])
    const attack = Math.exp(-1 / (0.001 * sampleRate))
    const release = Math.exp(-1 / (0.06 * sampleRate))
    const limit = 0.7 - 0.5 * amount
    const floor = 1 - 0.85 * amount
    for (let i = 0; i < left.length; i++) {
      const hl = this.highPass(0, left[i])
      const hr = mono ? hl : this.highPass(1, right[i])
      const high = Math.max(Math.abs(hl), Math.abs(hr))
      const full = Math.max(Math.abs(left[i]), Math.abs(right[i]))
      this.sibilance = high + (high > this.sibilance ? attack : release) * (this.sibilance - high)
      this.body = full + (full > this.body ? attack : release) * (this.body - full)
      const share = this.sibilance / (this.body + 1e-6)
      const keep = share > limit ? Math.max(floor, limit / share) : 1
      left[i] = this.shelf(0, left[i], keep)
      right[i] = mono ? left[i] : this.shelf(1, right[i], keep)
    }
    if (mono) {
      this.hpState[1].set(this.hpState[0])
      this.shelfState[1].set(this.shelfState[0])
    }
  }

  /** Reads the settings. Those that shape the sound follow little by little, unless their effect is silent. */
  read(params) {
    const { settings, amounts } = this
    const share = 1 - Math.exp(-128 / (GLIDE * sampleRate))
    for (const name of Object.keys(params)) {
      const wanted = params[name][0]
      // An effect turned off is given a strength of zero: it keeps its own while it fades.
      if ((name === 'deEss' || name === 'drive') && !wanted) continue
      const effect = name === 'deEss' || name === 'drive' ? name : 'on'
      const far = settings[name] !== undefined && Math.abs(wanted - settings[name]) > 1e-4
      settings[name] = far && amounts[effect] && GLIDING.includes(name) ? settings[name] + share * (wanted - settings[name]) : wanted
    }
    return settings
  }

  /** Runs an effect on the sound, blended with the untouched sound while it starts or stops. */
  apply(name, wanted, left, right, work) {
    const from = this.amounts[name] ?? +wanted
    const reach = left.length / (PASSAGE * sampleRate)
    const to = wanted ? Math.min(1, from + reach) : Math.max(0, from - reach)
    this.amounts[name] = to
    if (!from && !to) return
    if (from === 1 && to === 1) return work()
    const [l, r] = this.dry
    l.set(left)
    r.set(right)
    work()
    for (let i = 0; i < left.length; i++) {
      const amount = from + ((to - from) * (i + 1)) / left.length
      left[i] = l[i] + amount * (left[i] - l[i])
      right[i] = r[i] + amount * (right[i] - r[i])
    }
  }

  process([input], [output], params) {
    if (!input.length) return true
    const [left, right] = output
    left.set(input[0])
    right.set(input[1] ?? input[0])
    const settings = this.read(params)
    this.apply('gate', params.gateOn[0] > 0.5, left, right, () => this.gate(left, right, settings))
    // Most voices are mono: the costly parts then need to be done only once.
    this.apply('deEss', params.deEss[0] > 0, left, right, () => this.deEss(left, right, settings.deEss, alike(left, right)))
    if (!this.amounts.on) this.volume = 1
    this.apply('on', params.on[0] > 0.5, left, right, () => this.compress(left, right, settings))
    this.apply('drive', params.drive[0] > 0, left, right, () => {
      const mono = alike(left, right) && this.previous[0] === this.previous[1]
      this.saturate(left, 0, settings.drive)
      if (mono) {
        right.set(left)
        this.previous[1] = this.previous[0]
      } else this.saturate(right, 1, settings.drive)
    })
    // An invalid number in the sound must not stay in the memory of the effects.
    if (!Number.isFinite(left[left.length - 1] + right[right.length - 1] + this.envelope + this.gateLevel + this.body)) {
      left.fill(0)
      right.fill(0)
      this.reset()
    }
    return true
  }

  compress(left, right, settings) {
    const threshold = settings.threshold
    const slope = 1 - 1 / settings.ratio
    const knee = settings.knee
    const attack = settings.attack > 0 ? Math.exp(-1 / (settings.attack * sampleRate)) : 0
    const release = Math.exp(-1 / (settings.release * sampleRate))
    const makeup = settings.makeup

    for (let from = 0; from < left.length; from += STEP) {
      const to = Math.min(left.length, from + STEP)
      for (let i = from; i < to; i++) {
        const peak = Math.max(Math.abs(left[i]), Math.abs(right[i]))
        this.envelope = peak + (peak > this.envelope ? attack : release) * (this.envelope - peak)
      }
      const over = 20 * Math.log10(this.envelope + 1e-9) - threshold
      let reduction = 0
      if (2 * over >= knee) reduction = slope * over
      else if (2 * over > -knee) reduction = (slope * (over + knee / 2) ** 2) / (2 * knee)
      const next = 10 ** ((makeup - reduction) / 20)
      const change = (next - this.volume) / (to - from)
      for (let i = from; i < to; i++) {
        this.volume += change
        left[i] *= this.volume
        right[i] *= this.volume
      }
      this.volume = next
    }
  }
}

registerProcessor('melo-dynamics', Dynamics)
