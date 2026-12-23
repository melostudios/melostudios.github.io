import type { Note } from './notes'

export interface MidiTrack {
  name: string
  notes: Note[]
  /** Played on the channel reserved for drums. */
  drums: boolean
}

export interface MidiFile {
  /** Tempo at the start, or null if the file does not say. Later changes are ignored: a project has one tempo. */
  tempo: number | null
  tracks: MidiTrack[]
}

const DRUM_CHANNEL = 9

/** Reads a standard MIDI file. Times are in beats. One track per channel of each track of the file. */
export function readMidi(data: ArrayBuffer): MidiFile {
  const bytes = new DataView(data)
  let at = 0
  const byte = () => bytes.getUint8(at++)
  const text = (length: number) => {
    let s = ''
    for (let i = 0; i < length; i++) s += String.fromCharCode(byte())
    return s
  }
  /** Numbers stored on one to four bytes. */
  const variable = () => {
    let value = 0
    for (let i = 0; i < 4; i++) {
      const b = byte()
      value = value * 128 + (b & 127)
      if (b < 128) break
    }
    return value
  }

  try {
    if (text(4) !== 'MThd') throw new Error()
    const header = bytes.getUint32(at)
    const format = bytes.getUint16(at + 4)
    const division = bytes.getUint16(at + 8)
    at += 4 + header
    if (format > 1 || division === 0 || division >= 0x8000) throw new Error()

    let tempo: { value: number; tick: number } | null = null
    const tracks: MidiTrack[] = []
    while (at + 8 <= bytes.byteLength) {
      const kind = text(4)
      const length = bytes.getUint32(at)
      at += 4
      const end = Math.min(bytes.byteLength, at + length)
      if (kind !== 'MTrk') {
        at = end
        continue
      }
      let tick = 0
      /** The last command of a channel, which the file may leave out when it does not change. */
      let running = 0
      let name = ''
      const channels = new Map<number, Note[]>()
      const held = new Map<number, { on: { tick: number; strength: number }[]; next: number }>()
      const release = (channel: number, pitch: number) => {
        const key = held.get(channel * 128 + pitch)
        const on = key?.on[key.next]
        if (!key || !on) return
        key.next++
        const notes = channels.get(channel) ?? []
        channels.set(channel, notes)
        notes.push({ pitch, start: on.tick / division, length: (tick - on.tick) / division, strength: on.strength })
      }
      while (at < end) {
        tick += variable()
        const status = bytes.getUint8(at) >= 128 ? byte() : running
        if (status < 0xf0) running = status
        if (status === 0xff) {
          const type = byte()
          const size = variable()
          const next = at + size
          if (type === 3 && !name) name = text(size).trim()
          if (type === 0x51 && size === 3 && (!tempo || tick < tempo.tick)) {
            const micros = (bytes.getUint8(at) << 16) | bytes.getUint16(at + 1)
            if (micros) tempo = { value: 60e6 / micros, tick }
          }
          at = next
          if (type === 0x2f) break
        } else if (status === 0xf0 || status === 0xf7) {
          const size = variable()
          at += size
        } else {
          const channel = status & 15
          const event = status >> 4
          if (event < 8 || event === 15) throw new Error()
          const first = byte()
          const second = event === 12 || event === 13 ? 0 : byte()
          if (event === 9 && second > 0) {
            const key = channel * 128 + first
            const keys = held.get(key) ?? { on: [], next: 0 }
            held.set(key, keys)
            keys.on.push({ tick, strength: second / 127 })
          } else if (event === 8 || event === 9) release(channel, first)
        }
      }
      // Notes left on last until the end of the track.
      for (const [key, { on }] of held) for (const _ of on) release(Math.floor(key / 128), key % 128)
      at = end
      for (const [channel, notes] of channels) {
        tracks.push({ name, drums: channel === DRUM_CHANNEL, notes: notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch) })
      }
    }
    return { tempo: tempo?.value ?? null, tracks }
  } catch {
    throw new Error('This MIDI file cannot be read.')
  }
}
