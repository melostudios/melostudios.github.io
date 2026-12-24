import { LONGEST_VALUE, type Setting, type Settings } from '../studio/markdown'
import { newProject, newTrack, parseProject, type Effects, type Project, type Track } from '../studio/model'

/**
 * The sounds an artist saves: the effects of a voice, and how much it is tuned. They live with the
 * other settings, so that they come back with the folder. The amp stays with its track, and the key
 * with the song.
 */
export const MY_STYLES = 'My styles'
const MOST = 8

export interface MyStyle {
  name: string
  effects: Effects
  /** Echo time, in beats of the song. */
  beats: number
  tune?: { amount: number; speedMs: number }
}

const round = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v))

/** The line can be written by hand: what makes no sense is left out. */
export function readMyStyles(settings: Settings): MyStyle[] {
  let list: unknown
  try {
    list = JSON.parse(settings[MY_STYLES] || '[]')
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  return list.slice(0, MOST).flatMap((entry: Partial<MyStyle> | null) => {
    const name = String(entry?.name ?? '').trim().slice(0, 40)
    if (!name) return []
    try {
      // The reader of projects checks every value and keeps it within bounds.
      const track = { ...newTrack(name), effects: entry!.effects, tune: { ...newTrack(name).tune, ...entry!.tune, on: !!entry!.tune } }
      const [parsed] = parseProject(JSON.parse(JSON.stringify({ ...newProject(), tracks: [track] }))).tracks
      const { amp: _, ...effects } = parsed.effects
      const beats = Number(entry!.beats)
      return [{
        name, effects, beats: beats > 0 && beats <= 8 ? beats : 0.75,
        ...(entry!.tune && { tune: { amount: parsed.tune.amount, speedMs: parsed.tune.speedMs } }),
      }]
    } catch {
      return []
    }
  })
}

/** The line for the settings file, or null when one more sound would not fit. */
export function writeMyStyles(list: MyStyle[]): string | null {
  if (list.length > MOST) return null
  const line = list.length ? round(list) : ''
  return line.length <= LONGEST_VALUE ? line : null
}

/** What a track sounds like now, to be found again later. */
export function myStyleOf(track: Track, name: string, tempo: number): MyStyle {
  const { amp: _, ...effects } = track.effects
  const { on, amount, speedMs, harmony } = track.tune
  return { name, effects, beats: (effects.delay.seconds * tempo) / 60, ...(on && !harmony && { tune: { amount, speedMs } }) }
}

const applied = (track: Track, mine: MyStyle, tempo: number): Track => ({
  ...track,
  effects: {
    ...mine.effects,
    delay: { ...mine.effects.delay, seconds: Math.min(2, (mine.beats * 60) / tempo) },
    ...(track.effects.amp && { amp: track.effects.amp }),
  },
  // A backing voice keeps the tuning that makes it one.
  tune: track.tune.harmony ? track.tune : { ...track.tune, ...mine.tune, on: !!mine.tune },
})

export const withMyStyle = (p: Project, trackId: string, mine: MyStyle): Project =>
  ({ ...p, tracks: p.tracks.map((t) => (t.id === trackId ? applied(t, mine, p.tempo) : t)) })

export const isMyStyle = (track: Track, mine: MyStyle, tempo: number) => {
  const next = applied(track, mine, tempo)
  return round([sorted(next.effects), next.tune.on && [next.tune.amount, next.tune.speedMs]])
    === round([sorted(track.effects), track.tune.on && [track.tune.amount, track.tune.speedMs]])
}

const sorted = (value: object): unknown =>
  Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, typeof v === 'object' && v !== null ? sorted(v) : v])

export const myStylesSetting = (): Setting => ({ name: MY_STYLES, value: '', choices: 'The sounds you saved, written by the studio' })
