import { describe, expect, it } from 'vitest'
import source from '../src/studio/live-tune.worklet.js?raw'
import { findPitch, SCALES } from '../src/studio/tune'

const SR = 48000

interface Processor {
  port: { onmessage: (e: { data: unknown }) => void }
  process: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean
  delay: number
}

/** Runs the audio worklet outside a browser, block by block. */
function live(voice: Float32Array, settings: object, onBlock?: (p: Processor) => void): Float32Array {
  let Live!: new () => Processor
  class Base {
    port = {}
  }
  new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', source)(Base, (_: string, c: typeof Live) => (Live = c), SR)
  const node = new Live()
  node.port.onmessage({ data: { notes: SCALES.major, amount: 1, speedMs: 20, cents: 0, ...settings } })
  const out = new Float32Array(voice.length)
  for (let at = 0; at + 128 <= voice.length; at += 128) {
    node.process([[voice.subarray(at, at + 128)]], [[out.subarray(at, at + 128)]])
    onBlock?.(node)
  }
  return out
}

/** A vowel with overtones; `pitch` gives the MIDI note at a time. */
function sing(seconds: number, pitch: (t: number) => number): Float32Array {
  const out = new Float32Array(seconds * SR)
  let phase = 0
  for (let i = 0; i < out.length; i++) {
    const f = 440 * 2 ** ((pitch(i / SR) - 69) / 12)
    phase += (2 * Math.PI * f) / SR
    for (let h = 1; h * f < 5000; h++) out[i] += (0.15 * Math.sin(h * phase + h * h)) / h * (1 + 2 * Math.exp(-(((h * f - 700) / 200) ** 2)))
  }
  return out
}
const settled = (v: Float32Array) => {
  const p = [...findPitch(v, SR).subarray(80, 180)].filter((x) => x > 0)
  return { mean: p.reduce((a, b) => a + b, 0) / p.length, spread: Math.max(...p) - Math.min(...p), count: p.length }
}

describe('live pitch correction', () => {
  it('brings low and high voices to the right note, with a short delay', () => {
    for (const [sung, right] of [[42.7, 43], [47.6, 48], [57.3, 57], [64.4, 64], [71.7, 72], [76.35, 76]]) {
      let longest = 0
      const out = live(sing(1, () => sung), {}, (p) => (longest = Math.max(longest, p.delay)))
      const { mean, spread, count } = settled(out)
      const period = SR / (440 * 2 ** ((sung - 69) / 12))
      expect(count).toBeGreaterThan(95)
      expect(Math.abs(mean - right)).toBeLessThan(0.04)
      expect(spread).toBeLessThan(0.12)
      expect(longest).toBeLessThan(period + 40)
    }
  })

  it('makes no clicks when it jumps', () => {
    const voice = sing(1, () => 57.4)
    const step = (v: Float32Array) => v.reduce((m, x, i) => (i ? Math.max(m, Math.abs(x - v[i - 1])) : 0), 0)
    expect(step(live(voice, {}))).toBeLessThan(1.15 * step(voice))
  })

  it('leaves breath, silence and a voice without a key alone', () => {
    let seed = 3
    const noise = Float32Array.from({ length: SR }, () => ((seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5) * 0.2)
    for (const [sound, settings] of [[noise, {}], [sing(1, () => 57.4), { notes: null }]] as const) {
      const out = live(sound, settings)
      for (let i = 16; i < SR - 128; i++) expect(out[i]).toBe(sound[i - 16])
    }
  })

  it('follows a melody and its vibrato', () => {
    const vibrato = (t: number) => 60.3 + 0.4 * Math.sin(2 * Math.PI * 5.5 * t)
    const flat = settled(live(sing(1, vibrato), { speedMs: 0 }))
    const natural = settled(live(sing(1, vibrato), { speedMs: 150 }))
    expect(flat.spread).toBeLessThan(0.45)
    expect(natural.spread).toBeGreaterThan(0.5)
    expect(Math.abs(natural.mean - 60)).toBeLessThan(0.1)
  })
})
