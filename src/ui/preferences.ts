import { getLanguage, LANGUAGES, onLanguageChange, setLanguage, type Language } from '../i18n'
import type { Setting } from '../studio/markdown'
import type { Studio } from '../studio/studio'
import { appearanceChoices, appearanceSettings, savedAppearance } from './look'
import { sitesSetting } from './sites'
import { myStylesSetting } from './myStyles'

const LANGUAGE = 'Language'

/** Every setting of the interface, as it is now, for the settings file of the working folder. */
export function interfaceSettings(): Setting[] {
  const appearance = appearanceSettings(savedAppearance())
  return [
    { name: LANGUAGE, value: LANGUAGES[getLanguage()].name, choices: Object.values(LANGUAGES).map(({ name }) => name) },
    ...Object.entries(appearanceChoices()).map(([name, choices]) => ({ name, value: appearance[name], choices })),
    sitesSetting(),
    myStylesSetting(),
  ]
}

/** Reads a language written by hand: "Français", "French", "fr"… */
export function readLanguage(written = ''): Language | undefined {
  const wanted = written.trim().toLowerCase()
  const inEnglish = new Intl.DisplayNames(['en'], { type: 'language' })
  return (Object.keys(LANGUAGES) as Language[]).find((code) => [code, LANGUAGES[code].name, inEnglish.of(code)].some((name) => name?.toLowerCase() === wanted))
}

/** Follows the language of the settings file, and writes there the one chosen on the screen. */
export function shareLanguage(studio: Studio): () => void {
  let last: object | undefined
  const read = () => {
    const { settings } = studio.state
    if (settings === last) return
    last = settings
    const language = readLanguage(settings[LANGUAGE])
    if (language) setLanguage(language)
  }
  read()
  const stopReading = studio.subscribe(read)
  const stopWriting = onLanguageChange(() => {
    if (readLanguage(studio.state.settings[LANGUAGE]) !== getLanguage()) studio.saveSettings({ [LANGUAGE]: LANGUAGES[getLanguage()].name })
  })
  return () => {
    stopReading()
    stopWriting()
  }
}
