import { calibrate, verify, type Measurement, type Verification } from '../audio/calibration'
import { concat, cutSlips, Microphone, type InputChannel } from '../audio/microphone'
import { loudness as loudnessOf, truePeak } from '../audio/loudness'
import { encodeWav } from '../audio/wav'
import { stretched } from './stretch'
import { addTracksFrom, compareTracks, type Candidate } from './merge'
import { packProject, PROJECT_EXTENSION, recordedAssets, unpackProject } from './archive'
import { drumSound, renderBeat, repeat, type Beat, type Drum, type Kit } from './beat'
import { zipFiles } from './zip'
import { aiIn, aiStatement } from './ai'
import { decodeAudio, encodeAudio, EXPORT_FORMATS, prepareCodecs, type ExportFormat } from './codecs'
import { creditsFile, creditsOf, type Credit } from './credit'
import * as edits from './edit'
import { folderSupported, FolderStore, pickFolder, type FolderHandle } from './folder'
import { History } from './history'
import { findMastering, PEAK_DB, type Mastering } from './mastering'
import { Mixer, effectsTail, mixDelay } from './mixer'
import { clipEnd, isIdentifier, isPattern, MAX_DURATION, MAX_PATTERN_DURATION, MAX_TRACKS, mentionedAudio, withOriginals, contributorsOf, voiceTracks, MIN_CLIP, newId, newProject, newTrack, parseProject, isAudible, projectDuration, rideNames, RIDES, usedAssets, type Asset, type Project, type SongPart, type Track } from './model'
import { heldKey, loudness, newPart, partSeconds, releaseOf, renderPart, updatePart, type Instrument, type Part } from './notes'
import { cutSample, LONGEST_SAMPLE, SAMPLE_RELEASE, sampleSpeed, type Sample } from './sample'
import { appendPeaks, computePeaks, type Peaks } from './peaks'
import { duckCurve } from './duck'
import { scheduleCurve, scheduleTrack } from './schedule'
import { MAX_BAND_MINUTES, MAX_MINUTES, refuseTooLong } from './separation/dsp'
import { separate, type Separation, type Split } from './separation/separator'
import { Storage, type ProjectStore, type ProjectSummary, type RecordingSession } from './storage'
import { MIN_LOOP, Transport } from './transport'
import { Tuner } from './tuner'
import { SCALES } from './tune'
import type { Setting, Settings } from './markdown'
import liveTuneUrl from './live-tune.worklet.js?url'
import type { KeyResult } from './key'
import { listenForKey, listenForMelody, listenForTempo, toMono } from './listen'
import type { TempoGuess } from './tempo'
import type { Melody } from './melody'

const SAVE_DELAY_MS = 400
/** Seconds after which a key held down goes silent. */
const LONGEST_KEY = 8
const FOLDER_SETTING = 'folder'
/** Under which name the settings file keeps the name of the musician. */
export const ARTIST = 'Artist name'
const HEAVY = 'This project takes a lot of memory, and this page could close by itself. Close other tabs and programs, or delete the tracks you no longer need.'
/** Time without renaming before the folder follows. */
const RENAME_DELAY_MS = 1500
/** Below this, warn before recording: about ten minutes of voice. */
const LOW_SPACE = 120e6
/** A take below this loudness, in LUFS, was recorded with the microphone set too low. */
const QUIET_TAKE = -32
const QUIET = 'This take is very quiet. Raise the input level of your microphone in the sound settings of your computer, or sing closer to it.'
type Finish = (p: Project, trackId: string, loudness?: number) => Project

export interface StudioState {
  project: Project
  playing: boolean
  /** Track being recorded, if any. */
  recordingTrackId: string | null
  metronome: boolean
  canUndo: boolean
  canRedo: boolean
  saving: 'saved' | 'saving' | 'failed'
  /** Takes that could not be written yet. They are on their track, and `unsavedTakeFile` saves them elsewhere. */
  unsavedTakes: UnsavedTake[]
  /** The microphone was too loud for the device during the current or last take. */
  inputClipped: boolean
  /** Last background problem to show, such as a full disk. */
  problem: string | null
  /** Name of the folder of the computer where projects are kept, or null for the browser's storage. */
  folder: string | null
  /** The folder is known but not available, usually because the browser wants a click first: `reconnectFolder`. */
  folderNeedsPermission: boolean
  /**
   * Preferences, by name, such as { Theme: 'Dark' }. With a folder, they come from its
   * "Melo Studios.md", which anybody can edit: check every value before using it.
   */
  settings: Settings
  /** Audio devices. Browsers hide their names until the microphone has been allowed once. */
  inputs: AudioDevice[]
  outputs: AudioDevice[]
  /** Name of the open microphone, or null. */
  microphone: string | null
  /** How many channels it has, and the one being recorded (null: all of them, mixed). */
  inputChannels: number
  inputChannel: InputChannel
  /** Chosen output device, or '' for the default one. */
  outputId: string
  /**
   * Set when the sound leaves through another device than the microphone, although the microphone has
   * an output of its own. Two devices have two clocks that slowly drift apart: suggest this output.
   */
  suggestedOutput: AudioDevice | null
  /** The delay of recordings, or null as long as this microphone and this output have not been measured together. */
  calibration: Calibration | null
  /** Pitch correction is being prepared: until it is ready, tracks play their previous version. */
  tuning: boolean
  /** The voice of a track is being separated from its instruments. */
  separation: SeparationState | null
  /** The song is being measured, to be mastered. */
  mastering: boolean
  /** Track through which the singer hears the microphone, or null. */
  monitoringTrackId: string | null
  /** Takes rescued from an interrupted session when the project was opened. */
  recovered: number
}

export interface SeparationState {
  trackId: string
  /** `loading` is the download of the tool, only needed the first time. */
  step: 'loading' | 'separating'
  /** From 0 to 1. */
  progress: number
}

const SETTINGS_KEY = 'melo:settings'
// Names of our own settings, as people read them in the file.
const MICROPHONE = 'Microphone'
const CHANNEL = 'Microphone input'
const OUTPUT = 'Output'
const DELAY = 'Recording delay'
const NOT_MEASURED = 'Not measured'
const ESTIMATE = 'Browser estimate'
const AUDIO_SETTINGS: Setting[] = [
  { name: MICROPHONE, value: 'Default', choices: 'Default, or the name of a microphone, as the studio shows it' },
  { name: CHANNEL, value: 'All', choices: 'All, or the number of an input of the microphone named above, such as 2' },
  { name: OUTPUT, value: 'Default', choices: 'Default, or the name of an output, as the studio shows it' },
  { name: DELAY, value: NOT_MEASURED, choices: `${NOT_MEASURED}, ${ESTIMATE}, or a delay such as 43 ms. The studio adds the microphone and the output it was measured with` },
]

/** Changes that have not reached the settings file yet, such as one made just before the page closed. */
const NEW_SETTINGS_KEY = 'melo:new-settings'

function rememberedSettings(key: string): Settings {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    return Object.fromEntries(Object.entries(saved as object).filter(([, value]) => typeof value === 'string'))
  } catch {
    return {}
  }
}

/** The name of a device without what browsers add to it, which differs from one to the next. */
export const deviceName = (label: string) => label.replace(/^(Default|Communications) - /, '').replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, '').trim()

/** Identifiers change with the browser and the site: devices are remembered by name. */
const byName = (devices: AudioDevice[], name: string | undefined) =>
  name ? devices.find((d) => !['default', 'communications'].includes(d.id) && deviceName(d.name).toLowerCase() === deviceName(name).toLowerCase()) : undefined

export interface Calibration extends Partial<Measurement> {
  latencyMs: number
  /** Measured during an earlier visit. */
  kept: boolean
}

/** Reads "43.2 ms, Microphone > Headphones". Written by hand without devices, it applies to all of them. */
export function readDelay(written = '', devices: string): number | null {
  const [, value, , measuredWith] = /^([\d.]+)\s*ms\s*(,\s*(.+))?$/i.exec(written.trim()) ?? []
  const latency = Number(value)
  if (!(latency > 0 && latency < 1000)) return null
  return measuredWith === undefined || measuredWith.replace(/\s+/g, ' ') === devices.replace(/\s+/g, ' ') ? latency : null
}

export interface UnsavedTake {
  assetId: string
  /** Name of its track. */
  name: string
  duration: number
}

/** Average delay added by the live pitch correction: half a vibration of the voice, 1.5 to 5 ms. */
const LIVE_TUNE_MS = 3
const tunesLive = ({ tune }: Track) => tune.on && tune.amount > 0

export interface AudioDevice {
  id: string
  name: string
  /** The same for the input and the output of one physical device, where the browser knows. */
  group: string
}

export interface ImportResult {
  imported: number
  failed: { name: string; reason: string }[]
}

/**
 * The whole studio without any interface. A UI subscribes to `state` (it is immutable, so it fits
 * React's `useSyncExternalStore`), calls the methods, and reads `position`, `level()` and `peaks()`
 * once per frame.
 */
/** A `.melo` file that was read, and the tracks it could bring. */
export interface OtherCopy {
  project: Project
  audio: Map<string, Blob>
  tracks: Candidate[]
}

export class Studio {
  private listeners = new Set<() => void>()
  private buffers = new Map<string, AudioBuffer>()
  private peakCache = new Map<string, Peaks>()
  private saveTimer: ReturnType<typeof setTimeout> | undefined
  private saveQueue: Promise<void> = Promise.resolve()
  private releaseLock: () => void = () => {}
  private renameTimer: ReturnType<typeof setTimeout> | undefined
  private failingSince = 0
  private settingsTimer: ReturnType<typeof setTimeout> | undefined
  /** Settings that are not in the folder yet. */
  private newSettings = rememberedSettings(NEW_SETTINGS_KEY)
  private allSettings = AUDIO_SETTINGS
  /** Sessions whose take is written, to end once the project that uses it is written too. */
  private written = new Set<string>()
  /** Recordings that exist only in memory, because they could not be written yet. */
  private unsaved = new Map<string, { asset: Asset; name: string; file: Blob; sessionId: string }>()
  /** Imports and changes of project take turns, so that nothing lands in the wrong project. */
  private turn: Promise<unknown> = Promise.resolve()
  private changing = false
  private projects: ProjectStore
  private mic: Microphone | null = null
  private slippedAtCalibration = 0
  /** The microphone and the output `calibration` is about. */
  private calibratedFor = ''
  /** The delay is being measured or checked: the microphone is busy. */
  private measuring: AbortController | null = null
  private stopTake: (() => void) | null = null
  private take: Promise<void> | null = null
  private livePeaks: number[] = []
  private monitor: AudioNode | null = null
  private separating: AbortController | null = null
  private liveTune: AudioWorkletNode | null = null
  private canTuneLive = false
  private readonly transport: Transport
  private readonly tuner: Tuner
  private readonly sounds = new WeakMap<Sample, { buffer: AudioBuffer; sound: Float32Array }>()
  /** What the sound of each beat or part was computed from. */
  private readonly patterns = new Map<string, { pattern: Beat | Part; duration: number; tempo: number; once?: Float32Array; limit: number; sound?: Float32Array }>()
  private current: StudioState

  /** The last mastering found, and what it was measured on. */
  private measured: (Pick<Project, 'id' | 'tracks' | 'assets' | 'tempo' | 'room'> & { mastering: Mastering }) | null = null

  private constructor(
    private readonly ctx: AudioContext,
    private readonly mixer: Mixer,
    private readonly storage: Storage,
    private history: History<Project>,
  ) {
    this.projects = storage
    this.tuner = new Tuner((id) => this.buffers.get(id))
    this.tuner.onReady = (trackId) => this.transport.refresh(trackId)
    this.tuner.onBusy = (tuning) => {
      if (this.current.tuning !== tuning) this.set({ tuning })
    }
    this.tuner.onError = (e) => this.fail(e)
    this.transport = new Transport(ctx, mixer, (id, track) => this.tuner.buffer(track, id))
    this.transport.onError = (e) => this.fail(e)
    ctx.addEventListener('statechange', this.onAudioState)
    this.transport.onEnd = () => this.set({ playing: false })
    this.current = {
      project: history.present,
      playing: false,
      recordingTrackId: null,
      metronome: false,
      canUndo: false,
      canRedo: false,
      saving: 'saved',
      unsavedTakes: [],
      inputClipped: false,
      problem: null,
      folder: null,
      folderNeedsPermission: false,
      settings: rememberedSettings(SETTINGS_KEY),
      inputs: [],
      outputs: [],
      microphone: null,
      inputChannels: 0,
      inputChannel: null,
      outputId: '',
      suggestedOutput: null,
      calibration: null,
      monitoringTrackId: null,
      tuning: false,
      separation: null,
      mastering: false,
      recovered: 0,
    }
    document.addEventListener('visibilitychange', this.onHide)
    addEventListener('beforeunload', this.onUnload)
    navigator.mediaDevices?.addEventListener('devicechange', this.listDevices)
    // On a touch screen, sound only starts from a touch, and stops again after a call or another app.
    if (navigator.maxTouchPoints > 0) addEventListener('pointerup', this.onTouch, true)
    void this.listDevices().then(() => this.restoreDevices())
  }

  /** Starts the studio with a new, empty project. `settings` are those of the interface, to be kept in the folder with ours. */
  static async create(options: { database?: string; latencyHint?: AudioContextLatencyCategory | number; settings?: Setting[] } = {}): Promise<Studio> {
    const storage = await Storage.open(options.database)
    const ctx = await openContext(options.latencyHint ?? 'interactive')
    const studio = new Studio(ctx, await Mixer.create(ctx), storage, new History(newProject()))
    studio.allSettings = [...(options.settings ?? []), ...AUDIO_SETTINGS]
    await studio.adopt(studio.project)
    await studio.restoreFolder()
    // Ask the browser not to evict the projects when it runs low on space.
    void navigator.storage?.persist?.()
    // Once the studio is on screen, get the parts needed later: an update of the site would remove them.
    setTimeout(() => {
      studio.tuner.warmUp()
      prepareCodecs().catch(() => {}) // Reported when they are needed.
    }, 3000)
    return studio
  }

  async dispose() {
    this.cancelSeparation()
    await this.stop()
    await this.flush()
    document.removeEventListener('visibilitychange', this.onHide)
    removeEventListener('beforeunload', this.onUnload)
    clearTimeout(this.saveTimer)
    clearTimeout(this.renameTimer)
    clearTimeout(this.settingsTimer)
    await this.writeSettings()
    navigator.mediaDevices?.removeEventListener('devicechange', this.listDevices)
    removeEventListener('pointerup', this.onTouch, true)
    this.mic?.close()
    this.tuner.reset()
    this.releaseLock()
    await this.ctx.close()
    this.storage.close()
  }

  private onTouch = () => {
    if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') void this.ctx.resume().catch(() => {})
  }

  /** Starts the audio clock. The browser gives no answer when there is no usable output. */
  private async wake() {
    if (this.ctx.state === 'running') return
    let timer: ReturnType<typeof setTimeout> | undefined
    const silence = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('The sound output does not respond. Check that it is connected, or choose another one.')), 5000)
    })
    await Promise.race([this.ctx.resume(), silence]).finally(() => clearTimeout(timer))
  }

  /** The system stopped the sound: the computer slept, or the output disappeared. */
  private onAudioState = () => {
    if (this.ctx.state === 'running' || this.ctx.state === 'closed' || !this.current.playing) return
    const wasRecording = this.current.recordingTrackId !== null
    this.set({ problem: `The sound was interrupted by the computer.${wasRecording ? ' The take is kept up to that point.' : ''}` })
    void this.stop()
  }

  // --- State -----------------------------------------------------------------------------------

  get state(): StudioState {
    return this.current
  }

  get project(): Project {
    return this.history.present
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  dismissProblem() {
    this.set({ problem: null })
  }

  private set(change: Partial<StudioState>) {
    this.current = { ...this.current, ...change }
    for (const listener of this.listeners) listener()
  }

  // --- Editing ---------------------------------------------------------------------------------

  /**
   * Applies one of the functions of `edit.ts`, or any pure change to the project. During a drag,
   * pass the same `group` every time and compute from the state before the drag; finish with
   * `endGesture()`. The whole drag is then a single undo step.
   */
  edit(change: (p: Project) => Project, group?: string) {
    this.history.apply((p) => checked(change(p)), group ?? null)
    this.projectChanged()
  }

  endGesture() {
    this.history.endGroup()
  }

  undo() {
    this.history.undo()
    this.projectChanged()
  }

  redo() {
    this.history.redo()
    this.projectChanged()
  }

  private projectChanged() {
    const { project } = this
    if (project !== this.current.project) {
      const { monitoringTrackId } = this.current
      if (monitoringTrackId && !project.tracks.some((t) => t.id === monitoringTrackId)) this.setMonitoring(null)
      const changed = this.preparePatterns(project)
      this.mixer.update(project)
      const heard = (p: Project) => p.tracks.find((t) => t.id === this.current.monitoringTrackId)?.tune
      if (heard(project) !== heard(this.current.project)) this.connectMonitor(this.current.monitoringTrackId)
      this.tuner.prepare(project)
      this.transport.update(project)
      for (const { id, clips } of project.tracks) if (clips.some((c) => changed.has(c.assetId))) this.transport.refresh(id)
      this.scheduleSave()
    }
    this.set({ project, canUndo: this.history.canUndo, canRedo: this.history.canRedo })
  }

  // --- Beats and instruments -------------------------------------------------------------------

  /** Computes the sound of the patterns that changed, and returns their assets. */
  private preparePatterns(project: Project): Set<string> {
    const changed = new Set<string>()
    const { sampleRate } = this.ctx
    for (const id of usedAssets(project)) {
      const { beat, part, duration } = project.assets[id]
      const pattern = beat ?? part
      const { tempo } = project
      const known = this.patterns.get(id)
      const sound = this.sampleSound(part)
      if (!pattern || (known?.pattern === pattern && known.duration === duration && known.tempo === tempo && known.sound === sound)) continue
      let once: Float32Array | undefined
      let limit = 0
      if (part) {
        // A long part is computed only as far as it is played: that is what bounds the memory it takes.
        limit = Math.min(duration, partSeconds(part, tempo))
        const updated = known?.once && known.tempo === tempo && known.limit === limit && known.sound === sound && updatePart(known.once, known.pattern as Part, part, tempo, sampleRate, sound)
        once = updated ? known.once : renderPart(part, tempo, sampleRate, limit, sound)
      }
      const samples = beat ? renderBeat(beat, tempo, duration, sampleRate) : repeat(once!, partSeconds(part!, tempo), duration, sampleRate)
      this.buffers.set(id, monoBuffer(samples, sampleRate))
      this.peakCache.delete(id)
      this.patterns.set(id, { pattern, duration, tempo, once, limit, sound })
      changed.add(id)
    }
    return changed
  }

  /** Plays one drum right away, through the effects of a track. */
  async playDrum(trackId: string, kit: Kit, drum: Drum) {
    await this.ctx.resume()
    this.playNow(trackId, drumSound(kit, drum, this.ctx.sampleRate), 1)
  }

  /** Presses a key of an instrument, through the effects of a track. Call the returned function to release it. */
  pressKey(trackId: string, instrument: Instrument, pitch: number, strength = 0.8, sample?: Sample): () => void {
    void this.ctx.resume()
    const { currentTime, sampleRate } = this.ctx
    if (instrument === 'sample') {
      const sound = sample && this.sampleSound({ instrument, sample, length: 1, notes: [] })
      if (!sound) return () => {}
      const { source, gain } = this.playNow(trackId, new Float32Array(sound), loudness(strength), sampleSpeed(pitch, sample!.root))
      return () => {
        if (sample!.whole) return
        const now = this.ctx.currentTime
        gain.gain.setTargetAtTime(0, now, SAMPLE_RELEASE)
        source.stop(now + SAMPLE_RELEASE * 8)
      }
    }
    const release = releaseOf(instrument)
    const samples = Math.ceil((LONGEST_KEY + release * 8) * sampleRate)
    const { source, gain } = this.playNow(trackId, heldKey(instrument, pitch, samples, sampleRate), loudness(strength))
    // A key that nobody lets go of fades out as well, instead of stopping with a click.
    gain.gain.setTargetAtTime(0, currentTime + LONGEST_KEY, release)
    return () => {
      const now = this.ctx.currentTime
      gain.gain.cancelScheduledValues(now)
      gain.gain.setTargetAtTime(0, now, release)
      source.stop(now + release * 8)
    }
  }

  private playNow(trackId: string, samples: Float32Array<ArrayBuffer>, level: number, playbackRate = 1) {
    const source = new AudioBufferSourceNode(this.ctx, { buffer: monoBuffer(samples, this.ctx.sampleRate), playbackRate })
    const gain = new GainNode(this.ctx, { gain: level })
    source.connect(gain).connect(this.mixer.input(trackId))
    source.onended = () => gain.disconnect()
    source.start()
    return { source, gain }
  }

  // --- Playback --------------------------------------------------------------------------------

  /** What the listener hears right now, in seconds. */
  get position(): number {
    return this.transport.position
  }

  async play() {
    if (this.current.playing) return
    await this.wake()
    let from = this.transport.position
    if (!this.project.loop.on && from >= projectDuration(this.project)) from = 0
    try {
      this.transport.play(this.project, from, { metronome: this.current.metronome, loop: this.project.loop.on })
      this.set({ playing: true })
    } catch (e) {
      this.transport.stop()
      throw e
    }
  }

  /** Stops playback, and closes the take if one is being recorded. */
  async stop() {
    if (this.stopTake) {
      this.stopTake()
      await this.take
      return
    }
    this.transport.stop()
    this.set({ playing: false })
  }

  seek(position: number) {
    if (!this.current.recordingTrackId) this.transport.seek(position)
  }

  setMetronome(metronome: boolean) {
    this.set({ metronome })
    if (this.current.playing && !this.current.recordingTrackId) {
      const at = this.transport.stop()
      this.transport.play(this.project, at, { metronome, loop: this.project.loop.on })
    }
  }

  /** Peak level of a track, or of the mix. Linear, 1 is full scale. */
  level(trackId?: string): number {
    return this.mixer.level(trackId)
  }

  /** Waveform of an audio file of the project, once loaded. */
  peaks(assetId: string): Peaks | undefined {
    let peaks = this.peakCache.get(assetId)
    const buffer = this.buffers.get(assetId)
    if (!peaks && buffer) this.peakCache.set(assetId, (peaks = computePeaks(buffer)))
    return peaks
  }

  /** Waveform of the take in progress, as [min, max] pairs. */
  get recordingPeaks(): readonly number[] {
    return this.livePeaks
  }

  // --- Microphone ------------------------------------------------------------------------------

  /** Without `deviceId`, opens the microphone used last time, or the default one. */
  async openMicrophone(deviceId?: string) {
    this.refuseWhileRecording()
    this.closeMicrophone()
    await this.wake()
    // Only a comfort: without it, singers hear their voice as it is.
    this.canTuneLive ||= await this.ctx.audioWorklet.addModule(liveTuneUrl).then(() => true, () => false)
    const { settings } = this.current
    const usual = () => deviceId === undefined ? byName(this.current.inputs, settings[MICROPHONE])?.id : undefined
    let mic = await Microphone.open(this.ctx, deviceId ?? usual()).catch(microphoneRefused)
    // The names of the devices are only known once the browser has been allowed to use one.
    await this.listDevices()
    const wanted = usual()
    if (wanted && wanted !== mic.track.getSettings().deviceId) {
      const other = await Microphone.open(this.ctx, wanted).catch(() => null)
      if (other) {
        mic.close()
        mic = other
      }
    }
    this.mic = mic
    mic.onClipped = () => this.set({ inputClipped: true })
    mic.onLost = () => {
      if (this.mic !== mic) return
      this.closeMicrophone() // Ends the take in progress, which is kept.
      this.set({ problem: 'The microphone was disconnected.' })
    }
    this.set({ microphone: mic.track.label || 'Microphone', inputChannels: mic.channels, inputChannel: null })
    await this.listDevices()
    const same = deviceName(mic.track.label) === deviceName(settings[MICROPHONE] ?? '')
    const channel = Number(settings[CHANNEL]) - 1
    if (same && Number.isInteger(channel) && channel >= 0 && channel < mic.channels) this.setInputChannel(channel)
    // Only a choice is remembered: being without the usual microphone for a day is no reason to forget it.
    if (deviceId !== undefined) this.saveSettings({ [MICROPHONE]: deviceName(mic.track.label), [CHANNEL]: 'All' })
    await this.restoreDevices()
  }

  /** Goes back to the output used last time, if it is there. */
  private async restoreDevices() {
    const { settings, outputs, outputId, recordingTrackId } = this.current
    const wanted = byName(outputs, settings[OUTPUT])
    if (!wanted || wanted.id === outputId || recordingTrackId || !this.canChooseOutput) return
    await this.setOutput(wanted.id).catch(() => {})
  }

  closeMicrophone() {
    this.measuring?.abort(new Error('The microphone was disconnected.'))
    this.mic?.close()
    this.mic = null
    this.liveTune?.disconnect()
    this.monitor = null
    this.calibratedFor = ''
    this.set({ microphone: null, inputChannels: 0, inputChannel: null, calibration: null, monitoringTrackId: null })
  }

  /** Audio interfaces carry the microphone and the instrument on separate channels: pick one. */
  setInputChannel(inputChannel: InputChannel) {
    this.refuseWhileRecording()
    this.refuseWhileMeasuring()
    this.requireMic().selectChannel(inputChannel)
    this.set({ inputChannel })
    this.saveSettings({ [CHANNEL]: inputChannel === null ? 'All' : String(inputChannel + 1) })
  }

  /** Peak level of the microphone, or of one of its channels to help find the right one. */
  inputLevel(channel: InputChannel = this.current.inputChannel): number {
    const { mic } = this
    if (!mic) return 0
    if (channel !== null) return mic.level(channel)
    return Math.max(...Array.from({ length: mic.channels }, (_, i) => mic.level(i)))
  }

  /**
   * Listens while the musician plays or sings, then picks the channel that is clearly the loudest.
   * Returns false, and changes nothing, when none stands out.
   */
  async detectInputChannel(seconds = 3): Promise<boolean> {
    this.refuseWhileRecording()
    this.refuseWhileMeasuring()
    const mic = this.requireMic()
    const peaks = Array.from({ length: mic.channels }, () => 0)
    for (const end = performance.now() + seconds * 1000; performance.now() < end; ) {
      peaks.forEach((peak, i) => (peaks[i] = Math.max(peak, mic.level(i))))
      await new Promise((resolve) => setTimeout(resolve, 15))
    }
    const channel = loudestChannel(peaks)
    if (channel === null || mic !== this.mic || this.measuring || this.current.recordingTrackId) return false
    this.setInputChannel(channel)
    return true
  }

  /** What the open microphone delivers, to understand a recording that sounds wrong. */
  get microphoneFacts() {
    return this.mic?.facts ?? null
  }

  /** Facts about the audio device, for a latency report. Latencies are in seconds. */
  get audioInfo() {
    const { sampleRate, baseLatency, outputLatency } = this.ctx
    return { sampleRate, baseLatency, outputLatency: outputLatency || 0 }
  }

  /** Whether this browser lets a page choose where the sound goes. */
  readonly canChooseOutput = 'setSinkId' in AudioContext.prototype

  /** Sends the sound to a device, or to the default one with ''. Calibrate again afterwards. */
  async setOutput(outputId: string) {
    this.refuseWhileRecording()
    this.refuseWhileMeasuring()
    if (!this.canChooseOutput) throw new Error('This browser always plays through the default output of the computer.')
    await this.stop()
    await (this.ctx as AudioContext & { setSinkId(id: string): Promise<void> }).setSinkId(outputId)
    this.calibratedFor = ''
    this.set({ outputId, calibration: null })
    await this.listDevices()
    const chosen = this.current.outputs.find((d) => d.id === outputId)
    this.saveSettings({ [OUTPUT]: outputId && chosen ? deviceName(chosen.name) : 'Default' })
  }

  private listDevices = async () => {
    const all = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) ?? []
    const of = (kind: MediaDeviceKind, label: string) =>
      all.filter((d) => d.kind === kind && d.deviceId).map((d, i) => ({ id: d.deviceId, name: d.label || `${label} ${i + 1}`, group: d.groupId }))
    const inputs = of('audioinput', 'Microphone')
    const outputs = of('audiooutput', 'Output')
    const microphone = inputs.find((d) => d.id === this.mic?.track.getSettings().deviceId)
    this.set({ inputs, outputs, suggestedOutput: suggestOutput(microphone, outputs, this.current.outputId) })
    this.findCalibration()
  }

  /**
   * Plays the microphone back through the effects of a track. The delay is that of the browser,
   * often noticeable (see `monitoringDelayMs`): offer it as an option, and only with headphones.
   */
  setMonitoring(trackId: string | null) {
    this.requireMic()
    this.connectMonitor(trackId)
    this.set({ monitoringTrackId: trackId })
  }

  /** With pitch correction on, the singer hears a live version of it. The recording stays untouched. */
  private connectMonitor(trackId: string | null) {
    const { source } = this.requireMic()
    if (this.monitor) source.disconnect(this.monitor)
    this.liveTune?.disconnect()
    this.monitor = null
    if (trackId === null) return
    const track = this.project.tracks.find((t) => t.id === trackId)
    if (!track) throw new Error('Unknown track.')
    const input = this.mixer.input(trackId)
    if (this.canTuneLive && tunesLive(track)) {
      this.liveTune ??= new AudioWorkletNode(this.ctx, 'melo-live-tune', { channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1] })
      const { key, scale, amount, speedMs, cents } = track.tune
      this.liveTune.port.postMessage({ notes: SCALES[scale].map((n) => (n + key) % 12), amount, speedMs, cents })
      this.liveTune.connect(input)
      this.monitor = this.liveTune
    } else this.monitor = input
    source.connect(this.monitor)
  }

  /** What singers would hear between their voice and its return in the headphones. */
  get monitoringDelayMs(): number | null {
    if (!this.mic) return null
    const tuned = this.monitor !== null && this.monitor === this.liveTune
    return this.latencyMs(this.mic) + (1000 * mixDelay(this.ctx.sampleRate)) / this.ctx.sampleRate + (tuned ? LIVE_TUNE_MS : 0)
  }

  private latencyMs(mic: Microphone): number {
    const { calibration } = this.current
    if (!calibration) return mic.reportedLatencyMs
    return calibration.latencyMs + ((mic.slipped - this.slippedAtCalibration) / this.ctx.sampleRate) * 1000
  }

  /** The devices in use, by name. Without a choice, the sound goes where the computer sends it. */
  private devicesInUse(): string {
    const { outputs, outputId } = this.current
    const output = outputs.find((d) => d.id === (outputId || 'default'))
    return `${deviceName(this.mic?.track.label ?? '')} > ${output ? deviceName(output.name) : 'Default'}`
  }

  /** Takes back the delay measured before with the same devices, and drops the one of other devices. */
  private findCalibration() {
    const devices = this.devicesInUse()
    if (!this.mic || devices === this.calibratedFor) return
    this.calibratedFor = devices
    this.slippedAtCalibration = this.mic.slipped
    const latencyMs = readDelay(this.current.settings[DELAY], devices)
    this.set({ calibration: latencyMs === null ? null : { latencyMs, kept: true } })
  }

  /** Whether to offer the measurement: nobody has measured the delay yet, nor preferred not to. */
  get delayIsUnknown(): boolean {
    return (this.current.settings[DELAY] ?? NOT_MEASURED) === NOT_MEASURED
  }

  /** Goes on without a measurement, with what the browser says. */
  skipCalibration() {
    if (this.delayIsUnknown) this.saveSettings({ [DELAY]: ESTIMATE })
  }

  /** Measures the delay of recordings, opening the microphone if needed. It is kept for the next visits. */
  async calibrate(signal?: AbortSignal): Promise<Calibration> {
    this.refuseWhileRecording()
    this.refuseWhileMeasuring()
    await this.stop()
    if (this.monitor) this.setMonitoring(null) // It would feed the test signal back.
    if (!this.mic) await this.openMicrophone()
    signal?.throwIfAborted()
    await this.wake()
    const mic = this.requireMic()
    const calibration = { ...(await this.measure((s) => calibrate(mic, s), signal)), kept: false }
    this.slippedAtCalibration = mic.slipped
    this.calibratedFor = this.devicesInUse()
    this.set({ calibration })
    this.saveSettings({ [DELAY]: `${calibration.latencyMs.toFixed(1)} ms, ${this.calibratedFor}` })
    return calibration
  }

  async verifyCalibration(): Promise<Verification> {
    this.refuseWhileRecording()
    this.refuseWhileMeasuring()
    if (!this.current.calibration) throw new Error('Calibrate first.')
    await this.stop()
    if (this.monitor) this.setMonitoring(null)
    const mic = this.requireMic()
    return this.measure((signal) => verify(mic, this.latencyMs(mic), signal))
  }

  /** Keeps the microphone for a measurement, which ends if it is unplugged. */
  private async measure<T>(work: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    this.refuseWhileRecording()
    this.refuseWhileMeasuring()
    const control = (this.measuring = new AbortController())
    try {
      const result = await work(signal ? AbortSignal.any([control.signal, signal]) : control.signal)
      control.signal.throwIfAborted()
      return result
    } finally {
      this.measuring = null
    }
  }

  /**
   * Records on a track from the current position. What the track already holds stays silent.
   * With the loop on, each pass becomes a separate take. Resolves once the recording has started;
   * `stop()` ends it, keeps every take and plays the last complete one.
   */
  async record(trackId: string, options: { countInBars?: number; finish?: Finish } = {}) {
    this.refuseWhileRecording()
    this.refuseWhileMeasuring()
    if (this.changing) throw new Error('Wait until the project is open.')
    const mic = this.requireMic()
    if (!this.project.tracks.some((t) => t.id === trackId)) throw new Error('Unknown track.')
    await this.wake()
    this.refuseWhileMeasuring()
    mic.balance()
    const { loop } = this.project
    const looping = loop.on && loop.end - loop.start >= MIN_LOOP
    const from = looping ? loop.start : this.transport.stop()
    this.transport.stop()
    const sr = this.ctx.sampleRate
    // The calibration signal does not go through the mix, the music does.
    const latency = this.latencyMs(mic) / 1000 + mixDelay(sr) / sr
    const { slipped } = mic
    const session: RecordingSession = {
      id: newId(), projectId: this.project.id, trackId, sampleRate: sr, start: from, latency,
      loop: looping ? { start: loop.start, end: loop.end } : null,
    }
    this.livePeaks = []
    this.set({ recordingTrackId: trackId, playing: true, inputClipped: false })
    void this.warnIfFull()
    try {
      await this.storage.startSession(session)
    } catch (e) {
      this.set({ recordingTrackId: null, playing: false })
      throw e
    }

    let at: number
    try {
      at = this.transport.play(this.project, from, {
        metronome: this.current.metronome,
        loop: looping,
        silentTrackId: trackId,
        countIn: Math.round((options.countInBars ?? 0) * this.project.beatsPerBar),
        openEnded: true,
      })
    } catch (e) {
      this.transport.stop()
      this.set({ recordingTrackId: null, playing: false })
      await this.storage.endSession(session.id)
      throw e
    }

    // Written about once per second, so a crash loses a second at most.
    let waiting: Float32Array[] = []
    let index = 0
    let writes: Promise<unknown> = Promise.resolve()
    const write = () => {
      if (!waiting.length) return
      const samples = concat(waiting)
      waiting = []
      const n = index++
      writes = writes
        .then(() => this.storage.appendChunk(session.id, n, samples))
        .catch(() => this.set({ problem: 'This take cannot be saved as you go. Keep this page open: it is still in memory.' }))
    }
    const capture = mic.record(Math.round(at * sr), undefined, (chunk) => {
      appendPeaks(this.livePeaks, chunk)
      waiting.push(chunk)
      if (waiting.reduce((n, c) => n + c.length, 0) >= sr) write()
    })

    // Kept with the take, in case it has to be recovered after a crash.
    mic.onSlip = (slip) => {
      session.slips = [...(session.slips ?? []), slip]
      void this.storage.startSession({ ...session }).catch(() => {})
    }

    this.stopTake = () => {
      this.stopTake = null
      this.transport.stop()
      // The last notes are still on their way in: wait for them.
      const { currentTime: now } = this.ctx
      // During the count-in, there is nothing to wait for, and nothing to keep.
      mic.stop(Math.round((now < at ? now : now + this.latencyMs(mic) / 1000) * sr) + mixDelay(sr))
    }
    this.take = (async () => {
      try {
        const { samples, missing, slippedBefore } = await capture
        write()
        await writes
        if (missing > sr / 100) this.set({ problem: 'The microphone signal dropped out during this take.' })
        // The delay may have grown during the count-in.
        mic.onSlip = () => {}
        await this.keepTake({ ...session, latency: latency + (slippedBefore - slipped) / sr }, samples, options.finish)
      } catch (e) {
        this.fail(e)
      } finally {
        // Reached early when the microphone is unplugged or replaced.
        if (this.stopTake) this.transport.stop()
        this.stopTake = null
        this.take = null
        this.set({ recordingTrackId: null, playing: false })
      }
    })()
  }

  /**
   * Places a take on its track. The start of the recording, before the music came back through
   * the microphone, is hidden by the clip offset rather than deleted: timing stays adjustable.
   */
  private async keepTake(session: RecordingSession, samples: Float32Array, finish: Finish = (p) => p) {
    const duration = samples.length / session.sampleRate
    const passes = splitPasses(session, duration)
    if (passes.length) {
      // The singer may still be singing when the recording stops: end without a click.
      const fade = Math.min(samples.length, Math.round(0.003 * session.sampleRate))
      for (let i = 1; i <= fade; i++) samples[samples.length - i] *= (i - 1) / fade
      const file = new Blob([encodeWav([samples], session.sampleRate, 32)], { type: 'audio/wav' })
      const asset: Asset = { id: newId(), name: 'Recording', type: file.type, duration }
      this.buffers.set(asset.id, await this.toBuffer(samples, session.sampleRate, file))
      // On the track first, on the disk next: whatever fails, the take can be heard and exported.
      const name = this.project.tracks.find((t) => t.id === session.trackId)?.name ?? 'Recovered take'
      this.unsaved.set(asset.id, { asset, name, file, sessionId: session.id })
      const level = loudnessOf([samples], session.sampleRate)
      this.edit((p) => {
        const exists = p.tracks.some((t) => t.id === session.trackId)
        const track = exists ? null : newTrack('Recovered take', p.tracks.length)
        // Before the take is added: what the caller decides can depend on the track still being empty.
        const next = edits.addAsset(track ? edits.addTrack(p, track) : finish(p, session.trackId, level), asset)
        const takes = passes.map((pass) => ({ ...pass, assetId: asset.id }))
        // An unfinished last pass is kept as a take, but it should not replace a complete one.
        const last = passes[passes.length - 1]
        const cutShort = passes.length > 1 && last.duration < passes[0].duration - 0.05
        return edits.addTakes(next, track?.id ?? session.trackId, takes, passes.length - (cutShort ? 2 : 1))
      })
      await this.flush() // Ends the session once everything is written.
      if (Number.isFinite(level) && level < QUIET_TAKE) this.set({ problem: QUIET })
    } else await this.storage.endSession(session.id)
  }

  private async toBuffer(samples: Float32Array, sampleRate: number, file: Blob): Promise<AudioBuffer> {
    if (sampleRate !== this.ctx.sampleRate) return decodeAudio(this.ctx, file) // Recovered from another device.
    const buffer = new AudioBuffer({ length: samples.length, sampleRate, numberOfChannels: 1 })
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
    return buffer
  }

  private async warnIfFull() {
    const { quota = Infinity, usage = 0 } = (await navigator.storage?.estimate?.().catch(() => null)) ?? {}
    if (quota - usage < LOW_SPACE) this.set({ problem: 'There is little space left on this device: a long take may not be saved.' })
  }

  private requireMic(): Microphone {
    if (!this.mic) throw new Error('Choose a microphone first.')
    return this.mic
  }

  private refuseWhileMeasuring() {
    if (this.measuring) throw new Error('Wait until the delay is measured.')
  }

  private refuseWhileRecording() {
    if (this.current.recordingTrackId) throw new Error('Stop the recording first.')
  }

  /**
   * Finds the key of a track, or of the whole song without `trackId`. The song gives the best answer
   * when there is music under the voice. Null when there are not enough notes. Changes nothing by
   * itself: `edit.setKey` applies the result.
   */
  async findKey(trackId?: string): Promise<KeyResult | null> {
    const { project } = this
    const sr = this.ctx.sampleRate
    if (trackId === undefined) {
      const plain = project.tracks.map((t) => ({ ...t, tune: { ...t.tune, on: false } }))
      return listenForKey(toMono(await this.render({ ...project, tracks: plain, mastering: undefined })), sr)
    }
    const track = project.tracks.find((t) => t.id === trackId)
    if (!track) throw new Error('Unknown track.')
    const parts = track.clips.flatMap((c) => {
      const buffer = this.buffers.get(c.assetId)
      return buffer ? toMono(buffer, Math.round(c.offset * sr), Math.round((c.offset + c.duration) * sr)) : []
    })
    return parts.length ? listenForKey(concat(parts), sr) : null
  }

  get recording() {
    return this.current.recordingTrackId !== null
  }

  /**
   * Finds the tempo of the longest recording of the song, and its bars. Null when the song has no
   * recording. Changes nothing by itself: `edit.lineUp` lines the grid up with the result.
   */
  async findTempo(): Promise<(TempoGuess & { clipId: string }) | null> {
    const { project } = this
    const recorded = project.tracks.flatMap((t) => t.clips).filter((c) => !isPattern(project.assets[c.assetId]))
    const clip = recorded.sort((a, b) => b.duration - a.duration)[0]
    const buffer = clip && this.buffers.get(clip.assetId)
    if (!buffer) return null
    const sr = buffer.sampleRate
    const samples = toMono(buffer, Math.round(clip.offset * sr), Math.round((clip.offset + clip.duration) * sr))
    const guess = await listenForTempo(samples, sr, project.beatsPerBar)
    return guess && { ...guess, clipId: clip.id }
  }

  /** Waits for the pitch correction of a track, and tells whether it found notes to move. */
  async hasMelody(trackId: string): Promise<boolean> {
    const track = this.project.tracks.find((t) => t.id === trackId)
    if (!track) return false
    const buffers = await this.tuner.complete({ ...this.project, tracks: [track] })
    return track.clips.some(({ assetId, offset, duration }) => {
      const [before, after] = [this.buffers.get(assetId), buffers(assetId, track)]
      if (!before || !after) return false
      const [a, b] = [before.getChannelData(0), after.getChannelData(0)]
      let [sound, moved] = [0, 0]
      for (let i = Math.round(offset * before.sampleRate); i < Math.min(a.length, (offset + duration) * before.sampleRate); i += 3) {
        sound += a[i] ** 2
        moved += (a[i] - b[i]) ** 2
      }
      return moved > sound * 0.01
    })
  }

  /**
   * Writes down the notes of a track, or of some of its clips, where they are in the song. It hears the
   * track as it is played, so with its pitch correction. Changes nothing by itself: `edit.addMelody`
   * makes an instrument play the result.
   */
  async findMelody(trackId: string, clipIds: string[] = []): Promise<Melody> {
    const { project } = this
    const track = project.tracks.find((t) => t.id === trackId)
    if (!track) throw new Error('Unknown track.')
    const recorded = track.clips.filter((c) => !isPattern(project.assets[c.assetId]))
    const chosen = recorded.filter((c) => clipIds.includes(c.id))
    const clips = chosen.length ? chosen : recorded
    if (!clips.length) return { notes: [], clarity: 0 }
    const start = Math.min(...clips.map((c) => c.start))
    const seconds = Math.max(...clips.map(clipEnd)) - start
    if (seconds > MAX_PATTERN_DURATION) throw new Error('This track is too long to be turned into notes at once. Select some of its clips first.')
    const buffers = await this.tuner.complete({ ...project, tracks: [{ ...track, clips }] })
    const sr = this.ctx.sampleRate
    const samples = new Float32Array(Math.ceil(seconds * sr) + clips.length)
    for (const c of clips) {
      const buffer = buffers(c.assetId, track)
      if (!buffer) throw new Error('Some audio of this track is missing.')
      const part = toMono(buffer, Math.round(c.offset * sr), Math.round((c.offset + c.duration) * sr))
      samples.set(part.map((v) => v * c.gain), Math.round((c.start - start) * sr))
    }
    const { notes, clarity } = await listenForMelody(samples, sr)
    return { clarity, notes: notes.map((n) => ({ ...n, start: n.start + start })) }
  }

  // --- Audio files -----------------------------------------------------------------------------

  /** A take of `state.unsavedTakes`, as a WAV file. Works whatever happens to the disk. */
  unsavedTakeFile(assetId: string): File {
    const take = this.unsaved.get(assetId)
    if (!take) throw new Error('This take is already saved.')
    return new File([take.file], safeName(take.name) + '.wav', { type: take.file.type })
  }

  /** The original file of a recording, to save it elsewhere. */
  async audioFile(assetId: string): Promise<File> {
    const asset = this.project.assets[assetId]
    const file = await this.loadAudio(this.project.id, assetId)
    if (!asset || !file) throw new Error('This audio is missing.')
    return new File([file], safeName(asset.name) + (file.type === 'audio/wav' ? '.wav' : ''), { type: file.type })
  }

  private async loadAudio(projectId: string, assetId: string): Promise<Blob | undefined> {
    return this.unsaved.get(assetId)?.file ?? this.projects.loadAudio(projectId, assetId)
  }

  private async storeAsset(file: Blob, name: string, start: number): Promise<Asset> {
    const buffer = await decodeAudio(this.ctx, file)
    if (buffer.duration < MIN_CLIP) throw new Error('This file contains no audio.')
    if (start + buffer.duration > MAX_DURATION) throw new Error('This file is too long.')
    const asset: Asset = {
      id: newId(), name, type: file.type.startsWith('audio/') ? file.type : 'audio/wav', duration: buffer.duration,
    }
    await this.projects.saveAudio(this.project, asset, file)
    this.buffers.set(asset.id, buffer)
    return asset
  }

  /** Imports files, each on its own new track, all starting at the same point. One undo step. `credit` is for music by somebody else. */
  importFiles(files: File[], start = 0, credit?: Credit): Promise<ImportResult> {
    return this.inTurn(() => this.importNow(files, start, credit))
  }

  private async importNow(files: File[], start: number, credit?: Credit): Promise<ImportResult> {
    const failed: ImportResult['failed'] = []
    const assets: Asset[] = []
    // One at a time: decoding a dozen songs together would exhaust a phone's memory.
    for (const file of files) {
      try {
        if (this.project.tracks.length + assets.length >= MAX_TRACKS) throw new Error(`A project can hold ${MAX_TRACKS} tracks at most.`)
        const asset = await this.storeAsset(file, file.name.replace(/\.[^.]+$/, '') || file.name, start)
        assets.push(credit ? { ...asset, credit: { ...credit, title: credit.title || asset.name } } : asset)
      } catch (e) {
        failed.push({ name: file.name, reason: (e as Error).message })
      }
    }
    if (assets.length) {
      this.edit((p) =>
        assets.reduce((next, asset) => {
          const track = newTrack((asset.credit?.title ?? asset.name).slice(0, 200), next.tracks.length)
          return edits.addClip(edits.addTrack(edits.addAsset(next, asset), track), track.id, { assetId: asset.id, start })
        }, p),
      )
      if (this.isHeavy()) this.set({ problem: HEAVY })
    }
    return { imported: assets.length, failed }
  }

  /**
   * Adds an instrument that plays a sound: an audio file, or the piece of a recording a clip plays.
   * The note of the sound is listened for, so that the keys are in tune. Returns the new track.
   */
  addSampler(source: File | { trackId: string; clipId?: string }, name: string): Promise<string> {
    this.refuseWhileRecording()
    return this.inTurn(async () => {
      if (this.project.tracks.length >= MAX_TRACKS) throw new Error(`A project can hold ${MAX_TRACKS} tracks at most.`)
      let asset: Asset
      let from = 0
      let length: number
      if (source instanceof File) {
        asset = await this.storeAsset(source, source.name.replace(/\.[^.]+$/, '') || source.name, 0)
        length = Math.min(LONGEST_SAMPLE, asset.duration)
      } else {
        const track = this.project.tracks.find((t) => t.id === source.trackId)
        const clip = track?.clips.find((c) => c.id === source.clipId) ?? track?.clips.find((c) => !isPattern(this.project.assets[c.assetId]))
        if (!clip || isPattern(this.project.assets[clip.assetId])) throw new Error('There is no sound on this track yet.')
        asset = this.project.assets[clip.assetId]
        from = clip.offset
        length = Math.min(LONGEST_SAMPLE, clip.duration)
      }
      const buffer = this.buffers.get(asset.id)
      if (!buffer) throw new Error('This sound could not be read.')
      const sr = buffer.sampleRate
      const piece = cutSample(toMono(buffer, Math.round(from * sr), Math.round((from + Math.min(length, 5)) * sr)), sr, { assetId: asset.id, from: 0, length: 5, root: 60, whole: false })
      // The longest note heard is the note of the sound; a noise or a drum plays as it is on middle C.
      const heard = await listenForMelody(new Float32Array(piece), sr).catch(() => null)
      const root = heard?.notes.reduce<{ pitch: number; length: number } | null>((best, n) => (best && best.length >= n.length ? best : n), null)?.pitch ?? 60
      const sample = { assetId: asset.id, from, length, root, whole: false }
      const track = { ...newTrack(name, this.project.tracks.length), icon: 'keys' }
      this.edit((p) => {
        const next = edits.addPattern(edits.addAsset(p, asset), track, { part: { ...newPart(4 * p.beatsPerBar), instrument: 'sample', sample } }, { alone: 2 })
        const made = next.tracks.at(-1)!.clips[0].assetId
        return asset.credit ? edits.setCredit(next, made, asset.credit) : next
      })
      return track.id
    })
  }

  /** The sound a sampler plays, ready to be read at any speed. */
  private sampleSound(part: Part | undefined): Float32Array | undefined {
    const sample = part?.sample
    const buffer = sample && this.buffers.get(sample.assetId)
    if (!sample || !buffer) return undefined
    const known = this.sounds.get(sample)
    if (known?.buffer === buffer) return known.sound
    const sound = cutSample(toMono(buffer, 0, buffer.length), buffer.sampleRate, sample)
    this.sounds.set(sample, { buffer, sound })
    return sound
  }

  /** Whether the sounds of the project, kept ready to play, may be too much for this computer. */
  private isHeavy(): boolean {
    let bytes = 0
    for (const id of usedAssets(this.project)) {
      const buffer = this.buffers.get(id)
      if (buffer) bytes += buffer.length * buffer.numberOfChannels * 4
    }
    return bytes > memoryLimit((navigator as { deviceMemory?: number }).deviceMemory)
  }

  // --- Voice and instruments -------------------------------------------------------------------

  /**
   * Splits a track into its voice and its instruments, or into voice, drums, bass and the rest, on new tracks. One undo step. The song
   * can be played and edited meanwhile, and the work pauses during a take. Resolves to the new tracks,
   * or to null if it was cancelled.
   */
  async separateVoice(trackId: string, name: edits.NamePart = edits.namePart, split: Split = 'voice'): Promise<{ voice: string } | null> {
    this.refuseWhileRecording()
    if (this.separating) throw new Error('Another song is being separated. Wait for it to finish.')
    const source = this.project.tracks.find((t) => t.id === trackId)
    if (!source) throw new Error('Unknown track.')
    const refuseIfFull = () => {
      const more = split === 'band' ? 4 : 2
      if (this.project.tracks.length + more > MAX_TRACKS) throw new Error(more === 2 ? `Two more tracks are needed, and a project can hold ${MAX_TRACKS} at most.` : `Four more tracks are needed, and a project can hold ${MAX_TRACKS} at most.`)
    }
    refuseIfFull()
    const ids = [...new Set(source.clips.map((c) => c.assetId))].filter((id) => this.buffers.has(id) && !isPattern(this.project.assets[id]))
    if (!ids.length) throw new Error('There is nothing to separate on this track.')
    // Sounds are separated whole, even where a clip only plays a part of them.
    refuseTooLong(ids.map((id) => this.buffers.get(id)!.duration), split === 'band' ? MAX_BAND_MINUTES : MAX_MINUTES)
    const control = (this.separating = new AbortController())
    const { signal } = control
    try {
      const done: { id: string; parts: Separation }[] = []
      for (const [i, id] of ids.entries()) {
        const parts = await separate(this.buffers.get(id)!, {
          split,
          signal,
          turn: () => this.afterTake(signal),
          onProgress: (step, progress) => {
            if (!signal.aborted) this.set({ separation: { trackId, step, progress: step === 'loading' ? progress : (i + progress) / ids.length } })
          },
        })
        done.push({ id, parts })
      }
      await this.afterTake(signal)
      return await this.inTurn(async () => {
        signal.throwIfAborted()
        refuseIfFull()
        // The song may have been deleted meanwhile, or its import undone.
        const song = this.project.tracks.find((t) => t.id === trackId)
        const used = done.filter(({ id }) => song?.clips.some((c) => c.assetId === id))
        if (!used.length) throw new Error('The track was deleted before its voice was separated.')
        const assets: edits.SeparatedAssets = new Map()
        for (const { id, parts } of used) {
          const original = this.project.assets[id]
          const keep = async (part: SongPart) => {
            const { buffer, file } = parts[part]!
            // Whatever is known about the song, such as its author, is also true of its parts.
            // A part is its own sound: the original of a changed song is not the original of its parts.
            const asset: Asset = { ...original, shift: undefined, id: newId(), name: name(original.name.slice(0, 180), part), type: file.type, stem: part }
            await this.projects.saveAudio(this.project, asset, file)
            this.buffers.set(asset.id, buffer)
            return asset
          }
          const made: Partial<Record<SongPart, Asset>> = {}
          for (const part of Object.keys(parts) as SongPart[]) made[part] = await keep(part)
          assets.set(id, made)
        }
        this.edit((p) => edits.addSeparated(p, trackId, assets, name))
        if (this.isHeavy()) this.set({ problem: HEAVY })
        const at = this.project.tracks.findIndex((t) => t.id === trackId)
        return { voice: this.project.tracks[at + 1].id }
      })
    } catch (e) {
      if (signal.aborted) return null
      throw e
    } finally {
      if (this.separating === control) {
        this.separating = null
        this.set({ separation: null })
      }
    }
  }

  /**
   * Plays the imported songs higher or lower, slower or faster. Both values are counted from the
   * songs as they were imported, so changing them again loses no quality. One undo step.
   */
  async changeKeyAndSpeed(semitones: number, speed: number): Promise<void> {
    this.refuseWhileRecording()
    const songs = edits.songAssets(this.project).filter((a) => this.buffers.has(a.id))
    if (!songs.length) throw new Error('Import a song first.')
    const made = new Map<string, Asset>()
    for (const song of songs) {
      const source = song.shift && this.buffers.has(song.shift.from) ? this.project.assets[song.shift.from] : song
      if (!semitones && speed === 1) {
        if (source !== song) made.set(song.id, source)
        continue
      }
      const sound = await stretched(this.buffers.get(source.id)!, semitones, speed)
      const channels = Array.from({ length: sound.numberOfChannels }, (_, c) => sound.getChannelData(c))
      const loud = channels.some((c) => c.some((v) => Math.abs(v) > 1))
      const file = new Blob([encodeWav(channels, sound.sampleRate, loud ? 32 : 24)], { type: 'audio/wav' })
      const asset: Asset = { ...source, id: newId(), type: file.type, duration: sound.duration, shift: { from: source.id, semitones, speed } }
      await this.projects.saveAudio(this.project, asset, file)
      this.buffers.set(asset.id, sound)
      made.set(song.id, asset)
    }
    await this.inTurn(async () => this.edit((p) => edits.shiftSongs(p, new Map([...made].filter(([id]) => p.tracks.some((t) => t.clips.some((c) => c.assetId === id)))))))
    if (this.isHeavy()) this.set({ problem: HEAVY })
  }

  cancelSeparation() {
    this.separating?.abort()
    this.separating = null
    if (this.current.separation) this.set({ separation: null })
  }

  /** Resolves when nothing is being recorded: a take needs the whole computer. */
  private afterTake(signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const look = () => {
        if (!signal.aborted && this.current.recordingTrackId) return
        stop()
        signal.removeEventListener('abort', look)
        if (signal.aborted) reject(signal.reason)
        else resolve()
      }
      const stop = this.subscribe(look)
      signal.addEventListener('abort', look)
      look()
    })
  }

  // --- Mastering -------------------------------------------------------------------------------

  /**
   * Makes the song ready to publish: held together, as loud as others on music sites, without peaks
   * that would be cut off there. The whole song is measured first, which takes a few seconds.
   */
  async setMastering(on: boolean): Promise<void> {
    const { project } = this
    if (on === (project.mastering !== undefined) || this.current.mastering) return
    if (!on) return this.edit(({ mastering: _, ...p }) => p)
    this.refuseWhileRecording()
    this.set({ mastering: true })
    try {
      const mastering = this.masteringOf(project) ?? (await this.measureMastering(project, await this.mixDown(project, Infinity, true)))
      // Another song was opened meanwhile: its sounds are no longer here to be measured.
      if (this.project.id !== project.id) return
      if (!mastering) throw new Error('There is not enough sound to master yet.')
      this.edit((p) => ({ ...p, mastering }))
    } catch (e) {
      if (this.project.id === project.id) throw e
    } finally {
      this.set({ mastering: false })
    }
  }

  /**
   * Makes one change to the song and masters the result, as a single undo step. A song with too little
   * sound to master is changed all the same.
   */
  async editAndMaster(change: (p: Project) => Project): Promise<void> {
    this.refuseWhileRecording()
    const { id } = this.project
    const next = change(this.project)
    this.set({ mastering: true })
    try {
      const mastering = await this.measureMastering(next, await this.mixDown(next, Infinity, true)).catch(() => null)
      // Another song was opened meanwhile.
      if (this.project.id !== id) return
      this.edit((p) => ({ ...change(p), ...(mastering && { mastering }) }))
    } finally {
      this.set({ mastering: false })
    }
  }

  /** The last measure, as long as nothing that is heard has changed. */
  private masteringOf({ id, tracks, assets, tempo, room }: Project): Mastering | undefined {
    const m = this.measured
    return m && m.id === id && m.tracks === tracks && m.assets === assets && m.tempo === tempo && m.room === room ? m.mastering : undefined
  }

  private async measureMastering(project: Project, bare: AudioBuffer): Promise<Mastering | null> {
    const sr = bare.sampleRate
    const mastering = await findMastering(channelsOf(bare), sr, async (gain) => loudnessOf(channelsOf(await this.master(bare, gain)), sr), project.mastering?.gain)
    const { id, tracks, assets, tempo, room } = project
    if (mastering) this.measured = { id, tracks, assets, tempo, room, mastering }
    return mastering
  }

  /** Passes a bare mix through the end of the mixer. */
  private async master(bare: AudioBuffer, gain: number): Promise<AudioBuffer> {
    const offline = new OfflineAudioContext(2, bare.length + mixDelay(bare.sampleRate), bare.sampleRate)
    const mixer = await Mixer.create(offline)
    mixer.update({ ...newProject(), mastering: { gain, loudness: 0 } }, false)
    const source = new AudioBufferSourceNode(offline, { buffer: bare })
    source.connect(mixer.bus)
    source.start()
    return onTime(await offline.startRendering())
  }

  // --- Export ----------------------------------------------------------------------------------

  /**
   * Renders faster than real time through the same mixer as playback. Stops at `until`, in seconds,
   * when it is given, unless the song is mastered: it is then measured as a whole, as it is now.
   */
  async render(project = this.project, until = Infinity, voices = project): Promise<AudioBuffer> {
    if (!project.mastering) return this.mixDown(project, until, false, voices)
    const bare = await this.mixDown(project, Infinity, true)
    const { gain } = this.masteringOf(project) ?? (await this.measureMastering(project, bare)) ?? project.mastering
    const mastered = await this.master(bare, gain)
    // The limiter foresees peaks between samples, but not perfectly.
    const over = truePeak(channelsOf(mastered)) / 10 ** (PEAK_DB / 20)
    if (over > 1) for (const samples of channelsOf(mastered)) samples.forEach((v, i) => (samples[i] = v / over))
    return mastered
  }

  /** `bare` gives the mix before the master volume, the mastering and the limiter: it can go over full scale. */
  private async mixDown(project: Project, until: number, bare = false, voices = project): Promise<AudioBuffer> {
    const duration = projectDuration(project)
    if (!duration) throw new Error('There is nothing to export yet.')
    const sr = this.ctx.sampleRate
    const buffers = await this.tuner.complete(project)
    const length = Math.ceil(Math.min(until, duration + effectsTail(project)) * sr)
    const offline = new OfflineAudioContext(2, length + (bare ? 0 : mixDelay(sr)), sr)
    const mixer = await Mixer.create(offline, bare)
    mixer.update(bare ? { ...project, masterGain: 1 } : project, false)
    const segment = { at: 0, from: 0, to: duration }
    for (const track of project.tracks) {
      scheduleTrack(offline, mixer.input(track.id), track.clips, (id) => buffers(id, track), segment, (e) => {
        throw e // An export is complete, or fails.
      })
      const rides = mixer.rides(track.id)!
      for (const name of rideNames) scheduleCurve(rides[name], track.automation?.[name] ?? [], RIDES[name].rest, segment)
      scheduleCurve(mixer.ducking(track.id)!, duckCurve(voices, voices.tracks.find((t) => t.id === track.id) ?? track, (id) => buffers(id, track)), 1, segment)
    }
    const mix = await offline.startRendering()
    return bare ? mix : onTime(mix)
  }

  async exportMix(format: ExportFormat, kbps?: number): Promise<File> {
    const file = await encodeAudio(await this.render(), format, { kbps, comment: this.commentFor((t) => isAudible(this.project, t)) })
    return new File([file], `${this.fileName}.${EXPORT_FORMATS[format].extension}`, { type: file.type })
  }

  /** A section of the mix, the loop unless another is given, for a short post. It fades out, and starts without a click. */
  async exportExcerpt(format: ExportFormat, { start, end }: { start: number; end: number } = this.project.loop): Promise<File> {
    if (start >= projectDuration(this.project)) throw new Error('There is no music in this section.')
    if (end - start < MIN_LOOP) throw new Error('This excerpt is too short.')
    // Rendered from the start of the song, so that echoes and compressors sound as they do in the mix.
    const excerpt = cutExcerpt(await this.render(this.project, end), start, end)
    const file = await encodeAudio(excerpt, format, { comment: this.commentFor((t) => isAudible(this.project, t), { start, end }) })
    return new File([file], `${this.fileName} - excerpt.${EXPORT_FORMATS[format].extension}`, { type: file.type })
  }

  /** One file per track, all of the same length, in a ZIP. Muted tracks are included. */
  async exportStems(format: ExportFormat): Promise<File> {
    const duration = projectDuration(this.project)
    const files: { path: string; data: Blob }[] = []
    for (const [i, track] of this.project.tracks.entries()) {
      if (!track.clips.length) continue
      const alone: Project = {
        ...this.project,
        mastering: undefined, // Meant for the whole song.
        tracks: this.project.tracks.map((t) => (t === track ? { ...t, muted: false, solo: true } : { ...t, solo: false })),
      }
      // Alone, a track still steps back under the voices of the song: the stems add up to the mix.
      const buffer = await this.render(alone, Infinity, this.project)
      const path = `${String(i + 1).padStart(2, '0')} ${safeName(track.name)}.${EXPORT_FORMATS[format].extension}`
      files.push({ path, data: await encodeAudio(buffer, format, { comment: this.commentFor((t) => t === track) }) })
    }
    if (!duration) throw new Error('There is nothing to export yet.')
    const credits = creditsOf(this.project)
    const people = contributorsOf(this.project)
    if (credits.length || people.length) files.push({ path: 'CREDITS.txt', data: creditsFile(credits, people) })
    return new File([await zipFiles(files)], `${this.fileName} - stems.zip`, { type: 'application/zip' })
  }

  /** What an exported file says about the sound in it: the AI tools behind it, and who made it. */
  private commentFor(heard: (track: Track) => boolean, range?: { start: number; end: number }): string | undefined {
    const people = contributorsOf({ tracks: this.project.tracks.filter(heard), history: this.project.history })
    // Some tags only hold plain letters.
    // A name written in another alphabet would leave nothing: it is left out, and stays in CREDITS.txt.
    const plain = people.map((name) => name.normalize('NFD').replace(/[^\x20-\x7e]/g, '').trim()).filter((name) => /[a-z0-9]/i.test(name))
    const by = plain.length ? `By ${plain.join(', ')}.` : ''
    return [aiStatement(aiIn(this.project, heard, range)), by].filter(Boolean).join(' ') || undefined
  }

  /** The file to send to somebody who plays on the song: the whole project, with your name on your tracks. */
  invitation(name: string, voicesOnly = false): Promise<File> {
    this.refuseWhileRecording()
    this.saveSettings({ [ARTIST]: name })
    if (name) this.edit((p) => edits.signTracks(p, name))
    return this.exportProject(voicesOnly ? voiceTracks(this.project) : undefined)
  }

  /** The project in a single file, to back up or share: all of it, or only some of its tracks. */
  async exportProject(only?: Track[]): Promise<File> {
    await this.flush()
    const { project } = this
    const { file, missing } = await packProject(only ? { ...project, tracks: only } : project, (id) => this.loadAudio(project.id, id))
    if (missing.length) this.set({ problem: `This backup lacks audio that could not be read: ${missing.join(', ')}.` })
    // Not declared as a zip: Safari would add ".zip" to its name.
    return new File([file], `${this.fileName}${only ? ' (voices)' : ''}.${PROJECT_EXTENSION}`, { type: 'application/octet-stream' })
  }

  private get fileName() {
    return safeName(this.project.name)
  }

  // --- Projects --------------------------------------------------------------------------------

  listProjects(): Promise<ProjectSummary[]> {
    return this.projects.listProjects()
  }

  createProject(name?: string): Promise<void> {
    return this.change(async () => {
      await this.leave()
      await this.adopt(newProject(name))
    })
  }

  openProject(id: string): Promise<void> {
    return this.change(() => this.openNow(id))
  }

  private async openNow(id: string) {
    if (id === this.project.id) return
    const raw = await this.projects.loadProject(id)
    const project = parseProject(raw)
    await this.leave()
    await this.adopt(project, raw)
    if (this.project.id === id) this.scheduleRename()
  }

  /**
   * Opens a `.melo` file. The small one inside a project folder reopens that project; a complete
   * one, made by `exportProject`, is added as a new project.
   */
  importProject(file: Blob): Promise<'reopened' | 'added'> {
    return this.change(async () => {
      if ((await file.slice(0, 2).text()) === 'PK') {
        await this.addProject(file)
        return 'added'
      }
      const id = await projectIdOf(file)
      if (id === null) throw new Error('This is not a Melo Studios project, or it is damaged.')
      const known = id === this.project.id || (await this.projects.listProjects()).some((p) => p.id === id)
      if (!known) {
        throw new Error('The recordings of this project are in the folder next to it. Choose the folder that contains your projects, then open it from the list.')
      }
      await this.openNow(id)
      return 'reopened'
    })
  }

  private async addProject(file: Blob) {
    const { project, audio } = await unpackProject(file)
    await this.leave()
    try {
      for (const [id, data] of audio) await this.projects.saveAudio(project, project.assets[id], data)
      await this.projects.saveProject(project)
    } catch (e) {
      await this.projects.deleteProject(project.id)
      throw e
    }
    await this.adopt(project, project)
  }

  /** Reads a `.melo` file made by somebody else from this song, without changing anything yet. */
  async readOtherCopy(file: Blob): Promise<OtherCopy> {
    if ((await file.slice(0, 2).text()) !== 'PK') throw new Error('This file holds no sound. Ask for an export of the whole project, then pick that .melo file.')
    const { project, audio } = await unpackProject(file)
    return { project, audio, tracks: compareTracks(this.project, project) }
  }

  /** Adds tracks of `other` to this song, with their sounds. Nothing is replaced. One undo step. */
  async importTracks(other: OtherCopy, trackIds: string[], rename: (name: string) => string): Promise<{ added: string[]; missing: string[] }> {
    this.refuseWhileRecording()
    return this.inTurn(async () => {
      const { sounds } = addTracksFrom(this.project, other.project, trackIds, rename)
      const missing: string[] = []
      for (const { from, asset } of sounds) {
        const file = other.audio.get(from)
        const buffer = file && (await decodeAudio(this.ctx, file).catch(() => undefined))
        if (!file || !buffer) {
          missing.push(asset.name)
          continue
        }
        await this.projects.saveAudio(this.project, asset, file)
        this.buffers.set(asset.id, buffer)
      }
      // Worked out again: the song may have been changed while the sounds were stored. A recording
      // keeps its identifier, so the files are the right ones.
      let added: string[] = []
      this.edit((p) => {
        const made = addTracksFrom(p, other.project, trackIds, rename)
        const before = new Set(p.tracks.map((t) => t.id))
        added = made.project.tracks.filter((t) => !before.has(t.id)).map((t) => t.id)
        return made.project
      })
      if (this.isHeavy()) this.set({ problem: HEAVY })
      return { added, missing }
    })
  }

  /** What was brought is kept: it goes in the history of the song. */
  keepTracks(from: string, trackIds: string[]) {
    this.edit((p) => edits.addContribution(p, from, trackIds, Date.now()))
  }

  /** What was brought is not wanted after all. */
  ignoreTracks(trackIds: string[]) {
    this.refuseWhileRecording()
    this.edit((p) => trackIds.reduce(edits.removeTrack, p))
  }

  async deleteProject(id: string) {
    if (id === this.project.id) throw new Error('Open another project before deleting this one.')
    const release = await lock(id)
    if (!release) throw new Error('This project is open in another tab.')
    try {
      const left = await this.projects.deleteProject(id)
      if (left) this.set({ problem: `The project is deleted. Its folder "${left.folder}" stays, because it holds files of yours, such as "${left.file}".` })
    } finally {
      release()
    }
  }

  // --- Folder of the computer ------------------------------------------------------------------

  /** Whether projects can be kept in a folder of the computer: Chrome and Edge only. */
  readonly folderSupported = folderSupported

  /**
   * Asks for a folder and keeps every project there from now on. Projects so far kept in the
   * browser move to it. Call it from a click. Returns false if the person changes their mind.
   */
  chooseFolder(): Promise<boolean> {
    return this.change(() => this.chooseNow())
  }

  private async chooseNow(): Promise<boolean> {
    this.refuseWhileRecording()
    const handle = await pickFolder()
    if (!handle) return false
    await this.connectFolder(handle)
    await this.storage.saveSetting(FOLDER_SETTING, handle)
    return true
  }

  /** Asks again for access to the folder used last time. Call it from a click. */
  reconnectFolder(): Promise<boolean> {
    return this.change(() => this.reconnectNow())
  }

  private async reconnectNow(): Promise<boolean> {
    this.refuseWhileRecording()
    const handle = (await this.storage.loadSetting(FOLDER_SETTING)) as FolderHandle | undefined
    if (!handle || (await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') return false
    await this.connectFolder(handle)
    return true
  }

  // --- Settings --------------------------------------------------------------------------------

  /** Keeps preferences for the next visit: in the browser, and in the folder if there is one. */
  saveSettings(change: Settings) {
    const changed = Object.entries(change).filter(([name, value]) => this.current.settings[name] !== value)
    if (!changed.length) return
    this.keepSettings({ ...this.current.settings, ...Object.fromEntries(changed) })
    Object.assign(this.newSettings, Object.fromEntries(changed))
    this.keepNewSettings()
    clearTimeout(this.settingsTimer)
    this.settingsTimer = setTimeout(() => void this.writeSettings(), SAVE_DELAY_MS)
  }

  private keepSettings(settings: Settings) {
    this.set({ settings })
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
    } catch { /* Private browsing: they last until the page closes. */ }
  }

  private keepNewSettings() {
    // Without a folder there is nothing to wait for: the file of one chosen later has the last word.
    const waiting = (this.projects instanceof FolderStore || this.current.folderNeedsPermission) && Object.keys(this.newSettings).length
    try {
      if (waiting) localStorage.setItem(NEW_SETTINGS_KEY, JSON.stringify(this.newSettings))
      else localStorage.removeItem(NEW_SETTINGS_KEY)
    } catch { /* Private browsing. */ }
  }

  private async writeSettings() {
    if (!(this.projects instanceof FolderStore)) return
    const change = { ...this.newSettings }
    // Not worth a message: they are also in the browser, and tried again with the next change.
    const { settings } = this.current
    const all = this.allSettings.map((setting) => ({ ...setting, value: settings[setting.name] ?? setting.value }))
    if (!(await this.projects.saveSettings(change, all).then(() => true, () => false))) return
    this.newSettings = Object.fromEntries(Object.entries(this.newSettings).filter(([name, value]) => change[name] !== value))
    this.keepNewSettings()
  }

  /**
   * Saves an export in the folder of the project, next to its recordings, and returns its path.
   * Returns null without a folder: offer it as a download.
   */
  async saveExport(file: File): Promise<string | null> {
    return this.projects instanceof FolderStore ? this.projects.saveExport(this.project, file) : null
  }

  /** Goes back to the storage of the browser. The folder and its projects stay as they are. */
  forgetFolder(): Promise<void> {
    return this.change(() => this.forgetNow())
  }

  private async forgetNow() {
    await this.leave()
    if (this.projects !== this.storage) {
      this.projects = this.storage
      await this.adopt(newProject())
    }
    await this.storage.saveSetting(FOLDER_SETTING, undefined)
    this.set({ folder: null, folderNeedsPermission: false })
  }

  private async restoreFolder() {
    const handle = (await this.storage.loadSetting(FOLDER_SETTING)) as FolderHandle | undefined
    if (!handle) return
    if ((await handle.queryPermission({ mode: 'readwrite' })) === 'granted') {
      await this.connectFolder(handle).catch((e) => {
        this.set({ folderNeedsPermission: true })
        this.fail(e)
      })
    } else this.set({ folderNeedsPermission: true })
  }

  private async connectFolder(handle: FolderHandle) {
    await this.leave()
    const store = new FolderStore(handle)
    await store.listProjects() // Fails now, rather than at the first save, if the folder is gone.
    if (this.projects !== this.storage) await this.adopt(newProject())
    else await this.moveProjects(store)
    this.projects = store
    this.set({ folder: handle.name, folderNeedsPermission: false })
    // What was changed before the folder was available is more recent than the file.
    const fromFile = (await store.readSettings().catch(() => undefined)) ?? {}
    const defaults = Object.fromEntries(this.allSettings.map(({ name, value }) => [name, value]))
    this.keepSettings({ ...defaults, ...this.current.settings, ...fromFile, ...this.newSettings })
    await this.writeSettings()
    await this.restoreDevices()
  }

  /** Moves projects from the browser to a folder. Each is removed only once its copy is complete. */
  private async moveProjects(to: FolderStore) {
    const all = await this.storage.listProjects()
    const current = all.find((p) => p.id === this.project.id)
    if (current) {
      await this.moveProject(this.project, to)
      // Undo could bring back audio that was not in use, and so not moved.
      this.history = new History(this.project)
      this.set({ canUndo: false, canRedo: false })
    }
    for (const { id, name } of all) {
      if (id === current?.id) continue
      const release = await lock(id)
      if (!release) continue // Open in another tab: it will move next time.
      try {
        const project = parseProject(await this.storage.loadProject(id))
        // After an interrupted move, the copy may have been edited since: keep both.
        const copy = await to.loadProject(id).catch(() => null)
        const edited = copy !== null && JSON.stringify(copy) !== JSON.stringify(project)
        await this.moveProject(edited ? { ...project, id: newId() } : project, to, id)
      } catch (e) {
        this.fail(new Error(`"${name}" stays in the browser for now. ${(e as Error).message}`))
      } finally {
        release()
      }
    }
  }

  private async moveProject(project: Project, to: FolderStore, from = project.id) {
    for (const assetId of recordedAssets(project)) {
      const file = await this.storage.loadAudio(from, assetId)
      if (!file) continue // Already missing: the project says so when it opens.
      await to.saveAudio(project, project.assets[assetId], file)
      if ((await to.loadAudio(project.id, assetId))?.size !== file.size) throw new Error('Its audio could not be copied.')
    }
    await to.saveProject(project)
    await this.storage.deleteProject(from)
  }

  private async leave() {
    this.cancelSeparation()
    await this.stop()
    await this.flush()
    if (this.current.saving === 'failed') throw new Error('The current project could not be saved. Export it before opening another one.')
  }

  /** Runs after whatever import or change of project is under way. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.turn.then(work)
    this.turn = result.catch(() => {})
    return result
  }

  private change<T>(work: () => Promise<T>): Promise<T> {
    return this.inTurn(async () => {
      this.changing = true
      try {
        return await work()
      } finally {
        this.changing = false
      }
    })
  }

  /**
   * Makes a project the current one. The previous one stays in place if anything goes wrong.
   * `raw` is the project as stored, if it comes from the disk.
   */
  private async adopt(project: Project, raw?: unknown) {
    const release = await lock(project.id)
    if (!release) throw new Error('This project is already open in another tab.')
    const buffers = new Map<string, AudioBuffer>()
    let sessions: RecordingSession[] = []
    const missing: string[] = []
    const damaged: string[] = []
    try {
      if (raw !== undefined) {
        const used = usedAssets(project)
        sessions = await this.storage.listSessions(project.id)
        await this.projects.pruneAudio(project.id, new Set([...used, ...withOriginals(mentionedAudio(raw), (raw as { assets?: unknown }).assets)]))
        for (const id of recordedAssets(project)) {
          const file = await this.projects.loadAudio(project.id, id)
          const { name } = project.assets[id]
          if (!file) missing.push(name)
          else await decodeAudio(this.ctx, file).then((b) => buffers.set(id, b), () => damaged.push(name))
        }
      }
      // Edits may have been made to the previous project in the meantime.
      await this.leave()
    } catch (e) {
      release()
      throw e
    }
    clearTimeout(this.renameTimer)
    this.releaseLock()
    this.releaseLock = release
    this.buffers = buffers
    this.tuner.reset()
    this.peakCache.clear()
    this.patterns.clear()
    this.preparePatterns(project)
    this.history = new History(project)
    this.transport.seek(0)
    this.transport.update(project)
    this.mixer.update(project, false)
    this.tuner.prepare(project)
    this.set({
      project, canUndo: false, canRedo: false, saving: 'saved', recovered: 0,
      problem: [
        missing.length && `Some audio is missing on this device: ${missing.join(', ')}.`,
        damaged.length && `Some audio cannot be read by this browser: ${damaged.join(', ')}. The files are kept.`,
      ].filter(Boolean).join(' ') || null,
    })

    let recovered = 0
    for (const session of sessions) {
      const recorded = concat(await this.storage.loadChunks(session.id))
      const slips = session.slips ?? []
      const samples = cutSlips(recorded, slips.filter((s) => s.frame >= 0), 0)
      const late = slips.filter((s) => s.frame < 0).reduce((n, s) => n + s.frames, 0) / session.sampleRate
      const before = this.project
      await this.keepTake({ ...session, latency: session.latency + late }, samples)
      if (this.project !== before) recovered++
    }
    if (recovered) this.set({ recovered })
    if (this.isHeavy()) this.set({ problem: [this.current.problem, HEAVY].filter(Boolean).join(' ') })
  }

  // --- Saving ----------------------------------------------------------------------------------

  private onHide = () => {
    void this.flush() // When leaving, but also when coming back after a failure.
    if (Object.keys(this.newSettings).length) void this.writeSettings() // The file has the last word next time.
  }

  /** Lets the browser ask before losing something that is not on the disk yet. */
  private onUnload = (e: BeforeUnloadEvent) => {
    if (this.current.recordingTrackId || this.unsaved.size || this.current.saving === 'failed') e.preventDefault()
  }

  private scheduleSave() {
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => void this.flush(), SAVE_DELAY_MS)
    if (this.current.saving !== 'saving') this.set({ saving: 'saving' })
  }

  /** Writes pending changes now. */
  flush(): Promise<void> {
    clearTimeout(this.saveTimer)
    if (this.current.saving === 'saved' && !this.unsaved.size) return this.saveQueue
    const { project, projects } = this
    this.saveQueue = this.saveQueue.then(async () => {
      try {
        for (const [id, { asset, file, sessionId }] of [...this.unsaved]) {
          await projects.saveAudio(project, asset, file)
          this.unsaved.delete(id)
          this.written.add(sessionId)
        }
        await projects.saveProject(project)
        // The safety copies are only useful until here.
        for (const id of this.written) {
          await this.storage.endSession(id).then(() => this.written.delete(id), () => {})
        }
        this.failingSince = 0
        if (this.current.unsavedTakes.length) this.set({ unsavedTakes: [] })
        if (this.project === project) this.set({ saving: 'saved' })
        this.scheduleRename()
      } catch (e) {
        this.set({
          saving: 'failed',
          unsavedTakes: [...this.unsaved.values()].map(({ asset, name }) => ({ assetId: asset.id, name, duration: asset.duration })),
        })
        // Say it once: the state shows that it lasts.
        if (!this.failingSince) {
          this.failingSince = Date.now()
          this.fail(e)
        }
        // Try again by itself, less and less often: from 2 seconds to a minute.
        clearTimeout(this.saveTimer)
        this.saveTimer = setTimeout(() => void this.flush(), Math.min(60_000, Math.max(2000, (Date.now() - this.failingSince) / 2)))
      }
    })
    return this.saveQueue
  }

  /** The folder of the project takes its name, once the artist has finished typing it. */
  private scheduleRename() {
    clearTimeout(this.renameTimer)
    if (!this.projects.followName) return
    this.renameTimer = setTimeout(() => {
      if (this.current.saving !== 'saved' || this.current.recordingTrackId) return
      const { project, projects } = this
      this.saveQueue = this.saveQueue
        .then(() => projects.followName?.(project))
        .catch((e) => this.fail(new Error(`The folder keeps its previous name. ${(e as Error).message}`)))
    }, RENAME_DELAY_MS)
  }

  private fail(e: unknown) {
    this.set({ problem: e instanceof Error ? e.message : String(e) })
  }
}

/** The identifier in a project file, or null if it is something else. */
async function projectIdOf(file: Blob): Promise<string | null> {
  if (file.size > 50e6) return null
  try {
    const { id } = JSON.parse(await file.text()) as { id?: unknown }
    return isIdentifier(id) ? id : null
  } catch {
    return null
  }
}

/** Refuses an edit that would put an impossible number in the project, before it is heard or saved. */
export function checked(p: Project): Project {
  const sound = (value: unknown): boolean =>
    typeof value === 'number' ? Number.isFinite(value) : typeof value !== 'object' || value === null || Object.values(value).every(sound)
  if (!sound(p)) throw new Error('This change was ignored: it contains an invalid value.')
  return p
}

export function suggestOutput(microphone: AudioDevice | undefined, outputs: AudioDevice[], outputId: string) {
  if (!microphone) return null
  const own = (d: AudioDevice) => (d.group !== '' && d.group === microphone.group) || d.name === microphone.name
  const current = outputs.find((d) => d.id === (outputId || 'default'))
  if (current && own(current)) return null
  return outputs.find((d) => d.id !== 'default' && own(d)) ?? null
}

/** Bytes of sound beyond which the artist is warned. Browsers report 8 GB at most, and some say nothing. */
export const memoryLimit = (deviceGb = 8) => (Math.min(8, deviceGb) / 4) * 1e9

/** The channel at least 12 dB above all the others, if there is one. */
export function loudestChannel(peaks: number[]): number | null {
  const loudest = Math.max(...peaks)
  const channel = peaks.indexOf(loudest)
  return loudest > 0.01 && peaks.every((p, i) => i === channel || p < loudest / 4) ? channel : null
}

const channelsOf = (buffer: AudioBuffer) => Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c))

/** Removes the delay of the limiter. */
function onTime(late: AudioBuffer): AudioBuffer {
  const { sampleRate, numberOfChannels } = late
  const delay = mixDelay(sampleRate)
  const mix = new AudioBuffer({ length: late.length - delay, sampleRate, numberOfChannels })
  channelsOf(late).forEach((samples, c) => mix.copyToChannel(samples.subarray(delay), c))
  return mix
}

/** Copies a section of a mix, with a fade in too short to soften the first beat, and a longer fade out. */
function cutExcerpt(mix: AudioBuffer, start: number, end: number): AudioBuffer {
  const { sampleRate, numberOfChannels } = mix
  const first = Math.round(start * sampleRate)
  const length = Math.min(mix.length, Math.round(end * sampleRate)) - first
  const fadeIn = Math.round(0.01 * sampleRate)
  const fadeOut = Math.round(Math.min(0.5 * sampleRate, length / 4))
  const excerpt = new AudioBuffer({ length, sampleRate, numberOfChannels })
  for (let c = 0; c < numberOfChannels; c++) {
    const samples = mix.getChannelData(c).slice(first, first + length)
    for (let i = 0; i < fadeIn && i < length; i++) samples[i] *= i / fadeIn
    for (let i = 0; i < fadeOut; i++) samples[length - 1 - i] *= i / fadeOut
    excerpt.copyToChannel(samples, c)
  }
  return excerpt
}

/** Cuts a recording into takes: one, or one per loop. All of them share the same audio file. */
export function splitPasses({ start, latency, loop }: Pick<RecordingSession, 'start' | 'latency' | 'loop'>, recorded: number) {
  const usable = recorded - latency
  const length = loop ? loop.end - loop.start : Infinity
  const passes: { start: number; offset: number; duration: number }[] = []
  // A tap on Stop just after the loop restarts is not a take.
  const shortest = loop ? Math.min(0.25, length / 2) : MIN_CLIP
  for (let at = 0; usable - at >= (passes.length ? shortest : MIN_CLIP); at += length) {
    passes.push({ start, offset: latency + at, duration: Math.min(length, usable - at) })
    if (!loop) break
  }
  return passes
}

const safeName = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '_').trim() || 'Untitled'

/** Prevents two tabs from editing, and overwriting, the same project. */
async function lock(projectId: string): Promise<(() => void) | null> {
  if (!navigator.locks) return () => {}
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(`melo:${projectId}`, { ifAvailable: true }, (held) => {
        if (!held) return resolve(null)
        return new Promise<void>((release) => resolve(release))
      })
      .catch(reject)
  })
}

/**
 * The audio engine runs at the rate of the sound output, but no higher than 48 kHz: an output set to
 * 96 or 192 kHz would multiply the work and the size of every take for nothing anybody can hear.
 */
async function openContext(latencyHint: AudioContextLatencyCategory | number): Promise<AudioContext> {
  const ctx = new AudioContext({ latencyHint })
  if (ctx.sampleRate <= HIGHEST_RATE) return ctx
  await ctx.close()
  return new AudioContext({ latencyHint, sampleRate: HIGHEST_RATE })
}
const HIGHEST_RATE = 48_000

/** Says why the microphone could not be opened. Only here: elsewhere a refusal is about something else. */
function microphoneRefused(error: unknown): never {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError') throw new Error('Microphone access was denied. Allow it in your browser settings.')
  if (name === 'NotFoundError') throw new Error('No microphone found. Connect one, then try again.')
  if (name === 'NotReadableError') throw new Error('Another application is using this microphone. Close it, then try again.')
  throw error
}

function monoBuffer(samples: Float32Array<ArrayBuffer>, sampleRate: number): AudioBuffer {
  const buffer = new AudioBuffer({ length: Math.max(1, samples.length), sampleRate, numberOfChannels: 1 })
  buffer.copyToChannel(samples, 0)
  return buffer
}
