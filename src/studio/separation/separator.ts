import runtimeUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { CANNOT_LOAD } from '../codecs'
import { addBlock, block, blockCount, STEP } from './dsp'
import type { SeparateReply, SeparateRequest } from './separate.worker'
// Cut in two, so that no file of the site is over 25 MB, which some hosts refuse.
import bandUrl1 from './rhythm.1.onnx?url'
import bandUrl2 from './rhythm.2.onnx?url'
import voiceUrl from './voice.onnx?url'
import type { SongPart } from '../model'

/** Kept apart from the studio's own files, which are replaced at each new version. */
const CACHE = 'melo-separation'

/** A part of the song, and the file to store it. */
export interface Part {
  buffer: AudioBuffer
  file: Blob
}
/** `voice`: the voice and the instruments. `band`: the voice, the drums, the bass and the rest. */
export type Split = 'voice' | 'band'
export type Separation = Partial<Record<SongPart, Part>>
/** What each network finds, in the order of its masks, and the name of what is left. */
const SPLITS = {
  voice: { urls: [voiceUrl], size: 19.7e6, found: ['voice'], left: 'instruments' },
  band: { urls: [bandUrl1, bandUrl2], size: 39.4e6, found: ['voice', 'drums', 'bass'], left: 'other' },
} as const

export interface SeparationOptions {
  signal: AbortSignal
  /** From 0 to 1. `loading` is the download, only needed the first time. */
  onProgress: (step: 'loading' | 'separating', progress: number) => void
  /** What to split the song into. The voice and the instruments by default. */
  split?: Split
  /** Called before each block: the work waits for as long as this does. */
  turn?: () => Promise<void>
}

/**
 * Splits a song into its parts, on the device: nothing is sent anywhere. The last part is the song
 * minus the others, so all together are exactly the original.
 */
export async function separate(song: AudioBuffer, { signal, onProgress, turn, split = 'voice' }: SeparationOptions): Promise<Separation> {
  onProgress('loading', 0)
  const kind = SPLITS[split]
  const files = await load(kind, (progress) => onProgress('loading', progress), signal)
  const workers = await start(files, signal)
  const stop = () => workers.forEach((w) => w.terminate())
  try {
    signal.throwIfAborted()
    onProgress('separating', 0)
    const { sampleRate, length, numberOfChannels } = song
    const make = () => new AudioBuffer({ length, sampleRate, numberOfChannels })
    const found = kind.found.map(make)
    const rest = make()
    const count = blockCount(length, sampleRate)
    let next = 0
    let done = 0
    const work = async (worker: Worker) => {
      for (let index = next++; index < count; index = next++) {
        await turn?.()
        signal.throwIfAborted()
        const { from, to } = block(index, sampleRate)
        const channels = Array.from({ length: numberOfChannels }, (_, c) => {
          const part = new Float32Array(to - from)
          part.set(song.getChannelData(c).subarray(Math.max(0, from), Math.max(0, to)), Math.max(0, -from))
          return part
        })
        // Silence holds nothing.
        if (channels.some((c) => c.some((v) => v !== 0))) {
          const reply = await ask(worker, { channels, sampleRate }, channels.map((c) => c.buffer), signal)
          if (!('parts' in reply)) throw broken(reply)
          reply.parts.forEach((part, p) => part.forEach((samples, c) => addBlock(found[p].getChannelData(c), samples, index, count, sampleRate)))
        }
        onProgress('separating', ++done / count)
      }
    }
    await Promise.all(workers.map(work))
    const slice = STEP * sampleRate
    for (let at = 0; at < length; at += slice) {
      for (let c = 0; c < numberOfChannels; c++) {
        const all = song.getChannelData(c)
        const others = found.map((b) => b.getChannelData(c))
        const left = rest.getChannelData(c)
        for (let i = at, end = Math.min(length, at + slice); i < end; i++) left[i] = others.reduce((sound, part) => sound - part[i], all[i])
      }
      await new Promise((resolve) => setTimeout(resolve)) // Lets the screen move.
    }
    signal.throwIfAborted()
    const encode = async (buffer: AudioBuffer, worker: Worker): Promise<Part> => {
      const channels = Array.from({ length: numberOfChannels }, (_, c) => buffer.getChannelData(c).slice())
      const reply = await ask(worker, { encode: channels, sampleRate }, channels.map((c) => c.buffer), signal)
      if (!('file' in reply)) throw broken(reply)
      return { buffer, file: reply.file }
    }
    // One after the other, to spare the memory.
    const made: Separation = {}
    for (const [i, buffer] of found.entries()) made[kind.found[i]] = await encode(buffer, workers[0])
    made[kind.left] = await encode(rest, workers[0])
    return made
  } finally {
    stop()
  }
}

interface Files {
  runtime: ArrayBuffer
  model: ArrayBuffer
}

async function load({ urls, size }: { urls: readonly string[]; size: number }, onProgress: (progress: number) => void, signal: AbortSignal): Promise<Files> {
  const all = [runtimeUrl, ...urls]
  const got = all.map(() => 0)
  const [runtime, ...pieces] = await Promise.all(all.map((url, i) =>
    download(url, signal, (bytes) => {
      got[i] = bytes
      onProgress(Math.min(1, got.reduce((sum, n) => sum + n, 0) / (RUNTIME_SIZE + size)))
    })))
  void forgetOthers()
  return { runtime, model: pieces.length === 1 ? pieces[0] : await new Blob(pieces).arrayBuffer() }
}
/** Only for the progress bar: servers do not say the size of a compressed file. */
const RUNTIME_SIZE = 14.9e6

async function download(url: string, signal: AbortSignal, onProgress: (bytes: number) => void): Promise<ArrayBuffer> {
  // The browser may refuse to keep files: they are then downloaded each time.
  const cache = await caches.open(CACHE).catch(() => null)
  const kept = await cache?.match(url)
  if (kept) return kept.arrayBuffer()
  try {
    const response = await fetch(url, { signal })
    if (!response.ok || !response.body) throw new Error(response.statusText)
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let bytes = 0
    const reader = response.body.getReader()
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      chunks.push(part.value)
      onProgress((bytes += part.value.length))
    }
    const file = new Blob(chunks)
    await cache?.put(url, new Response(file)).catch(() => {})
    return await file.arrayBuffer()
  } catch {
    signal.throwIfAborted()
    throw new Error(CANNOT_LOAD)
  }
}

/** Removes the files of an earlier version. */
async function forgetOthers() {
  const cache = await caches.open(CACHE).catch(() => null)
  const wanted = [runtimeUrl, voiceUrl, bandUrl1, bandUrl2].map((url) => new URL(url, location.href).href)
  for (const { url } of (await cache?.keys()) ?? []) if (!wanted.includes(url)) await cache!.delete(url)
}

async function start(files: Files, signal: AbortSignal): Promise<Worker[]> {
  // Half of the processor stays free for the music and the screen.
  const { hardwareConcurrency, deviceMemory = 8 } = navigator as Navigator & { deviceMemory?: number }
  const count = Math.max(1, Math.min(deviceMemory < 8 ? 2 : 4, Math.floor(hardwareConcurrency / 2)))
  const workers = Array.from({ length: count }, () => new Worker(new URL('./separate.worker.ts', import.meta.url), { type: 'module' }))
  try {
    const replies = await Promise.all(workers.map((w) => ask(w, { ...files }, [], signal)))
    const failed = replies.find((r) => 'error' in r)
    if (failed) throw broken(failed)
    return workers
  } catch (e) {
    workers.forEach((w) => w.terminate())
    signal.throwIfAborted()
    throw e
  }
}

/** The network rarely fails for another reason than memory. The exact one is only useful to a developer. */
function broken(reply: SeparateReply): Error {
  console.warn('Separation:', reply)
  return new Error('This song could not be separated. Close other tabs to free some memory, then try again.')
}

function ask(worker: Worker, request: SeparateRequest, transfer: Transferable[], signal: AbortSignal): Promise<SeparateReply> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    const settle = (done: () => void) => {
      signal.removeEventListener('abort', abort)
      done()
    }
    if (signal.aborted) return abort()
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }: MessageEvent<SeparateReply>) => settle(() => resolve(data))
    worker.onerror = (e) => settle(() => reject(new Error(e.message || CANNOT_LOAD)))
    worker.postMessage(request, transfer)
  })
}
