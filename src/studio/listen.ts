import { CANNOT_LOAD } from './codecs'
import type { KeyResult } from './key'
import type { ListenReply, ListenRequest } from './listen.worker'
import type { Melody } from './melody'
import type { TempoGuess } from './tempo'

/** Finds the key of a sound, in the background. */
export async function listenForKey(samples: Float32Array<ArrayBuffer>, sampleRate: number): Promise<KeyResult | null> {
  const reply = await listen({ what: 'key', samples, sampleRate })
  return 'key' in reply ? reply.key : null
}

/** Finds the notes of a melody, in the background. */
export async function listenForMelody(samples: Float32Array<ArrayBuffer>, sampleRate: number): Promise<Melody> {
  const reply = await listen({ what: 'melody', samples, sampleRate })
  return 'melody' in reply ? reply.melody : { notes: [], clarity: 0 }
}

/** Finds the tempo of a sound and where its bars start, in the background. */
export async function listenForTempo(samples: Float32Array<ArrayBuffer>, sampleRate: number, beatsPerBar: number): Promise<TempoGuess | null> {
  const reply = await listen({ what: 'tempo', samples, sampleRate, beatsPerBar })
  return 'tempo' in reply ? reply.tempo : null
}

function listen(request: ListenRequest): Promise<ListenReply> {
  const worker = new Worker(new URL('./listen.worker.ts', import.meta.url), { type: 'module' })
  return new Promise<ListenReply>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<ListenReply>) => ('error' in data ? reject(new Error(data.error)) : resolve(data))
    worker.onerror = (e) => reject(new Error(e.message || CANNOT_LOAD))
    worker.postMessage(request, [request.samples.buffer])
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
