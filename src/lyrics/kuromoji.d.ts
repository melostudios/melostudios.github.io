// The parts of kuromoji that we use, without its loader, which downloads and unpacks the files its own way.
declare module '@sglkc/kuromoji/src/Tokenizer' {
  import type { Word } from './japanese'
  export default class Tokenizer {
    constructor(dictionaries: import('@sglkc/kuromoji/src/dict/DynamicDictionaries').default)
    tokenize(text: string): Word[]
  }
}
declare module '@sglkc/kuromoji/src/dict/DynamicDictionaries' {
  export default class DynamicDictionaries {
    loadTrie(base: Int32Array, check: Int32Array): void
    loadTokenInfoDictionaries(info: Uint8Array, parts: Uint8Array, targets: Uint8Array): void
    loadConnectionCosts(costs: Int16Array): void
    loadUnknownDictionaries(info: Uint8Array, parts: Uint8Array, targets: Uint8Array, categories: Uint8Array, compatible: Uint32Array, invoke: Uint8Array): void
  }
}
