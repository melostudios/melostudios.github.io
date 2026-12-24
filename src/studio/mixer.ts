import { createAmp } from './amp'
import dynamicsUrl from './dynamics.worklet.js?url'
import limiterUrl from './limiter.worklet.js?url'
import { CEILING, GLUE, LOW_CUT_HZ } from './mastering'
import { ROOMS, type Room, isAudible, type Project, type Ride, type Track } from './model'

const SMOOTHING = 0.015
/** Time constant of the passage from one path to another, in seconds. */
const SWITCH = 0.004

/** How much later the mix comes out, in frames: the limiter must see peaks coming. */
export const mixDelay = (sampleRate: number) => Math.round(0.0015 * sampleRate)

/** Late copies of the voice, one per side, whose delay wavers and so detunes them a little. */
const DOUBLE = [{ side: -1, late: 0.017, hz: 0.31, depth: 0.0015 }, { side: 1, late: 0.026, hz: 0.43, depth: 0.0015 }]
const CHORUS = [{ side: -1, late: 0.01, hz: 0.7, depth: 0.003 }, { side: 1, late: 0.013, hz: 0.83, depth: 0.003 }]

interface Strip {
  rides: Record<Ride, AudioParam>
  duck: AudioParam
  input: GainNode
  apply: (p: Project, t: Track, smooth: boolean) => void
  meter: AnalyserNode
  dispose: () => void
}

/** Builds the same signal path for live playback and for export, so both sound identical. */
export class Mixer {
  private strips = new Map<string, Strip>()
  /** Where all the tracks meet. */
  readonly bus: GainNode
  private readonly master: (p: Project, smooth: boolean) => void
  private readonly reverb: ConvolverNode
  private room?: Room
  private readonly impulses = new Map<Room, AudioBuffer>()
  private readonly meterNode: AnalyserNode
  private readonly samples = new Float32Array(1024)

  /** `bare` leaves out everything after the master volume, even the limiter: the mix, as mastering needs it. */
  static async create(ctx: BaseAudioContext, bare = false): Promise<Mixer> {
    await Promise.all([ctx.audioWorklet.addModule(dynamicsUrl), ctx.audioWorklet.addModule(limiterUrl)])
    return new Mixer(ctx, bare)
  }

  private constructor(readonly ctx: BaseAudioContext, bare: boolean) {
    this.bus = ctx.createGain()
    this.reverb = ctx.createConvolver()
    this.reverb.connect(this.bus)
    this.meterNode = this.analyser()
    if (bare) {
      this.bus.connect(ctx.destination)
      this.master = (p) => this.set(this.bus.gain, p.masterGain, false)
      return
    }
    // Safety net at the very end: the mix can never clip.
    const limiter = new AudioWorkletNode(ctx, 'melo-limiter', {
      channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2], processorOptions: { lookAhead: mixDelay(ctx.sampleRate) },
    })
    const lowCut = ctx.createBiquadFilter()
    lowCut.type = 'highpass'
    lowCut.frequency.value = LOW_CUT_HZ
    const glue = this.insert(this.bus, limiter, lowCut)
    limiter.connect(ctx.destination)
    limiter.connect(this.meterNode)
    this.master = ({ masterGain, mastering }, smooth) => {
      this.set(this.bus.gain, mastering?.gain ?? masterGain, smooth)
      glue.set(mastering !== undefined, GLUE)
      limiter.parameters.get('ceiling')!.value = mastering ? CEILING : 1
    }
  }

  /** Where the clips of a track must be connected. */
  input(trackId: string): AudioNode {
    return this.strips.get(trackId)!.input
  }

  /** What the automation of a track moves: its volume on top of the fader, and more reverb. */
  rides(trackId: string): Record<Ride, AudioParam> | undefined {
    return this.strips.get(trackId)?.rides
  }

  /** What lowers a track while somebody sings. */
  ducking(trackId: string): AudioParam | undefined {
    return this.strips.get(trackId)?.duck
  }

  /** Brings the mixer in line with the project. Safe to call on every change, even while playing. */
  update(p: Project, smooth = true) {
    const room = p.room ?? 'studio'
    if (room !== this.room) {
      this.room = room
      let impulse = this.impulses.get(room)
      if (!impulse) this.impulses.set(room, (impulse = makeImpulse(this.ctx, ROOMS[room])))
      this.reverb.buffer = impulse
    }
    this.master(p, smooth)
    for (const [id, strip] of this.strips) {
      if (p.tracks.some((t) => t.id === id)) continue
      strip.dispose()
      this.strips.delete(id)
    }
    for (const track of p.tracks) {
      const existing = this.strips.get(track.id)
      const strip = existing ?? this.createStrip()
      this.strips.set(track.id, strip)
      strip.apply(p, track, smooth && existing !== undefined)
    }
  }

  /** Current peak of a track after its fader, or of the whole mix. Linear, 1 is full scale. */
  level(trackId?: string): number {
    const node = trackId === undefined ? this.meterNode : this.strips.get(trackId)?.meter
    if (!node) return 0
    node.getFloatTimeDomainData(this.samples)
    let peak = 0
    for (const v of this.samples) peak = Math.max(peak, Math.abs(v))
    return peak
  }

  private createStrip(): Strip {
    const { ctx } = this
    const input = ctx.createGain()
    // Mono and stereo sources then follow exactly the same path and keep their level.
    input.channelCount = 2
    input.channelCountMode = 'explicit'
    const lowCut = ctx.createBiquadFilter()
    const low = ctx.createBiquadFilter()
    const mid = ctx.createBiquadFilter()
    const high = ctx.createBiquadFilter()
    lowCut.type = 'highpass'
    low.type = 'lowshelf'
    low.frequency.value = 120
    mid.type = 'peaking'
    high.type = 'highshelf'
    high.frequency.value = 7000
    const split = ctx.createChannelSplitter(2)
    const left = ctx.createGain()
    const right = ctx.createGain()
    const merge = ctx.createChannelMerger(2)
    const fader = ctx.createGain()
    const send = ctx.createGain()
    const meter = this.analyser()
    // Where the automation acts, after the fader: the reverb and the meter follow it.
    const ride = ctx.createGain()
    const wet = ctx.createGain()
    // Before the automation: the reverb and the meter step back too.
    const duck = ctx.createGain()
    wet.gain.value = 0

    input.connect(lowCut).connect(low).connect(mid).connect(high)
    split.connect(left, 0).connect(merge, 0, 0)
    split.connect(right, 1).connect(merge, 0, 1)
    merge.connect(fader).connect(duck).connect(ride).connect(this.bus)
    ride.connect(send).connect(this.reverb)
    ride.connect(wet).connect(this.reverb)
    ride.connect(meter)

    const amped = ctx.createGain()
    const amp = createAmp(ctx, high, amped, SMOOTHING)
    const dynamics = this.insert(amped, split)
    const double = this.copies(merge, fader, DOUBLE)
    const chorus = this.copies(merge, fader, CHORUS)
    const echo = this.echo(merge, fader)
    const nodes = [input, lowCut, low, mid, high, amped, split, left, right, merge, fader, duck, ride, wet, send]

    const apply = (p: Project, t: Track, smooth: boolean) => {
      const { eq, compressor: c, reverb, gate, deEsser, delay, saturation } = t.effects
      this.set(fader.gain, isAudible(p, t) ? t.gain : 0, smooth)
      this.set(left.gain, t.pan > 0 ? Math.cos((t.pan * Math.PI) / 2) : 1, smooth)
      this.set(right.gain, t.pan < 0 ? Math.cos((t.pan * Math.PI) / 2) : 1, smooth)
      this.set(send.gain, reverb, smooth)
      this.set(lowCut.frequency, eq.on ? eq.lowCutHz : 0, smooth)
      this.set(low.gain, eq.on ? eq.lowDb : 0, smooth)
      this.set(mid.gain, eq.on ? eq.midDb : 0, smooth)
      this.set(mid.frequency, eq.midHz, smooth)
      this.set(high.gain, eq.on ? eq.highDb : 0, smooth)
      dynamics.set(c.on || gate.on || deEsser.on || saturation.on, {
        on: c.on ? 1 : 0,
        threshold: c.thresholdDb,
        ratio: c.ratio,
        attack: c.attackMs / 1000,
        release: c.releaseMs / 1000,
        makeup: c.makeupDb,
        gateOn: gate.on ? 1 : 0,
        gateThreshold: gate.thresholdDb,
        gateRelease: gate.releaseMs / 1000,
        deEss: deEsser.on ? deEsser.amount : 0,
        drive: saturation.on ? saturation.drive : 0,
      })
      double.set(t.effects.double.on ? t.effects.double.amount : 0, smooth)
      chorus.set(t.effects.chorus.on ? t.effects.chorus.amount : 0, smooth)
      echo.set(delay, smooth)
      amp.set(t.effects.amp, smooth)
    }
    return {
      input, apply, meter,
      duck: duck.gain,
      rides: { volume: ride.gain, reverb: wet.gain },
      dispose: () => {
        nodes.forEach((n) => n.disconnect())
        dynamics.dispose()
        double.dispose()
        chorus.dispose()
        echo.dispose()
        amp.dispose()
      },
    }
  }

  /** Built only once needed, like the copies below: most tracks never use them. */
  private echo(from: AudioNode, to: AudioNode) {
    const { ctx } = this
    let made: { delay: DelayNode; feedback: GainNode; mix: GainNode } | null = null
    const make = () => {
      const delay = ctx.createDelay(2)
      const feedback = ctx.createGain()
      const mix = ctx.createGain()
      feedback.gain.value = 0
      mix.gain.value = 0
      from.connect(delay).connect(mix).connect(to)
      delay.connect(feedback).connect(delay)
      return { delay, feedback, mix }
    }
    return {
      set: ({ on, seconds, feedback, mix }: Track['effects']['delay'], smooth: boolean) => {
        if (!on && !made) return
        // A change of time slides like a tape, but a new echo starts at the right one.
        const fresh = !made
        made ??= make()
        this.set(made.delay.delayTime, seconds, smooth && !fresh)
        this.set(made.feedback.gain, on ? feedback : 0, smooth)
        this.set(made.mix.gain, on ? mix : 0, smooth)
      },
      dispose: () => {
        if (made) for (const node of Object.values(made)) node.disconnect()
        made = null
      },
    }
  }

  /** Built only once needed: most tracks never use them. */
  private copies(from: AudioNode, to: AudioNode, shapes: typeof DOUBLE) {
    const { ctx } = this
    let made: { level: GainNode; nodes: AudioNode[]; waves: OscillatorNode[] } | null = null
    const make = () => {
      const level = ctx.createGain()
      level.gain.value = 0
      level.connect(to)
      const waves: OscillatorNode[] = []
      const nodes: AudioNode[] = [level]
      for (const { side, late, hz, depth } of shapes) {
        const delay = ctx.createDelay(0.1)
        const pan = ctx.createStereoPanner()
        const wave = ctx.createOscillator()
        const swing = ctx.createGain()
        delay.delayTime.value = late
        pan.pan.value = side
        wave.frequency.value = hz
        swing.gain.value = depth
        wave.connect(swing).connect(delay.delayTime)
        wave.start()
        from.connect(delay).connect(pan).connect(level)
        waves.push(wave)
        nodes.push(delay, pan, swing)
      }
      return { level, nodes, waves }
    }
    const dispose = () => {
      made?.waves.forEach((w) => w.stop())
      made?.nodes.forEach((n) => n.disconnect())
      made = null
    }
    return {
      set: (amount: number, smooth: boolean) => {
        if (!amount && !made) return
        made ??= make()
        this.set(made.level.gain, amount * 0.7, smooth)
      },
      dispose,
    }
  }

  /**
   * Puts the dynamics between two nodes, only while they are needed: even idle, they take a third of
   * the time of a track. The sound passes from one path to the other without a gap: cutting one and
   * then connecting the other could leave a moment of silence between the two. `first` comes before
   * the dynamics, on the same path.
   */
  private insert(from: AudioNode, to: AudioNode, first?: AudioNode) {
    const { ctx } = this
    const live = !(ctx instanceof OfflineAudioContext)
    const direct = ctx.createGain()
    const treated = ctx.createGain()
    treated.gain.value = 0
    from.connect(direct).connect(to)
    treated.connect(to)
    let node: AudioWorkletNode | null = null
    let ready = !live
    let wanted = false
    let through = false
    let resting: ReturnType<typeof setTimeout> | undefined
    const route = () => {
      if (through === (wanted && ready)) return
      through = !through
      clearTimeout(resting)
      if (through) from.connect(first ?? node!)
      if (!live) {
        treated.gain.value = +through
        direct.gain.value = +!through
        return
      }
      // Both gains always add up to one. A little ahead, so that they start together.
      const at = ctx.currentTime + (ctx as AudioContext).baseLatency + 0.02
      for (const [gain, value] of [[treated.gain, +through], [direct.gain, +!through]] as const) {
        gain.cancelScheduledValues(at)
        gain.setTargetAtTime(value, at, SWITCH)
      }
      if (!through) resting = setTimeout(() => from.disconnect(first ?? node!), 300)
    }
    return {
      set: (needed: boolean, values: Record<string, number>) => {
        wanted = needed
        if (needed && !node) {
          node = this.dynamics()
          node.connect(treated)
          first?.connect(node)
          // Until its code runs, a new node is silent: live, keep the direct path for that moment.
          if (live) {
            node.port.onmessage = () => {
              ready = true
              route()
            }
          }
        }
        // On its way out, it keeps its settings: the sound fades to the direct path.
        if (node && needed) for (const [name, value] of Object.entries(values)) node.parameters.get(name)!.value = value
        route()
      },
      dispose: () => {
        clearTimeout(resting)
        if (node) node.port.onmessage = null
        for (const n of [direct, treated, first, node]) n?.disconnect()
      },
    }
  }

  private dynamics(): AudioWorkletNode {
    return new AudioWorkletNode(this.ctx, 'melo-dynamics', {
      channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2],
    })
  }

  private analyser(): AnalyserNode {
    const node = this.ctx.createAnalyser()
    node.fftSize = 1024
    return node
  }

  private set(param: AudioParam, value: number, smooth: boolean) {
    if (!smooth) {
      param.cancelScheduledValues(0)
      param.value = value
      return
    }
    const now = this.ctx.currentTime
    param.cancelScheduledValues(now)
    param.setTargetAtTime(value, now, SMOOTHING)
  }
}

/** Time for echoes and reverb to die away after the last clip. */
export function effectsTail(p: Project): number {
  const tails = p.tracks.map(({ effects: { delay, reverb }, automation }) => {
    const repeats = delay.feedback > 0 ? Math.ceil(Math.log(0.001) / Math.log(delay.feedback)) : 1
    return (delay.on && delay.mix > 0 ? Math.min(10, delay.seconds * repeats) : 0) + (reverb > 0 || automation?.reverb?.some((q) => q.value > 0) ? ROOMS[p.room ?? 'studio'].seconds : 0)
  })
  return Math.max(0, ...tails)
}

/** Synthetic room: decaying noise that gets darker with time. Seeded, so exports are repeatable. */
function makeImpulse(ctx: BaseAudioContext, room: (typeof ROOMS)[Room]): AudioBuffer {
  const sr = ctx.sampleRate
  const buffer = ctx.createBuffer(2, Math.round(room.seconds * sr), sr)
  let seed = 1
  const noise = () => {
    seed = (seed * 48271) % 2147483647
    return (seed / 2147483647) * 2 - 1
  }
  const preDelay = Math.round(room.preDelay * sr)
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    let smooth = 0
    for (let i = preDelay; i < data.length; i++) {
      const t = (i - preDelay) / data.length
      smooth += (noise() - smooth) * (room.bright - 0.6 * t)
      data[i] = smooth * Math.exp(-6.9 * t) * (1 - t)
    }
  }
  return buffer
}
