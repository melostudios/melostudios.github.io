import { CANNOT_LOAD } from './codecs'
import type { KeyResult } from './key'
import type { ListenReply, ListenRequest } from './listen.worker'

/** Finds the key of a sound, in the background. */
export function listenForKey(samples: Float32Array<ArrayBuffer>, sampleRate: number): Promise<KeyResult | null> {
  const worker = new Worker(new URL('./listen.worker.ts', import.meta.url), { type: 'module' })
  return new Promise<KeyResult | null>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<ListenReply>) => ('error' in data ? reject(new Error(data.error)) : resolve(data.key))
    worker.onerror = (e) => reject(new Error(e.message || CANNOT_LOAD))
    const request: ListenRequest = { samples, sampleRate }
    worker.postMessage(request, [samples.buffer])
  }).finally(() => worker.terminate())
}

/** All channels together, as one. */
export function toMono(buffer: AudioBuffer, from = 0, to = buffer.length): Float32Array<ArrayBuffer> {
  const mono = buffer.getChannelData(0).slice(from, to)
  if (buffer.numberOfChannels > 1) {
    const right = buffer.getChannelData(1)
    for (let i = 0; i < mono.length; i++) mono[i] = (mono[i] + right[from + i]) / 2
  }
  return mono
}
