import { describe, expect, it } from 'vitest'
import { gridShift, onsets } from '../src/studio/align'
import * as edit from '../src/studio/edit'
import { newProject, newTrack } from '../src/studio/model'
import { balance } from '../src/ui/auto'

const sr = 8000
/** Short notes starting at these moments. */
const sung = (times: number[]) => {
  const samples = new Float32Array(sr * 12)
  for (const at of times) for (let i = 0; i < sr / 10; i++) samples[Math.round(at * sr) + i] = 0.5 * Math.sin(i)
  return samples
}

describe('putting a voice on the beat', () => {
  it('finds by how much every syllable is late', () => {
    const times = Array.from({ length: 12 }, (_, i) => 0.5 + i * 0.5 + 0.08)
    expect(gridShift(onsets(sung(times), sr), 0.25)).toBeCloseTo(-0.08, 1)
  })

  it('leaves free singing, or too little of it, where it is', () => {
    expect(gridShift(Array.from({ length: 20 }, (_, i) => i * 0.37), 0.25)).toBeNull()
    expect(gridShift([0, 0.25, 0.5], 0.25)).toBeNull()
  })

  it('slides clips and takes together, cutting what would start before the song', () => {
    const track = newTrack('Voice')
    let p = edit.addAsset(edit.addTrack(newProject(), track), { id: 'a', name: 'Take', type: 'audio/wav', duration: 4 })
    p = edit.addClip(p, track.id, { id: 'c', assetId: 'a', start: 0.05 })
    const [clip] = edit.slideTracks(p, [track.id], -0.1).tracks[0].clips
    expect(clip.start).toBe(0)
    expect(clip.offset).toBeCloseTo(0.05)
    expect(clip.duration).toBeCloseTo(3.95)
  })
})

describe('the balance of voice and backing', () => {
  it('brings each to its place', () => {
    const { voices, backing } = balance([{ gain: 1, loudness: -24 }], -15)
    expect(voices[0]).toBeCloseTo(2, 1)
    expect(backing).toBeCloseTo(0.5, 1)
  })

  it('lowers everything when the voice cannot go up far enough', () => {
    const { voices, backing } = balance([{ gain: 1, loudness: -40 }], -21)
    expect(voices[0]).toBeCloseTo(4)
    expect(backing).toBeLessThan(0.6)
  })
})
