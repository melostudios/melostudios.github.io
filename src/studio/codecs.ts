import { encodeWav } from '../audio/wav'
import { licenseIn, type Credit } from './credit'

export type ExportFormat = 'wav16' | 'wav24' | 'wav32' | 'flac' | 'mp3' | 'opus' | 'm4a'

export const EXPORT_FORMATS: Record<ExportFormat, { label: string; extension: string; type: string }> = {
  wav16: { label: 'WAV 16-bit', extension: 'wav', type: 'audio/wav' },
  wav24: { label: 'WAV 24-bit', extension: 'wav', type: 'audio/wav' },
  wav32: { label: 'WAV 32-bit float', extension: 'wav', type: 'audio/wav' },
  flac: { label: 'FLAC (lossless)', extension: 'flac', type: 'audio/flac' },
  mp3: { label: 'MP3', extension: 'mp3', type: 'audio/mpeg' },
  opus: { label: 'Opus', extension: 'ogg', type: 'audio/ogg' },
  m4a: { label: 'M4A (AAC)', extension: 'm4a', type: 'audio/mp4' },
}

/** For the file picker. */
export const IMPORT_ACCEPT = 'audio/*,video/mp4,.wav,.aif,.aiff,.flac,.mp3,.m4a,.mp4,.aac,.ogg,.opus,.webm'

const CODEC = { flac: 'flac', mp3: 'mp3', opus: 'opus', m4a: 'aac' } as const

// The codecs are heavy, so they are not part of the first download.
async function loadCodecs() {
  const lib = await import('mediabunny')
  if (!(await lib.canEncodeAudio('mp3'))) (await import('@mediabunny/mp3-encoder')).registerMp3Encoder()
  if (!(await lib.canEncodeAudio('flac'))) (await import('@mediabunny/flac-encoder')).registerFlacEncoder()
  return lib
}
let codecs: ReturnType<typeof loadCodecs> | undefined

/**
 * Loads the codecs, once. Worth doing ahead: when the site is updated, the files of the version
 * still open are no longer available.
 */
export function prepareCodecs() {
  codecs ??= loadCodecs().catch(() => {
    codecs = undefined // Try again next time.
    throw new Error(CANNOT_LOAD)
  })
  return codecs
}
export const CANNOT_LOAD = 'A part of Melo Studios could not be loaded. Check your connection, or reload the page: there may be a new version.'

/** AAC relies on the encoder of the browser or system: no AAC encoder ships with the app. */
export async function canExport(format: ExportFormat, sampleRate = 48000): Promise<boolean> {
  if (format in CODEC) {
    const lib = await prepareCodecs()
    return lib.canEncodeAudio(CODEC[format as keyof typeof CODEC], { numberOfChannels: 2, sampleRate })
  }
  return true
}

/** `comment` is written in the file, where music players and distributors can read it. */
export async function encodeAudio(buffer: AudioBuffer, format: ExportFormat, { kbps = 256, comment }: { kbps?: number; comment?: string } = {}): Promise<Blob> {
  const { type } = EXPORT_FORMATS[format]
  if (format === 'wav16' || format === 'wav24' || format === 'wav32') {
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c))
    return new Blob([encodeWav(channels, buffer.sampleRate, format === 'wav16' ? 16 : format === 'wav24' ? 24 : 32, comment)], { type })
  }
  if (!(await canExport(format, buffer.sampleRate))) {
    throw new Error(`This browser cannot create ${EXPORT_FORMATS[format].label} files. Try another format.`)
  }
  const lib = await prepareCodecs()
  const container = {
    flac: () => new lib.FlacOutputFormat(),
    mp3: () => new lib.Mp3OutputFormat(),
    opus: () => new lib.OggOutputFormat(),
    m4a: () => new lib.Mp4OutputFormat(),
  }[format]()
  const output = new lib.Output({ format: container, target: new lib.BufferTarget() })
  const source = new lib.AudioBufferSource({ codec: CODEC[format], quality: new lib.Quality({ bitrate: kbps * 1000 }) })
  output.addAudioTrack(source)
  if (comment) output.setMetadataTags({ comment })
  await output.start()
  // Fed in slices to keep memory in check on long songs.
  const slice = buffer.sampleRate * 10
  for (let at = 0; at < buffer.length; at += slice) {
    const part = new AudioBuffer({
      length: Math.min(slice, buffer.length - at),
      numberOfChannels: buffer.numberOfChannels,
      sampleRate: buffer.sampleRate,
    })
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      part.copyToChannel(buffer.getChannelData(c).subarray(at, at + part.length) as Float32Array<ArrayBuffer>, c)
    }
    await source.add(part)
  }
  await output.finalize()
  return new Blob([output.target.buffer!], { type })
}

/** Decodes any supported file at the sample rate of the context. */
export async function decodeAudio(ctx: BaseAudioContext, file: Blob): Promise<AudioBuffer> {
  let decoded: AudioBuffer
  try {
    decoded = await ctx.decodeAudioData(await file.arrayBuffer())
  } catch {
    decoded = await decodeWithCodecs(ctx, file)
  }
  removeInvalid(decoded)
  return collapseMono(decoded)
}

/** Damaged 32-bit files can hold values that are not numbers: a single one would ruin the whole mix. */
function removeInvalid(buffer: AudioBuffer) {
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i])) data[i] = 0
  }
}

/** Second chance for containers that the Web Audio decoder refuses, such as some videos. */
async function decodeWithCodecs(ctx: BaseAudioContext, file: Blob): Promise<AudioBuffer> {
  const lib = await prepareCodecs()
  const input = new lib.Input({ source: new lib.BlobSource(file), formats: lib.ALL_FORMATS })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track || !(await track.canDecode())) throw new Error('This browser cannot read this audio format.')
    const parts: { buffer: AudioBuffer; at: number }[] = []
    for await (const { buffer, timestamp } of new lib.AudioBufferSink(track).buffers()) parts.push({ buffer, at: timestamp })
    if (!parts.length) throw new Error('This file contains no audio.')
    const last = parts[parts.length - 1]
    const { sampleRate } = ctx
    const length = Math.max(1, Math.ceil((last.at + last.buffer.duration) * sampleRate))
    const offline = new OfflineAudioContext(Math.min(2, last.buffer.numberOfChannels), length, sampleRate)
    for (const { buffer, at } of parts) {
      const node = offline.createBufferSource()
      node.buffer = buffer
      node.connect(offline.destination)
      node.start(Math.max(0, at), Math.max(0, -at))
    }
    return await offline.startRendering()
  } finally {
    input.dispose()
  }
}

/** Many exported stems are mono files saved as stereo: keeping one channel halves their memory. */
function collapseMono(buffer: AudioBuffer): AudioBuffer {
  if (buffer.numberOfChannels !== 2) return buffer
  const left = buffer.getChannelData(0)
  const right = buffer.getChannelData(1)
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return buffer
  const mono = new AudioBuffer({ length: buffer.length, numberOfChannels: 1, sampleRate: buffer.sampleRate })
  mono.copyToChannel(left, 0)
  return mono
}

/** What a downloaded file says about its author and license. Only a proposal: the artist checks it. */
export async function readCredit(file: File): Promise<Partial<Credit>> {
  const title = file.name.replace(/\.[^.]+$/, '')
  try {
    const lib = await prepareCodecs()
    const input = new lib.Input({ source: new lib.BlobSource(file), formats: lib.ALL_FORMATS })
    try {
      const tags = await input.getMetadataTags()
      const texts = [tags.comment, tags.description, ...Object.values(tags.raw ?? {})].filter((t) => typeof t === 'string')
      return { title: tags.title?.trim() || title, author: tags.artist?.trim(), ...licenseIn(texts.join('\n')) }
    } finally {
      input.dispose()
    }
  } catch {
    return { title } // Many files say nothing about themselves.
  }
}
