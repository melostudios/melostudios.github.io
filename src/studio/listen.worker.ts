import { detectKey, type KeyResult } from './key'

export interface ListenRequest {
  samples: Float32Array<ArrayBuffer>
  sampleRate: number
}

export type ListenReply = { key: KeyResult | null } | { error: string }

self.onmessage = ({ data: { samples, sampleRate } }: MessageEvent<ListenRequest>) => {
  let reply: ListenReply
  try {
    reply = { key: detectKey(samples, sampleRate) }
  } catch (e) {
    reply = { error: (e as Error).message }
  }
  self.postMessage(reply)
}
