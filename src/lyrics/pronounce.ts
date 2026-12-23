import type { Language, Reader } from './lyrics'
import type { Answer, Request } from './phonetics.worker'

/**
 * Writes how the lines sound, on this device. The worker closes at the end: an open Japanese dictionary
 * holds more than 100 MB of memory, and opens again in about a second. Once `signal` is aborted, the work
 * stops at once and there is no answer.
 */
export function pronounce(lines: string[], language: Language, reader: Reader, signal: AbortSignal, onDownload: () => void): Promise<Map<string, string>> {
  const worker = new Worker(new URL('./phonetics.worker.ts', import.meta.url), { type: 'module' })
  signal.addEventListener('abort', () => worker.terminate())
  return new Promise<Map<string, string>>((resolve, reject) => {
    worker.onerror = () => reject(new Error('The pronunciation could not be written. Reload the page, then try again.'))
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      if ('downloading' in data) onDownload()
      else if ('error' in data) reject(new Error(data.error))
      else resolve(data.sounds)
    }
    const folder = new URL('dictionaries/', document.baseURI).href
    worker.postMessage({ lines, language, reader, folder } satisfies Request)
  }).finally(() => worker.terminate())
}
