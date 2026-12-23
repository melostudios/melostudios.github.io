import { LANGUAGES, setLanguage, t, useLanguage, type Language } from '../i18n'

/** FRA or ENG: the language of the whole studio, and the one used to read lyrics written in another alphabet. */
export function LanguageSwitch({ className = '' }: { className?: string }) {
  const language = useLanguage()
  return (
    <div className={`segments languages ${className}`} role="group" aria-label={t('Language')}>
      {(Object.keys(LANGUAGES) as Language[]).map((code) => (
        <button key={code} lang={code} aria-label={LANGUAGES[code].name} title={LANGUAGES[code].name} aria-pressed={language === code} onClick={() => setLanguage(code)}>
          {LANGUAGES[code].short}
        </button>
      ))}
    </div>
  )
}
