import { describe, expect, it } from 'vitest'
import { calibrate } from '../src/audio/calibration'
import { makeProbe } from '../src/audio/dsp'
import type { Microphone } from '../src/audio/microphone'

const SR = 8000

/** A microphone that hears every test sound, each one late by what `lag` says, in milliseconds. */
function microphone(lag: (n: number) => number) {
  const probe = makeProbe(SR)
  let n = 0
  const ctx = {
    sampleRate: SR, currentTime: 0, destination: {},
    createBuffer: (_: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
    createBufferSource: () => ({ connect: (to: unknown) => to, start: () => {}, stop: () => {} }),
    createGain: () => ({ gain: { value: 1 }, connect: () => {} }),
  }
  return {
    ctx, slipped: 0, stop: () => {},
    record: async (start: number, end: number) => {
      const samples = new Float32Array(end - start)
      for (const at of [0, 0.74, 1.41, 2.19]) {
        const from = Math.round(at * SR) + Math.round((lag(n++) / 1000) * SR)
        samples.set(probe.subarray(0, samples.length - from), from)
      }
      return { samples, slippedBefore: 0 }
    },
  } as unknown as Microphone
}

describe('measuring the delay', () => {
  it('finds a steady delay at once', async () => {
    expect((await calibrate(microphone(() => 120))).latencyMs).toBeCloseTo(120, 0)
  })

  it('takes the middle of a delay that wavers by a few milliseconds, as on a phone', async () => {
    const found = await calibrate(microphone((n) => 120 + [0, 4, 8, 3][n % 4]))
    expect(Math.abs(found.latencyMs - 124)).toBeLessThan(3)
  })

  it('refuses a delay that wanders widely, and says by how much', async () => {
    await expect(calibrate(microphone((n) => 100 + (n % 8) * 40))).rejects.toThrow(/\(\d+ ms apart\)/)
  })
})
