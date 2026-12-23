import { applyRules, LETTERS, type Rule, type Rules } from './european'
import type { Reader } from './lyrics'
import { spellSounds } from './sounds'

/** Common words that are not said as they are written. */
const WORDS: Record<string, string> = {
  est: 'E', es: 'E', et: 'e', les: 'l e', des: 'd e', mes: 'm e', tes: 't e', ses: 's e', ces: 's e', femme: 'f a m', fils: 'f i s', ville: 'v i l', mille: 'm i l',
  tranquille: 't r aN k i l', monsieur: 'm @ s j oe', eu: 'y', hier: 'j E r', mer: 'm E r', cher: 'S E r', fer: 'f E r', hiver: 'i v E r', enfer: 'aN f E r', amer: 'a m E r',
  sept: 's E t', sens: 's aN s', temps: 't aN', corps: 'k O r', second: 's @ g oN', seconde: 's @ g oN d', oui: 'w i', pays: 'p E i', août: 'u t', sud: 's y d', os: 'O s', hélas: 'e l a s',
}
/** A final consonant that is heard when the next word starts with a vowel: les amis is said lé za-mi. */
const LINKS: Record<string, string> = {
  les: 'z', des: 'z', mes: 'z', tes: 'z', ses: 'z', ces: 'z', nous: 'z', vous: 'z', ils: 'z', elles: 'z', très: 'z', deux: 'z', dans: 'z', sans: 'z', chez: 'z', nos: 'z', vos: 'z',
  un: 'n', on: 'n', en: 'n', mon: 'n', ton: 'n', son: 'n', bien: 'n', rien: 'n', est: 't', tout: 't', petit: 't', grand: 't', quand: 't', sont: 't', cet: 't',
}

const V = '[aeiouyàâéèêëîïôöùûüœ]'
const VOWEL_BEFORE = new RegExp(`${V}$`)
/** n and m color the vowel before them, unless a vowel or another n or m follows. */
const nasal = (written: string) => new RegExp(`^(${written})(?![aeiouyàâéèêëîïôöùûüœhnm])`)

/** What comes before a spoken -ent, as in "souvent" and "moment". After other letters it ends a verb and is silent. */
const SPOKEN_ENT = /^(souv|arg|acc|abs|prés|cont|serp|tal|torr|innoc|év|adolesc)$|(^|[^i])([^aiory])m$|^mom$/

const rules: Rules = (before) => {
  const voiced = new RegExp(V).test(before.replace(/[qg]u$/, ''))
  return [
    // Silent endings.
    ...(voiced ? [[/^ent$/, SPOKEN_ENT.test(before) ? 'aN' : ''], [/^(e|es)$/, '']] as Rule[] : []),
    ...(before ? [[/^(s|x|t|d|p|z|ts|ds|ps|cs|gs|g)$/, ''], [/^(er|ez)$/, 'e']] as Rule[] : []),
    [/^tion/, before.endsWith('s') ? 't j oN' : 's j oN'],
    [/^(eau|au)/, 'o'], ...(/[eœ]u$/.test(before) ? [[/^ill?e?/, 'j'] as Rule] : []), [/^(œu|oeu|eû|eu|œ)/, 'oe'],
    [/^ouill?e?/, 'u j'], [/^aill?e?(?=s?$|[aeou])/, 'a j'], [/^eill?e?(?=s?$|[aeou])/, 'E j'], [/^ill/, 'i j'],
    [/^oin(?![aeiouy])/, 'w eN'], [/^oy(?=[aeiou])/, 'w a j'], [/^o[iîy]/, 'w a'], [/^ou(?=[aeiéè](?!s?$))/, 'w'], [/^o[uùû]/, 'u'],
    [/^ien(?![aeiouyéèn])/, 'j eN'], [nasal('ain|aim|ein|eim'), 'eN'], [nasal('in|im|yn|ym|un|um'), 'eN'], [nasal('an|am|en|em'), 'aN'], [nasal('on|om'), 'oN'],
    [/^ay(?=[aeiou])/, 'E j'], [/^(ai|aî|ei|ay)/, 'E'],
    [/^ch/, 'S'], [/^ph/, 'f'], [/^th/, 't'], [/^gn/, 'J'], [/^gu(?=[eiéèêy])/, 'g'], [/^ge(?=[aou])/, 'Z'], [/^g(?=[eiéèêyî])/, 'Z'], [/^g/, 'g'],
    [/^sc(?=[eiéèê])/, 's'], [/^c(?=[eiéèêyî])/, 's'], [/^ç/, 's'], [/^qu/, 'k'], [/^[cq]/, 'k'], [/^j/, 'Z'], [/^h/, ''],
    [/^ss/, 's'], [/^ll/, 'l'], [/^nn/, 'n'], [/^mm/, 'm'], [/^rr/, 'r'], [/^tt/, 't'], [/^pp/, 'p'], [/^ff/, 'f'], ...(VOWEL_BEFORE.test(before) ? [[new RegExp(`^s(?=${V})`), 'z'] as Rule] : []), [/^z/, 'z'],
    [/^x/, before === 'e' ? 'g z' : 'k s'],
    [/^é/, 'e'], [/^[èêë]/, 'E'], [/^e(?=([bcdfgklmnprst])\1)/, 'E'], [/^e(?=[bcdfgptv][rl])/, '@'], [/^e(?=[bcdfglmprstvx][bcdfglmnpqrstv])/, 'E'], [/^e(?=[rlcf]s?$|x)/, 'E'], [/^e/, '@'],
    [/^u(?=[iî])/, 'w'], [/^u(?=[éèea](?!s?$|nt$))/, 'w'], [/^[uùûü]/, 'y'], [/^y(?=[aeiouéè])/, 'j'], [/^i(?=[aeouéèêœ](?!s?$|nt$)|é)/, 'j'], [/^[iîïy]/, 'i'],
    [/^[aàâ]/, 'a'], [/^o(?=s?$)/, 'o'], [/^[oô]/, 'O'], ...LETTERS,
  ]
}
/** French, for singers who do not speak it. Silent letters are left out, and words are linked. */
export function spellFrench(line: string, reader: Reader): string {
  return line.normalize('NFC').replace(/\p{L}+/gu, (written, at: number) => {
    const word = written.toLowerCase()
    const sounds = WORDS[word]?.split(' ') ?? applyRules(word.replace(/(?<!e)([bdfklmnprt])\1(?=.)(?<!ill)/g, '$1'), rules)
    if (!sounds) return written
    const link = new RegExp(`^${V}`).test(word) && LINKS[/(\p{L}+) $/u.exec(line.slice(0, at))?.[1].toLowerCase() ?? '']
    return spellSounds(link ? [link, ...sounds] : sounds, reader)
  })
}
