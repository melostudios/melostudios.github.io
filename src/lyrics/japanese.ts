import type { Reader } from './lyrics'

/** What the dictionary says about one word. Readings are in katakana. */
export interface Word {
  surface_form: string
  pos: string
  pos_detail_1: string
  reading?: string
  /** Like the reading, but as spoken: long vowels are ー, and the particle は is ワ. */
  pronunciation?: string
}

/** Kana, plus Chinese characters: these alone may be Chinese, so `isJapanese` looks at the whole song. */
export const KANA = /[ぁ-ゖァ-ヺ]/
export const KANJI = /[一-鿿㐀-䶿々]/
export const isJapanese = (lines: string[]) => lines.some((line) => KANA.test(line))

/** Readings that the dictionary gets wrong because it cuts the word in two. */
const TOGETHER: Record<string, string> = { 一人: 'ヒトリ', 二人: 'フタリ', 二十歳: 'ハタチ', 一日: 'イチニチ', 二日: 'フツカ', 一つ: 'ヒトツ', 二つ: 'フタツ' }

const toKatakana = (text: string) => text.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))

const ROWS: [kana: string, consonant: string][] = [
  ['アイウエオ', ''], ['カキクケコ', 'k'], ['ガギグゲゴ', 'g'], ['サシスセソ', 's'], ['ザジズゼゾ', 'z'], ['タチツテト', 't'], ['ダヂヅデド', 'd'],
  ['ナニヌネノ', 'n'], ['ハヒフヘホ', 'h'], ['バビブベボ', 'b'], ['パピプペポ', 'p'], ['マミムメモ', 'm'], ['ラリルレロ', 'r'],
]
const MORAE: Record<string, string> = { ヤ: 'ya', ユ: 'yu', ヨ: 'yo', ワ: 'wa', ヰ: 'i', ヱ: 'e', ヲ: 'o', ヴ: 'vu' }
for (const [kana, consonant] of ROWS) [...kana].forEach((k, i) => (MORAE[k] = consonant + 'aiueo'[i]))
Object.assign(MORAE, { シ: 'shi', チ: 'chi', ツ: 'tsu', フ: 'fu', ジ: 'ji', ヂ: 'ji', ヅ: 'zu' })
const SMALL: Record<string, string> = { ャ: 'ya', ュ: 'yu', ョ: 'yo', ァ: 'a', ィ: 'i', ゥ: 'u', ェ: 'e', ォ: 'o', ヮ: 'wa' }
const LONG: Record<string, string> = { a: 'ā', i: 'ī', u: 'ū', e: 'ē', o: 'ō' }

/** キョー gives [kyō]. Characters that are not kana are kept: a kanji left in the line asks to be corrected. */
export function syllables(katakana: string): string[] {
  const out: string[] = []
  let double = false
  for (const c of toKatakana(katakana)) {
    const last = out[out.length - 1]
    if (c === 'ッ') double = true
    else if (c === 'ー') {
      if (last && LONG[last[last.length - 1]]) out[out.length - 1] = last.slice(0, -1) + LONG[last[last.length - 1]]
    } else if (c === 'ン') {
      if (last && /[aiueoāīūēō]$/.test(last)) out[out.length - 1] = last + 'n'
      else out.push('n')
    } else if (SMALL[c]) {
      const small = SMALL[c]
      if (!last) out.push(small)
      // シャ is sha, キャ is kya, ティ is ti, ウィ is wi, ファ is fa.
      else if (last === 'u') out[out.length - 1] = 'w' + small
      else out[out.length - 1] = /(sh|ch|j)i$/.test(last) ? last.slice(0, -1) + small.replace('y', '') : last.slice(0, -1) + small
    } else {
      let mora = MORAE[c] ?? c
      if (double) {
        // The consonant is held: キット is kit-to.
        if (last && /^[a-z]/.test(mora)) out[out.length - 1] = last + (mora.startsWith('ch') ? 't' : mora.startsWith('sh') ? 's' : mora[0])
        double = false
      }
      out.push(mora)
    }
  }
  return out
}

/** Hepburn spelling to what a French reader says right. */
const french = (syllable: string) =>
  syllable
    .replace(/n$/, 'nn').replace(/^sh/, '§').replace(/^ch/, 'tch').replace(/^§/, 'ch').replace(/^j/, 'dj').replace(/^g(?=[ieīē])/, 'gu')
    .replace('ē', 'éé').replace('e', 'é').replace(/(^|[^g])u/, '$1ou').replace(/^gu(?![ié])/, 'gou').replace('ū', 'oû')
    .replace('ā', 'â').replace('ī', 'î').replace('ō', 'ô')

/** Endings of verbs belong to them; particles stand alone. */
function belongs(word: Word, before: Word | undefined): boolean {
  if (!before || before.pos === '記号') return false
  if (/[っッ]$/.test(before.surface_form)) return true
  const { pos, pos_detail_1: detail, surface_form: surface } = word
  if (detail === '接尾') return true
  const inflected = /動詞|形容詞/.test(before.pos) // Also auxiliaries, 助動詞.
  if (pos === '助動詞') return inflected
  if (pos === '助詞') return detail === '接続助詞' && /^(て|で|ば|ちゃ|じゃ|たり|だり|ながら)$/.test(surface)
  if (detail === '非自立') return inflected && (pos === '名詞' ? /^[んン]$/.test(surface) : /^(て|と|ど|で|ちゃ|じゃ|ちま|じま)/.test(surface))
  return false
}

/** 君の声 gives "ki-mi no ko-e". One hyphen per note, a space between words. */
export function spellJapanese(words: Word[], reader: Reader): string {
  const out: { sound: string; mark: boolean }[] = []
  let before: Word | undefined
  for (let i = 0; i < words.length; i++) {
    let word = words[i]
    const together = words[i + 1] && TOGETHER[word.surface_form + words[i + 1].surface_form]
    if (together) {
      word = { ...word, surface_form: word.surface_form + words[++i].surface_form, pronunciation: together }
    }
    // 行こう: this う only makes the previous vowel longer.
    const longer = word.surface_form === 'う' && word.pos === '助動詞'
    const sound = longer ? 'ー' : (word.pronunciation ?? word.reading ?? word.surface_form)
    const mark = !/[\p{L}\p{N}]/u.test(word.surface_form)
    if ((longer || belongs(word, before)) && out.length && !mark) out[out.length - 1].sound += sound
    else out.push({ sound, mark })
    before = word
  }
  return out
    .map(({ sound, mark }, i) => {
      if (mark) return MARKS[sound] ?? sound
      const kana = /^[ァ-ヺーぁ-ゖ一-鿿]+$/.test(sound)
      const spelled = kana ? syllables(sound).map((s) => (reader === 'fr' ? french(s) : s)).join('-') : sound
      return (i && !/\s$/.test(out[i - 1].sound) && !/^[「『（(“"]$/.test(out[i - 1].sound) ? ' ' : '') + spelled
    })
    .join('').replace(/\s+/g, ' ').trim()
}
const MARKS: Record<string, string> = { '、': ',', '。': '.', '！': '!', '？': '?', '「': ' “', '」': '”', '『': ' “', '』': '”', '（': ' (', '）': ')', '　': ' ', '・': ' ', '…': '…', '〜': '~' }
