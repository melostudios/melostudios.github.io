import workletUrl from './recorder.worklet.js?url'

export interface Capture {
  /** Gaps inserted by the browser are already removed, so the timing is the same from start to end. */
  samples: Float32Array
  /** Frames for which the browser delivered no signal. */
  missing: number
  /** Value of `slipped` when the recording began. */
  slippedBefore: number
}

interface Pending {
  startFrame: number
  chunks: Float32Array[]
  slips: { frame: number; frames: number }[]
  onChunk?: (chunk: Float32Array) => void
  resolve: (capture: Capture) => void
  /** Gives up waiting for the audio clock. */
  timer?: ReturnType<typeof setTimeout>
}

/** About ten seconds. */
const RECENT_PEAKS = 14

/** Which channel of the audio interface to record: 0 is the first, null mixes them all to mono. */
export type InputChannel = number | null

export interface MicrophoneFacts {
  sampleRate: number | null
  appRate: number
  channels: number
  /** The treatments the browser still applies to the sound, although none was asked for. */
  processing: string[]
}

/** A microphone attached to an audio context, recording on exact frames of its clock. */
export class Microphone {
  /** Called when the device is unplugged. */
  onLost: () => void = () => {}
  /** Called once per recording, when the device was overloaded: the sound is damaged for good. */
  onClipped: () => void = () => {}
  /** Frames of delay the browser has added since the device was opened. The latency grows with it. */
  slipped = 0
  /** Called when that happens during a recording. `frame` counts from its start, and is negative before it. */
  onSlip: (slip: { frame: number; frames: number }) => void = () => {}
  /** Loudest sample of each channel of the device, for each of the last seconds. */
  private recentPeaks: number[][] = []
  private channel: InputChannel = null
  /** Raises the mix of all channels. */
  private boost = 1
  private pending: Pending | null = null
  private take = 0
  private readonly meters: AnalyserNode[]
  private readonly samples = new Float32Array(1024)

  private readonly splitter: ChannelSplitterNode

  private constructor(
    readonly ctx: AudioContext,
    private readonly stream: MediaStream,
    private readonly input: MediaStreamAudioSourceNode,
    /** The chosen channel, in mono. Connect it elsewhere to let singers hear themselves. */
    readonly source: GainNode,
    private readonly recorder: AudioWorkletNode,
    /** Channels of the device: an interface often has the microphone on one, an instrument on the other. */
    readonly channels: number,
  ) {
    this.splitter = ctx.createChannelSplitter(channels)
    input.connect(this.splitter)
    this.meters = Array.from({ length: channels }, (_, i) => {
      const meter = ctx.createAnalyser()
      meter.fftSize = this.samples.length
      this.splitter.connect(meter, i)
      return meter
    })
    this.selectChannel(null)
    this.track.addEventListener('ended', () => this.onLost())
    recorder.port.onmessage = ({ data }) => {
      if (data.take !== undefined && data.take !== this.take) return // From a recording given up.
      if (data.type === 'slip') {
        this.slipped += data.frames
        if (this.pending) {
          this.pending.slips.push(data)
          this.onSlip({ frame: data.frame - this.pending.startFrame, frames: data.frames })
        }
      } else if (data.type === 'chunk') {
        this.pending?.chunks.push(data.chunk)
        this.pending?.onChunk?.(data.chunk)
      } else if (data.type === 'clipped') this.onClipped()
      else if (data.type === 'peaks') this.recentPeaks = [...this.recentPeaks, data.peaks].slice(-RECENT_PEAKS)
      else if (data.type === 'done') this.finish(data.missing)
    }
  }

  static async open(ctx: AudioContext, deviceId?: string): Promise<Microphone> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('The microphone is only available on localhost or over HTTPS.')
    }
    // Voice-call processing delays and alters music: it must be off.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: { ideal: 2 },
        // Not known to the types yet: the isolation some systems add on top of the above.
        ...({ voiceIsolation: false } as object),
      },
    })
    try {
      await ctx.audioWorklet.addModule(workletUrl)
      const input = ctx.createMediaStreamSource(stream)
      const source = ctx.createGain()
      source.channelCount = 1
      source.channelCountMode = 'explicit'
      const recorder = new AudioWorkletNode(ctx, 'melo-recorder', {
        numberOfInputs: 2,
        outputChannelCount: [1],
      })
      // The recorder outputs silence; it is connected only so that it keeps running.
      source.connect(recorder).connect(ctx.destination)
      return new Microphone(ctx, stream, input, source, recorder, stream.getAudioTracks()[0].getSettings().channelCount ?? 1)
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop())
      throw e
    }
  }

  get track() {
    return this.stream.getAudioTracks()[0]
  }

  selectChannel(channel: InputChannel) {
    if (channel !== null && !(channel in this.meters)) throw new Error('This input does not exist on the device.')
    this.channel = channel
    this.source.gain.value = channel === null ? this.boost : 1
    this.input.disconnect()
    this.input.connect(this.splitter)
    this.splitter.disconnect()
    this.meters.forEach((meter, i) => this.splitter.connect(meter, i))
    if (channel === null) {
      this.input.connect(this.source)
      this.input.connect(this.recorder, 0, 1)
    } else {
      this.splitter.connect(this.source, channel)
      this.splitter.connect(this.recorder, channel, 1)
    }
  }

  /**
   * With one microphone on an interface of two inputs, mixing both halves the voice. This gives it back
   * its level, from what was heard lately. No input is ever left out: whoever sings in the other one
   * a moment later is recorded too.
   */
  balance() {
    const peaks = Array.from({ length: this.channels }, (_, i) => Math.max(0, ...this.recentPeaks.map((p) => p[i] ?? 0)))
    this.boost = mixBoost(peaks, this.boost)
    if (this.channel === null) this.source.gain.value = this.boost
  }

  /** Current peak of one channel of the device, whether or not it is the one recorded. */
  level(channel: number): number {
    const meter = this.meters[channel]
    if (!meter) return 0
    meter.getFloatTimeDomainData(this.samples)
    return this.samples.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0)
  }

  /** What the browser says it really delivers, which is not always what was asked. */
  get facts(): MicrophoneFacts {
    const s = this.track.getSettings() as MediaTrackSettings & { voiceIsolation?: boolean }
    return {
      sampleRate: s.sampleRate ?? null,
      appRate: this.ctx.sampleRate,
      channels: this.channels,
      processing: (['echoCancellation', 'noiseSuppression', 'autoGainControl', 'voiceIsolation'] as const).filter((name) => s[name] === true),
    }
  }

  /** What the browser claims, used only until the device has been calibrated. */
  get reportedLatencyMs(): number {
    const input = (this.track.getSettings() as { latency?: number }).latency ?? 0
    return 1000 * (this.ctx.baseLatency + (this.ctx.outputLatency || 0) + input)
  }

  /** Records from one frame of the audio clock to another, or until `stop`. */
  record(startFrame: number, endFrame?: number, onChunk?: (chunk: Float32Array) => void): Promise<Capture> {
    if (this.pending) throw new Error('A recording is already in progress.')
    return new Promise((resolve) => {
      this.pending = { startFrame, chunks: [], slips: [], onChunk, resolve }
      this.recorder.port.postMessage({ type: 'start', take: ++this.take, startFrame, endFrame })
    })
  }

  stop(endFrame: number) {
    this.recorder.port.postMessage({ type: 'stop', endFrame })
    // When the computer sleeps or the output disappears, the audio clock stands still: keep what came in.
    const { pending } = this
    if (!pending) return
    clearTimeout(pending.timer)
    const wait = Math.max(0, endFrame / this.ctx.sampleRate - this.ctx.currentTime)
    pending.timer = setTimeout(() => this.pending === pending && this.finish(0), this.ctx.state === 'running' ? wait * 1000 + 1500 : 0)
  }

  close() {
    this.finish(0)
    this.input.disconnect()
    this.splitter.disconnect()
    this.source.disconnect()
    this.recorder.disconnect()
    this.stream.getTracks().forEach((t) => t.stop())
  }

  private finish(missing: number) {
    const pending = this.pending
    if (!pending) return
    this.pending = null
    clearTimeout(pending.timer)
    const samples = concat(pending.chunks)
    const during = pending.slips.filter((s) => s.frame >= pending.startFrame)
    const slippedBefore = this.slipped - during.reduce((n, s) => n + s.frames, 0)
    pending.resolve({ samples: cutSlips(samples, during, pending.startFrame), missing, slippedBefore })
  }
}

/** How much to raise the mix of two channels: twice when only one is in use, not at all when both are. */
export function mixBoost(peaks: number[], before: number): number {
  if (peaks.length !== 2) return 1
  const loudest = Math.max(...peaks)
  if (loudest < 0.01) return before // Nobody has made a sound yet: nothing new to decide on.
  return Math.min(...peaks) < loudest / 10 ? 2 : 1
}

export function cutSlips(samples: Float32Array<ArrayBuffer>, slips: Pending['slips'], startFrame: number) {
  const kept: Float32Array[] = []
  let from = 0
  for (const { frame, frames } of slips) {
    const at = frame - startFrame
    // A gap that began before the recording is already part of its latency.
    if (at < from || at >= samples.length) continue
    kept.push(samples.subarray(from, at))
    from = at + frames
  }
  return from ? concat([...kept, samples.subarray(from)]) : samples
}

export function concat(chunks: Float32Array[]): Float32Array<ArrayBuffer> {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}
