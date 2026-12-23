import { useSyncExternalStore } from 'react'

/**
 * The words of the interface, in the language of the artist.
 *
 * The code is written in English, and the English text is the key: t('Add track').
 * Each other language has a folder next to this file, with one file per screen or feature.
 */

export type Language = 'en' | 'fr'

/** To add a language: one line here, and a folder with its translations. */
export const LANGUAGES: Record<Language, { short: string; name: string; invite: string }> = {
  fr: { short: 'FR', name: 'Français', invite: 'Passer en français' },
  en: { short: 'EN', name: 'English', invite: 'Switch to English' },
}

const files = import.meta.glob<Record<string, string>>('./*/*.ts', { eager: true, import: 'default' })
const dictionaries: Partial<Record<string, Map<string, string>>> = {}
for (const [path, words] of Object.entries(files)) {
  const dictionary = (dictionaries[path.split('/')[1]] ??= new Map())
  for (const [text, translation] of Object.entries(words)) dictionary.set(text, translation)
}

const KEY = 'melo:language'
const isLanguage = (value: unknown): value is Language => typeof value === 'string' && Object.hasOwn(LANGUAGES, value)

/** The first language of the browser that the studio speaks. */
export function preferredLanguage(wanted: readonly string[]): Language {
  return wanted.map((tag) => tag.toLowerCase().split('-')[0]).find(isLanguage) ?? 'en'
}

function firstLanguage(): Language {
  try {
    const saved = localStorage.getItem(KEY)
    if (isLanguage(saved)) return saved
  } catch {
    // Private browsing: follow the browser.
  }
  return preferredLanguage(globalThis.navigator?.languages ?? [])
}

let current = firstLanguage()
const listeners = new Set<() => void>()
const show = () => {
  if (globalThis.document) document.documentElement.lang = current
}
show()

export const getLanguage = () => current

export function setLanguage(language: Language) {
  try {
    localStorage.setItem(KEY, language)
  } catch {
    // Private browsing: the choice lasts until the page closes.
  }
  if (language === current) return
  current = language
  show()
  for (const listener of listeners) listener()
}

/** Calls back after each change of language. Returns a function that stops it. */
export function onLanguageChange(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** The language in use. The component is drawn again when it changes. */
export const useLanguage = () => useSyncExternalStore(onLanguageChange, getLanguage)

/** For dates and numbers: the regional version chosen in the browser, such as fr-CH, when there is one. */
export const locale = () => globalThis.navigator?.languages?.find((tag) => tag.toLowerCase().split('-')[0] === current) ?? current

type Values = Record<string, string | number>

/**
 * Translates a text: t('Delete {name}', { name }).
 * What follows a bar tells apart two meanings of the same word, and is never shown: t('High|voice').
 */
export function t(text: string, values?: Values): string {
  const translation = dictionaries[current]?.get(text)
  return fill(translation === undefined ? text.replace(/\|.*$/, '') : typeset(translation), values)
}

/** Marks a text kept in a table, to be translated with t() when it is shown. */
export const mark = (text: string) => text

const fill = (text: string, values?: Values) =>
  values ? text.replace(/\{(\w+)\}/g, (hole, name) => (Object.hasOwn(values, name) ? String(values[name]) : hole)) : text

/** French puts a space before some signs. It must not start a new line. */
const typeset = (text: string) => (current === 'fr' ? text.replace(/ (?=[:;?!»%])/g, '\u00a0').replace(/« /g, '«\u00a0') : text)

/**
 * Translates a message of the engine, which only speaks English and has already filled in names and numbers.
 * "{reason}" stands for another message.
 */
export function translateMessage(message: string): string {
  const whole = translateWhole(message)
  if (whole !== undefined) return whole
  const parts = message.split(/(?<=[.?!]) (?=[A-Z])/).map(translateWhole)
  return parts.every((part) => part !== undefined) ? parts.join(' ') : message
}

function translateWhole(message: string): string | undefined {
  const dictionary = dictionaries[current]
  if (!dictionary) return message
  if (dictionary.has(message)) return t(message)
  for (const { text, pattern } of patternsOf(dictionary)) {
    const values = pattern.exec(message)?.groups
    if (values) return t(text, 'reason' in values ? { ...values, reason: translateMessage(values.reason) } : { ...values })
  }
}

const patterns = new Map<Map<string, string>, { text: string; pattern: RegExp }[]>()
function patternsOf(dictionary: Map<string, string>) {
  let found = patterns.get(dictionary)
  if (!found) {
    found = [...dictionary.keys()].filter((text) => /\{\w+\}/.test(text)).map((text) => ({
      text,
      pattern: new RegExp(`^${text.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, '(?<$1>.+?)')}$`, 's'),
    }))
    patterns.set(dictionary, found)
  }
  return found
}
