/**
 * ZIP files without compression, since audio barely compresses. The files are never copied in memory:
 * the archive is made of references to them, and reading one back gives a slice of the archive.
 * A song can then be far larger than what a browser tab can hold.
 */

const LOCAL = 0x04034b50
const CENTRAL = 0x02014b50
const END = 0x06054b50
const UTF8 = 0x0800
const LARGEST = 0xffffffff
const MOST_FILES = 10_000

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})

async function checksum(data: Blob): Promise<number> {
  let crc = -1
  const part = 4 * 1024 * 1024
  for (let at = 0; at < data.size; at += part) {
    for (const byte of new Uint8Array(await data.slice(at, at + part).arrayBuffer())) crc = CRC[(crc ^ byte) & 255] ^ (crc >>> 8)
  }
  return (crc ^ -1) >>> 0
}

/** Values of 2 or 4 bytes, one after the other. */
function record(...fields: [size: 2 | 4, value: number][]): Uint8Array<ArrayBuffer> {
  const out = new DataView(new ArrayBuffer(fields.reduce((n, [size]) => n + size, 0)))
  let at = 0
  for (const [size, value] of fields) {
    if (size === 2) out.setUint16(at, value, true)
    else out.setUint32(at, value, true)
    at += size
  }
  return new Uint8Array(out.buffer)
}

export async function zipFiles(files: { path: string; data: Blob }[]): Promise<Blob> {
  const now = new Date()
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const day = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  const parts: BlobPart[] = []
  const index: Uint8Array<ArrayBuffer>[] = []
  let at = 0
  for (const { path, data } of files) {
    const name = new TextEncoder().encode(path)
    const about = record([2, 20], [2, UTF8], [2, 0], [2, time], [2, day], [4, await checksum(data)], [4, data.size], [4, data.size], [2, name.length], [2, 0])
    parts.push(record([4, LOCAL]), about, name, data)
    index.push(record([4, CENTRAL], [2, 20]), about, record([2, 0], [2, 0], [2, 0], [4, 0], [4, at]), name)
    at += 30 + name.length + data.size
    if (at > LARGEST) throw new Error('This project is too large for a single file (4 GB). Choose a folder on your computer to keep it there.')
  }
  const size = index.reduce((n, part) => n + part.length, 0)
  const end = record([4, END], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0])
  return new Blob([...parts, ...index, end], { type: 'application/zip' })
}

/** One file of an archive. `size` is what the archive claims: `read` refuses to give more. */
export interface ZipEntry {
  size: number
  read: () => Promise<Blob>
}

/** Lists the files of an archive, including those made by other programs. Throws if it is not one. */
export async function openZip(file: Blob): Promise<Map<string, ZipEntry>> {
  const tail = await view(file, Math.max(0, file.size - 65_557), file.size)
  let end = tail.byteLength - 22
  while (end >= 0 && tail.getUint32(end, true) !== END) end--
  if (end < 0) throw new Error('Not a ZIP file.')
  const count = Math.min(MOST_FILES, tail.getUint16(end + 10, true))
  const start = tail.getUint32(end + 16, true)
  const index = await view(file, start, start + tail.getUint32(end + 12, true))
  const entries = new Map<string, ZipEntry>()
  let at = 0
  for (let n = 0; n < count && at + 46 <= index.byteLength && index.getUint32(at, true) === CENTRAL; n++) {
    const method = index.getUint16(at + 10, true)
    const packed = index.getUint32(at + 20, true)
    const size = index.getUint32(at + 24, true)
    const [nameLength, extra, comment] = [28, 30, 32].map((o) => index.getUint16(at + o, true))
    const local = index.getUint32(at + 42, true)
    const name = new TextDecoder().decode(new Uint8Array(index.buffer, index.byteOffset + at + 46, Math.min(nameLength, index.byteLength - at - 46)))
    entries.set(name, { size, read: () => read(file, local, packed, size, method) })
    at += 46 + nameLength + extra + comment
  }
  return entries
}

async function read(file: Blob, local: number, packed: number, size: number, method: number): Promise<Blob> {
  const head = await view(file, local, local + 30)
  if (head.byteLength < 30 || head.getUint32(0, true) !== LOCAL) throw new Error('This file is damaged.')
  const from = local + 30 + head.getUint16(26, true) + head.getUint16(28, true)
  const data = file.slice(from, from + packed)
  if (data.size !== packed) throw new Error('This file is incomplete.')
  if (method === 0) return data
  if (method !== 8) throw new Error('This file uses a compression we cannot read.')
  // Compressed again by another program. Never unpack more than announced.
  const parts: Uint8Array<ArrayBuffer>[] = []
  let length = 0
  const reader = data.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    length += part.value.length
    if (length > size) {
      await reader.cancel()
      throw new Error('This file is damaged.')
    }
    parts.push(part.value as Uint8Array<ArrayBuffer>)
  }
  return new Blob(parts)
}

const view = async (file: Blob, from: number, to: number) => new DataView(await file.slice(from, to).arrayBuffer())

/**
 * Safari once kept a reference to the whole imported .melo in place of one of its sounds, and wrote it
 * that way into later exports. Such a "sound" starts like a ZIP: the real one is stored further inside.
 */
export const isArchive = (bytes: Uint8Array) => bytes.length >= 4 && new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true) === LOCAL

/** Looks for a complete, uncompressed file by name, wherever it lies in `bytes`. */
export function findStored(bytes: Uint8Array<ArrayBuffer>, path: string): Uint8Array<ArrayBuffer> | null {
  const name = new TextEncoder().encode(path)
  for (let at = bytes.indexOf(name[0], 30); at >= 0; at = bytes.indexOf(name[0], at + 1)) {
    if (!name.every((c, i) => bytes[at + i] === c)) continue
    const head = new DataView(bytes.buffer, bytes.byteOffset + at - 30, 30)
    if (head.getUint32(0, true) !== LOCAL || head.getUint16(8, true) !== 0 || head.getUint16(26, true) !== name.length) continue
    const from = at + name.length + head.getUint16(28, true)
    const data = bytes.subarray(from, from + head.getUint32(18, true))
    if (data.length && data.length === head.getUint32(18, true) && !isArchive(data)) return data
  }
  return null
}
