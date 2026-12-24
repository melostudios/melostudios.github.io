import { describe, expect, it } from 'vitest'
import { packProject, recordedAssets, unpackProject } from '../src/studio/archive'
import * as edit from '../src/studio/edit'
import { newProject, newTrack, parseProject, toStored, usedAssets, type Asset } from '../src/studio/model'

const song: Asset = { id: 'song', name: 'Song', type: 'audio/wav', duration: 8 }
const slower: Asset = { ...song, id: 'slow', duration: 10, shift: { from: 'song', semitones: 2, speed: 0.8 } }
const track = newTrack('Song')
let project = edit.addAsset(edit.addTrack(newProject(), track), song)
project = edit.addClip(project, track.id, { id: 'c', assetId: 'song', start: 0 })
const changed = edit.shiftSongs(project, new Map([['song', slower]]))

describe('a song whose key or speed was changed', () => {
  it('keeps the original as part of the project', () => {
    expect([...usedAssets(changed)].sort()).toEqual(['slow', 'song'])
    expect([...recordedAssets(changed)]).toContain('song')
  })

  it('is saved in a format older pages refuse, and read back with its original', () => {
    expect(toStored(changed).version).toBe(10)
    const read = parseProject(JSON.parse(JSON.stringify(toStored(changed))))
    expect(read.assets.slow.shift).toEqual(slower.shift)
    expect(read.assets.song).toBeDefined()
  })

  it('takes the original along in a .melo file', async () => {
    const { file } = await packProject(changed, async (id) => new Blob([id]))
    const { project: opened, audio } = await unpackProject(file)
    expect(opened.assets.slow.shift?.from).toBe('song')
    expect(await audio.get('song')!.text()).toBe('song')
  })

  it('still opens when the original is not there', () => {
    const lost = { ...changed, assets: { slow: changed.assets.slow } }
    expect([...usedAssets(lost)]).toEqual(['slow'])
    expect([...recordedAssets(lost)]).toEqual(['slow'])
  })

  it('goes back to the original', () => {
    const back = edit.shiftSongs(changed, new Map([['slow', changed.assets.song]]))
    expect(back.tracks[0].clips[0]).toMatchObject({ assetId: 'song', duration: 8 })
    expect(toStored(back).version).toBe(1)
  })

  it('never pushes the song over a recording on its track', () => {
    const faster: Asset = { ...song, id: 'fast', duration: 4, shift: { from: 'song', semitones: 0, speed: 2 } }
    let mixed = edit.addAsset(project, { id: 'take', name: 'Take', type: 'audio/wav', duration: 2 })
    mixed = edit.addClip(mixed, track.id, { id: 'v', assetId: 'take', start: 10 })
    for (const made of [faster, slower]) {
      const next = edit.shiftSongs({ ...mixed, tracks: [{ ...mixed.tracks[0], takes: [{ id: 'k', name: 'Take', assetId: 'take', start: 10, offset: 0, duration: 2 }], clips: [mixed.tracks[0].clips[0], { ...mixed.tracks[0].clips[1], start: 8 }] }] }, new Map([['song', made]]))
      const [first, second] = next.tracks[0].clips
      expect(first.start + first.duration).toBeLessThanOrEqual(second.start + 1e-6)
      expect(next.tracks[0].clips.find((c) => c.id === 'v')).toMatchObject({ start: 8, duration: 2 })
      expect(parseProject(JSON.parse(JSON.stringify(toStored(next)))).tracks[0].clips).toEqual(next.tracks[0].clips)
    }
  })

  it('keeps the shortest of clips that touch', () => {
    const clip = { assetId: 'song', gain: 1, fadeIn: 0, fadeOut: 0, offset: 0, duration: 0.01 }
    const touching = { ...project, tracks: [{ ...project.tracks[0], clips: [{ ...clip, id: 'a', start: 0.01 }, { ...clip, id: 'b', start: 0.019999999999999997 }] }] }
    expect(parseProject(JSON.parse(JSON.stringify(toStored(touching)))).tracks[0].clips).toHaveLength(2)
  })
})
