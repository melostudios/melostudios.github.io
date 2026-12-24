import { describe, expect, it } from 'vitest'
import * as edit from '../src/studio/edit'
import { newProject, newTrack, parseProject, toStored, type Project } from '../src/studio/model'
import { valueAt } from '../src/studio/schedule'

const points = [{ time: 2, value: 1 }, { time: 4, value: 0 }]
const song = (): Project => edit.addTrack(newProject(), newTrack('Voice'))

describe('curves', () => {
  it('move in a straight line between points, and keep their ends', () => {
    expect([0, 2, 3, 4, 9].map((t) => valueAt(points, t, 0.5))).toEqual([1, 1, 0.5, 0, 0])
    expect(valueAt([], 1, 0.5)).toBe(0.5)
    expect(valueAt([{ time: 1, value: 2 }, { time: 1, value: 0 }], 1, 0)).toBe(2)
  })

  it('are sorted, kept within bounds, and gone when empty', () => {
    let p = song()
    const { id } = p.tracks[0]
    p = edit.setPoints(p, id, 'volume', [{ time: 5, value: 9 }, { time: -1, value: 0.5 }])
    expect(p.tracks[0].automation).toEqual({ volume: [{ time: 0, value: 0.5 }, { time: 5, value: 2 }] })
    expect(edit.setPoints(p, id, 'volume', []).tracks[0]).not.toHaveProperty('automation')
    expect(() => edit.setPoints(p, 'gone', 'volume', [])).toThrow('Unknown track.')
  })
})

describe('a project with curves', () => {
  it('is stored as format 8 and read back', () => {
    let p = song()
    p = edit.setPoints(p, p.tracks[0].id, 'reverb', points.map((q) => ({ ...q, value: q.value / 2 })))
    expect(toStored(p).version).toBe(8)
    expect(parseProject(JSON.parse(JSON.stringify(toStored(p))))).toEqual(p)
    const broken = { ...p, tracks: [{ ...p.tracks[0], automation: { reverb: [{ time: 'x', value: 7 }], volume: [], pan: points } }] }
    expect(parseProject(broken).tracks[0].automation).toEqual({ reverb: [{ time: 0, value: 1 }] })
  })

  it('keeps its curves with the music when the tempo or the grid changes', () => {
    let p = song()
    const asset = { id: 'a', name: 'Song', type: 'audio/wav', duration: 30 }
    p = edit.addClip(edit.addAsset(p, asset), p.tracks[0].id, { id: 'c', assetId: 'a', start: 0, offset: 0, duration: 20 })
    p = edit.setPoints(p, p.tracks[0].id, 'volume', points)
    expect(edit.lineUp(p, 'c', 0.3).tracks[0].automation!.volume![0].time).toBeCloseTo(3.7)
  })
})
