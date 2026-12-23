import { afterEach, describe, expect, it } from 'vitest'
import { getLanguage, preferredLanguage, setLanguage, t, translateMessage } from '../src/i18n'

afterEach(() => setLanguage('en'))

const translations = import.meta.glob<Record<string, string>>('../src/i18n/*/*.ts', { eager: true, import: 'default' })
const sources = Object.entries(import.meta.glob<string>(['../src/**/*.{ts,tsx}', '!../src/i18n/**'], { eager: true, query: '?raw', import: 'default' }))
const languages = [...new Set(Object.keys(translations).map((path) => path.split('/')[3]))]
const holes = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(([hole]) => hole).sort()

describe('language', () => {
  it('follows the browser, and falls back to English', () => {
    expect(preferredLanguage(['fr-CH', 'en'])).toBe('fr')
    expect(preferredLanguage(['pt-BR', 'en-US', 'fr'])).toBe('en')
    expect(preferredLanguage(['ko'])).toBe('en')
    expect(preferredLanguage([])).toBe('en')
  })
  it('translates and fills in names', () => {
    expect(t('Delete {name}', { name: 'Demo' })).toBe('Delete Demo')
    setLanguage('fr')
    expect(getLanguage()).toBe('fr')
    expect(t('Delete {name}', { name: 'Demo' })).toBe('Supprimer Demo')
    // The signs French sets apart stay on the same line. Names are left as typed.
    expect(t('Where do you want to keep your music?')).toBe('Où veux-tu garder ta musique\u00a0?')
    expect(t('Delete {name}', { name: 'Why ? {name}' })).toBe('Supprimer Why ? {name}')
  })
  it('shows the English text when a translation is missing, without its note', () => {
    setLanguage('fr')
    expect(t('Not translated')).toBe('Not translated')
    expect(t('Not translated|a note')).toBe('Not translated')
  })
})

describe('messages of the engine', () => {
  it('are translated once filled in', () => {
    setLanguage('fr')
    expect(translateMessage('A project can hold 64 tracks at most.')).toBe('Un projet peut contenir 64 pistes au maximum.')
    expect(translateMessage('The folder keeps its previous name. This project is open in another tab.'))
      .toBe('Le dossier garde son ancien nom. Ce projet est ouvert dans un autre onglet.')
    expect(translateMessage('The sound was interrupted by the computer. The take is kept up to that point.'))
      .toBe('L’ordinateur a coupé le son. La prise est gardée jusque-là.')
    expect(translateMessage('Some audio is missing on this device: a.wav. Some audio cannot be read by this browser: b.mp3. The files are kept.'))
      .toContain('a.wav')
  })
  it('are left alone when unknown, or in English', () => {
    expect(translateMessage('This project is open in another tab.')).toBe('This project is open in another tab.')
    setLanguage('fr')
    expect(translateMessage('Something new. This project is open in another tab.')).toBe('Something new. This project is open in another tab.')
  })
})

describe.each(languages)('translations: %s', (language) => {
  const entries = Object.entries(translations).filter(([path]) => path.includes(`/i18n/${language}/`)).flatMap(([, words]) => Object.entries(words))

  it('keep the names and numbers of the English text', () => {
    for (const [text, translation] of entries) expect(holes(translation), text).toEqual(holes(text))
  })
  it('give each text one translation', () => {
    const seen = new Map<string, string>()
    for (const [text, translation] of entries) {
      expect(seen.get(text) ?? translation, text).toBe(translation)
      seen.set(text, translation)
    }
  })
  it('list what is still missing', () => {
    const known = new Set(entries.map(([text]) => text))
    const used = sources.flatMap(([path, code]) => {
      const shown = [...code.matchAll(/\b(?:t|mark)\(\s*(['"`])((?:\\.|(?!\1).)*)\1/gs)].map((m) => m[2])
      // The engine does not translate: its errors and problems are translated when they are shown.
      const said = [...code.matchAll(/(?:Error\(|problem: )\s*(['"`])([^$\n]*?)\1/g)].map((m) => m[2])
      return [...shown, ...said].map((text) => ({ path, text: text.replace(/\\(['"`])/g, '$1') }))
    })
    expect(used.length).toBeGreaterThan(20)
    const missing = used.filter(({ text }) => !known.has(text))
    // Not a failure: the English text is shown, and somebody else may speak the language.
    if (missing.length) console.warn(`No "${language}" translation yet:\n${missing.map(({ path, text }) => `  ${path}: ${text}`).join('\n')}`)
  })
})
