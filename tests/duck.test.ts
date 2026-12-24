import { describe, expect, it } from 'vitest'
import { DUCKED, duckCurve } from '../src/studio/duck'
import * as edit from '../src/studio/edit'
import { newProject, newTrack, parseProject, toStored } from '../src/studio/model'

/** A recording at 1 kHz that is silent except where `sung` says. */
const sound = (seconds: number, sung: [number, number][]) => {
  const data = new Float32Array(seconds * 1000)
  for (const [from, to] of sung) data.fill(0.3, from * 1000, to * 1000)
  return { sampleRate: 1000, getChannelData: () => data } as unknown as AudioBuffer
}
const asset = (id: string) => ({ id, name: id, type: 'audio/wav', duration: 10 })

let p = ['song', 'take'].reduce((q, id) => edit.addAsset(q, asset(id)), newProject())
for (const id of ['song', 'take']) p = edit.addClip(edit.addTrack(p, { ...newTrack(id), id }), id, { id: `c-${id}`, assetId: id, start: id === 'take' ? 2 : 0 })
p = { ...p, tracks: p.tracks.map((t) => (t.id === 'take' ? { ...t, takes: [{ id: 'k', name: 'Take 1', assetId: 'take', start: 2, offset: 0, duration: 10 }] } : t)) }
const ducked = edit.setDuck(p, 'song', true)
const sounds: Record<string, AudioBuffer> = { take: sound(10, [[1, 2], [2, 3], [6, 7]]), song: sound(10, [[0, 10]]) }
const curve = (q = ducked) => duckCurve(q, q.tracks[0], (id) => sounds[id])

describe('a song that steps back under the voice', () => {
  it('lowers while somebody sings, over short breaths, and comes back after', () => {
    const points = curve()
    expect(points.map((q) => q.value)).toEqual([1, DUCKED, DUCKED, 1, 1, DUCKED, DUCKED, 1])
    expect(points.map((q) => +q.time.toFixed(2))).toEqual([2.85, 3, 5, 5.5, 7.85, 8, 9, 9.5])
  })

  it('does nothing when not asked, or when the voice is muted', () => {
    expect(curve(p)).toEqual([])
    expect(curve(edit.setDuck(ducked, 'song', false))).toEqual([])
    expect(curve({ ...ducked, tracks: ducked.tracks.map((t) => (t.id === 'take' ? { ...t, muted: true } : t)) })).toEqual([])
  })

  it('is kept in the project, in a format older pages refuse', () => {
    expect(toStored(ducked).version).toBe(12)
    expect(parseProject(JSON.parse(JSON.stringify(toStored(ducked)))).tracks[0].duck).toBe(true)
  })
})

describe('a ducked song that is then split', () => {
  it('keeps stepping back, except for the voice taken out of it', () => {
    const made = (part: string) => ({ ...asset(part), stem: part as 'voice' })
    const split = edit.addSeparated(ducked, 'song', new Map([['song', { voice: made('voice'), instruments: made('instruments') }]]))
    expect(split.tracks.filter((t) => t.id !== 'take' && t.id !== 'song').map((t) => !!t.duck)).toEqual([false, true])
  })
})
