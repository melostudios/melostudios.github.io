/** Guitar and bass amplifiers, made of the browser's own filters and one curve that rounds the peaks. */
import type { Amp, AmpModel } from './model'

/** The level a plugged instrument usually has: what comes out of an amp is as loud as what went in. */
const NOMINAL = 0.2

interface Voicing {
  /** Below this, the amp hears nothing, in Hz. */
  tight: number
  /** How hard the curve is driven, from the softest setting to the hardest. */
  gain: [number, number]
  /** Leans the curve to one side, which adds warmth. */
  bias: number
  tone: { frequency: number; db: number }
  /** Where the loudspeaker stops, in Hz. */
  speaker: number
}

export const VOICINGS: Record<AmpModel, Voicing> = {
  clean: { tight: 80, gain: [0.6, 2], bias: 0, tone: { frequency: 3000, db: 3 }, speaker: 6000 },
  crunch: { tight: 100, gain: [1.5, 8], bias: 0.2, tone: { frequency: 800, db: 3 }, speaker: 5000 },
  lead: { tight: 120, gain: [6, 30], bias: 0.1, tone: { frequency: 1000, db: 5 }, speaker: 4500 },
  bass: { tight: 35, gain: [0.8, 5], bias: 0.1, tone: { frequency: 100, db: 4 }, speaker: 3500 },
}

const shape = (x: number, bias: number) => Math.tanh(2 * x + bias) - Math.tanh(bias)

/** What the knob does: the gain into the curve, and what keeps the level afterwards. */
export function ampGains({ model, drive }: Amp) {
  const { gain: [soft, hard], bias } = VOICINGS[model]
  const into = soft * (hard / soft) ** drive
  return { into, out: NOMINAL / shape(NOMINAL * into, bias) }
}

/** The tone knobs, in dB: flat in the middle, 12 dB either way. */
export const knobDb = (value: number) => (value - 0.5) * 24

export function ampCurve(bias: number): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(2048)
  for (let i = 0; i < curve.length; i++) curve[i] = shape((2 * i) / (curve.length - 1) - 1, bias)
  return curve
}

/** An amp between two points, built only once somebody plugs into it. */
export function createAmp(ctx: BaseAudioContext, from: AudioNode, to: AudioNode, smoothing: number) {
  const direct = ctx.createGain()
  from.connect(direct).connect(to)
  let made: ReturnType<typeof build> | undefined
  const build = () => {
    const tight = ctx.createBiquadFilter()
    const into = ctx.createGain()
    const curve = ctx.createWaveShaper()
    const block = ctx.createBiquadFilter()
    const tone = ctx.createBiquadFilter()
    const speaker = ctx.createBiquadFilter()
    const bass = ctx.createBiquadFilter()
    const mid = ctx.createBiquadFilter()
    const treble = ctx.createBiquadFilter()
    bass.type = 'lowshelf'
    bass.frequency.value = 150
    mid.type = 'peaking'
    mid.frequency.value = 600
    mid.Q.value = 0.8
    treble.type = 'highshelf'
    treble.frequency.value = 3000
    const edge = ctx.createBiquadFilter()
    const out = ctx.createGain()
    tight.type = block.type = 'highpass'
    // The curve may push the signal to one side: this brings it back to the middle.
    block.frequency.value = 25
    tone.type = 'peaking'
    speaker.type = edge.type = 'lowpass'
    curve.oversample = '4x'
    out.gain.value = 0
    from.connect(tight).connect(into).connect(curve).connect(block).connect(tone).connect(bass).connect(mid).connect(treble).connect(speaker).connect(edge).connect(out).connect(to)
    return { tight, into, curve, tone, bass, mid, treble, speaker, edge, out, nodes: [tight, into, curve, block, tone, bass, mid, treble, speaker, edge, out], model: undefined as AmpModel | undefined }
  }
  const move = (param: AudioParam, value: number, smooth: boolean) => {
    param.cancelScheduledValues(0)
    if (smooth) param.setTargetAtTime(value, ctx.currentTime, smoothing)
    else param.value = value
  }
  return {
    set(amp: Amp | undefined, smooth: boolean) {
      if (!amp) {
        move(direct.gain, 1, smooth)
        if (made) move(made.out.gain, 0, smooth)
        return
      }
      const glide = smooth && made !== undefined
      made ??= build()
      const voicing = VOICINGS[amp.model]
      const { into, out } = ampGains(amp)
      if (made.model !== amp.model) {
        made.model = amp.model
        made.curve.curve = ampCurve(voicing.bias)
        made.tight.frequency.value = voicing.tight
        made.tone.frequency.value = voicing.tone.frequency
        made.tone.gain.value = voicing.tone.db
        made.speaker.frequency.value = voicing.speaker
        made.edge.frequency.value = voicing.speaker * 1.2
      }
      move(made.into.gain, into, glide)
      for (const knob of ['bass', 'mid', 'treble'] as const) move(made[knob].gain, knobDb(amp[knob]), glide)
      move(made.out.gain, out, smooth)
      move(direct.gain, 0, smooth)
    },
    dispose() {
      direct.disconnect()
      made?.nodes.forEach((n) => n.disconnect())
    },
  }
}
