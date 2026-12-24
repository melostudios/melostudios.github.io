import { describe, expect, it } from 'vitest'
import * as edit from '../src/studio/edit'
import { newProject, newTrack } from '../src/studio/model'
import { findTempo } from '../src/studio/tempo'

const SR = 44100
let seed = 5
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647

interface Song { bpm: number; start: number; seconds?: number; swing?: number; beats?: number; loose?: number }

/** Drums, bass and chords: kick on 1 and 3, snare on 2 and 4, hats on eighths, a new chord every bar. */
function song({ bpm, start, seconds = 40, beats = 4, loose = 0, swing = 0 }: Song): Float32Array {
  const out = new Float32Array(seconds * SR)
  const add = (at: number, length: number, sound: (t: number) => number) => {
    const from = Math.round((at + loose * (random() - 0.5)) * SR)
    for (let i = Math.max(0, -from); i < length * SR && from + i < out.length; i++) out[from + i] += sound(i / SR)
  }
  const beat = 60 / bpm
  for (let n = 0; start + n * beat < seconds; n++) {
    const at = start + n * beat
    const inBar = n % beats
    if (inBar === 0 || (beats === 4 && inBar === 2)) add(at, 0.3, (t) => 0.6 * Math.exp(-t * 14) * Math.sin(2 * Math.PI * (50 * t + 4 * (1 - Math.exp(-t * 40)))))
    else add(at, 0.2, (t) => 0.3 * Math.exp(-t * 22) * (random() * 2 - 1))
    for (const half of [0, 0.5 + swing]) add(at + half * beat, 0.04, (t) => 0.1 * Math.exp(-t * 90) * (random() * 2 - 1))
    if (inBar === 0) {
      const root = [110, 87.3, 130.8, 98][(n / beats) % 4]
      add(at, beat * beats, (t) => [1, 1.26, 1.5].reduce((s, r) => s + 0.06 * Math.sin(2 * Math.PI * root * r * 2 * t), 0.15 * Math.sin(2 * Math.PI * root * 0.5 * t)) * Math.min(1, t * 200) * Math.exp(-t * 0.8))
    }
  }
  return out
}
/** Distance to the nearest bar line. */
const off = (found: number, real: number, bar: number) => Math.abs(((((found - real) % bar) + bar * 1.5) % bar) - bar / 2)

describe('finding the tempo', { timeout: 60_000 }, () => {
  it('finds the tempo and the first bar of a produced song', () => {
    for (const s of [{ bpm: 92, start: 0.37 }, { bpm: 120, start: 0 }, { bpm: 128, start: 1.234 }, { bpm: 140, start: 0.8 }, { bpm: 74, start: 0.5 }, { bpm: 103.5, start: 0.21 }, { bpm: 100, start: 0.3, swing: 0.16 }]) {
      const found = findTempo(song(s), SR)!
      expect(found.bpm, JSON.stringify([s, found])).toBeCloseTo(s.bpm, 1)
      expect(off(found.firstBar, s.start, 240 / s.bpm), JSON.stringify([s, found])).toBeLessThan(0.015)
      expect(found.confidence).toBeGreaterThan(0.3)
    }
  })

  it('copes with musicians who are not machines, and with three beats a bar', () => {
    const human = findTempo(song({ bpm: 96, start: 0.4, loose: 0.03 }), SR)!
    expect(Math.abs(human.bpm - 96)).toBeLessThan(0.3)
    const waltz = findTempo(song({ bpm: 110, start: 0.6, beats: 3 }), SR, 3)!
    expect(waltz.bpm).toBeCloseTo(110, 1)
    expect(off(waltz.firstBar, 0.6, 180 / 110)).toBeLessThan(0.015)
  })

  it('does not pretend when there is no beat', () => {
    expect(findTempo(new Float32Array(20 * SR), SR)).toBeNull()
    expect(findTempo(song({ bpm: 120, start: 0, seconds: 3 }), SR)).toBeNull()
    const noise = Float32Array.from({ length: 30 * SR }, () => random() - 0.5)
    const pad = Float32Array.from({ length: 30 * SR }, (_, i) => 0.2 * Math.sin(i / 40) * (1 + 0.5 * Math.sin(i / 90000)))
    for (const sound of [noise, pad]) expect(findTempo(sound, SR)?.confidence ?? 0).toBeLessThan(0.2)
  })
})

describe('lining up the grid', () => {
  const asset = { id: 'a', name: 'Song', type: 'audio/wav', duration: 30 }
  const project = (start: number) => {
    let p = edit.addAsset(edit.addTrack(newProject(), newTrack('Song')), asset)
    p = edit.addClip(p, p.tracks[0].id, { id: 'c', assetId: 'a', start, offset: 0, duration: 20 })
    return { ...p, tempo: 120, lyrics: { language: 'en' as const, lines: [{ text: 'la', at: 3 }, { text: 'lo' }] } }
  }

  it('moves the recording and the words by less than a bar, so that the first one falls on a bar line', () => {
    const p = edit.lineUp(project(0), 'c', 0.3)
    expect(p.tracks[0].clips[0].start).toBeCloseTo(1.7)
    expect(p.lyrics!.lines[0].at).toBeCloseTo(4.7)
    expect(p.loop.start).toBeCloseTo(1.7)
    expect(p.lyrics!.lines[1].at).toBeUndefined()
    expect(edit.lineUp(project(4), 'c', 0.3).tracks[0].clips[0].start).toBeCloseTo(3.7)
  })

  it('leaves a song that is already in place', () => {
    const p = project(2)
    expect(edit.lineUp(p, 'c', 0)).toBe(p)
    expect(edit.lineUp(p, 'gone', 0.5)).toBe(p)
  })
})
