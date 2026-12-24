import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm'
import { encodeWav } from '../../audio/wav'
import { MODEL_SHAPE, separateBlock } from './dsp'

export type SeparateRequest =
  | { runtime: ArrayBuffer; model: ArrayBuffer }
  | { channels: Float32Array<ArrayBuffer>[]; sampleRate: number }
  | { encode: Float32Array<ArrayBuffer>[]; sampleRate: number }
export type SeparateReply = { ready: true } | { file: Blob } | { parts: Float32Array<ArrayBuffer>[][] } | { error: string }

let run: (magnitude: Float32Array<ArrayBuffer>) => Promise<Float32Array>

async function prepare(runtime: ArrayBuffer, model: ArrayBuffer) {
  env.wasm.wasmBinary = runtime
  env.wasm.numThreads = 1 // More would need headers that a static site cannot send. Several workers do the same.
  env.logLevel = 'error'
  const session = await InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'], enableCpuMemArena: false, enableMemPattern: false })
  run = async (magnitude) => {
    const { mask } = await session.run({ magnitude: new Tensor('float32', magnitude, MODEL_SHAPE) })
    return mask.data as Float32Array
  }
}

// One message at a time: the next block is sent once the previous one is back.
self.onmessage = async ({ data }: MessageEvent<SeparateRequest>) => {
  try {
    if ('model' in data) {
      await prepare(data.runtime, data.model)
      reply({ ready: true }, [])
    } else if ('encode' in data) {
      // 24 bits, unless the sound goes past full scale: only 32 bits can hold it.
      const loud = data.encode.some((c) => c.some((v) => Math.abs(v) > 1))
      reply({ file: new Blob([encodeWav(data.encode, data.sampleRate, loud ? 32 : 24)], { type: 'audio/wav' }) }, [])
    } else {
      const parts = await separateBlock(data.channels, data.sampleRate, run)
      reply({ parts }, parts.flat().map((c) => c.buffer))
    }
  } catch (e) {
    reply({ error: (e as Error).message || String(e) }, [])
  }
}

const reply = (message: SeparateReply, transfer: Transferable[]) => self.postMessage(message, { transfer })
