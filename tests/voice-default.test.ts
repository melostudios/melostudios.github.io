import { describe, expect, it } from 'vitest'
import { newProject, newTrack } from '../src/studio/model'
import * as edit from '../src/studio/edit'
import { matchStyle, withDefaultVoice } from '../src/ui/presets'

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
})
