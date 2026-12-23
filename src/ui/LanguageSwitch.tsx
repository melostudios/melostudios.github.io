import { LANGUAGES, setLanguage, useLanguage, type Language } from '../i18n'

/** Shows the other language, and changes to it. This is also the language used to read lyrics written in another alphabet. */
export function LanguageSwitch({ className = '', full }: { className?: string; full?: boolean }) {
  const codes = Object.keys(LANGUAGES) as Language[]
  const next = codes[(codes.indexOf(useLanguage()) + 1) % codes.length]
  const { short, name, invite } = LANGUAGES[next]
  // Written in the language it leads to, for those who cannot read the current one.
  return (
    <button className={`language ${className}`} lang={next} aria-label={`${full ? name : short}. ${invite}`} title={invite} onClick={() => setLanguage(next)}>
      {full ? name : short}
    </button>
  )
}
