import { describe, expect, it } from 'vitest'
import { addMelody } from '../src/studio/edit'
import { findMelody } from '../src/studio/melody'
import { newProject, newTrack } from '../src/studio/model'
import { newPart, renderPart, snapNotes, type Instrument, type Note } from '../src/studio/notes'

const SR = 44100
type Sung = [pitch: number, start: number, length: number]

/** Sings notes like a person: reached from below, with vibrato, not perfectly in tune. "l" starts a note softly, "t" cuts the sound. */
function sing(notes: Sung[], { flat = 0, vibrato = 0.4, say = 'l' } = {}): Float32Array {
  const last = notes.at(-1)!
  const out = new Float32Array((last[1] + last[2] + 0.3) * SR)
  let phase = 0
  for (const [k, [pitch, start, length]] of notes.entries()) {
    const wrong = -flat + 0.15 * Math.sin(k * 5)
    const silence = say === 't' ? 0.06 : 0
    for (let i = 0; i < length * SR; i++) {
      const t = i / SR
      const left = length - t
      const hz = 440 * 2 ** ((pitch + wrong - 1.5 * Math.exp(-t / 0.05) + vibrato * Math.min(1, t / 0.3) * Math.sin(35 * t) - 69) / 12)
      phase += (2 * Math.PI * hz) / SR
      const level = Math.min(1, 0.2 + t / 0.05) * Math.min(1, t / 0.005) * (left < silence ? 0 : Math.min(1, 0.2 + (left - silence) / 0.04, (left - silence) / 0.005))
      for (let h = 1; h * hz < 4000; h++) out[Math.round(start * SR) + i] += (0.1 * level * Math.sin(h * phase + h * h)) / h
    }
  }
  return out
}

const TUNE: Sung[] = [[60, 0.3, 0.5], [60, 0.8, 0.5], [67, 1.3, 0.5], [67, 1.8, 0.5], [69, 2.3, 0.25], [71, 2.55, 0.25], [67, 2.8, 1], [65, 4.2, 0.5], [64, 4.7, 0.8]]

function expectNotes(sound: Float32Array, expected: Sung[], late = 0.05) {
  const { notes } = findMelody(sound, SR)
  expect(notes.map((n) => n.pitch)).toEqual(expected.map(([pitch]) => pitch))
  notes.forEach((n, i) => expect(Math.abs(n.start - expected[i][1])).toBeLessThan(late))
  return notes
}

describe('writing down a melody', () => {
  it('finds the notes of a voice, at the right time', () => {
    const notes = expectNotes(sing(TUNE), TUNE)
    notes.forEach((n, i) => expect(Math.abs(n.length - TUNE[i][2])).toBeLessThan(0.1))
    expectNotes(sing(TUNE, { say: 't' }), TUNE)
  })

  it('works for low and high voices', () => {
    for (const shift of [-19, 12]) {
      const moved = TUNE.map(([p, s, l]): Sung => [p + shift, s, l])
      expectNotes(sing(moved), moved)
    }
  })

  it('understands a singer who is out of tune, or has a wide vibrato', () => {
    expectNotes(sing(TUNE, { flat: 0.2 }), TUNE) // With its slides, this voice is then almost half a semitone low.
    expectNotes(sing(TUNE, { vibrato: 0.8 }), TUNE)
  })

  it('finds the notes of an instrument', () => {
    const played: Sung[] = [[60, 0.5, 0.5], [64, 1, 0.5], [67, 1.5, 0.5], [65, 2.5, 1], [59, 3.5, 0.5]]
    for (const instrument of ['keys', 'pluck', 'lead'] as Instrument[]) {
      const part = { ...newPart(8), instrument, notes: played.map(([pitch, start, length]) => ({ pitch, start: start * 2, length: length * 2, strength: 0.8 })) }
      expectNotes(renderPart(part, 120, SR), played)
    }
  })

  it('hears nothing in silence or noise, and says when a sound is not a melody', () => {
    expect(findMelody(new Float32Array(SR), SR)).toEqual({ notes: [], clarity: 0 })
    expect(findMelody(new Float32Array(0), SR).notes).toEqual([])
    let seed = 5
    const noise = Float32Array.from({ length: SR }, () => (seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5)
    const heard = findMelody(noise, SR)
    expect(heard.notes).toEqual([])
    expect(heard.clarity).toBeLessThan(0.1)
    expect(findMelody(sing(TUNE), SR).clarity).toBeGreaterThan(0.8)
  })
})

describe('unusual sounds', () => {
  it('reads one very long note', () => {
    // A low sample rate gives as many pitch values, sooner.
    const rate = 4000
    const hum = Float32Array.from({ length: 900 * rate }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / rate))
    const { notes } = findMelody(hum, rate)
    expect(notes.map((n) => n.pitch)).toEqual([57])
    expect(notes[0].length).toBeGreaterThan(890)
  }, 30000)

  it('ignores values that are not numbers', () => {
    const sound = sing(TUNE)
    sound[30000] = NaN
    sound[60000] = Infinity
    const notes = expectNotes(sound, TUNE)
    notes.forEach((n) => expect(n.strength).toBeGreaterThan(0.29))
  })
})

describe('playing it on an instrument', () => {
  it('adds a track under the voice, on a bar, without moving the notes', () => {
    const [voice, other] = [newTrack('Voice'), newTrack('Other')]
    const p = { ...newProject(), tracks: [voice, other] } // 120 BPM: a bar lasts 2 seconds.
    const next = addMelody(p, voice.id, [{ pitch: 60, start: 5.1, length: 0.5, strength: 0.8 }, { pitch: 62, start: 8.2, length: 1, strength: 0.8 }], newTrack('Notes'))
    expect(next.tracks.map((t) => t.name)).toEqual(['Voice', 'Notes', 'Other'])
    const [clip] = next.tracks[1].clips
    const { part } = next.assets[clip.assetId]
    expect([clip.start, clip.duration, part!.length]).toEqual([4, 6, 12])
    expect(part!.notes.map((n) => clip.start + n.start / 2)).toEqual([expect.closeTo(5.1), expect.closeTo(8.2)])
    expect(() => addMelody(p, voice.id, [], newTrack('Notes'))).toThrow()
  })

  it('snaps notes to a grid', () => {
    const note = (pitch: number, start: number, length: number): Note => ({ pitch, start, length, strength: 0.8 })
    const part = { ...newPart(4), notes: [note(60, 0.07, 0.9), note(62, 0.98, 0.05), note(64, 3.95, 0.05)] }
    expect(snapNotes(part, 0.25).notes).toEqual([note(60, 0, 1), note(62, 1, 0.25), note(64, 3.75, 0.25)])
  })
})
