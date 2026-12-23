import type { Reader } from './lyrics'
import { spellSounds } from './sounds'

const ARPABET: Record<string, string> = {
  AA: 'a', AE: 'ae', AH: 'V', AO: 'O', AW: 'au', AY: 'ai', EH: 'E', ER: 'er', EY: 'ei', IH: 'I', IY: 'i', OW: 'ou', OY: 'oi', UH: 'u', UW: 'u',
  B: 'b', CH: 'tS', D: 'd', DH: 'D', F: 'f', G: 'g', HH: 'h', JH: 'dZ', K: 'k', L: 'l', M: 'm', N: 'n', NG: 'N', P: 'p', R: 'r', S: 's', SH: 'S',
  T: 't', TH: 'T', V: 'v', W: 'w', Y: 'j', Z: 'z', ZH: 'Z',
}
/** Said in a sentence rather than alone, or missing from the dictionary. */
const COMMON: Record<string, string> = { a: 'AH0', the: 'DH AH0', and: 'AE1 N D', "'til": 'T IH1 L', "'cause": 'K AH1 Z', yeah: 'Y EH1', oh: 'OW1', ooh: 'UW1', ah: 'AA1', la: 'L AA1', na: 'N AA1', hey: 'HH EY1', baby: 'B EY1 B IY0' }

function find(word: string, dictionary: Map<string, string>): string | undefined {
  const known = COMMON[word] ?? dictionary.get(word)
  if (known) return known
  // singin' for singing.
  if (word.endsWith("in'")) return dictionary.get(`${word.slice(0, -1)}g`)?.replace(/NG$/, 'N')
  const bare = word.replace(/^'+|'+$/g, '')
  if (bare !== word && bare) return find(bare, dictionary)
  if (word.endsWith("'s")) {
    const owner = dictionary.get(word.slice(0, -2))
    return owner && `${owner} ${/(S|Z|SH|ZH|CH|JH)$/.test(owner) ? 'IH0 Z' : /(P|T|K|F|TH)$/.test(owner) ? 'S' : 'Z'}`
  }
  // Loooove: a letter held on paper is held in the song.
  const short = word.replace(/([a-z])\1{2,}/g, '$1')
  return short === word ? undefined : find(short, dictionary)
}

/** Words that the dictionary does not know stay as they are written. */
export function spellEnglish(line: string, reader: Reader, dictionary: Map<string, string>): string {
  return line.replace(/[a-z'’]+/gi, (word) => {
    const found = find(word.toLowerCase().replaceAll('’', "'"), dictionary)
    if (!found) return word
    // An unstressed "a", as in about, is a different sound from the one of love.
    return spellSounds(found.split(' ').map((s) => (s === 'AH0' ? '@' : ARPABET[s.replace(/\d/, '')])), reader)
  })
}
