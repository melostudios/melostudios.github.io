import { describe, expect, it } from 'vitest'
import { ampCurve, ampGains, VOICINGS } from '../src/studio/amp'
import * as edit from '../src/studio/edit'
import { AMP_MODELS, defaultEffects, newAmp, newProject, newTrack, parseProject, toStored } from '../src/studio/model'

describe('amps', () => {
  it('keep the level of a plugged instrument, whatever the drive', () => {
    for (const model of AMP_MODELS) {
      for (const drive of [0, 0.5, 1]) {
        const { into, out } = ampGains({ ...newAmp(model), drive })
        const curve = ampCurve(VOICINGS[model].bias)
        const heard = curve[Math.round(((0.2 * into + 1) / 2) * (curve.length - 1))] ?? curve.at(-1)!
        expect(Math.abs(Math.min(heard, curve.at(-1)!) * out - 0.2)).toBeLessThan(0.02)
      }
    }
  })

  it('are kept in the project, in a format older pages refuse', () => {
    const effects = { ...defaultEffects(), amp: { ...newAmp('lead'), treble: 0.8 } }
    const p = edit.addTrack(newProject(), { ...newTrack('Guitar'), effects })
    expect(toStored(p).version).toBe(14)
    expect(parseProject(JSON.parse(JSON.stringify(toStored(p)))).tracks[0].effects.amp).toEqual(effects.amp)
  })
})
