import { isPattern, type Project, type Track, type Tune } from './model'
import { isActive } from './tune'
import { CANNOT_LOAD } from './codecs'
import type { TuneReply, TuneRequest } from './tune.worker'

interface Job {
  key: string
  slot: string
  trackId: string
  assetId: string
  tune: Tune
  /** Wanted by an export: must be done even if the settings have changed since. */
  required: boolean
  done: Promise<void>
  finish: () => void
}

const keyOf = ({ key, scale, amount, speedMs, harmony, cents }: Tune, assetId: string) => [assetId, key, scale, amount, speedMs, harmony, cents].join('|')
const slotOf = (trackId: string, assetId: string) => `${trackId}|${assetId}`

/**
 * Prepares corrected copies of the recordings, in the background. Until one is ready, the track
 * plays its previous version, or the original.
 */
export class Tuner {
  /** A new version of a track is ready to be heard. */
  onReady: (trackId: string) => void = () => {}
  onBusy: (busy: boolean) => void = () => {}
  onError: (e: Error) => void = () => {}
  private worker: Worker | null = null
  private ready = new Map<string, AudioBuffer>()
  /** Not tried again by themselves, only for an export. */
  private failures = new Map<string, Error>()
  /** Latest version heard, by track and recording. */
  private latest = new Map<string, string>()
  private queue: Job[] = []
  private running: Job | null = null

  constructor(private readonly original: (assetId: string) => AudioBuffer | undefined) {}

  /** The audio a track should play for a recording. */
  buffer(track: Track, assetId: string): AudioBuffer | undefined {
    const original = this.original(assetId)
    if (!isActive(track.tune)) return original
    const slot = slotOf(track.id, assetId)
    return this.ready.get(keyOf(track.tune, assetId)) ?? this.ready.get(this.latest.get(slot) ?? '') ?? original
  }

  /** Starts whatever the project needs and does not have yet. */
  prepare(project: Project) {
    const wanted = this.needs(project)
    for (const { key, slot } of wanted) if (this.ready.has(key)) this.latest.set(slot, key)
    // While a knob turns, only its last position matters.
    this.queue = this.queue.filter((job) => {
      const keep = job.required || wanted.some((w) => w.key === job.key)
      if (!keep) job.finish()
      return keep
    })
    for (const need of wanted) void this.request(need, false)
    const keep = new Set([...wanted.map((w) => w.key), ...wanted.map((w) => this.latest.get(w.slot))])
    for (const key of this.ready.keys()) if (!keep.has(key)) this.ready.delete(key)
    this.next()
  }

  /** Waits for the exact settings of a project, for an export. */
  async complete(project: Project): Promise<(assetId: string, track: Track) => AudioBuffer | undefined> {
    const found = new Map<string, AudioBuffer | undefined>()
    for (const need of this.needs(project)) {
      this.failures.delete(need.key)
      const waiting = this.request(need, true)
      this.next()
      await waiting
      const buffer = this.ready.get(need.key)
      // Never export a voice that is not the one heard in the studio.
      if (!buffer) throw this.failures.get(need.key) ?? new Error('Pitch correction is not ready.')
      found.set(need.key, buffer)
    }
    return (assetId, track) => (isActive(track.tune) && found.get(keyOf(track.tune, assetId))) || this.original(assetId)
  }

  /** Forgets everything, when another project opens. */
  reset() {
    if (this.running) this.dismiss()
    for (const job of [...this.queue, ...(this.running ? [this.running] : [])]) job.finish()
    this.queue = []
    this.running = null
    this.ready.clear()
    this.failures.clear()
    this.latest.clear()
    this.onBusy(false)
  }

  /** Loads the worker ahead, while its file is available for sure. */
  warmUp(): Worker {
    return (this.worker ??= new Worker(new URL('./tune.worker.ts', import.meta.url), { type: 'module' }))
  }

  private dismiss() {
    this.worker?.terminate()
    this.worker = null
  }

  private needs(project: Project) {
    return project.tracks
      .filter((t) => isActive(t.tune))
      .flatMap((t) =>
        [...new Set(t.clips.map((c) => c.assetId))]
          .filter((assetId) => this.original(assetId) && !isPattern(project.assets[assetId])) // Drums and instruments are in tune.
          .map((assetId) => ({ key: keyOf(t.tune, assetId), slot: slotOf(t.id, assetId), trackId: t.id, assetId, tune: t.tune })),
      )
  }

  private request(need: Omit<Job, 'required' | 'done' | 'finish'>, required: boolean): Promise<void> {
    if (this.ready.has(need.key) || this.failures.has(need.key)) return Promise.resolve()
    const existing = [this.running, ...this.queue].find((j) => j?.key === need.key && j.slot === need.slot)
    if (existing) {
      existing.required ||= required
      return existing.done
    }
    let finish = () => {}
    const done = new Promise<void>((resolve) => (finish = resolve))
    this.queue.push({ ...need, required, done, finish })
    return done
  }

  private next() {
    if (this.running) return
    const job = this.queue.shift()
    this.onBusy(job !== undefined)
    if (!job) return
    const original = this.original(job.assetId)
    // The same recording may be used, with the same settings, on another track.
    if (!original || this.ready.has(job.key)) return this.settle(job)
    this.running = job
    const worker = this.warmUp()
    worker.onmessage = ({ data }: MessageEvent<TuneReply>) => {
      if ('error' in data) return this.failed(job, data.error)
      const buffer = new AudioBuffer({ length: original.length, sampleRate: original.sampleRate, numberOfChannels: data.channels.length })
      data.channels.forEach((c, i) => buffer.copyToChannel(c, i))
      this.ready.set(job.key, buffer)
      this.settle(job)
    }
    worker.onerror = (e) => {
      this.dismiss()
      this.failed(job, e.message || CANNOT_LOAD) // No message: the file itself is missing.
    }
    const channels = Array.from({ length: Math.min(2, original.numberOfChannels) }, (_, i) => original.getChannelData(i).slice())
    const request: TuneRequest = { assetId: job.assetId, channels, sampleRate: original.sampleRate, tune: job.tune }
    worker.postMessage(request, channels.map((c) => c.buffer))
  }

  private failed(job: Job, reason: string) {
    const error = new Error(`Pitch correction failed. ${reason}`)
    this.failures.set(job.key, error)
    if (!job.required) this.onError(error) // The export reports it itself.
    this.settle(job)
  }

  private settle(job: Job) {
    this.running = null
    if (this.ready.has(job.key)) this.latest.set(job.slot, job.key)
    job.finish()
    this.onReady(job.trackId)
    this.next()
  }
}
