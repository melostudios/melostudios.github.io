import { describe, expect, it } from 'vitest'
import { agreeing, alignTake, findProbe, makeProbe, median } from '../src/audio/dsp'
import { encodeWav } from '../src/audio/wav'
import { computePeaks } from '../src/studio/peaks'

const SR = 48000

describe('findProbe', () => {
  const probe = makeProbe(SR)
  const noise = (level: number) => new Float32Array(SR).map(() => (Math.random() - 0.5) * 2 * level)

  it('locates an inverted probe quieter than the noise', () => {
    const signal = noise(0.15)
    probe.forEach((v, i) => (signal[5000 + 1234 + i] -= v * 0.1))
    const match = findProbe(signal, probe, 5000, 20000, SR)
    expect(Math.abs(match.lag - 1234)).toBeLessThanOrEqual(2)
    expect(match.clarity).toBeGreaterThan(10)
  })

  it('takes the sound that came straight, not a louder one from a wall', () => {
    const signal = noise(0.001)
    for (const [at, level] of [[1000, 0.2], [1300, 0.28], [1800, 0.2]]) probe.forEach((v, i) => (signal[at + i] += v * level))
    expect(Math.abs(findProbe(signal, probe, 0, 28800, SR).lag - 1000)).toBeLessThanOrEqual(2)
  })

  it('is not sure of anything when nothing was played', () => {
    expect(findProbe(noise(0.1), probe, 0, 28800, SR).clarity).toBeLessThan(10)
    expect(findProbe(new Float32Array(SR), probe, 0, 28800, SR).clarity).toBe(0)
  })
})

it('keeps the values that agree', () => {
  expect(agreeing([50, 312, 50.4, 7, 49.5, 51], 2)).toEqual([49.5, 50, 50.4, 51])
  expect(agreeing([], 2)).toEqual([])
})

describe('alignTake', () => {
  it('moves the take earlier by the latency', () => {
    expect([...alignTake(Float32Array.of(0, 0, 1, 2, 3), 2, 4)]).toEqual([1, 2, 3, 0])
  })
  it('delays the take for a negative shift', () => {
    expect([...alignTake(Float32Array.of(1, 2, 3), -2, 5)]).toEqual([0, 0, 1, 2, 3])
  })
})

it('median handles even and odd counts', () => {
  expect(median([3, 1, 2])).toBe(2)
  expect(median([4, 1, 2, 3])).toBe(2.5)
})

it('writes 32-bit WAV sample for sample, alone or interleaved', () => {
  const [left, right] = [Float32Array.of(0, 0.1, -2), Float32Array.of(1, -0.3, 1e-9)]
  const mono = new DataView(encodeWav([left], SR, 32))
  const stereo = new DataView(encodeWav([left, right], SR, 32))
  left.forEach((v, i) => {
    expect(mono.getFloat32(44 + i * 4, true)).toBe(v)
    expect(stereo.getFloat32(44 + i * 8, true)).toBe(v)
    expect(stereo.getFloat32(48 + i * 8, true)).toBe(right[i])
  })
})

it('draws the lowest and highest points of both channels', () => {
  const [left, right] = [new Float32Array(600), new Float32Array(600)]
  left[10] = 0.5
  right[20] = -0.7
  right[599] = 0.9
  const { data } = computePeaks({ length: 600, numberOfChannels: 2, sampleRate: SR, getChannelData: (c: number) => [left, right][c] } as AudioBuffer)
  expect([...data]).toEqual([-0.7, 0.5, 0, 0, 0, 0.9].map(Math.fround))
})

it('encodes 24-bit WAV, clipping out-of-range samples', () => {
  const view = new DataView(encodeWav([Float32Array.of(0, 1, -2)], SR))
  expect(view.byteLength).toBe(44 + 9)
  expect(view.getUint32(24, true)).toBe(SR)
  const sample = (i: number) => view.getUint16(44 + i * 3, true) | (view.getInt8(46 + i * 3) << 16)
  expect([sample(0), sample(1), sample(2)]).toEqual([0, 0x7fffff, -0x7fffff])
})
