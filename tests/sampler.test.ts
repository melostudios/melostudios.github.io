import { describe, expect, it } from 'vitest'
import * as edit from '../src/studio/edit'
import { addTracksFrom } from '../src/studio/merge'
import { newProject, newTrack, parseProject, toStored, usedAssets } from '../src/studio/model'
import { newPart, renderPart, type Part } from '../src/studio/notes'
import { cutSample } from '../src/studio/sample'

const sample = { assetId: 'snd', from: 0, length: 1, root: 60, whole: false }
const part = (pitch: number, whole = false): Part => ({ ...newPart(4), instrument: 'sample', sample: { ...sample, whole }, notes: [{ pitch, start: 0, length: 1, strength: 1 }] })
const SR = 1000
const sound = new Float32Array(2000).fill(0.5)
const sounding = (samples: Float32Array) => samples.reduce((last, v, i) => (Math.abs(v) > 0.001 ? i : last), 0)

const song = edit.addPattern(
  edit.addAsset(newProject(), { id: 'snd', name: 'Clap', type: 'audio/wav', duration: 1 }),
  { ...newTrack('Keys'), id: 'k' }, { part: part(60) }, { alone: 1 },
)

describe('the sampler', () => {
  it('stops with the key, or plays the whole sound, faster for higher notes', () => {
    // At 60 beats a minute one beat is one second.
    expect(sounding(renderPart(part(60), 60, SR, Infinity, sound))).toBeLessThan(1150)
    expect(sounding(renderPart(part(60, true), 60, SR, Infinity, sound))).toBeGreaterThan(1900)
    expect(sounding(renderPart(part(72, true), 60, SR, Infinity, sound))).toBeLessThan(1050)
  })

  it('is silent without its sound', () => {
    expect(sounding(renderPart(part(60), 60, SR))).toBe(0)
  })

  it('leaves out the silence before the sound', () => {
    const late = new Float32Array(1000)
    late.fill(0.4, 500)
    expect(cutSample(late, SR, sample).length).toBeLessThan(510)
  })

  it('keeps its sound with the project, in a format older pages refuse', () => {
    expect([...usedAssets(song)]).toContain('snd')
    expect(toStored(song).version).toBe(15)
    const read = parseProject(JSON.parse(JSON.stringify(toStored(song))))
    expect(Object.values(read.assets).find((a) => a.part)?.part?.sample).toEqual(sample)
  })

  it('brings its sound when its track is taken from another copy', () => {
    const { project, sounds } = addTracksFrom(newProject(), song, ['k'], (n) => n)
    expect(sounds.map((s) => s.from)).toEqual(['snd'])
    expect([...usedAssets(project)]).toContain('snd')
  })
})
