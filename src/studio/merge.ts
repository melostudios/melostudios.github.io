/**
 * Brings tracks from somebody else's copy of a song into yours. Nothing is ever replaced: a track
 * that was changed comes in beside yours, and your tempo and key stay the ones of the song.
 */
import { addAsset, setTempo } from './edit'
import { isPattern, MAX_TRACKS, newId, newTrack, type Asset, type Project, type Track } from './model'

export type Difference = 'recordings' | 'effects' | 'mix' | 'tuning' | 'automation' | 'name'

export interface Candidate {
  /** The track in the other project. */
  trackId: string
  name: string
  kind: 'new' | 'changed'
  /** For a changed track: what differs from yours. */
  differences: Difference[]
}

/** What is heard or seen of a track, without the identifiers that copies get. */
function facts(p: Project, t: Track): Record<Difference, string> {
  const sound = (assetId: string) => {
    const a = p.assets[assetId]
    // Beats and notes are changed in place: their content tells them apart, not their identifier.
    return isPattern(a) ? JSON.stringify([a.beat, a.part]) : assetId
  }
  return {
    recordings: JSON.stringify([
      t.clips.map((c) => [sound(c.assetId), c.start.toFixed(3), c.offset.toFixed(3), c.duration.toFixed(3), c.gain, c.fadeIn, c.fadeOut]),
      t.takes.map((k) => k.assetId),
    ]),
    effects: JSON.stringify(t.effects),
    mix: JSON.stringify([t.gain, t.pan]),
    // The key belongs to the song, so it is not compared.
    tuning: JSON.stringify([t.tune.on, t.tune.amount, t.tune.speedMs, t.tune.harmony]),
    automation: JSON.stringify(t.automation ?? {}),
    name: t.name,
  }
}

const DIFFERENCES: Difference[] = ['recordings', 'effects', 'mix', 'tuning', 'automation', 'name']
const differ = (a: Record<Difference, string>, b: Record<Difference, string>) => DIFFERENCES.filter((d) => a[d] !== b[d])

/** The tracks of `theirs` that are new or changed. Those you already have are left out. */
export function compareTracks(mine: Project, theirs: Project): Candidate[] {
  const other = setTempo(theirs, mine.tempo)
  const known = mine.tracks.map((t) => ({ id: t.id, facts: facts(mine, t) }))
  return other.tracks.flatMap((track): Candidate[] => {
    // An empty track brings nothing.
    if (!track.clips.length && !track.takes.length) return []
    const found = facts(other, track)
    // The same sound and settings, wherever it is: already there, maybe from an earlier import.
    if (known.some((k) => differ(k.facts, found).every((d) => d === 'name'))) return []
    const origin = known.find((k) => k.id === track.id)
    return [{ trackId: track.id, name: track.name, kind: origin ? 'changed' : 'new', differences: origin ? differ(origin.facts, found) : [] }]
  })
}

export interface Addition {
  project: Project
  /** Sounds to store: the identifier in the other project, and the asset as it is here. */
  sounds: { from: string; asset: Asset }[]
}

/** Adds the chosen tracks of `theirs` to `mine`. A changed one goes under yours, named by `rename`. */
export function addTracksFrom(mine: Project, theirs: Project, trackIds: string[], rename: (name: string) => string): Addition {
  const other = setTempo(theirs, mine.tempo)
  const chosen = other.tracks.filter((t) => trackIds.includes(t.id))
  if (mine.tracks.length + chosen.length > MAX_TRACKS) throw new Error(`A project can hold ${MAX_TRACKS} tracks at most.`)
  const key = mine.tracks.find((t) => t.tune.on)?.tune ?? mine.tracks[0]?.tune ?? newTrack('').tune
  const sounds: Addition['sounds'] = []
  const ids = new Map<string, string>()
  let project = mine
  const bring = (assetId: string) => {
    let id = ids.get(assetId)
    if (id) return id
    const asset = other.assets[assetId]
    const here = project.assets[assetId]
    // A sound with the same identifier is the same file; a beat or notes may have been changed since.
    const same = here && (!isPattern(asset) || JSON.stringify([here.beat, here.part]) === JSON.stringify([asset.beat, asset.part]))
    id = here && !same ? newId() : assetId
    if (!same) {
      const added = { ...asset, id }
      project = addAsset(project, added)
      if (!isPattern(added)) sounds.push({ from: assetId, asset: added })
    }
    ids.set(assetId, id)
    // A sampler comes with the sound its keys play.
    const sample = asset.part?.sample
    if (sample && other.assets[sample.assetId]) {
      const sound = bring(sample.assetId)
      if (sound !== sample.assetId) project = addAsset(project, { ...project.assets[id], part: { ...asset.part!, sample: { ...sample, assetId: sound } } })
    }
    // A song whose key or speed was changed comes with the song as it was imported.
    const from = asset.shift?.from
    if (from && other.assets[from]) bring(from)
    return id
  }
  for (const track of chosen) {
    const yours = project.tracks.findIndex((t) => t.id === track.id)
    const added: Track = {
      ...track,
      id: yours < 0 ? track.id : newId(),
      name: yours < 0 ? track.name : rename(track.name).slice(0, 200),
      solo: false,
      tune: { ...track.tune, key: key.key, scale: key.scale, cents: key.cents },
      clips: track.clips.map((c) => ({ ...c, id: newId(), assetId: bring(c.assetId) })),
      takes: track.takes.map((k) => ({ ...k, id: newId(), assetId: bring(k.assetId) })),
    }
    const tracks = [...project.tracks]
    tracks.splice(yours < 0 ? tracks.length : yours + 1, 0, added)
    project = { ...project, tracks }
  }
  return { project, sounds }
}

/** Who sent the tracks: the name found most often on them, apart from yours. */
export function senderOf(theirs: Project, trackIds: string[], mine: string): string | undefined {
  const count = new Map<string, number>()
  for (const t of theirs.tracks) if (trackIds.includes(t.id) && t.author && t.author !== mine) count.set(t.author, (count.get(t.author) ?? 0) + 1)
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0]
}
