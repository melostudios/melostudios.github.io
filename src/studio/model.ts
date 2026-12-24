import { TARGET_LUFS, type Mastering } from './mastering'
import { parseLyrics, type Lyrics } from '../lyrics/lyrics'
import { beatSeconds, parseBeat, type Beat } from './beat'
import { parseCredit, type Credit } from './credit'
import { parsePart, partSeconds, type Part } from './notes'
import { SCALES, type Scale } from './tune'

/** The song, as plain immutable data. Times are in seconds, gains are linear. */
export const FORMAT_VERSION = 15
/** Only the versions whose whole content is read here. 4 was never used. */
const READABLE = [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, FORMAT_VERSION]
export const MIN_CLIP = 0.01
/**
 * The rooms of the shared reverb: how long the sound stays, when the first echo of the walls comes,
 * and how bright the tail is. `studio` is the one songs have always had.
 */
export const ROOMS = {
  studio: { seconds: 2.2, preDelay: 0.012, bright: 0.7 },
  room: { seconds: 0.8, preDelay: 0.005, bright: 0.65 },
  hall: { seconds: 3.8, preDelay: 0.03, bright: 0.6 },
  plate: { seconds: 1.6, preDelay: 0, bright: 0.95 },
} as const
export type Room = keyof typeof ROOMS
export const roomNames = Object.keys(ROOMS) as Room[]

/** With EQ, compressor and reverb on, 32 tracks take about half of a 4-core machine (`npm run bench`). */
export const MAX_TRACKS = 32
/** Only there to reject absurd files: a project may last a whole day. */
export const MAX_DURATION = 24 * 60 * 60
/** A pattern is played from memory: it can last as long as a song, not a whole day. */
export const MAX_PATTERN_DURATION = 15 * 60
/** All the patterns of a project together: one hour takes about 700 MB of memory. */
export const MAX_PATTERNS_DURATION = 60 * 60

export const SONG_PARTS = ['voice', 'instruments', 'drums', 'bass', 'other'] as const
/** A song is split either into voice and instruments, or into voice, drums, bass and the rest (`other`). */
export type SongPart = (typeof SONG_PARTS)[number]

export interface Shift {
  from: string
  semitones: number
  speed: number
}

export interface Asset {
  id: string
  name: string
  /** MIME type of the stored file. */
  type: string
  duration: number
  /** What was taken out of a song, if this is not a whole one. */
  stem?: SongPart
  /** Made from another sound by changing its key or speed: that sound, and the change. */
  shift?: Shift
  /** For the beat machine: the pattern to play, repeated for `duration`. Such an asset has no file. */
  beat?: Beat
  /** For instruments: the notes to play. Works like `beat`. */
  part?: Part
  /** For music by somebody else: its author and license. */
  credit?: Credit
}

export interface Clip {
  id: string
  assetId: string
  /** Position on the timeline. */
  start: number
  /** Where the clip begins inside its asset. */
  offset: number
  duration: number
  gain: number
  fadeIn: number
  fadeOut: number
}

/** Every pass recorded on a track is kept here, so that the best moments can be combined later. */
export interface Take {
  id: string
  name: string
  assetId: string
  start: number
  offset: number
  duration: number
}

export const AMP_MODELS = ['clean', 'crunch', 'lead', 'bass'] as const
export type AmpModel = (typeof AMP_MODELS)[number]
/** A guitar or bass amplifier; `drive` goes from 0 to 1. */
export interface Amp {
  model: AmpModel
  drive: number
  /** The tone knobs of the amp, 0 to 1, flat in the middle. */
  bass: number
  mid: number
  treble: number
}
export const newAmp = (model: AmpModel): Amp => ({ model, drive: model === 'lead' ? 0.6 : 0.4, bass: 0.5, mid: 0.5, treble: 0.5 })

export interface Effects {
  /** Absent while nothing is plugged into an amp. */
  amp?: Amp
  gate: { on: boolean; thresholdDb: number; releaseMs: number }
  /** Tames harsh "s" sounds; `amount` goes from 0 to 1. */
  deEsser: { on: boolean; amount: number }
  /** Warmth, then grit: `drive` goes from 0 to 1. */
  saturation: { on: boolean; drive: number }
  /** Two slightly late, slightly detuned copies, left and right. */
  double: { on: boolean; amount: number }
  chorus: { on: boolean; amount: number }
  delay: { on: boolean; seconds: number; feedback: number; mix: number }
  eq: { on: boolean; lowCutHz: number; lowDb: number; midDb: number; midHz: number; highDb: number }
  compressor: { on: boolean; thresholdDb: number; ratio: number; attackMs: number; releaseMs: number; makeupDb: number }
  /** Amount sent to the shared reverb, 0 to 1. */
  reverb: number
}

/** Pitch correction. Apart from the effects, so that a voice preset never changes the key. */
export interface Tune {
  on: boolean
  /** 0 is C, 1 is C sharp, up to 11 for B. */
  key: number
  scale: Scale
  /** 0 leaves the voice as it is, 1 goes all the way to the note. */
  amount: number
  /** Time to reach the note: 0 sounds robotic, 100 keeps a natural vibrato. */
  speedMs: number
  /** Sings another note of the scale: 2 is a third above, -3 a fourth below, 7 an octave up in a scale of 7 notes. */
  harmony: number
  /** Tuning of the song compared with A at 440 Hz, in hundredths of a semitone. */
  cents: number
}

/** What can change while the song plays. The volume multiplies the fader, the reverb adds to the one of the track. */
export const RIDES = { volume: { rest: 1, max: 2 }, reverb: { rest: 0, max: 1 } } as const
export type Ride = keyof typeof RIDES
export const rideNames = Object.keys(RIDES) as Ride[]
/** A moment of an automation curve: between two of them the value moves in a straight line. */
export interface Point {
  time: number
  value: number
}
export const MAX_POINTS = 500

export interface Track {
  id: string
  name: string
  color: number
  /** Name of the icon picked for the track, or undefined to let the interface choose. */
  icon?: string
  gain: number
  /** -1 (left) to 1 (right). */
  pan: number
  muted: boolean
  solo: boolean
  effects: Effects
  tune: Tune
  /** Sorted by start, never overlapping. */
  clips: Clip[]
  takes: Take[]
  /** Curves drawn over the song. Undefined when there are none. */
  automation?: Partial<Record<Ride, Point[]>>
  /** Who made it, when several people work on the song. Declared by them, so it proves nothing. */
  author?: string
  /** Lowered while somebody sings. */
  duck?: boolean
}

/** Something somebody else brought to the song. */
export interface Contribution {
  name: string
  /** When it was kept, in milliseconds since 1970. */
  at: number
  /** The names of the tracks it brought. */
  tracks: string[]
}
export const MAX_NAME = 60
const MAX_HISTORY = 100

/** Everybody named by a project or a file, without reading it fully: for the list of projects. */
export function contributorsOf(raw: unknown): string[] {
  const p = (raw ?? {}) as { tracks?: unknown; history?: unknown }
  const named = (list: unknown, key: 'author' | 'name') =>
    (Array.isArray(list) ? list : []).map((item) => (item as Record<string, unknown> | null)?.[key]).filter((n): n is string => typeof n === 'string' && n.length > 0)
  return [...new Set([...named(p.tracks, 'author'), ...named(p.history, 'name')].map((n) => n.slice(0, MAX_NAME)))]
}

export interface Project {
  /** The room every reverb sends to. None is the studio. */
  room?: Room
  /** What others brought, the latest last. */
  history?: Contribution[]
  version: number
  id: string
  name: string
  tempo: number
  beatsPerBar: number
  masterGain: number
  /** Undefined when the song is not mastered. */
  mastering?: Mastering
  loop: { on: boolean; start: number; end: number }
  tracks: Track[]
  assets: Record<string, Asset>
  /** The words of the song. Undefined when there are none. */
  lyrics?: Lyrics
}

export const defaultTune = (): Tune => ({ on: false, key: 0, scale: 'major', amount: 1, speedMs: 40, harmony: 0, cents: 0 })

/** Every recording a stored project mentions, even in a part that `parseProject` would drop. */
export function mentionedAudio(raw: unknown): Set<string> {
  const found = new Set<string>()
  const look = (value: unknown) => {
    if (typeof value !== 'object' || value === null) return
    for (const [key, inner] of Object.entries(value)) {
      if (key === 'assetId' && typeof inner === 'string') found.add(inner)
      else look(inner)
    }
  }
  look(raw)
  return found
}

/** The recordings and patterns that clips and takes play. */
export const playedAssets = (p: Pick<Project, 'tracks'>) => new Set(p.tracks.flatMap((t) => [...t.clips, ...t.takes].map((c) => c.assetId)))

/** Adds the sounds that samplers play: no clip names them, and they are needed all the same. */
function withSamples(ids: Set<string>, assets: Record<string, Asset>): Set<string> {
  for (const id of [...ids]) {
    const sample = assets[id]?.part?.sample?.assetId
    if (sample && Object.hasOwn(assets, sample)) ids.add(sample)
  }
  return ids
}

/**
 * Adds, to sounds that are used, the ones they were made from by changing the key or the speed:
 * those are not played, but going back to them must stay possible, so they are kept everywhere.
 */
export function withOriginals(ids: Set<string>, assets: unknown): Set<string> {
  const all = (typeof assets === 'object' && assets !== null ? assets : {}) as Record<string, { shift?: { from?: unknown } } | undefined>
  // A file that was written by hand, or damaged, may name an original that is not there.
  for (const id of [...ids]) {
    const from = all[id]?.shift?.from
    if (typeof from === 'string' && Object.hasOwn(all, from)) ids.add(from)
  }
  return ids
}

/** What the project needs: what is played, and the originals of changed songs. */
export const usedAssets = (p: Pick<Project, 'tracks' | 'assets'>) => withOriginals(withSamples(playedAssets(p), p.assets), p.assets)

/**
 * What to write when saving. The version is the oldest one able to read the project: a page that was
 * opened before beats (2), notes (3), lyrics (5), licenses (6), mastering (7), automation (8), drums and bass (9), a change of key (10), names of authors (11), lowering under the voice (12), a choice of room (13), an amp (14) or a sampler (15) existed then refuses a song that has some, instead of losing them.
 */
export function toStored(p: Project): Project {
  const used = [...usedAssets(p)].map((id) => p.assets[id])
  return { ...p, version: used.some((a) => a?.part?.instrument === 'sample') ? 15 : p.tracks.some((t) => t.effects.amp) ? 14 : p.room ? 13 : p.tracks.some((t) => t.duck) ? 12 : contributorsOf(p).length ? 11 : used.some((a) => a?.shift) ? 10 : used.some((a) => a?.stem && a.stem !== 'voice' && a.stem !== 'instruments') ? 9 : p.tracks.some((t) => t.automation) ? 8 : p.mastering ? 7 : used.some((a) => a?.credit) ? 6 : p.lyrics ? 5 : used.some((a) => a?.part) ? 3 : used.some((a) => a?.beat) ? 2 : 1 }
}

/** Shortens the patterns that are too long, so that together they fit in memory. */
export function limitPatterns(assets: Record<string, Asset>, used: Set<string>): Record<string, Asset> {
  let left = MAX_PATTERNS_DURATION
  return Object.fromEntries(Object.entries(assets).map(([id, a]) => {
    if (!isPattern(a)) return [id, a]
    const duration = Math.min(a.duration, MAX_PATTERN_DURATION, used.has(id) ? left : Infinity)
    if (used.has(id)) left -= duration
    return [id, duration === a.duration ? a : { ...a, duration }]
  }))
}

export const newId = () => crypto.randomUUID()

export function defaultEffects(): Effects {
  return {
    gate: { on: false, thresholdDb: -50, releaseMs: 150 },
    deEsser: { on: false, amount: 0.5 },
    saturation: { on: false, drive: 0.3 },
    double: { on: false, amount: 0.5 },
    chorus: { on: false, amount: 0.4 },
    delay: { on: false, seconds: 0.25, feedback: 0.3, mix: 0.2 },
    eq: { on: false, lowCutHz: 0, lowDb: 0, midDb: 0, midHz: 1000, highDb: 0 },
    compressor: { on: false, thresholdDb: -18, ratio: 3, attackMs: 10, releaseMs: 150, makeupDb: 0 },
    reverb: 0,
  }
}

export function newTrack(name: string, color = 0): Track {
  return { id: newId(), name, color, gain: 1, pan: 0, muted: false, solo: false, effects: defaultEffects(), tune: defaultTune(), clips: [], takes: [] }
}

export function newProject(name = 'Untitled'): Project {
  return {
    version: FORMAT_VERSION,
    id: newId(),
    name,
    tempo: 120,
    beatsPerBar: 4,
    masterGain: 1,
    loop: { on: false, start: 0, end: 8 },
    tracks: [],
    assets: {},
  }
}

/** Beats and notes: computed when the project opens, without a file. */
export const isPattern = (a: Asset) => a.beat !== undefined || a.part !== undefined

/** The first pattern of a track, if it plays any. */
export const patternOf = (p: Project, track: Track) => track.clips.map((c) => p.assets[c.assetId]).find(isPattern)

/** Whether a track holds real sound: a recording or an imported file. */
export const hasRecording = (p: Project, track: Track) => track.clips.some((c) => !isPattern(p.assets[c.assetId]))

/** The tracks that hold voices: what was recorded here, their copies, and the voice taken out of a song. */
export function voiceTracks(p: Project): Track[] {
  const recorded = new Set(p.tracks.flatMap((t) => t.takes.map((take) => take.assetId)))
  return p.tracks.filter((t) => t.clips.some((c) => recorded.has(c.assetId) || p.assets[c.assetId]?.stem === 'voice'))
}

/** How long a pattern lasts before it starts again, in seconds. */
export const patternSeconds = ({ beat, part }: Pick<Asset, 'beat' | 'part'>, tempo: number) =>
  beat ? beatSeconds(beat, tempo) : partSeconds(part!, tempo)

export const clipEnd = (c: Clip) => c.start + c.duration

export function projectDuration(p: Project): number {
  return Math.max(0, ...p.tracks.flatMap((t) => t.clips.map(clipEnd)))
}

export function isAudible(p: Project, track: Track): boolean {
  return !track.muted && (track.solo || !p.tracks.some((t) => t.solo))
}

/** Rounds a time to the nearest grid line; `division` is a number of steps per beat. */
export function snapTime(p: Project, time: number, division = 1): number {
  const step = 60 / p.tempo / division
  return Math.max(0, Math.round(time / step) * step)
}

/**
 * Rebuilds a project from untrusted JSON (a shared file, or older saved data). Unknown fields are
 * dropped, numbers are clamped, and clips that make no sense are refused.
 */
function parseShift(raw: unknown): Shift {
  const s = object(raw, 'shift')
  return { from: identifier(s.from), semitones: number(s.semitones, -12, 12, 0), speed: number(s.speed, 0.5, 1.5, 1) }
}

function parseHistory(raw: unknown): Contribution[] {
  return list(raw).slice(-MAX_HISTORY).map((item) => {
    const c = object(item, 'history')
    return { name: text(c.name, '?').slice(0, MAX_NAME), at: number(c.at, 0, 1e14, 0), tracks: list(c.tracks).slice(0, MAX_TRACKS).map((n) => text(n, 'Track').slice(0, 200)) }
  })
}

export function parseProject(data: unknown): Project {
  const p = object(data, 'project')
  if (!READABLE.includes(p.version as number)) {
    throw new Error(
      Number.isInteger(p.version) && (p.version as number) > 1
        ? 'This project was made with a newer version of Melo Studios.'
        : 'This is not a Melo Studios project.',
    )
  }
  const all: Record<string, Asset> = {}
  for (const raw of Object.values(object(p.assets, 'assets'))) {
    const a = object(raw, 'asset')
    const id = identifier(a.id)
    const beat = a.beat === undefined ? undefined : parseBeat(a.beat)
    const part = beat || a.part === undefined ? undefined : parsePart(a.part)
    const credit = parseCredit(a.credit)
    all[id] = {
      id,
      name: text(a.name, 'Audio'),
      type: typeof a.type === 'string' && /^audio\/[\w.+-]{1,60}$/.test(a.type) ? a.type : 'audio/wav',
      duration: number(a.duration, 0, MAX_DURATION, 0),
      ...(SONG_PARTS.includes(a.stem as SongPart) && { stem: a.stem as SongPart }),
      ...(a.shift !== undefined && { shift: parseShift(a.shift) }),
      ...(beat && { beat }),
      ...(part && { part }),
      ...(credit && { credit }),
    }
  }
  if (list(p.tracks).length > MAX_TRACKS) throw new Error(`A project can hold ${MAX_TRACKS} tracks at most.`)
  const assets = Object.assign(Object.create(null) as Record<string, Asset>, limitPatterns(all, mentionedAudio(p.tracks)))

  const seen = new Set<string>()
  const unique = (value: unknown) => {
    const id = identifier(value)
    if (seen.has(id)) throw new Error('The project file is damaged: duplicate identifier.')
    seen.add(id)
    return id
  }
  const loop = object(p.loop ?? {}, 'loop')
  const loopStart = number(loop.start, 0, MAX_DURATION, 0)
  const lyrics = parseLyrics(p.lyrics)
  const mastering = p.mastering === undefined ? undefined : object(p.mastering, 'mastering')

  return {
    version: FORMAT_VERSION,
    id: identifier(p.id),
    name: text(p.name, 'Untitled'),
    tempo: number(p.tempo, 20, 300, 120),
    beatsPerBar: Math.round(number(p.beatsPerBar, 1, 16, 4)),
    masterGain: number(p.masterGain, 0, 4, 1),
    ...(p.history !== undefined && { history: parseHistory(p.history) }),
    ...(roomNames.includes(p.room as Room) && p.room !== 'studio' && { room: p.room as Room }),
    ...(mastering && { mastering: { gain: number(mastering.gain, 0, 1000, 1), loudness: number(mastering.loudness, -70, 0, TARGET_LUFS) } }),
    loop: { on: loop.on === true, start: loopStart, end: number(loop.end, loopStart, MAX_DURATION, loopStart + 8) },
    assets: { ...assets },
    ...(lyrics && { lyrics }),
    tracks: list(p.tracks).map((raw) => {
      const t = object(raw, 'track')
      const clips = list(t.clips).map((rawClip): Clip => {
        const c = object(rawClip, 'clip')
        const where = placement(c, assets)
        const { duration } = where
        const fadeIn = number(c.fadeIn, 0, duration, 0)
        return {
          id: unique(c.id),
          ...where,
          gain: number(c.gain, 0, 4, 1),
          fadeIn,
          fadeOut: number(c.fadeOut, 0, duration - fadeIn, 0),
        }
      })
      const sorted = clips.filter((c) => c.duration > 0).sort((a, b) => a.start - b.start)
      return {
        id: unique(t.id),
        name: text(t.name, 'Track'),
        color: Math.round(number(t.color, 0, 1000, 0)),
        ...(typeof t.icon === 'string' && /^[a-z-]{1,30}$/.test(t.icon) ? { icon: t.icon } : {}),
        gain: number(t.gain, 0, 4, 1),
        pan: number(t.pan, -1, 1, 0),
        muted: t.muted === true,
        solo: t.solo === true,
        effects: parseEffects(t.effects),
        tune: parseTune(t.tune),
        ...parseAutomation(t.automation),
        ...(t.duck === true && { duck: true }),
        ...(typeof t.author === 'string' && t.author.trim() && { author: t.author.trim().slice(0, MAX_NAME) }),
        takes: list(t.takes).map((rawTake): Take => {
          const k = object(rawTake, 'take')
          return { id: unique(k.id), name: text(k.name, 'Take'), ...placement(k, assets) }
        }),
        // Guarantee the no-overlap rule even if the file breaks it.
        clips: sorted.flatMap((c, i) => {
          const next = sorted[i + 1]
          // Rounding can make two clips that touch overlap by next to nothing.
          if (!next || clipEnd(c) <= next.start + 1e-6) return [c]
          const duration = next.start - c.start
          return duration >= MIN_CLIP ? [fitFades({ ...c, duration })] : []
        }),
      }
    }),
  }
}

/** Sorted, within bounds, and no more than `MAX_POINTS` per curve. */
export function cleanPoints(points: Point[], ride: Ride): Point[] {
  const { max } = RIDES[ride]
  return points
    .map(({ time, value }) => ({ time: Math.min(MAX_DURATION, Math.max(0, time)), value: Math.min(max, Math.max(0, value)) }))
    .sort((a, b) => a.time - b.time)
    .slice(0, MAX_POINTS)
}

function parseAutomation(raw: unknown): Pick<Track, 'automation'> {
  if (raw === undefined) return {}
  const source = object(raw, 'automation')
  const found = rideNames.flatMap((ride) => {
    if (source[ride] === undefined) return []
    const points = list(source[ride]).map((point) => {
      const q = object(point, 'point')
      return { time: number(q.time, 0, MAX_DURATION, 0), value: number(q.value, 0, RIDES[ride].max, RIDES[ride].rest) }
    })
    return points.length ? [[ride, cleanPoints(points, ride)]] : []
  })
  return found.length ? { automation: Object.fromEntries(found) } : {}
}

/** Shortens fades that no longer fit in the clip. */
export function fitFades(c: Clip): Clip {
  const total = c.fadeIn + c.fadeOut
  if (total <= c.duration) return c
  const k = c.duration / total
  return { ...c, fadeIn: c.fadeIn * k, fadeOut: c.fadeOut * k }
}

function placement(raw: Record<string, unknown>, assets: Record<string, Asset>) {
  const assetId = identifier(raw.assetId)
  const asset = assets[assetId]
  if (!asset) throw new Error('The project file is damaged: a clip refers to missing audio.')
  const offset = number(raw.offset, 0, asset.duration, 0)
  return {
    assetId,
    start: number(raw.start, 0, MAX_DURATION, 0),
    offset,
    duration: number(raw.duration, 0, asset.duration - offset, 0),
  }
}

function parseTune(raw: unknown): Tune {
  const t = object(raw ?? {}, 'pitch correction')
  const d = defaultTune()
  return {
    on: t.on === true,
    key: Math.round(number(t.key, 0, 11, d.key)),
    scale: typeof t.scale === 'string' && Object.hasOwn(SCALES, t.scale) ? (t.scale as Scale) : d.scale,
    amount: number(t.amount, 0, 1, d.amount),
    speedMs: number(t.speedMs, 0, 500, d.speedMs),
    harmony: Math.round(number(t.harmony, -7, 7, d.harmony)),
    cents: number(t.cents, -50, 50, d.cents),
  }
}

function parseEffects(raw: unknown): Effects {
  const d = defaultEffects()
  const e = object(raw ?? {}, 'effects')
  const eq = object(e.eq ?? {}, 'eq')
  const c = object(e.compressor ?? {}, 'compressor')
  const gate = object(e.gate ?? {}, 'gate')
  const deEsser = object(e.deEsser ?? {}, 'de-esser')
  const saturation = object(e.saturation ?? {}, 'saturation')
  const double = object(e.double ?? {}, 'double')
  const chorus = object(e.chorus ?? {}, 'chorus')
  const amp = object(e.amp ?? {}, 'amp')
  const delay = object(e.delay ?? {}, 'delay')
  return {
    ...(AMP_MODELS.includes(amp.model as AmpModel) && { amp: { model: amp.model as AmpModel, drive: number(amp.drive, 0, 1, 0.4), bass: number(amp.bass, 0, 1, 0.5), mid: number(amp.mid, 0, 1, 0.5), treble: number(amp.treble, 0, 1, 0.5) } }),
    gate: {
      on: gate.on === true,
      thresholdDb: number(gate.thresholdDb, -90, 0, d.gate.thresholdDb),
      releaseMs: number(gate.releaseMs, 5, 2000, d.gate.releaseMs),
    },
    deEsser: { on: deEsser.on === true, amount: number(deEsser.amount, 0, 1, d.deEsser.amount) },
    saturation: { on: saturation.on === true, drive: number(saturation.drive, 0, 1, d.saturation.drive) },
    double: { on: double.on === true, amount: number(double.amount, 0, 1, d.double.amount) },
    chorus: { on: chorus.on === true, amount: number(chorus.amount, 0, 1, d.chorus.amount) },
    delay: {
      on: delay.on === true,
      seconds: number(delay.seconds, 0.02, 2, d.delay.seconds),
      feedback: number(delay.feedback, 0, 0.9, d.delay.feedback),
      mix: number(delay.mix, 0, 1, d.delay.mix),
    },
    eq: {
      on: eq.on === true,
      lowCutHz: number(eq.lowCutHz, 0, 1000, d.eq.lowCutHz),
      lowDb: number(eq.lowDb, -24, 24, 0),
      midDb: number(eq.midDb, -24, 24, 0),
      midHz: number(eq.midHz, 100, 10000, d.eq.midHz),
      highDb: number(eq.highDb, -24, 24, 0),
    },
    compressor: {
      on: c.on === true,
      thresholdDb: number(c.thresholdDb, -60, 0, d.compressor.thresholdDb),
      ratio: number(c.ratio, 1, 20, d.compressor.ratio),
      attackMs: number(c.attackMs, 0, 200, d.compressor.attackMs),
      releaseMs: number(c.releaseMs, 5, 2000, d.compressor.releaseMs),
      makeupDb: number(c.makeupDb, 0, 24, 0),
    },
    reverb: number(e.reverb, 0, 1, 0),
  }
}

function object(v: unknown, what: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`The project file is damaged: ${what}.`)
  return v as Record<string, unknown>
}
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const text = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v.slice(0, 200) : fallback)
const number = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback
export const isIdentifier = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,64}$/.test(v) && v !== '__proto__'

function identifier(v: unknown): string {
  if (!isIdentifier(v)) {
    throw new Error('The project file is damaged: bad identifier.')
  }
  return v
}
