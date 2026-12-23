import type { Reader } from './lyrics'
import { spellSounds } from './sounds'

/** From the start of what is left of a word: what is written, and what is heard. The first rule that fits wins. */
export type Rule = [written: RegExp, sounds: string]
/** `before` is the text already read, for rules that depend on it. */
export type Rules = (before: string) => Rule[]

export const LETTERS: Rule[] = [
  [/^b/, 'b'], [/^d/, 'd'], [/^f/, 'f'], [/^k/, 'k'], [/^l/, 'l'], [/^m/, 'm'], [/^n/, 'n'], [/^p/, 'p'], [/^t/, 't'], [/^v/, 'v'], [/^w/, 'w'], [/^r/, 'r'], [/^s/, 's'],
]
const VOWEL = /[aeiouáéíóúàèìòùäöüy]$/

/** Latin American, as in most songs: c and z are said s. */
const spanish: Rules = (before) => [
  [/^ch/, 'tS'], [/^ll/, 'j'], [/^rr/, 'rr'], [/^qu(?=[eiéí])/, 'k'], [/^gu(?=[eiéí])/, 'g'], [/^gü/, 'g w'], [/^gu(?=[aoáó])/, 'g w'], [/^g(?=[eiéí])/, 'h'], [/^g/, 'g'],
  [/^c(?=[eiéí])/, 's'], [/^c/, 'k'], [/^q/, 'k'], [/^z/, 's'], [/^j/, 'h'], [/^ñ/, 'J'], [/^h/, ''], [/^v/, 'b'], [/^x/, 'k s'],
  ...(before ? [] : [[/^r/, 'rr'] as Rule]),
  [/^uy$/, 'w i'], [/^y$/, 'i'], [/^y/, 'j'], [/^i(?=[aeouáéóú])/, 'j'], [/^u(?=[aeioáéíó])/, 'w'],
  [/^[aá][iy](?![aeouáéóú])/, 'ai'], [/^[aá]u/, 'au'], [/^[eé][iy](?![aeouáéóú])/, 'ei'], [/^[oó][iy](?![aeouáéóú])/, 'oi'],
  [/^[aá]/, 'a'], [/^[eé]/, 'e'], [/^[ií]/, 'i'], [/^[oó]/, 'o'], [/^[uúü]/, 'u'], ...LETTERS,
]

const italian: Rules = (before) => [
  [/^sc(?=[eiéèì])i?(?=[aou])/, 'S'], [/^sc(?=[eiéèì])/, 'S'], [/^sch/, 's k'],
  [/^gli(?=[aeou])/, 'L'], [/^gli/, 'L i'], [/^gn/, 'J'],
  [/^cc(?=[ei])i?(?=[aou])/, 't tS'], [/^cc(?=[eiéèì])/, 't tS'], [/^gg(?=[ei])i?(?=[aou])/, 'd dZ'], [/^gg(?=[eiéèì])/, 'd dZ'],
  [/^ci(?=[aouàòù])/, 'tS'], [/^c(?=[eiéèì])/, 'tS'], [/^gi(?=[aouàòù])/, 'dZ'], [/^g(?=[eiéèì])/, 'dZ'],
  [/^cch/, 'k k'], [/^ch/, 'k'], [/^ggh/, 'g g'], [/^gh/, 'g'], [/^c?qu/, 'k w'], [/^gu(?=[aeio])/, 'g w'], [/^c/, 'k'], [/^g/, 'g'],
  [/^zz/, 't ts'], [/^z/, 'ts'], [/^h/, ''], [/^j/, 'j'], [/^x/, 'k s'], [/^y/, 'i'],
  ...(VOWEL.test(before) ? [[/^s(?=[aeiouàèéìòù])/, 'z'] as Rule] : []), [/^s(?=[bdgvlmnr])/, 'z'],
  [/^i(?=[aeouàèéòù])(?!o$|a$)/, 'j'], [/^u(?=[oò])/, 'w'],
  [/^a[i](?![aeou])/, 'ai'], [/^au/, 'au'], [/^[eèé]i(?![aeou])/, 'ei'], [/^[oò]i(?![aeou])/, 'oi'],
  [/^[aà]/, 'a'], [/^[eé]/, 'e'], [/^è/, 'E'], [/^[iì]/, 'i'], [/^[oòó]/, 'o'], [/^[uù]/, 'u'], ...LETTERS,
]

const german: Rules = (before) => {
  const inside = VOWEL.test(before)
  const start = !before || /^(ver|be|ge|ent|er|zer|auf|aus|an|ab|ein|hin|her|vor)$/.test(before)
  return [
    [/^tsch/, 'tS'], [/^sch/, 'S'], ...(start ? [[/^st/, 'S t'], [/^sp/, 'S p']] as Rule[] : []),
    [/^chs/, 'k s'], [/^ch/, /(^|[^eä])u$|[ao]$/.test(before) ? 'x' : 'C'], [/^ck/, 'k'], [/^ph/, 'f'], [/^th/, 't'], [/^tz/, 'ts'], [/^dt$/, 't'],
    [/^ig$/, 'I C'], [/^ng/, 'N'], [/^nk/, 'N k'], [/^qu/, 'k v'], [/^pf/, 'p f'], [/^(ss|ß)/, 's'],
    [/^(bb|b)$/, 'p'], [/^d$/, 't'], [/^g$/, 'k'], [/^b(?=s?t$)/, 'p'], [/^g(?=s?t$)/, 'k'],
    [/^s(?=[aeiouäöüy])/, !before || inside || /[lmnr]$/.test(before) || start ? 'z' : 's'],
    [/^v/, 'f'], [/^w/, 'v'], [/^z/, 'ts'], [/^j/, 'j'], [/^x/, 'k s'], [/^c/, 'k'], [/^g/, 'g'],
    ...(inside ? [[/^h(?![aou])/, ''] as Rule] : []), [/^h/, 'h'],
    [/^(ei|ai|ey|ay)/, 'ai'], [/^ie/, 'i'], [/^(eu|äu)/, 'oi'], [/^au/, 'au'], [/^aa/, 'a'], [/^ee/, 'e'], [/^oo/, 'o'],
    // The endings -e, -en, -el, -er and the first e of ge- and be- are weak.
    ...(before && /[aeiouäöüy]/.test(before) ? [[/^er$/, 'V'], [/^e(?=(n|l|m|s|t|st|rn|ln)?$)/, '@']] as Rule[] : []),
    ...(/^(g|b)$/.test(before) ? [[/^e(?=[bdfgklmnprstvwz][aeiouäöülr])/, '@'] as Rule] : []),
    [/^e(?=h|[bdfgklmnprst][aeiouäöü])/, 'e'], [/^[eä]/, 'E'], [/^a/, 'a'], [/^i/, 'i'], [/^o/, 'o'], [/^u/, 'u'], [/^ö/, 'oe'], [/^[üy]/, 'y'], ...LETTERS,
  ]
}

const RULES = { es: spanish, it: italian, de: german }
/** Doubled letters that only make the vowel before them short. */
const DOUBLED = { es: /([^rlnc\W])\1/g, it: /(?!)/, de: /([bdfgklmnprt])\1/g }

function hear(word: string, language: keyof typeof RULES): string[] | null {
  const text = language === 'de' ? word.replace(DOUBLED.de, '$1') : word.replace(DOUBLED[language], '$1')
  return applyRules(text, RULES[language])
}

/** Null when a letter fits no rule: the word is then better left as it is. */
export function applyRules(text: string, rules: Rules): string[] | null {
  const sounds: string[] = []
  for (let at = 0; at < text.length; ) {
    const rest = text.slice(at)
    const rule = rules(text.slice(0, at)).find(([written]) => written.test(rest))
    if (!rule) return null
    sounds.push(...rule[1].split(' ').filter(Boolean))
    at += rule[0].exec(rest)![0].length
  }
  return sounds
}

/** Spanish, Italian and German are written close to how they are said. A few rules do the work. */
export function spellByRules(line: string, language: keyof typeof RULES, reader: Reader): string {
  return line.normalize('NFC').replace(/\p{L}+/gu, (word) => {
    const sounds = hear(word.toLowerCase(), language)
    return sounds?.length ? spellSounds(sounds, reader) : sounds ? '' : word
  })
}
