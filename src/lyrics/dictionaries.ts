import DynamicDictionaries from '@sglkc/kuromoji/src/dict/DynamicDictionaries'
import Tokenizer from '@sglkc/kuromoji/src/Tokenizer'
import { ENGLISH_FILE, JAPANESE_FILES } from './files'
import type { Word } from './japanese'

/** Reads one compressed file of a dictionary. */
export type Read = (name: string) => Promise<ArrayBuffer>

async function unpack(packed: ArrayBuffer): Promise<ArrayBuffer> {
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).arrayBuffer()
}

/** Cuts Japanese text into words, with their readings. */
export async function openJapanese(read: Read): Promise<(text: string) => Word[]> {
  const [base, check, tid, tidPos, tidMap, cc, unk, unkPos, unkMap, unkChar, unkCompat, unkInvoke] = await Promise.all(
    JAPANESE_FILES.map(async (name) => unpack(await read(name))),
  )
  const dictionaries = new DynamicDictionaries()
  dictionaries.loadTrie(new Int32Array(base), new Int32Array(check))
  dictionaries.loadTokenInfoDictionaries(new Uint8Array(tid), new Uint8Array(tidPos), new Uint8Array(tidMap))
  dictionaries.loadConnectionCosts(new Int16Array(cc))
  dictionaries.loadUnknownDictionaries(
    new Uint8Array(unk), new Uint8Array(unkPos), new Uint8Array(unkMap), new Uint8Array(unkChar), new Uint32Array(unkCompat), new Uint8Array(unkInvoke),
  )
  const tokenizer = new Tokenizer(dictionaries)
  return (text) => tokenizer.tokenize(text)
}

/** English words and their sounds, in the ARPABET of the CMU dictionary. */
export async function openEnglish(read: Read): Promise<Map<string, string>> {
  const text = new TextDecoder().decode(await unpack(await read(ENGLISH_FILE)))
  return new Map(text.split('\n').map((line) => {
    const space = line.indexOf(' ')
    return [line.slice(0, space), line.slice(space + 1)]
  }))
}
