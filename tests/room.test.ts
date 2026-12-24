import { describe, expect, it } from 'vitest'
import * as edit from '../src/studio/edit'
import { effectsTail } from '../src/studio/mixer'
import { defaultEffects, newProject, newTrack, parseProject, toStored } from '../src/studio/model'

const echo = (seconds: number, on = true) => ({ ...defaultEffects(), reverb: 0.2, delay: { on, seconds, feedback: 0.3, mix: 0.2 } })
const p = [echo(0.5), echo(0.25), echo(0.75, false)].reduce((q, effects, i) => edit.addTrack(q, { ...newTrack(`${i}`), id: `${i}`, effects }), newProject())

describe('the room and the echo of a song', () => {
  it('keeps the room, in a format older pages refuse, and nothing for the studio', () => {
    const hall = edit.setRoom(p, 'hall')
    expect(toStored(hall).version).toBe(13)
    expect(parseProject(JSON.parse(JSON.stringify(toStored(hall)))).room).toBe('hall')
    expect(toStored(edit.setRoom(hall, 'studio'))).toEqual(toStored(p))
  })

  it('lets the tail of an export last as long as the room', () => {
    expect(effectsTail(edit.setRoom(p, 'hall'))).toBeGreaterThan(effectsTail(p))
  })

  it('gives the time of one echo to the others that are on', () => {
    expect(edit.shareEcho(p, '0').tracks.map((t) => t.effects.delay.seconds)).toEqual([0.5, 0.5, 0.75])
  })
})
