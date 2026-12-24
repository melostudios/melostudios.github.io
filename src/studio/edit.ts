import type { Beat } from './beat'
import type { Credit } from './credit'
import type { Scale } from './tune'
import {
  clipEnd, fitFades, isPattern, limitPatterns, MAX_PATTERN_DURATION, MAX_PATTERNS_DURATION, MAX_TRACKS, MIN_CLIP, newId, newTrack, SONG_PARTS, MAX_NAME, cleanPoints, rideNames, type Point, type Ride,
  patternSeconds, projectDuration, usedAssets,
  type Asset, type Clip, type Room, type Project, type SongPart, type Take, type Track,
} from './model'
import { toBeats, type SungNote } from './melody'
import { addNotes, MAX_PART, newPart, type Part } from './notes'

/** Every function returns a new project and leaves its input untouched, which makes undo trivial. */

const byStart = (a: Clip, b: Clip) => a.start - b.start

function mapTrack(p: Project, trackId: string, change: (t: Track) => Track): Project {
  if (!p.tracks.some((t) => t.id === trackId)) throw new Error('Unknown track.')
  return { ...p, tracks: p.tracks.map((t) => (t.id === trackId ? change(t) : t)) }
}

export function findClip(p: Project, clipId: string): { track: Track; clip: Clip } {
  for (const track of p.tracks) {
    const clip = track.clips.find((c) => c.id === clipId)
    if (clip) return { track, clip }
  }
  throw new Error('Unknown clip.')
}

/** Frees a stretch of a track, shortening or splitting the clips that cross it. */
export function carve(clips: Clip[], from: number, to: number): Clip[] {
  return clips.flatMap((c) => {
    // Rounding can make two clips that touch overlap by next to nothing.
    if (clipEnd(c) <= from + 1e-6 || c.start >= to - 1e-6) return [c]
    const parts: Clip[] = []
    if (from - c.start >= MIN_CLIP) parts.push(fitFades({ ...c, duration: from - c.start, fadeOut: 0 }))
    if (clipEnd(c) - to >= MIN_CLIP) {
      const cut = to - c.start
      parts.push(
        fitFades({
          ...c,
          id: parts.length ? newId() : c.id,
          start: to,
          offset: c.offset + cut,
          duration: c.duration - cut,
          fadeIn: 0,
        }),
      )
    }
    return parts
  })
}

const place = (clips: Clip[], clip: Clip) => [...carve(clips, clip.start, clipEnd(clip)), clip].sort(byStart)

export function addTrack(p: Project, track: Track = newTrack(`Track ${p.tracks.length + 1}`, p.tracks.length)): Project {
  if (p.tracks.length >= MAX_TRACKS) throw new Error(`A project can hold ${MAX_TRACKS} tracks at most.`)
  return { ...p, tracks: [...p.tracks, track] }
}

export function removeTrack(p: Project, trackId: string): Project {
  return { ...p, tracks: p.tracks.filter((t) => t.id !== trackId) }
}

export function reorderTrack(p: Project, trackId: string, index: number): Project {
  const track = p.tracks.find((t) => t.id === trackId)
  if (!track) throw new Error('Unknown track.')
  const tracks = p.tracks.filter((t) => t !== track)
  tracks.splice(Math.max(0, Math.min(tracks.length, index)), 0, track)
  return { ...p, tracks }
}

export function updateTrack(
  p: Project,
  trackId: string,
  change: Partial<Pick<Track, 'name' | 'color' | 'icon' | 'gain' | 'pan' | 'muted' | 'solo' | 'effects' | 'tune'>>,
): Project {
  return mapTrack(p, trackId, (t) => ({ ...t, ...change }))
}

/** Says who made an imported piece of music, or that it is the artist's own (`undefined`). */
export function setCredit(p: Project, assetId: string, credit: Credit | undefined): Project {
  const { credit: _, ...asset } = p.assets[assetId]
  return addAsset(p, credit ? { ...asset, credit } : asset)
}

export function addAsset(p: Project, asset: Asset): Project {
  return { ...p, assets: { ...p.assets, [asset.id]: asset } }
}

/** Puts a clip on a track. Whatever was underneath is replaced. */
export function addClip(
  p: Project,
  trackId: string,
  clip: Pick<Clip, 'assetId' | 'start'> & Partial<Clip>,
): Project {
  const asset = p.assets[clip.assetId]
  if (!asset) throw new Error('Unknown audio.')
  const offset = clip.offset ?? 0
  const duration = Math.min(clip.duration ?? Infinity, asset.duration - offset)
  if (duration < MIN_CLIP) throw new Error('This clip is too short.')
  const full = fitFades({
    id: newId(), gain: 1, fadeIn: 0, fadeOut: 0, ...clip, start: Math.max(0, clip.start), offset, duration,
  })
  return mapTrack(p, trackId, (t) => ({ ...t, clips: place(t.clips, full) }))
}

export function removeClips(p: Project, clipIds: string[]): Project {
  const ids = new Set(clipIds)
  return {
    ...p,
    tracks: p.tracks.map((t) => (t.clips.some((c) => ids.has(c.id)) ? { ...t, clips: t.clips.filter((c) => !ids.has(c.id)) } : t)),
  }
}

/** Moves clips together by `delta` seconds, and optionally down or up by whole tracks. */
export function moveClips(p: Project, clipIds: string[], delta: number, trackDelta = 0): Project {
  const moving = p.tracks.flatMap((t, index) =>
    t.clips.filter((c) => clipIds.includes(c.id)).map((clip) => ({ clip, index })),
  )
  if (!moving.length) return p
  const time = Math.max(delta, -Math.min(...moving.map((m) => m.clip.start)))
  const lanes = Math.max(
    -Math.min(...moving.map((m) => m.index)),
    Math.min(trackDelta, p.tracks.length - 1 - Math.max(...moving.map((m) => m.index))),
  )
  if (time === 0 && lanes === 0) return p
  const tracks = removeClips(p, clipIds).tracks.slice()
  for (const { clip, index } of moving) {
    const t = tracks[index + lanes]
    tracks[index + lanes] = { ...t, clips: place(t.clips, { ...clip, start: clip.start + time }) }
  }
  return { ...p, tracks }
}

/** Replaces one curve of a track. Without points, the curve goes away. */
export function setPoints(p: Project, trackId: string, ride: Ride, points: Point[]): Project {
  const track = p.tracks.find((t) => t.id === trackId)
  if (!track) throw new Error('Unknown track.')
  const curves = { ...track.automation, [ride]: cleanPoints(points, ride) }
  if (!curves[ride]!.length) delete curves[ride]
  const { automation: _, ...bare } = track
  return { ...p, tracks: p.tracks.map((t) => (t === track ? { ...bare, ...(Object.keys(curves).length && { automation: curves }) } : t)) }
}

/** The curves of a track, with their times changed. */
function retimed({ automation }: Track, time: (t: number) => number): Pick<Track, 'automation'> {
  if (!automation) return {}
  const entries = rideNames.flatMap((ride) => (automation[ride] ? [[ride, cleanPoints(automation[ride].map((p) => ({ ...p, time: time(p.time) })), ride)]] : []))
  return { automation: Object.fromEntries(entries) }
}

/**
 * Moves the recordings and the words of the song together, by less than a bar, so that the moment
 * `after` seconds into a clip falls on a bar line. Beats and notes already follow the grid.
 */
export function lineUp(p: Project, clipId: string, after: number): Project {
  const clip = p.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId)
  if (!clip) return p
  const bar = (60 / p.tempo) * p.beatsPerBar
  const recorded = (c: Clip) => !isPattern(p.assets[c.assetId])
  const earliest = Math.min(...p.tracks.flatMap((t) => t.clips.filter(recorded).map((c) => c.start)))
  let delta = -(((clip.start + after) % bar) + bar) % bar
  if (delta < -bar / 2) delta += bar
  if (earliest + delta < 0) delta += bar
  if (Math.abs(delta) < 0.005) return p
  return {
    ...p,
    tracks: p.tracks.map((t) => {
      if (!t.clips.some(recorded)) return t
      const moved = t.clips.filter(recorded).map((c) => ({ ...c, start: c.start + delta }))
      const still = t.clips.filter((c) => !recorded(c))
      return { ...t, ...retimed(t, (at) => at + delta), clips: [...moved.reduce((clips, c) => carve(clips, c.start, clipEnd(c)), still), ...moved].sort(byStart) }
    }),
    loop: { ...p.loop, start: Math.max(0, p.loop.start + delta), end: Math.max(0, p.loop.end + delta) },
    ...(p.lyrics && { lyrics: { ...p.lyrics, lines: p.lyrics.lines.map((l) => (l.at === undefined ? l : { ...l, at: Math.max(0, l.at + delta) })) } }),
  }
}

/** Drags one edge of a clip to `time`, revealing or hiding audio. */
export function trimClip(p: Project, clipId: string, edge: 'start' | 'end', time: number): Project {
  const { track, clip } = findClip(p, clipId)
  if (edge === 'end') p = lengthenPattern(p, clip.assetId, clip.offset + time - clip.start)
  let next: Clip
  if (edge === 'start') {
    const start = Math.min(Math.max(time, clip.start - clip.offset, 0), clipEnd(clip) - MIN_CLIP)
    const cut = start - clip.start
    next = { ...clip, start, offset: Math.max(0, clip.offset + cut), duration: clip.duration - cut }
  } else {
    const longest = p.assets[clip.assetId].duration - clip.offset
    next = { ...clip, duration: Math.min(Math.max(time - clip.start, MIN_CLIP), longest) }
  }
  const others = track.clips.filter((c) => c !== clip)
  return mapTrack(p, track.id, (t) => ({ ...t, clips: place(others, fitFades(next)) }))
}

/** Cuts every given clip that crosses `time` in two. */
export function splitClips(p: Project, clipIds: string[], time: number): Project {
  const ids = new Set(clipIds)
  const split = (c: Clip): Clip[] => {
    const cut = time - c.start
    if (!ids.has(c.id) || cut < MIN_CLIP || c.duration - cut < MIN_CLIP) return [c]
    return [
      fitFades({ ...c, duration: cut, fadeOut: 0 }),
      fitFades({ ...c, id: newId(), start: time, offset: c.offset + cut, duration: c.duration - cut, fadeIn: 0 }),
    ]
  }
  return { ...p, tracks: p.tracks.map((t) => (t.clips.some((c) => ids.has(c.id)) ? { ...t, clips: t.clips.flatMap(split) } : t)) }
}

/** Repeats clips right after themselves, keeping their relative spacing. */
export function duplicateClips(p: Project, clipIds: string[]): Project {
  const found = clipIds.map((id) => findClip(p, id))
  if (!found.length) return p
  const shift = Math.max(...found.map((f) => clipEnd(f.clip))) - Math.min(...found.map((f) => f.clip.start))
  return found.reduce(
    (next, { track, clip }) => addClip(next, track.id, { ...clip, id: newId(), start: clip.start + shift }),
    p,
  )
}

/** A clip that was copied: on which track it was, and when it starts counted from the first one copied. */
export interface Copied {
  trackId: string
  after: number
  clip: Clip
}

export function copyClips(p: Project, clipIds: string[]): Copied[] {
  const found = clipIds.map((id) => findClip(p, id))
  if (!found.length) return []
  const first = Math.min(...found.map((f) => f.clip.start))
  return found.map(({ track, clip }) => ({ trackId: track.id, after: clip.start - first, clip }))
}

/**
 * Puts copied clips back, the first one starting at `at`. From a single track, they go to
 * `trackId`; from several, each one goes back to its own track, or to `trackId` if that one is gone.
 * Returns the new project and the pasted clips.
 */
export function pasteClips(p: Project, copied: Copied[], at: number, trackId: string): { project: Project; clipIds: string[] } {
  const single = new Set(copied.map((c) => c.trackId)).size === 1
  const clipIds: string[] = []
  let next = p
  for (const c of copied) {
    if (!next.assets[c.clip.assetId]) continue // The sound was never added here.
    const target = single || !next.tracks.some((t) => t.id === c.trackId) ? trackId : c.trackId
    const id = newId()
    next = addClip(next, target, { ...c.clip, id, start: Math.max(0, at) + c.after })
    clipIds.push(id)
  }
  return { project: next, clipIds }
}

/** A second track with the same sounds, settings and curves, under the first one. */
export function duplicateTrack(p: Project, trackId: string, name: string): { project: Project; trackId: string } {
  const track = p.tracks.find((t) => t.id === trackId)
  if (!track) throw new Error('Unknown track.')
  const copy: Track = {
    ...track,
    id: newId(),
    name,
    clips: track.clips.map((c) => ({ ...c, id: newId() })),
    takes: track.takes.map((k) => ({ ...k, id: newId() })),
  }
  return { project: reorderTrack(addTrack(p, copy), copy.id, p.tracks.indexOf(track) + 1), trackId: copy.id }
}

export function updateClip(p: Project, clipId: string, change: Partial<Pick<Clip, 'gain' | 'fadeIn' | 'fadeOut'>>): Project {
  const { track, clip } = findClip(p, clipId)
  const next = { ...clip, ...change }
  // The fade being edited gives way to the other one.
  next.fadeIn = Math.min(Math.max(0, next.fadeIn), clip.duration - (change.fadeOut === undefined ? clip.fadeOut : 0))
  next.fadeOut = Math.min(Math.max(0, next.fadeOut), clip.duration - next.fadeIn)
  return mapTrack(p, track.id, (t) => ({ ...t, clips: t.clips.map((c) => (c === clip ? next : c)) }))
}

/** Just long enough to avoid a click where two takes meet. */
const SEAM = 0.004

/** Keeps new takes on a track and plays one of them, the last by default. */
export function addTakes(p: Project, trackId: string, takes: Omit<Take, 'id' | 'name'>[], play = takes.length - 1): Project {
  const existing = p.tracks.find((t) => t.id === trackId)?.takes ?? []
  const used = Math.max(0, ...existing.map((t) => Number(/^Take (\d+)$/.exec(t.name)?.[1] ?? 0)))
  const added = takes.map((t, i): Take => ({ ...t, id: newId(), name: `Take ${used + i + 1}` }))
  const next = mapTrack(p, trackId, (t) => ({ ...t, takes: [...t.takes, ...added] }))
  const chosen = added[play]
  return chosen ? useTake(next, trackId, chosen.id) : next
}

/** Plays a take on the track, entirely or between two points: this is how a best-of is built. */
export function useTake(p: Project, trackId: string, takeId: string, from = 0, to = Infinity): Project {
  const take = p.tracks.find((t) => t.id === trackId)?.takes.find((t) => t.id === takeId)
  if (!take) throw new Error('Unknown take.')
  const start = Math.max(from, take.start)
  const end = Math.min(to, take.start + take.duration)
  if (end - start < MIN_CLIP) return p
  return addClip(p, trackId, {
    assetId: take.assetId,
    start,
    offset: take.offset + (start - take.start),
    duration: end - start,
    fadeIn: start > take.start ? SEAM : 0,
    fadeOut: end < take.start + take.duration ? SEAM : 0,
  })
}

export function renameTake(p: Project, trackId: string, takeId: string, name: string): Project {
  return mapTrack(p, trackId, (t) => ({ ...t, takes: t.takes.map((k) => (k.id === takeId ? { ...k, name } : k)) }))
}

/** Forgets a take. Parts of it already used on the track stay there. */
export function removeTake(p: Project, trackId: string, takeId: string): Project {
  return mapTrack(p, trackId, (t) => ({ ...t, takes: t.takes.filter((k) => k.id !== takeId) }))
}

/** What a song becomes once it is split: one new asset per part, for each original one. */
export type SeparatedAssets = Map<string, Partial<Record<SongPart, Asset>>>
/** Names the parts of a song. The interface does it in the language of the artist. */
export type NamePart = (song: string, part: SongPart) => string
export const namePart: NamePart = (song, part) => `${song} (${part})`

const PART_ICONS: Record<SongPart, string> = { voice: 'voice', instruments: 'audio', drums: 'drums', bass: 'bass', other: 'audio' }

/**
 * Adds a track for each part of a song under its track, which is muted. Played together, they
 * sound like the original.
 */
export function addSeparated(p: Project, trackId: string, assets: SeparatedAssets, name = namePart): Project {
  const song = p.tracks.find((t) => t.id === trackId)
  if (!song) throw new Error('The track was deleted before its voice was separated.')
  const parts = SONG_PARTS.filter((part) => [...assets.values()].some((made) => made[part]))
  let next = p
  for (const made of assets.values()) for (const part of parts) if (made[part]) next = addAsset(next, made[part])
  const at = p.tracks.indexOf(song) + 1
  parts.forEach((part, i) => {
    const track: Track = {
      ...newTrack(name(song.name.slice(0, 180), part), p.tracks.length + i),
      icon: PART_ICONS[part],
      gain: song.gain,
      pan: song.pan,
      solo: song.solo,
      effects: song.effects,
      ...(song.automation && { automation: song.automation }),
      // A voice taken out does not step back under itself.
      ...(song.duck && part !== 'voice' && { duck: true }),
      // The key belongs to the song. Only a voice can be corrected.
      tune: { ...song.tune, on: song.tune.on && part === 'voice' },
      clips: song.clips.flatMap((c) => {
        const found = assets.get(c.assetId)
        // Audio added meanwhile stays whole, with the last part: instruments, or the rest.
        if (!found && i < parts.length - 1) return []
        return [{ ...c, id: newId(), assetId: found?.[part]?.id ?? c.assetId }]
      }),
    }
    next = reorderTrack(addTrack(next, track), track.id, at + i)
  })
  return updateTrack(next, trackId, { muted: true, solo: false })
}

/** The imported songs of a project: what its key and speed changes apply to. Not takes, beats or notes. */
export function songAssets(p: Project): Asset[] {
  const takes = new Set(p.tracks.flatMap((t) => t.takes.map((k) => k.assetId)))
  return [...new Set(p.tracks.flatMap((t) => t.clips.map((c) => c.assetId)))]
    .filter((id) => !takes.has(id) && !isPattern(p.assets[id]))
    .map((id) => p.assets[id])
}

/**
 * Puts the new version of each song in place of the old one. A slower or faster song takes its
 * clips with it. When there is nothing else in the project, the whole song follows: tempo, loop,
 * lyrics and curves.
 */
export function shiftSongs(p: Project, made: Map<string, Asset>): Project {
  const first = [...made][0]
  if (!first) return p
  const [oldId, asset] = first
  const before = p.assets[oldId].shift ?? { semitones: 0, speed: 1 }
  const after = asset.shift ?? { semitones: 0, speed: 1 }
  const k = before.speed / after.speed
  const semitones = after.semitones - before.semitones
  const alone = p.tracks.every((t) => t.clips.every((c) => made.has(c.assetId)))
  let next = p
  for (const a of made.values()) if (!next.assets[a.id]) next = addAsset(next, a)
  const change = (c: Clip): Clip => {
    const a = made.get(c.assetId)
    if (!a) return c
    const offset = Math.min(c.offset * k, a.duration - MIN_CLIP)
    return fitFades({ ...c, assetId: a.id, start: c.start * k, offset, duration: Math.min(c.duration * k, a.duration - offset), fadeIn: c.fadeIn * k, fadeOut: c.fadeOut * k })
  }
  return {
    ...next,
    tracks: next.tracks.map((t) => {
      const follows = t.clips.some((c) => made.has(c.assetId))
      const tune = semitones ? { ...t.tune, key: (((t.tune.key + semitones) % 12) + 12) % 12 } : t.tune
      // What does not follow the song, a recording or a beat on its track, stays whole where it is.
      const kept = t.clips.filter((c) => !made.has(c.assetId))
      const songs = kept.reduce((list, c) => carve(list, c.start, clipEnd(c)), t.clips.filter((c) => made.has(c.assetId)).map(change))
      return { ...t, tune, ...((alone || follows) && retimed(t, (at) => at * k)), clips: [...songs, ...kept].sort(byStart) }
    }),
    ...(alone && {
      tempo: Math.min(300, Math.max(20, p.tempo / k)),
      loop: { ...p.loop, start: p.loop.start * k, end: p.loop.end * k },
      ...(p.lyrics && { lyrics: { ...p.lyrics, lines: p.lyrics.lines.map((l) => (l.at === undefined ? l : { ...l, at: l.at * k })) } }),
    }),
  }
}

/** Puts a name on every track that has none. */
export function signTracks(p: Project, name: string): Project {
  if (p.tracks.every((t) => t.author)) return p
  return { ...p, tracks: p.tracks.map((t) => (t.author ? t : { ...t, author: name.slice(0, MAX_NAME) })) }
}

/** Notes in the history of the song what somebody else brought, and was kept. */
/** Chooses the room every reverb of the song sends to. */
export function setRoom(p: Project, room: Room): Project {
  return { ...p, room: room === 'studio' ? undefined : room }
}

/** Gives every echo of the song the time and the repeats of this track's. */
export function shareEcho(p: Project, trackId: string): Project {
  const from = p.tracks.find((t) => t.id === trackId)?.effects.delay
  if (!from) return p
  return { ...p, tracks: p.tracks.map((t) => (t.effects.delay.on ? { ...t, effects: { ...t.effects, delay: { ...t.effects.delay, seconds: from.seconds, feedback: from.feedback } } } : t)) }
}

/** Lowers a track while somebody sings, or stops doing so. */
export function setDuck(p: Project, trackId: string, on: boolean): Project {
  return { ...p, tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, duck: on || undefined } : t)) }
}

export function addContribution(p: Project, name: string, trackIds: string[], at: number): Project {
  const tracks = p.tracks.filter((t) => trackIds.includes(t.id)).map((t) => t.name)
  if (!tracks.length) return p
  return { ...p, history: [...(p.history ?? []), { name: name.slice(0, MAX_NAME), at, tracks }].slice(-100) }
}

/** Sets the key of the song: the one every voice is corrected to. */
export function setKey(p: Project, { key, scale, cents = 0 }: { key: number; scale: Scale; cents?: number }): Project {
  return { ...p, tracks: p.tracks.map((t) => ({ ...t, tune: { ...t.tune, key, scale, cents } })) }
}

/**
 * Adds a backing voice that sings along `steps` notes away in the scale of the track. It uses the
 * same recordings, and is an ordinary track: it can be moved, muted or edited on its own.
 */
export function addHarmony(p: Project, trackId: string, steps: number, name: string): Project {
  const lead = p.tracks.find((t) => t.id === trackId)
  if (!lead) throw new Error('Unknown track.')
  const voice: Track = {
    ...lead,
    id: newId(),
    name,
    gain: lead.gain * 0.6,
    // Alternate sides, so that several voices surround the lead.
    pan: p.tracks.length % 2 ? 0.4 : -0.4,
    muted: false,
    tune: { ...lead.tune, on: true, harmony: steps },
    clips: lead.clips.map((c) => ({ ...c, id: newId() })),
    takes: [],
  }
  const next = addTrack(p, voice)
  return reorderTrack(next, voice.id, p.tracks.indexOf(lead) + 1)
}

// --- Beats and notes -----------------------------------------------------------------------------

/** How much longer the patterns of a project may become, in seconds. */
function roomForPatterns(p: Project): number {
  return [...usedAssets(p)].reduce((room, id) => room - (isPattern(p.assets[id]) ? p.assets[id].duration : 0), MAX_PATTERNS_DURATION)
}

const FULL = 'This project already holds one hour of beats and instruments. Shorten or delete one first.'

/**
 * Adds a track that plays a pattern `times` times. By default, until the end of the song, or for
 * `alone` times if there is no song yet.
 */
export function addPattern(p: Project, track: Track, pattern: { beat: Beat } | { part: Part }, { alone = 8, times = 0, start = 0 } = {}): Project {
  const once = patternSeconds(pattern, p.tempo)
  const count = times || Math.ceil(projectDuration(p) / once - 0.01) || alone
  const duration = Math.min(MAX_PATTERN_DURATION, roomForPatterns(p), count * once)
  if (duration < MIN_CLIP) throw new Error(FULL)
  const asset: Asset = { id: newId(), name: track.name, type: 'audio/wav', duration, ...pattern }
  return addClip(addAsset(addTrack(p, track), asset), track.id, { assetId: asset.id, start })
}

/** Adds, just under a track, an instrument that plays the notes found in it, at the time they were sung. */
export function addMelody(p: Project, trackId: string, notes: SungNote[], instrument: Track): Project {
  if (!notes.length) throw new Error('There are no notes to play.')
  const bar = (60 / p.tempo) * p.beatsPerBar
  const start = Math.floor(notes[0].start / bar + 1e-6) * bar
  const end = Math.max(...notes.map((n) => n.start + n.length))
  const length = Math.max(1, Math.ceil((end - start) / bar - 1e-6)) * p.beatsPerBar
  if (length > MAX_PART) throw new Error('This melody is too long for one part. Select some of its clips first.')
  if ((length * 60) / p.tempo > roomForPatterns(p)) throw new Error(FULL)
  const part = addNotes(newPart(length), toBeats(notes, p.tempo, start))
  let next = addPattern(p, instrument, { part }, { times: 1, start })
  // A melody taken from the music of somebody else is still theirs.
  const credit = p.tracks.find((t) => t.id === trackId)?.clips.map((c) => p.assets[c.assetId]?.credit).find(Boolean)
  if (credit) next = setCredit(next, next.tracks.at(-1)!.clips[0].assetId, credit)
  return reorderTrack(next, instrument.id, p.tracks.findIndex((t) => t.id === trackId) + 1)
}

/** Changes a beat, everywhere it is used. */
export function changeBeat(p: Project, assetId: string, change: (beat: Beat) => Beat): Project {
  const asset = p.assets[assetId]
  if (!asset?.beat) throw new Error('Unknown beat.')
  const beat = change(asset.beat)
  return beat === asset.beat ? p : addAsset(p, { ...asset, beat })
}

/** Changes the notes of a part, everywhere it is used. */
export function changePart(p: Project, assetId: string, change: (part: Part) => Part): Project {
  const asset = p.assets[assetId]
  if (!asset?.part) throw new Error('Unknown part.')
  const part = change(asset.part)
  return part === asset.part ? p : addAsset(p, { ...asset, part })
}

/** Gives a clip its own copy of the pattern, to change it without changing the rest of the song. */
export function separatePattern(p: Project, clipId: string): Project {
  const { track, clip } = findClip(p, clipId)
  const asset = p.assets[clip.assetId]
  if (!isPattern(asset)) throw new Error('Unknown pattern.')
  if (roomForPatterns(p) < asset.duration) throw new Error(FULL)
  const copy = { ...asset, id: newId() }
  return mapTrack(addAsset(p, copy), track.id, (t) => ({ ...t, clips: t.clips.map((c) => (c === clip ? { ...c, assetId: copy.id } : c)) }))
}

/** A pattern can always be played longer. It grows by whole minutes, not to compute it at each step of a drag. */
function lengthenPattern(p: Project, assetId: string, duration: number): Project {
  const asset = p.assets[assetId]
  if (!isPattern(asset) || duration <= asset.duration) return p
  return addAsset(p, { ...asset, duration: Math.min(MAX_PATTERN_DURATION, asset.duration + roomForPatterns(p), Math.ceil(duration / 60) * 60) })
}

/** Changes the tempo. Patterns follow it, and stay on the same bars. Recordings do not move. */
export function setTempo(p: Project, tempo: number): Project {
  if (tempo === p.tempo) return p
  const k = p.tempo / tempo
  const follows = (c: Clip) => isPattern(p.assets[c.assetId])
  const stretched = Object.entries(p.assets).map(([id, a]) => [id, isPattern(a) ? { ...a, duration: a.duration * k } : a])
  const assets = limitPatterns(Object.fromEntries(stretched), usedAssets(p))
  return {
    ...p,
    tempo,
    assets,
    tracks: p.tracks.map((t) => {
      if (!t.clips.some(follows)) return t
      const moved = t.clips.filter(follows).flatMap((c) => {
        const offset = c.offset * k
        const duration = Math.min(c.duration * k, assets[c.assetId].duration - offset)
        return duration < MIN_CLIP ? [] : [fitFades({ ...c, start: c.start * k, offset, duration, fadeIn: c.fadeIn * k, fadeOut: c.fadeOut * k })]
      })
      // On a track that mixes both, a recording is never covered by a pattern that grows.
      const still = t.clips.filter((c) => !follows(c))
      return { ...t, ...retimed(t, (at) => at * k), clips: [...still.reduce((clips, c) => carve(clips, c.start, clipEnd(c)), moved), ...still].sort(byStart) }
    }),
  }
}

/** Slides everything recorded on these tracks, clips and takes together. What would start before the song is cut. */
export function slideTracks(p: Project, trackIds: string[], seconds: number): Project {
  const moved = <T extends { start: number; offset: number; duration: number }>(c: T): T => {
    const start = c.start + seconds
    return start >= 0 ? { ...c, start } : { ...c, start: 0, offset: c.offset - start, duration: Math.max(MIN_CLIP, c.duration + start) }
  }
  return { ...p, tracks: p.tracks.map((t) => (trackIds.includes(t.id) ? { ...t, clips: t.clips.map(moved), takes: t.takes.map(moved) } : t)) }
}
