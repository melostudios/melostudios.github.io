import type { Reader } from './lyrics'

/**
 * Sounds of European languages, one name each, and how a reader would write them. The names are only used
 * here, and none of them reaches the screen: singers should not have to learn a phonetic alphabet.
 */
const VOWELS: Record<string, [en: string, fr: string]> = {
  a: ['ah', 'a'], e: ['eh', 'é'], E: ['eh', 'è'], i: ['ee', 'i'], I: ['i', 'i'], o: ['oh', 'o'], O: ['aw', 'o'], u: ['oo', 'ou'],
  y: ['ew', 'u'], oe: ['ur', 'eu'], '@': ['uh', 'eu'], V: ['uh', 'a'], ae: ['a', 'a'], er: ['ur', 'eur'],
  // Vowels through the nose, as in French "enfant", "matin" and "bon".
  aN: ['ahn', 'an'], eN: ['an', 'in'], oN: ['ohn', 'on'],
  ai: ['igh', 'aï'], au: ['ow', 'ao'], oi: ['oy', 'oï'], ei: ['ay', 'éï'], ou: ['oh', 'ô'],
}
const CONSONANTS: Record<string, [en: string, fr: string]> = {
  p: ['p', 'p'], b: ['b', 'b'], t: ['t', 't'], d: ['d', 'd'], k: ['k', 'k'], g: ['g', 'g'], f: ['f', 'f'], v: ['v', 'v'],
  s: ['s', 's'], z: ['z', 'z'], S: ['sh', 'ch'], Z: ['zh', 'j'], tS: ['ch', 'tch'], dZ: ['j', 'dj'], ts: ['ts', 'ts'], dz: ['dz', 'dz'],
  m: ['m', 'm'], n: ['n', 'n'], N: ['ng', 'ng'], J: ['ny', 'gn'], L: ['ly', 'ly'], l: ['l', 'l'], r: ['r', 'r'], rr: ['rr', 'rr'],
  h: ['h', 'h'], x: ['kh', 'kh'], C: ['kh', 'ch'], w: ['w', 'w'], j: ['y', 'y'], T: ['th', 'th'], D: ['th', 'th'],
}

/** Consonants that may start a syllable together, such as "tr" or "bl". */
const starts = (a: string, b: string) =>
  (/^[pbtdkgfv]$|^T$/.test(a) && (b === 'r' || (b === 'l' && !/^[tdT]$/.test(a)))) || ((b === 'w' || b === 'j') && !/^[wj]$/.test(a))

/** Cuts a word into syllables and writes each one for the reader: one syllable, one note. */
export function spellSounds(sounds: string[], reader: Reader): string {
  const vowels = sounds.flatMap((s, i) => (VOWELS[s] ? [i] : []))
  if (!vowels.length) return sounds.map((s) => CONSONANTS[s]?.[reader === 'fr' ? 1 : 0] ?? s).join('')
  const cuts = vowels.slice(1).map((next, i) => {
    let cut = next
    if (next - vowels[i] > 1 && sounds[next - 1] !== 'N') cut--
    if (cut - vowels[i] > 1 && cut < next && starts(sounds[cut - 1], sounds[cut])) cut--
    return cut
  })
  return [0, ...cuts].map((from, i) => write(sounds.slice(from, cuts[i] ?? sounds.length), i === cuts.length, reader)).join('-')
}

function write(syllable: string[], last: boolean, reader: Reader): string {
  const at = syllable.findIndex((s) => VOWELS[s])
  if (reader === 'en') {
    return syllable.map((s) => (VOWELS[s] ?? CONSONANTS[s])[0]).join('')
  }
  const vowel = VOWELS[syllable[at]][1]
  let onset = syllable.slice(0, at).map((s) => CONSONANTS[s][1]).join('')
  if (/g$/.test(onset) && /^[eéèi]/.test(vowel)) onset += 'u'
  const closing = syllable.slice(at + 1)
  let coda = closing.map((s) => CONSONANTS[s][1]).join('')
  if (coda) {
    const end = closing[closing.length - 1]
    // Doubled, or a French reader would hear a nasal vowel.
    if (/^[nm]$/.test(closing[0])) coda = coda[0] + coda
    // Final consonants are silent in French, unless an e follows.
    if (last && !/^(r|rr|N|T|D|x|C)$/.test(end)) coda += end === 'g' ? 'ue' : 'e'
    if (closing.length === 1 && end === 's' && last) coda = 'sse'
  }
  return onset + vowel + coda
}
