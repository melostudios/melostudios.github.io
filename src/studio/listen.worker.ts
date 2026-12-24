import { detectKey, type KeyResult } from './key'
import { findMelody, type Melody } from './melody'
import { findTempo, type TempoGuess } from './tempo'

export interface ListenRequest {
  what: 'key' | 'melody' | 'tempo'
  samples: Float32Array<ArrayBuffer>
  sampleRate: number
  beatsPerBar?: number
}

export type ListenReply = { key: KeyResult | null } | { melody: Melody } | { tempo: TempoGuess | null } | { error: string }

self.onmessage = ({ data: { what, samples, sampleRate, beatsPerBar } }: MessageEvent<ListenRequest>) => {
  let reply: ListenReply
  try {
    reply = what === 'key' ? { key: detectKey(samples, sampleRate) }
      : what === 'tempo' ? { tempo: findTempo(samples, sampleRate, beatsPerBar) }
      : { melody: findMelody(samples, sampleRate) }
  } catch (e) {
    reply = { error: (e as Error).message }
  }
  self.postMessage(reply)
}
