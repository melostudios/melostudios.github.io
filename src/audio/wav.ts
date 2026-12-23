/** Encodes channels as a WAV file: 16-bit (dithered), 24-bit, or 32-bit float (lossless). `comment` is plain ASCII. */
export function encodeWav(channels: Float32Array[], sampleRate: number, depth: 16 | 24 | 32 = 24, comment = ''): ArrayBuffer {
  const count = channels.length
  const frames = channels[0].length
  const bytes = depth / 8
  const dataSize = frames * count * bytes
  // The comment goes after the sound: simple readers expect the sound at byte 44.
  const padding = comment ? dataSize % 2 : 0
  const size = comment.length + 1 // It ends with a zero, and has an even length.
  const noteSize = comment ? 20 + size + (size % 2) : 0
  const total = 44 + dataSize + padding + noteSize
  if (total > 0xffffffff) throw new Error('This audio is too long for a WAV file.')
  const buffer = new ArrayBuffer(total)
  const view = new DataView(buffer)
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))

  text(0, 'RIFF')
  view.setUint32(4, total - 8, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, depth === 32 ? 3 : 1, true)
  view.setUint16(22, count, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * count * bytes, true)
  view.setUint16(32, count * bytes, true)
  view.setUint16(34, depth, true)
  text(36, 'data')
  view.setUint32(40, dataSize, true)
  if (comment) {
    const note = 44 + dataSize + padding
    text(note, 'LIST')
    view.setUint32(note + 4, noteSize - 8, true)
    text(note + 8, 'INFOICMT')
    view.setUint32(note + 16, size, true)
    text(note + 20, comment)
  }

  // A long take is written when the singer stops: copying it whole does not freeze the page.
  if (depth === 32 && count === 1 && LITTLE_ENDIAN) {
    new Float32Array(buffer, 44, frames).set(channels[0])
    return buffer
  }

  let at = 44
  for (let i = 0; i < frames; i++) {
    for (const channel of channels) {
      if (depth === 32) {
        view.setFloat32(at, channel[i], true)
      } else if (depth === 24) {
        const v = Math.round(clamp(channel[i]) * 0x7fffff)
        view.setInt16(at, v & 0xffff, true)
        view.setInt8(at + 2, v >> 16)
      } else {
        const dither = channel[i] === 0 ? 0 : Math.random() - Math.random()
        view.setInt16(at, Math.max(-32768, Math.min(32767, Math.round(clamp(channel[i]) * 0x7fff + dither))), true)
      }
      at += bytes
    }
  }
  return buffer
}

const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1

const clamp = (v: number) => Math.max(-1, Math.min(1, v))
