import { useRef } from 'react'
import { t } from '../i18n'

const ISSUES = 'https://github.com/melostudios/melostudios.github.io/issues'

/** A quiet word next to the logo: the studio is young, so keep a copy, and tell us what breaks. */
export function Beta() {
  const button = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={button} className="beta" popoverTarget="beta" title={t('About this version')}>{t('Beta')}</button>
      {/* The browser closes it with Escape or a click elsewhere, and shows it above everything, so it needs a place on the screen. */}
      <div
        id="beta" popover="auto" role="group" className="beta-panel" aria-label={t('About this version')}
        onBeforeToggle={(e) => {
          const { left, bottom } = button.current!.getBoundingClientRect()
          e.currentTarget.style.left = `${Math.max(12, Math.min(left - 16, innerWidth - 292))}px`
          e.currentTarget.style.top = `${bottom + 12}px`
        }}
      >
        <p>{t('This is a beta version: some things may not work yet. Keep a copy of the songs that matter to you.')}</p>
        <a href={ISSUES} target="_blank" rel="noreferrer">{t('Report a problem')}</a>
      </div>
    </>
  )
}
