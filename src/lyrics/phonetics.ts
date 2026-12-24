import { guessLanguage, type Language, type Reader } from './lyrics'
import { spellByRules } from './european'
import { spellEnglish } from './english'
import { isJapanese, KANA, KANJI, spellJapanese, type Word } from './japanese'
import { spellFrench } from './french'
import { HANGUL, spellKorean } from './korean'

const LATIN = /\p{Script=Latin}/u

export interface Dictionaries {
  japanese: () => Promise<(text: string) => Word[]>
  english: () => Promise<Map<string, string>>
}

/** [Chorus], (x2) and other notes that nobody sings. */
const isNote = (line: string) => /^\s*(\[[^\]]*\]|[(（]?\s*[x×]\s*\d+\s*[)）]?)\s*$/i.test(line)

/**
 * Writes how each line sounds. Lines that need no help, or that we cannot pronounce, are left out.
 * Dictionaries are opened only if a line needs them.
 */
export async function pronounceLines(lines: string[], language: Language, reader: Reader, dictionaries: Dictionaries): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  const japanese = isJapanese(lines)
  const spoken = language === 'auto' ? guessLanguage(lines) : language
  for (const line of new Set(lines)) {
    if (isNote(line)) continue
    let sound = line
    // Chinese characters are read as Japanese only in a song that has kana.
    if (HANGUL.test(sound)) sound = spellKorean(sound, reader)
    else if (KANA.test(sound) || (japanese && KANJI.test(sound))) sound = spellJapanese((await dictionaries.japanese())(sound), reader)
    const foreign = sound !== line
    // Nobody needs help to read their own language.
    if (LATIN.test(line) && spoken && spoken !== 'other' && spoken !== reader) {
      // In a mixed line, only the words that were already in Latin letters.
      const spell = spoken === 'en'
        ? await dictionaries.english().then((all) => (text: string) => spellEnglish(text, reader, all))
        : spoken === 'fr' ? (text: string) => spellFrench(text, reader)
        : (text: string) => spellByRules(text, spoken, reader)
      sound = foreign ? mixed(line, sound, spell) : spell(line)
    }
    if (sound !== line) found.set(line, sound)
  }
  return found
}

/** Each Latin word of the line appears unchanged and in the same order in what has been written so far. */
function mixed(line: string, sound: string, spell: (text: string) => string): string {
  let from = 0
  let out = ''
  for (const [word] of line.matchAll(/[\p{Script=Latin}'’]+/gu)) {
    const at = sound.indexOf(word, from)
    if (at < 0) continue
    out += sound.slice(from, at) + spell(word)
    from = at + word.length
  }
  return out + sound.slice(from)
}

