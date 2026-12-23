import { describe, expect, it } from 'vitest'
import { encodeWav } from '../src/audio/wav'
import { aiIn, aiStatement } from '../src/studio/ai'
import * as edit from '../src/studio/edit'
import { summarize } from '../src/studio/markdown'
import { isAudible, newProject, newTrack, parseProject, toStored } from '../src/studio/model'

/** A song from 0 to 10 s, and its voice, separated, from 20 to 30 s. */
function song() {
  let p = newProject()
  for (const [id, start, stem] of [['song', 0, undefined], ['sung', 20, 'voice']] as const) {
    const track = newTrack(id)
    p = edit.addClip(edit.addTrack(edit.addAsset(p, { id, name: id, type: 'audio/wav', duration: 10, ...(stem && { stem }) }), track), track.id, { assetId: id, start })
  }
  return p
}

describe('use of AI', () => {
  it('is told only for what is heard', () => {
    const p = song()
    const [whole, sung] = p.tracks
    expect(aiIn(p)).toEqual(['separation'])
    expect(aiIn(p, (t) => t === whole)).toEqual([])
    expect(aiIn(p, undefined, { start: 0, end: 20 })).toEqual([])
    expect(aiIn(p, undefined, { start: 15, end: 25 })).toEqual(['separation'])
    const muted = edit.updateTrack(p, sung.id, { muted: true })
    expect(aiIn(muted, (t) => isAudible(muted, t))).toEqual([])
  })
  it('is still known after saving', () => {
    expect(aiIn(parseProject(JSON.parse(JSON.stringify(toStored(song())))))).toEqual(['separation'])
  })
  it('is named in the statement and the summary, and never mentioned without reason', () => {
    expect(aiStatement([])).toBeUndefined()
    expect(aiStatement(['separation'])).toMatch(/^AI use in Melo Studios: .*Spleeter.*generated no music/)
    expect(aiStatement(['separation'])).toMatch(/^[ -~]+$/)
    expect(summarize(song()).match(/- AI: .*Spleeter/g)).toHaveLength(1)
  })
})

describe('comment of a WAV file', () => {
  it.each([16, 24, 32] as const)('follows the sound, %i-bit', (depth) => {
    const sound = [new Float32Array(3).fill(0.5)] // An odd number of bytes in 24-bit.
    const plain = new Uint8Array(encodeWav(sound, 48000, depth))
    const said = encodeWav(sound, 48000, depth, 'Hello')
    const view = new DataView(said)
    const text = new TextDecoder('latin1').decode(said)
    expect(view.getUint32(4, true)).toBe(said.byteLength - 8)
    expect(view.getUint32(40, true)).toBe(plain.length - 44)
    const at = text.indexOf('LIST')
    expect(at % 2).toBe(0)
    expect(at + 8 + view.getUint32(at + 4, true)).toBe(said.byteLength)
    expect(text.slice(at + 8, at + 16)).toBe('INFOICMT')
    expect(text.slice(at + 20, at + 20 + view.getUint32(at + 16, true))).toBe('Hello\0')
  })
})
