import { mixDelay, type Mixer } from './mixer'
import { type Point, projectDuration, rideNames, RIDES, type Project, type Track } from './model'
import { duckCurve } from './duck'
import { scheduleCurve, scheduleTrack, valueAt, type Segment, type Voice } from './schedule'

export const MIN_LOOP = 0.25
/** Background tabs only get about one timer per second, so plan well ahead of it. */
const LOOKAHEAD = 2.5
const TICK_MS = 200
/** Short enough to feel immediate, long enough not to click. */
const STOP_FADE = 0.005

export interface PlayOptions {
  metronome: boolean
  loop: boolean
  /** Beats to click before the song starts. */
  countIn?: number
  /** Keep running after the last clip, for recording. */
  openEnded?: boolean
  /** Track to leave silent, because it is being recorded again. */
  silentTrackId?: string
}

/** Plays the project and follows edits made while it runs. */
export class Transport {
  onEnd: () => void = () => {}
  /** A clip could not be played. The others go on. */
  onError: (e: unknown) => void = () => {}
  private segments: Segment[] = []
  private voices = new Map<string, Set<Voice>>()
  private clicks = new Set<OscillatorNode>()
  private timer: ReturnType<typeof setInterval> | undefined
  private options: PlayOptions = { metronome: false, loop: false }
  private clickedUntil = 0
  private loop = { start: 0, end: 0 }
  /** The curves that lower tracks under the voices, as planned. */
  private ducked = new Map<string, string>()
  private project!: Project
  /** Position while stopped. */
  private parked = 0

  constructor(
    private readonly ctx: AudioContext,
    private readonly mixer: Mixer,
    private readonly buffers: (assetId: string, track: Track) => AudioBuffer | undefined,
  ) {}

  get playing() {
    return this.segments.length > 0
  }

  /** Song position at a given moment of the audio clock. Before the start, it is the start. */
  positionAt(time: number): number {
    if (!this.playing) return this.parked
    const segment = [...this.segments].reverse().find((s) => s.at <= time) ?? this.segments[0]
    return Math.min(segment.to, segment.from + Math.max(0, time - segment.at))
  }

  /** What the listener hears right now, for drawing the playhead. */
  get position(): number {
    return this.positionAt(this.ctx.currentTime - (this.ctx.outputLatency || 0))
  }

  /** Starts playback and returns the moment, on the audio clock, when `position` sounds. */
  play(project: Project, position: number, options: PlayOptions): number {
    this.stop()
    this.project = project
    this.options = options
    const sr = this.ctx.sampleRate
    const beat = 60 / project.tempo
    const lead = Math.ceil((this.ctx.currentTime + 0.08) * sr) / sr
    const countIn = options.countIn ?? 0
    for (let i = 0; i < countIn; i++) this.click(lead + i * beat, i % project.beatsPerBar === 0)
    const at = Math.round((lead + countIn * beat) * sr) / sr

    const { loop } = project
    this.loop = loop
    const looping = options.loop && loop.end - loop.start >= MIN_LOOP && position < loop.end
    this.clickedUntil = at
    this.addSegment({ at, from: position, to: looping ? loop.end : Infinity })
    this.timer = setInterval(() => this.tick(), TICK_MS)
    this.tick()
    return at
  }

  /** Stops and returns the position reached. */
  stop(): number {
    if (this.playing) this.parked = this.positionAt(this.ctx.currentTime)
    // Even if we believe nothing plays: a start that failed halfway may have left sounds behind.
    clearInterval(this.timer)
    this.segments = []
    for (const id of [...this.voices.keys()]) this.silence(id, this.soon(), true)
    for (const osc of this.clicks) osc.stop()
    this.clicks.clear()
    this.park()
    return this.parked
  }

  seek(position: number) {
    this.parked = Math.max(0, position)
    if (!this.playing) return this.park()
    const { countIn: _, ...options } = this.options
    this.play(this.project, this.parked, options)
  }

  /** Applies an edited project without interrupting tracks whose clips did not change. */
  update(next: Project) {
    const previous = this.project
    this.project = next
    if (!this.playing) return this.park()
    const { loop: a } = previous
    const { loop: b } = next
    if (a.on !== b.on || (this.options.loop && (a.start !== b.start || a.end !== b.end))) {
      if (!this.options.openEnded) {
        this.options = { ...this.options, loop: b.on }
        this.seek(this.positionAt(this.ctx.currentTime))
        return
      }
    }
    const now = this.soon()
    for (const id of [...this.voices.keys()]) {
      if (!next.tracks.some((t) => t.id === id)) this.silence(id, now)
    }
    for (const track of next.tracks) {
      const before = previous.tracks.find((t) => t.id === track.id)
      if (before?.clips !== track.clips || before.tune.on !== track.tune.on) this.restartTrack(track.id, now)
      // A new track, or new curves: planned again from here.
      if (before?.automation !== track.automation) for (const s of this.segments) this.ride(track, s, Math.max(now, s.at), true)
      // The voices may have moved, on any track.
      const curve = duckCurve(next, track, (id) => this.buffers(id, track))
      const planned = JSON.stringify(curve)
      if ((this.ducked.get(track.id) ?? '[]') === planned) continue
      this.ducked.set(track.id, planned)
      for (const s of this.segments) this.duck(track, curve, s, Math.max(now, s.at), true)
    }
  }

  /** Plays a track again from here, after its audio has changed. */
  refresh(trackId: string) {
    if (this.playing && this.project.tracks.some((t) => t.id === trackId)) this.restartTrack(trackId, this.soon())
  }

  /** Sound is made in blocks: a change asked for right now could arrive after its moment, and click. */
  private soon() {
    const sr = this.ctx.sampleRate
    return Math.ceil((this.ctx.currentTime + this.ctx.baseLatency + 0.02) * sr) / sr
  }

  private restartTrack(trackId: string, at: number) {
    this.silence(trackId, at)
    for (const s of this.segments) this.startTrack(trackId, s, Math.max(at, s.at))
  }

  private addSegment(segment: Segment) {
    const wrap = this.segments.length > 0
    this.segments.push(segment)
    for (const track of this.project.tracks) {
      this.startTrack(track.id, segment, segment.at)
      this.ride(track, segment, segment.at, wrap)
      const curve = duckCurve(this.project, track, (id) => this.buffers(id, track))
      this.ducked.set(track.id, JSON.stringify(curve))
      this.duck(track, curve, segment, segment.at, wrap)
    }
  }

  /** Makes the settings of a track follow its curves over a segment. */
  private ride(track: Track, segment: Segment, notBefore: number, glide: boolean) {
    const params = this.mixer.rides(track.id)
    if (!params) return
    for (const name of rideNames) {
      const param = params[name]
      if (glide) this.release(param, segment, notBefore)
      scheduleCurve(param, track.automation?.[name] ?? [], RIDES[name].rest, segment, notBefore, glide)
    }
  }

  private duck(track: Track, curve: Point[], segment: Segment, notBefore: number, glide: boolean) {
    const param = this.mixer.ducking(track.id)
    if (!param) return
    if (glide) this.release(param, segment, notBefore)
    scheduleCurve(param, curve, 1, segment, notBefore, glide)
  }

  /** Replaces what was planned from there on, without a jump. */
  private release(param: AudioParam, segment: Segment, notBefore: number) {
    if (notBefore <= segment.at || notBefore >= segment.at + (segment.to - segment.from)) return
    // Where holding the current value is unknown, the old curve is at least removed.
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(notBefore)
    else param.cancelScheduledValues(notBefore)
  }

  /** While stopped, each setting rests on the value of its curve at the playhead. */
  private park() {
    if (!this.project) return
    for (const track of this.project.tracks) {
      const params = this.mixer.rides(track.id)
      if (!params) continue
      for (const name of rideNames) {
        const param = params[name]
        param.cancelScheduledValues(0)
        param.setTargetAtTime(valueAt(track.automation?.[name] ?? [], this.parked, RIDES[name].rest), this.ctx.currentTime, 0.01)
      }
      const duck = this.mixer.ducking(track.id)
      duck?.cancelScheduledValues(0)
      duck?.setTargetAtTime(valueAt(duckCurve(this.project, track, (id) => this.buffers(id, track)), this.parked, 1), this.ctx.currentTime, 0.01)
    }
  }

  private startTrack(trackId: string, segment: Segment, notBefore: number) {
    if (trackId === this.options.silentTrackId) return
    const track = this.project.tracks.find((t) => t.id === trackId)!
    const active = this.voices.get(trackId) ?? new Set<Voice>()
    this.voices.set(trackId, active)
    const buffers = (assetId: string) => this.buffers(assetId, track)
    for (const playing of scheduleTrack(this.ctx, this.mixer.input(trackId), track.clips, buffers, segment, this.onError, notBefore)) {
      active.add(playing)
      playing.source.addEventListener('ended', () => {
        playing.envelope.disconnect()
        active.delete(playing)
      })
    }
  }

  private silence(trackId: string, at: number, softly = false) {
    for (const { source, envelope } of this.voices.get(trackId) ?? []) {
      try {
        if (softly && 'cancelAndHoldAtTime' in envelope.gain) {
          envelope.gain.cancelAndHoldAtTime(at)
          envelope.gain.linearRampToValueAtTime(0, at + STOP_FADE)
          source.stop(at + STOP_FADE)
        } else source.stop(at)
      } catch {
        envelope.disconnect() // Whatever happens, silence means silence.
      }
    }
    this.voices.delete(trackId)
  }

  private tick() {
    const now = this.ctx.currentTime
    const horizon = now + LOOKAHEAD
    const { loop } = this
    let last = this.segments[this.segments.length - 1]
    while (last.to !== Infinity && last.at + (last.to - last.from) < horizon) {
      last = { at: last.at + (last.to - last.from), from: loop.start, to: loop.end }
      this.addSegment(last)
    }
    // Keep one finished segment: the playhead may still be showing it.
    while (this.segments.length > 1 && this.segments[1].at < now - 1) this.segments.shift()
    if (this.options.metronome) this.scheduleClicks(horizon)

    const heard = this.positionAt(now - (this.ctx.outputLatency || 0))
    if (last.to === Infinity && !this.options.openEnded && heard >= Math.max(projectDuration(this.project), last.from + 0.05)) {
      this.stop()
      this.onEnd()
    }
  }

  private scheduleClicks(horizon: number) {
    const { tempo, beatsPerBar } = this.project
    const beat = 60 / tempo
    for (const s of this.segments) {
      const start = Math.max(this.clickedUntil, s.at)
      const end = Math.min(horizon, s.at + (s.to - s.from))
      for (let n = Math.ceil((s.from + start - s.at) / beat - 1e-6); ; n++) {
        const at = s.at + n * beat - s.from
        if (at >= end - 1e-6) break
        this.click(Math.max(at, 0), n % beatsPerBar === 0)
      }
    }
    this.clickedUntil = Math.max(this.clickedUntil, horizon)
  }

  /** The click goes straight to the output: it never passes through the mix or the export. */
  private click(beat: number, accent: boolean) {
    const at = beat + mixDelay(this.ctx.sampleRate) / this.ctx.sampleRate // Together with the music.
    const osc = this.ctx.createOscillator()
    const envelope = this.ctx.createGain()
    osc.frequency.value = accent ? 1600 : 1100
    envelope.gain.setValueAtTime(0.25, at)
    envelope.gain.exponentialRampToValueAtTime(0.001, at + 0.05)
    osc.connect(envelope).connect(this.ctx.destination)
    osc.start(at)
    osc.stop(at + 0.06)
    this.clicks.add(osc)
    osc.addEventListener('ended', () => {
      envelope.disconnect()
      this.clicks.delete(osc)
    })
  }
}
