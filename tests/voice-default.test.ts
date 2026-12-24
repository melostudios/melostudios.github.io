import { describe, expect, it } from 'vitest'
import { newProject, newTrack } from '../src/studio/model'
import * as edit from '../src/studio/edit'
import { matchStyle, withDefaultVoice } from '../src/ui/presets'
import { inputAdvice } from '../src/ui/format'

describe('the sound of a first voice take', () => {
  const on = (effects = {}) => {
    const track = newTrack('Voice')
    const p = edit.addTrack(newProject(), { ...track, effects: { ...track.effects, ...effects } })
    return { p, after: withDefaultVoice(p, track.id) }
  }

  it('is given to a track nobody has set', () => {
    const { after } = on()
    expect(matchStyle(after.tracks[0].effects, after.tempo)).toBe('Studio')
  })

  it('leaves alone what somebody has set, and an amp', () => {
    for (const effects of [{ reverb: 0.2 }, { amp: { model: 'clean', drive: 0.3, bass: 0.5, mid: 0.5, treble: 0.5 } }]) {
      const { p, after } = on(effects)
      expect(after).toBe(p)
    }
  })

  it('turns up a quiet take, never past the top of the fader, and leaves a moved fader', () => {
    const track = newTrack('Voice')
    const p = edit.addTrack(newProject(), track)
    const gainAt = (loudness: number, from = p) => withDefaultVoice(from, track.id, loudness).tracks[0].gain
    expect(gainAt(-26)).toBeCloseTo(2, 1)
    expect(gainAt(-45)).toBe(4)
    expect(gainAt(-14)).toBe(1)
    expect(gainAt(-Infinity)).toBe(1)
    expect(gainAt(-45, edit.updateTrack(p, track.id, { gain: 0.5 }))).toBe(0.5)
  })
})

describe('the advice on the microphone level', () => {
  it('says silent, too quiet, good or too loud', () => {
    expect([-Infinity, -30, -12, -1].map(inputAdvice)).toEqual(['silent', 'quiet', 'good', 'loud'])
  })
})
