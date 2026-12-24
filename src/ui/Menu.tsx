import { AutoButton } from './AutoButton'
import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { IconButton } from './controls'
import { LanguageSwitch } from './LanguageSwitch'
import { ModeSwitch } from './ModeSwitch'
import { useSession } from './session'

/** On a phone only: what has its own button on a larger screen. */
export function Menu() {
  const { appearance, setAppearance, setDialog } = useSession()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const onKeyDown = (e: KeyboardEvent) => {
      const buttons = [...box.current!.querySelectorAll('button')]
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
      if (step) buttons.at((buttons.indexOf(document.activeElement as HTMLButtonElement) + step) % buttons.length)!.focus()
      else if (e.key === 'Escape') { setOpen(false); buttons[0].focus() } // The button that opens the menu.
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    addEventListener('pointerdown', outside)
    addEventListener('keydown', onKeyDown, true)
    return () => {
      removeEventListener('pointerdown', outside)
      removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  const item = (label: string, run: () => void) => <button className="item" onClick={() => { setOpen(false); run() }}>{label}</button>
  return (
    <div className="menu" ref={box}>
      <IconButton icon="more" label={t('Menu')} expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <div className="menu-panel" role="group" aria-label={t('Menu')}>
          <AutoButton className="item collab-narrow" onRun={() => setOpen(false)} />
          {item(t('Audio input and output'), () => setDialog('audio'))}
          {item(t('All commands'), () => setDialog('commands'))}
          {item(t('Report a problem'), () => setDialog('feedback'))}
          <hr />
          <LanguageSwitch className="item" full />
          <ModeSwitch full mode={appearance.mode} onChange={(mode) => setAppearance({ mode })} />
        </div>
      )}
    </div>
  )
}
