import { describe, expect, it } from 'vitest'
import { detectKey } from '../src/studio/key'

const SR = 22050

/** Notes with overtones: start in seconds, length, MIDI note. */
function play(notes: [number, number, number][], seconds: number, cents = 0) {
  const out = new Float32Array(seconds * SR)
  for (const [start, length, midi] of notes) {
    const hz = 440 * 2 ** ((midi - 69 + cents / 100) / 12)
    const from = Math.round(start * SR)
    for (let i = 0; i < length * SR && from + i < out.length; i++) {
      const t = i / SR
      const fade = Math.min(1, t * 100, (length - t) * 50)
      for (let h = 1; h <= 5; h++) out[from + i] += (0.08 * fade * Math.sin(2 * Math.PI * hz * h * t)) / h
    }
  }
  return out
}

const chords = (roots: [number, number[]][], shift: number) =>
  roots.flatMap(([root, chord], i) =>
    [root - 12, ...chord.map((n) => root + n)].map((n): [number, number, number] => [i * 1.5, 1.5, 48 + n + shift]),
  )
const MAJOR = [0, 4, 7]
const MINOR = [0, 3, 7]

describe('key', () => {
  it('is found from chords, in major and in minor, whatever the tuning', () => {
    for (const shift of [0, 3, 8]) {
      const major = chords([[0, MAJOR], [5, MAJOR], [7, MAJOR], [0, MAJOR], [9, MINOR], [5, MAJOR], [7, MAJOR], [0, MAJOR]], shift)
      const found = detectKey(play(major, 12, 20), SR)!
      expect([found.key, found.scale]).toEqual([shift, 'major'])
      expect(Math.abs(found.cents - 20)).toBeLessThan(5)
      const minor = chords([[0, MINOR], [5, MINOR], [7, MAJOR], [0, MINOR], [8, MAJOR], [5, MINOR], [7, MAJOR], [0, MINOR]], shift)
      expect(detectKey(play(minor, 12), SR)).toMatchObject({ key: shift, scale: 'minor' })
    }
  }, 30_000) // Six songs to analyse: slow on a busy machine.

  it('is found from a voice alone', () => {
    const tune = [0, 2, 4, 5, 7, 7, 9, 5, 7, 4, 2, 0, 4, 2, -1, 0]
    const notes = tune.map((n, i): [number, number, number] => [i * 0.5, 0.5, 62 + n])
    expect(detectKey(play(notes, 8), SR)).toMatchObject({ key: 2, scale: 'major' })
  })

  it('is not made up from silence', () => {
    expect(detectKey(new Float32Array(SR * 5), SR)).toBeNull()
    expect(detectKey(new Float32Array(10), SR)).toBeNull()
  })
})
