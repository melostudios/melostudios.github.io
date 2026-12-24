import { describe, expect, it } from 'vitest'
import * as edit from '../src/studio/edit'
import { addTracksFrom, compareTracks } from '../src/studio/merge'
import { newProject, newTrack, parseProject, toStored, usedAssets, type Asset } from '../src/studio/model'

const asset = (id: string): Asset => ({ id, name: id, type: 'audio/wav', duration: 10 })
const song = { ...newTrack('Song'), id: 'song' }
let mine = edit.addAsset(edit.addTrack(newProject(), song), asset('a'))
mine = edit.addClip(mine, song.id, { id: 'c1', assetId: 'a', start: 0 })

/** The other person adds a voice and turns the song down. */
const voice = { ...newTrack('Voice'), id: 'voice' }
let theirs = edit.addAsset(edit.addTrack(mine, voice), asset('v'))
theirs = edit.addClip(theirs, voice.id, { id: 'c2', assetId: 'v', start: 2 })
theirs = edit.updateTrack(theirs, song.id, { gain: 0.5 })

describe('tracks from another copy of the song', () => {
  it('lists what is new and what changed, and nothing else', () => {
    expect(compareTracks(mine, mine)).toEqual([])
    expect(compareTracks(mine, theirs)).toEqual([
      { trackId: 'song', name: 'Song', kind: 'changed', differences: ['mix'] },
      { trackId: 'voice', name: 'Voice', kind: 'new', differences: [] },
    ])
  })

  it('never replaces a track, and imports each sound once', () => {
    const { project, sounds } = addTracksFrom(mine, theirs, ['song', 'voice'], (n) => `${n} (theirs)`)
    expect(project.tracks.map((t) => [t.name, t.gain])).toEqual([['Song', 1], ['Song (theirs)', 0.5], ['Voice', 1]])
    expect(sounds.map((s) => s.from)).toEqual(['v'])
    expect(new Set(project.tracks.flatMap((t) => t.clips.map((c) => c.id))).size).toBe(3)
    // Importing the same file again brings nothing.
    expect(compareTracks(project, theirs)).toEqual([])
  })

  it('brings the original of a song whose key was changed', () => {
    const changed = edit.shiftSongs(edit.addTrack(edit.addAsset(newProject(), asset('o')), { ...newTrack('Loop'), id: 'loop' }), new Map())
    const loop = edit.addClip(changed, 'loop', { id: 'c4', assetId: 'o', start: 0 })
    const higher = edit.shiftSongs(loop, new Map([['o', { ...asset('o2'), shift: { from: 'o', semitones: 2, speed: 1 } }]]))
    const { project, sounds } = addTracksFrom(mine, higher, ['loop'], (n) => n)
    expect(sounds.map((s) => s.from).sort()).toEqual(['o', 'o2'])
    const read = parseProject(JSON.parse(JSON.stringify(toStored(project))))
    expect([...usedAssets(read)].sort()).toEqual(['a', 'o', 'o2'])
  })

  it('keeps your tempo and key', () => {
    const fast = edit.setKey({ ...theirs, tempo: 90 }, { key: 5, scale: 'minor' })
    const tuned = edit.setKey(mine, { key: 2, scale: 'major' })
    const { project } = addTracksFrom(tuned, fast, ['voice'], (n) => n)
    expect([project.tempo, project.tracks.at(-1)!.tune.key]).toEqual([tuned.tempo, 2])
  })

  it('keeps your beat when theirs was changed since', () => {
    const beat = (hit: number): Asset => ({ id: 'b', name: 'Beat', type: 'audio/wav', duration: 2, beat: { length: 8, swing: hit, kit: 'punch', rows: {} as never } })
    const drums = { ...newTrack('Beat'), id: 'drums' }
    const before = edit.addClip(edit.addAsset(edit.addTrack(mine, drums), beat(0)), drums.id, { id: 'c3', assetId: 'b', start: 0 })
    const after = { ...before, assets: { ...before.assets, b: beat(0.4) } }
    const { project, sounds } = addTracksFrom(before, after, ['drums'], (n) => `${n} 2`)
    expect(project.assets.b.beat!.swing).toBe(0)
    expect(project.assets[project.tracks.at(-1)!.clips[0].assetId].beat!.swing).toBe(0.4)
    expect(sounds).toEqual([])
  })
})
