import { useRef, useState } from 'react'
import { t } from '../i18n'
import { Feedback } from './Feedback'

/** A quiet word next to the logo: the studio is young, so keep a copy, and tell us what breaks. */
export function Beta() {
  const button = useRef<HTMLButtonElement>(null)
  const [writing, setWriting] = useState(false)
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
        <button className="link" onClick={(e) => { e.currentTarget.parentElement!.hidePopover(); setWriting(true) }}>{t('Report a problem')}</button>
      </div>
      {writing && <Feedback onClose={() => setWriting(false)} />}
    </>
  )
}
