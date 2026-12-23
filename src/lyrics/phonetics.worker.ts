import { openEnglish, openJapanese, type Read } from './dictionaries'
import type { Language, Reader } from './lyrics'
import { pronounceLines } from './phonetics'

export interface Request {
  lines: string[]
  language: Language
  reader: Reader
  /** Address of the folder that holds the dictionaries. */
  folder: string
}
export type Answer = { downloading: true } | { sounds: Map<string, string> } | { error: string }

/** Kept apart from the copy of the studio, which every visitor downloads. Raise the number when a dictionary changes. */
const CACHE = 'melo-dictionaries-1'
const answer = (a: Answer) => postMessage(a)

onmessage = async ({ data: { lines, language, reader, folder } }: MessageEvent<Request>) => {
  const read: Read = async (name) => {
    const url = `${folder}${name}.bin`
    // Private windows may refuse to store anything: the dictionary is then downloaded each time.
    const cache = await caches.open(CACHE).catch(() => null)
    const kept = await cache?.match(url)
    if (kept) return kept.arrayBuffer()
    answer({ downloading: true })
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Error ${response.status}`)
    await cache?.put(url, response.clone()).catch(() => {})
    return response.arrayBuffer()
  }
  try {
    answer({ sounds: await pronounceLines(lines, language, reader, { japanese: once(() => openJapanese(read)), english: once(() => openEnglish(read)) }) })
  } catch {
    answer({ error: 'The dictionary could not be downloaded. Check your connection, then try again.' })
  }
}

function once<T>(open: () => Promise<T>): () => Promise<T> {
  let opened: Promise<T> | undefined
  return () => (opened ??= open())
}
