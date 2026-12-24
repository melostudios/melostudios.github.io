import { describe, expect, it } from 'vitest'
import * as edit from '../src/studio/edit'
import { newProject, newTrack, type Asset } from '../src/studio/model'

const asset: Asset = { id: 'a', name: 'a', type: 'audio/wav', duration: 10 }
const first = newTrack('One')
const second = newTrack('Two')
let project = edit.addAsset(edit.addTrack(edit.addTrack(newProject(), first), second), asset)
project = edit.addClip(project, first.id, { id: 'x', assetId: 'a', start: 1, duration: 2 })
project = edit.addClip(project, second.id, { id: 'y', assetId: 'a', start: 2, offset: 1, duration: 3 })
const starts = (p: typeof project, i: number) => p.tracks[i].clips.map((c) => c.start)

describe('copy and paste', () => {
  it('pastes clips of one track on the selected track, at the playhead', () => {
    const { project: next, clipIds } = edit.pasteClips(project, edit.copyClips(project, ['x']), 6, second.id)
    expect(starts(next, 1)).toEqual([2, 6])
    expect(clipIds).toHaveLength(1)
    expect(next.tracks[1].clips[1]).toMatchObject({ id: clipIds[0], assetId: 'a', duration: 2 })
    expect(starts(next, 0)).toEqual([1])
  })

  it('keeps clips of several tracks on their tracks, with their spacing', () => {
    const { project: next } = edit.pasteClips(project, edit.copyClips(project, ['y', 'x']), 6, first.id)
    expect([starts(next, 0), starts(next, 1)]).toEqual([[1, 6], [2, 7]])
  })

  it('still pastes what was cut, on another track if its own is gone', () => {
    const copied = edit.copyClips(project, ['x', 'y'])
    const { project: next } = edit.pasteClips(edit.removeTrack(edit.removeClips(project, ['x']), second.id), copied, 0, first.id)
    expect(starts(next, 0)).toEqual([0, 1])
  })
})

describe('duplicating a track', () => {
  it('puts a copy with its own clips under the track', () => {
    const tuned = edit.setPoints(project, first.id, 'volume', [{ time: 0, value: 0.5 }])
    const { project: next, trackId } = edit.duplicateTrack(tuned, first.id, 'One 2')
    expect(next.tracks.map((t) => t.name)).toEqual(['One', 'One 2', 'Two'])
    const copy = next.tracks[1]
    expect(copy.id).toBe(trackId)
    expect(copy.clips[0]).toMatchObject({ assetId: 'a', start: 1 })
    expect(copy.clips[0].id).not.toBe('x')
    expect(copy.automation).toEqual(tuned.tracks[0].automation)
  })
})
