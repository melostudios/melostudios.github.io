import { describe, expect, it } from 'vitest'
import { readMidi } from '../src/studio/midi'
import { addNotes, changeNotes, INSTRUMENTS, newPart, parsePart, removeNotes, renderPart, resizePart, updatePart, type Instrument, type Note } from '../src/studio/notes'

const RATE = 48000
const note = (pitch: number, start: number, length = 1, strength = 1): Note => ({ pitch, start, length, strength })
const noteSound = (instrument: Instrument, pitch: number, seconds: number, rate: number) =>
  renderPart({ instrument, length: 16, notes: [note(pitch, 0, 2 * seconds)] }, 120, rate)
const loudest = (x: Float32Array, from = 0, to = x.length) => x.subarray(from, to).reduce((m, v) => Math.max(m, Math.abs(v)), 0)

/** How strongly a frequency is present, by correlation. */
function strengthAt(x: Float32Array, hz: number) {
  let re = 0
  let im = 0
  x.forEach((v, i) => {
    re += v * Math.cos((2 * Math.PI * hz * i) / RATE)
    im += v * Math.sin((2 * Math.PI * hz * i) / RATE)
  })
  return Math.hypot(re, im)
}

/** The sampler plays somebody's own sound: it has its own tests. */
const SYNTHS = INSTRUMENTS.filter((i) => i !== 'sample')

describe('instruments', () => {
  it('stay clean and at a comfortable level from the lowest to the highest key', () => {
    for (const instrument of SYNTHS) {
      for (const pitch of [21, 48, 60, 84, 108]) {
        const x = noteSound(instrument, pitch, 0.5, RATE)
        expect(x.every(Number.isFinite), `${instrument} ${pitch}`).toBe(true)
        expect(loudest(x), `${instrument} ${pitch}`).toBeGreaterThan(0.02)
        expect(loudest(x), `${instrument} ${pitch}`).toBeLessThan(0.9)
        expect(Math.abs(x.at(-1)!), `${instrument} ${pitch}`).toBeLessThan(1e-4)
      }
    }
  })

  it('leave room for a voice, even with both hands on the keys', () => {
    for (const instrument of SYNTHS) {
      const chord = renderPart({ ...newPart(8), instrument, notes: [48, 55, 60, 64, 67].map((p) => note(p, 0, 4, 0.8)) }, 120, RATE)
      expect(loudest(chord), instrument).toBeLessThan(0.75)
    }
  })

  it('play in tune, within 6 cents', () => {
    for (const instrument of SYNTHS) {
      for (const pitch of [48, 60, 72]) {
        const x = noteSound(instrument, pitch, 1.5, RATE).subarray(0.3 * RATE, 1.3 * RATE)
        const hz = 440 * 2 ** ((pitch - 69) / 12)
        const cents = Array.from({ length: 21 }, (_, i) => 3 * (i - 10))
        const best = cents.reduce((a, b) => (strengthAt(x, hz * 2 ** (b / 1200)) > strengthAt(x, hz * 2 ** (a / 1200)) ? b : a))
        expect(Math.abs(best), `${instrument} ${pitch}: ${best} cents`).toBeLessThanOrEqual(6)
      }
    }
  }, 30000)
})

describe('parts', () => {
  it('are updated note by note, with the same result as from scratch', () => {
    const notes = Array.from({ length: 200 }, (_, i) => note(40 + (i % 40), i / 8, 0.5))
    const before = addNotes({ ...newPart(32), instrument: 'pad' }, notes)
    const after = changeNotes(before, [before.notes[20]], (n) => ({ ...n, pitch: 90, start: 3 }))
    const sound = renderPart(before, 120, RATE)
    expect(updatePart(sound, before, after, 120, RATE)).toBe(true)
    const wanted = renderPart(after, 120, RATE)
    expect(sound.length).toBe(wanted.length)
    expect(loudest(sound.map((v, i) => v - wanted[i]))).toBeLessThan(1e-6)
    expect(updatePart(sound, after, { ...after, instrument: 'bass' }, 120, RATE)).toBe(false)
  })

  it('play each note on time', () => {
    const x = renderPart(addNotes(newPart(4), [note(60, 1), note(64, 3)]), 120, RATE)
    expect(loudest(x, 0, RATE / 2)).toBe(0)
    expect(loudest(x, RATE / 2, RATE / 2 + 960)).toBeGreaterThan(0.05)
  })

  it('never hold the same key twice', () => {
    const part = addNotes(addNotes(newPart(), [note(60, 0, 4)]), [note(60, 1, 1)])
    expect(part.notes).toEqual([note(60, 0, 1), note(60, 1, 1)])
    expect(addNotes(part, [note(60, 0, 8)]).notes).toEqual([note(60, 0, 8)])
  })

  it('move, remove and repeat', () => {
    const part = addNotes(newPart(4), [note(60, 0), note(62, 1)])
    expect(changeNotes(part, [part.notes[0]], (n) => ({ ...n, start: 3.5, pitch: 65 })).notes).toEqual([note(62, 1), note(65, 3.5, 0.5)])
    expect(removeNotes(part, [note(60, 0)]).notes).toEqual([note(62, 1)])
    expect(resizePart(part, 8).notes.map((n) => n.start)).toEqual([0, 1, 4, 5])
    expect(resizePart(resizePart(part, 8), 4)).toEqual(part)
  })

  it('survive saving, and damaged files', () => {
    const part = { ...addNotes(newPart(), [note(60, 2, 0.5, 0.7)]), instrument: 'pad' as const }
    expect(parsePart(JSON.parse(JSON.stringify(part)))).toEqual(part)
    expect(parsePart('x')).toEqual(newPart())
    const odd = parsePart({ length: 1e9, instrument: 'constructor', notes: [{ pitch: 1e9, start: -4, length: 1e12, strength: 9 }, null, { start: NaN }] })
    expect(odd.length).toBe(2048)
    expect(odd.notes).toContainEqual(note(108, 0, 2048))
  })
})

describe('long songs', () => {
  const many = Array.from({ length: 20000 }, (_, i) => note(40 + (i % 40), Math.floor(i / 40) * 2 + (i % 7) / 8, 0.5))

  it('are read, changed and saved at once', () => {
    const from = performance.now()
    const part = addNotes(newPart(2048), many)
    expect(part.notes).toHaveLength(20000)
    expect(changeNotes(part, part.notes, (n) => ({ ...n, pitch: n.pitch + 1 })).notes).toHaveLength(20000)
    expect(parsePart(JSON.parse(JSON.stringify(part)))).toEqual(part)
    expect(resizePart({ ...part, length: 1 }, 2048).notes.length).toBeLessThanOrEqual(20000)
    expect(performance.now() - from).toBeLessThan(2000)
  })

  it('take only the memory of what is played', () => {
    const drone = { ...newPart(2048), instrument: 'organ' as const, notes: [note(60, 0, 2048)] }
    const x = renderPart(drone, 60, RATE, 20)
    expect(x.length).toBeLessThan(21 * RATE)
    expect(loudest(x, 19 * RATE, 20 * RATE)).toBeGreaterThan(0.05)
    // A key is held for half a minute at most.
    expect(loudest(renderPart(drone, 60, RATE, 40), 31 * RATE)).toBe(0)
  })
})

describe('MIDI files', () => {
  const chunk = (kind: string, bytes: number[]) => [...[...kind].map((c) => c.charCodeAt(0)), 0, bytes.length >> 16, (bytes.length >> 8) & 255, bytes.length & 255, ...bytes]
  const file = (...tracks: number[][]) =>
    new Uint8Array([...chunk('MThd', [0, 1, 0, tracks.length, 0, 96]), ...tracks.flatMap((t) => chunk('MTrk', t))]).buffer
  const end = [0, 0xff, 0x2f, 0]

  it('gives the tempo, and the notes in beats', () => {
    const midi = readMidi(file(
      [0, 0xff, 0x51, 3, 0x09, 0x27, 0xc0, ...end],
      // Running status, a note off written as a silent note on, and a wait on two bytes.
      [0, 0xff, 3, 4, 66, 97, 115, 115, 0, 0x90, 60, 127, 96, 60, 0, 0x81, 0x40, 64, 127, 48, 64, 0, ...end],
      [0, 0x99, 36, 100, 24, 0x89, 36, 0, ...end],
    ))
    expect(midi.tempo).toBeCloseTo(100)
    expect(midi.tracks).toHaveLength(2)
    expect(midi.tracks[0]).toEqual({ name: 'Bass', drums: false, notes: [note(60, 0, 1), note(64, 3, 0.5)] })
    expect(midi.tracks[1].drums).toBe(true)
  })

  it('skips what is not a note, and still finds the notes', () => {
    const midi = readMidi(file([
      0, 0xf0, 5, 0x7e, 0x7f, 9, 1, 0xf7, // A reset, at the head of many files.
      0, 0x90, 60, 127,
      0, 0xff, 1, 2, 72, 105, // Words, in the middle of notes that do not repeat their command.
      96, 60, 0, 0, 64, 127, 96, 64, 0, ...end,
    ]))
    expect(midi.tracks[0].notes).toEqual([note(60, 0, 1), note(64, 1, 1)])
  })

  it('reads a key pressed thousands of times', () => {
    const from = performance.now()
    const bytes: number[] = [0, 0x90]
    for (let i = 0; i < 60000; i++) bytes.push(...(i ? [0] : []), 60, 127)
    expect(readMidi(file([...bytes, ...end])).tracks[0].notes).toHaveLength(60000)
    expect(performance.now() - from).toBeLessThan(1000)
  })

  it('refuses anything else in plain words, and never hangs', () => {
    expect(() => readMidi(new ArrayBuffer(3))).toThrow('cannot be read')
    expect(() => readMidi(new TextEncoder().encode('MThd not a midi file at all').buffer as ArrayBuffer)).toThrow('cannot be read')
    const good = new Uint8Array(file([0, 0x90, 60, 127, 96, 0x80, 60, 0, ...end]))
    for (let i = 0; i < good.length; i++) {
      for (const v of [0, 0x7f, 0x80, 0xff]) {
        const bad = good.slice()
        bad[i] = v
        try { readMidi(bad.buffer) } catch (e) { expect((e as Error).message).toContain('cannot be read') }
      }
    }
  })
})
