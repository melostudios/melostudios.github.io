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
})
