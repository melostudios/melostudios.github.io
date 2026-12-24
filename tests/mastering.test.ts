import { describe, expect, it } from 'vitest'
import { loudness, truePeak } from '../src/audio/loudness'
import { summarize } from '../src/studio/markdown'
import { findMastering, TARGET_LUFS } from '../src/studio/mastering'
import { newProject, parseProject, toStored } from '../src/studio/model'

const tone = (hz: number, seconds: number, level: number, sampleRate = 48000, phase = 0) =>
  Float32Array.from({ length: seconds * sampleRate }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / sampleRate + phase))
const joined = (...parts: Float32Array[]) => Float32Array.from(parts.flatMap((p) => [...p]))

describe('loudness', () => {
  it('gives the values of the standard, at any sample rate', () => {
    for (const sampleRate of [44100, 48000, 96000]) {
      const full = tone(997, 3, 1, sampleRate)
      expect(loudness([full, new Float32Array(full.length)], sampleRate)).toBeCloseTo(-3.01, 1)
      const quiet = tone(997, 3, 10 ** (-23 / 20), sampleRate)
      expect(loudness([quiet, quiet], sampleRate)).toBeCloseTo(-23, 1)
    }
  })

  it('leaves out silences and very quiet parts', () => {
    const loud = tone(997, 6, 10 ** (-23 / 20))
    const song = joined(tone(997, 4, 10 ** (-36 / 20)), loud, new Float32Array(48000 * 5))
    expect(loudness([song, song], 48000)).toBeCloseTo(-23, 0)
    expect(loudness([new Float32Array(48000)], 48000)).toBe(-Infinity)
    expect(loudness([new Float32Array(10)], 48000)).toBe(-Infinity)
  })
})

describe('truePeak', () => {
  it('finds the top of a wave between its samples', () => {
    // A quarter of the sample rate, an eighth of a turn late: samples never go over 0.707.
    const wave = tone(12000, 1, 1, 48000, Math.PI / 4)
    expect(Math.max(...wave)).toBeLessThan(0.708)
    expect(truePeak([wave.map((v, i) => v * Math.min(1, i / 4800, (47999 - i) / 4800))])).toBeCloseTo(1, 1)
    expect(truePeak([Float32Array.of(0, 0.5, 0)])).toBe(0.5)
  })
})

describe('findMastering', () => {
  const song = [tone(997, 3, 0.05)]
  const db = (gain: number) => 20 * Math.log10(gain)

  it('reaches the loudness of music sites, although the limiter takes back a part', async () => {
    let tries = 0
    const start = loudness(song, 48000)
    const found = await findMastering(song, 48000, async (gain) => {
      tries++
      const asked = start + db(gain)
      return asked > -18 ? -18 + (asked + 18) * 0.6 : asked
    })
    expect(Math.abs(found!.loudness - TARGET_LUFS)).toBeLessThan(0.1)
    expect(tries).toBeLessThan(5)
  })

  it('does not crush very dynamic music', async () => {
    const dynamic = song[0].slice()
    dynamic[70000] = 1
    const found = await findMastering([dynamic], 48000, async (gain) => loudness([dynamic], 48000) + db(gain))
    expect(db(found!.gain)).toBeLessThan(5.1)
    expect(found!.loudness).toBeLessThan(TARGET_LUFS)
  })

  it('has nothing to do with silence', async () => {
    expect(await findMastering([new Float32Array(48000)], 48000, async () => 0)).toBeNull()
  })
})

describe('measuring again', () => {
  it('needs one try when the gain of last time still fits', async () => {
    const quiet = tone(1000, 2, 0.1)
    let tries = 0
    const measure = async (gain: number) => {
      tries++
      return loudness([quiet], 48000) + 20 * Math.log10(gain)
    }
    const first = await findMastering([quiet], 48000, measure)
    tries = 0
    expect((await findMastering([quiet], 48000, measure, first!.gain))!.gain).toBeCloseTo(first!.gain, 4)
    expect(tries).toBe(1)
  })
})

describe('a mastered project', () => {
  const mastered = { ...newProject(), mastering: { gain: 2.5, loudness: -14.02 } }

  it('is refused by versions that would lose it, and only then', () => {
    expect(toStored(mastered).version).toBe(7)
    expect(toStored(newProject()).version).toBe(1)
    expect(parseProject(JSON.parse(JSON.stringify(toStored(mastered))))).toEqual(mastered)
    expect(parseProject({ ...mastered, mastering: { gain: 1e9, loudness: 'loud' } }).mastering).toEqual({ gain: 1000, loudness: TARGET_LUFS })
  })

  it('says so in its summary', () => {
    expect(summarize(mastered)).toContain('- Mastering: on, -14.0 LUFS')
  })
})
