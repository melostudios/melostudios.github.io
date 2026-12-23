import { detectKey, type KeyResult } from './key'
import { findMelody, type Melody } from './melody'

export interface ListenRequest {
  what: 'key' | 'melody'
  samples: Float32Array<ArrayBuffer>
  sampleRate: number
}

export type ListenReply = { key: KeyResult | null } | { melody: Melody } | { error: string }

self.onmessage = ({ data: { what, samples, sampleRate } }: MessageEvent<ListenRequest>) => {
  let reply: ListenReply
  try {
    reply = what === 'key' ? { key: detectKey(samples, sampleRate) } : { melody: findMelody(samples, sampleRate) }
  } catch (e) {
    reply = { error: (e as Error).message }
  }
  self.postMessage(reply)
}
