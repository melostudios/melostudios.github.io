import { describe, expect, it } from 'vitest'
import * as edit from '../src/studio/edit'
import { newProject, newTrack, parseProject, toStored, type Asset } from '../src/studio/model'
import { addBlock, block, blockCount, refuseTooLong, resample, separateBlock } from '../src/studio/separation/dsp'

const tone = (hz: number, rate: number, length: number, from = 0) =>
  Float32Array.from({ length }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * (i + from)) / rate))
/** Largest difference, away from the ends. */
const gap = (a: Float32Array, b: Float32Array, margin = 200) => {
  let worst = 0
  for (let i = margin; i < Math.min(a.length, b.length) - margin; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]))
  return worst
}
const loudest = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0)

describe('separating a song', () => {
  it('changes the sample rate without moving or coloring the sound', () => {
    for (const rate of [48000, 96000, 22050]) {
      for (const hz of [60, 1000, 9000]) {
        const down = resample(tone(hz, rate, rate), rate, 44100, 44100)
        expect(gap(down, tone(hz, 44100, 44100))).toBeLessThan(0.0005)
      }
    }
  })

  it('gives a block back unchanged when everything is voice', async () => {
    for (const rate of [44100, 48000]) {
      const { from, to, start, end } = block(3, rate)
      const channels = [tone(440, rate, to - from, from), tone(7000, rate, to - from, from)]
      const [voice] = await separateBlock(channels, rate, async (m) => new Float32Array(m.length).fill(1))
      expect(voice.map((c) => c.length)).toEqual([end - start, end - start])
      expect(gap(voice[0], tone(440, rate, end - start, start), 0)).toBeLessThan(0.0005)
      expect(gap(voice[1], tone(7000, rate, end - start, start), 0)).toBeLessThan(0.0005)
    }
  })

  it('treats left and right separately', async () => {
    const { from, to } = block(0, 44100)
    const same = tone(440, 44100, to - from)
    const [[left, right]] = await separateBlock([same, same], 44100, async (m) => new Float32Array(m.length).fill(1, 0, m.length / 2))
    expect(loudest(left)).toBeGreaterThan(0.49)
    expect(loudest(right)).toBeLessThan(1e-6)
  })

  it('gives one part for each mask of the network, without touching the others', async () => {
    const { from, to } = block(0, 44100)
    const same = tone(440, 44100, to - from)
    // Three masks, as the network of drums and bass gives them: everything, nothing, everything.
    const parts = await separateBlock([same, same], 44100, async (m) => {
      const masks = new Float32Array(3 * m.length).fill(1)
      masks.fill(0, m.length, 2 * m.length)
      return masks
    })
    expect(parts).toHaveLength(3)
    expect(loudest(parts[0][0])).toBeGreaterThan(0.49)
    expect(loudest(parts[1][0])).toBeLessThan(1e-6)
    expect(gap(parts[2][0], parts[0][0], 0)).toBe(0)
  })

  it('joins the blocks without a gap or a bump, whatever the length', () => {
    for (const rate of [44100, 48000]) {
      for (const seconds of [0.02, 9.99, 10, 10.03, 31.7]) {
        const song = new Float32Array(Math.round(seconds * rate))
        const count = blockCount(song.length, rate)
        for (let i = 0; i < count; i++) {
          const { start, end } = block(i, rate)
          addBlock(song, new Float32Array(end - start).fill(1), i, count, rate)
        }
        expect(song.every((v) => Math.abs(v - 1) < 1e-6)).toBe(true)
      }
    }
  })
})

describe('a separated song in the project', () => {
  const asset = (id: string): Asset => ({ id, name: id, type: 'audio/wav', duration: 10 })
  const song = { ...newTrack('Song'), gain: 0.7, solo: true }
  let project = edit.addTrack(edit.addTrack(newProject(), song), newTrack('Voice'))
  project = edit.addClip(edit.addAsset(project, asset('a')), song.id, { assetId: 'a', start: 2, offset: 1, duration: 4, fadeIn: 0.5 })
  project = edit.addClip(edit.addAsset(project, asset('b')), song.id, { assetId: 'b', start: 8 })
  const parts: edit.SeparatedAssets = new Map([['a', { voice: asset('av'), instruments: asset('ai') }]])
  const next = edit.addSeparated(project, song.id, parts)

  it('puts both parts under the song, in the same place, and mutes the song', () => {
    expect(next.tracks.map((t) => t.name)).toEqual(['Song', 'Song (voice)', 'Song (instruments)', 'Voice'])
    const [original, voice, instruments] = next.tracks
    expect([original.muted, original.solo, voice.muted, voice.solo, voice.gain]).toEqual([true, false, false, true, 0.7])
    expect(voice.clips[0]).toMatchObject({ assetId: 'av', start: 2, offset: 1, duration: 4, fadeIn: 0.5 })
    expect(instruments.clips[0]).toMatchObject({ assetId: 'ai', start: 2, offset: 1, duration: 4, fadeIn: 0.5 })
    expect(Object.keys(next.assets)).toEqual(expect.arrayContaining(['a', 'av', 'ai']))
  })

  it('keeps audio added meanwhile with the instruments', () => {
    expect(next.tracks[1].clips).toHaveLength(1)
    expect(next.tracks[2].clips[1]).toMatchObject({ assetId: 'b', start: 8 })
  })

  it('keeps the key of the song, and corrects only the voice', () => {
    const tuned = edit.updateTrack(edit.setKey(project, { key: 9, scale: 'minor', cents: 12 }), song.id, { tune: { ...song.tune, key: 9, scale: 'minor', cents: 12, on: true } })
    const [, voice, instruments] = edit.addSeparated(tuned, song.id, parts).tracks
    expect(voice.tune).toMatchObject({ key: 9, scale: 'minor', cents: 12, on: true })
    expect(instruments.tune).toMatchObject({ key: 9, scale: 'minor', cents: 12, on: false })
  })

  it('keeps the curves of the song on every part', () => {
    const points = [{ time: 0, value: 1 }, { time: 4, value: 0 }]
    const [, voice, instruments] = edit.addSeparated(edit.setPoints(project, song.id, 'volume', points), song.id, parts).tracks
    expect([voice.automation, instruments.automation]).toEqual([{ volume: points }, { volume: points }])
  })

  it('adds four tracks for voice, drums, bass and the rest, and marks the project for newer versions', () => {
    const four: edit.SeparatedAssets = new Map([['a', { voice: { ...asset('v'), stem: 'voice' }, drums: { ...asset('d'), stem: 'drums' }, bass: { ...asset('bs'), stem: 'bass' }, other: { ...asset('o'), stem: 'other' } }]])
    const made = edit.addSeparated(project, song.id, four)
    expect(made.tracks.map((t) => t.name)).toEqual(['Song', 'Song (voice)', 'Song (drums)', 'Song (bass)', 'Song (other)', 'Voice'])
    expect(made.tracks.slice(1, 5).map((t) => t.icon)).toEqual(['voice', 'drums', 'bass', 'audio'])
    // Audio added meanwhile goes with the rest.
    expect(made.tracks.slice(1, 5).map((t) => t.clips.length)).toEqual([1, 1, 1, 2])
    expect(toStored(made).version).toBe(9)
    expect(parseProject(JSON.parse(JSON.stringify(toStored(made)))).assets.d.stem).toBe('drums')
    expect(toStored(next).version).toBeLessThan(9)
  })

  it('remembers which part is which', () => {
    const saved = JSON.parse(JSON.stringify(edit.addAsset(edit.addAsset(project, { ...asset('v'), stem: 'voice' }), { ...asset('x'), stem: 'flute' as 'voice' })))
    const clips = [{ ...project.tracks[0].clips[0], id: 'v1', assetId: 'v', start: 20 }, { ...project.tracks[0].clips[0], id: 'x1', assetId: 'x', start: 30 }]
    saved.tracks[1].clips = clips
    const read = parseProject(saved)
    expect([read.assets.v.stem, read.assets.x.stem, read.assets.a.stem]).toEqual(['voice', undefined, undefined])
  })

  it('says so when the song is gone', () => {
    expect(() => edit.addSeparated(edit.removeTrack(project, song.id), song.id, parts)).toThrow('deleted')
  })
})

describe('the length of a song', () => {
  it('counts all the sounds of the track', () => {
    expect(() => refuseTooLong([900])).not.toThrow()
    expect(() => refuseTooLong([901])).toThrow('15 minutes')
    expect(() => refuseTooLong([500, 401])).toThrow('15 minutes')
  })
})
