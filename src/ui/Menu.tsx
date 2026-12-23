import { useEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '../i18n'
import { IconButton } from './controls'
import { shortcut } from './format'
import { Icon, ICON_STYLES, TrackIcon, type IconStyle } from './icons'
import { LanguageSwitch } from './LanguageSwitch'
import { LOOKS, Mark, type LookName } from './look'
import { ModeSwitch } from './ModeSwitch'
import { useSession } from './session'

/** Everything that is not needed all the time. */
export function Menu() {
  const { state, appearance, setAppearance, setDialog, pickFiles } = useSession()
  const [page, setPage] = useState<'main' | 'look' | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const open = page !== null
  const close = () => setPage(null)

  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) close() }
    // On the whole page: the button that had the focus may have left with the previous list.
    const onKeyDown = (e: KeyboardEvent) => {
      const buttons = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')].filter((b) => b.offsetWidth)
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
      if (step) buttons.at((buttons.indexOf(document.activeElement as HTMLElement) + step) % buttons.length)!.focus()
      else if (e.key === 'Escape') { close(); buttons[0].focus() } // The button that opens the menu.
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

  const item = (label: string, hint: ReactNode, run: () => void, disabled = false) => (
    <button className="item" disabled={disabled} onClick={() => { close(); run() }}>
      {label}<span className="quiet">{hint}</span>
    </button>
  )
  return (
    <div className="menu" ref={box}>
      <IconButton icon="more" label={t('Menu')} expanded={open} onClick={() => setPage(open ? null : 'main')} />
      {page === 'main' && (
        <div className="menu-panel" role="group" aria-label={t('Menu')}>
          {item(t('Import audio or MIDI'), '', pickFiles, state.recordingTrackId !== null)}
          {item(t('Audio input and output'), '', () => setDialog('audio'))}
          {item(t('Tempo'), `${Math.round(state.project.tempo * 10) / 10} BPM`, () => setDialog('tempo'))}
          {item(t('All commands'), shortcut('⌘K'), () => setDialog('commands'))}
          <hr />
          <button className="item" aria-label={t('Look')} onClick={() => setPage('look')}>{t('Look')}<span className="quiet">{LOOKS[appearance.look].label}<Icon name="next" /></span></button>
          {item(t('Report a problem'), '', () => setDialog('feedback'))}
          <LanguageSwitch className="item narrow-only" full />
          <ModeSwitch className="narrow-only" full mode={appearance.mode} onChange={(mode) => setAppearance({ ...appearance, mode })} />
        </div>
      )}
      {page === 'look' && (
        <div className="menu-panel" role="group" aria-label={t('Look')}>
          <button className="item back" onClick={() => setPage('main')}><Icon name="back" />{t('Look')}</button>
          <hr />
          {(Object.keys(LOOKS) as LookName[]).map((look) => (
            <button className="item" key={look} aria-pressed={appearance.look === look} onClick={() => setAppearance({ ...appearance, look })}>
              <Mark look={look} />{LOOKS[look].label}{appearance.look === look && <Icon name="check" />}
            </button>
          ))}
          <hr />
          <div className="icon-styles" role="group" aria-label={t('Track icons')}>
            {(Object.keys(ICON_STYLES) as IconStyle[]).map((icons) => (
              <button
                key={icons} aria-label={t(ICON_STYLES[icons])} title={t(ICON_STYLES[icons])} aria-pressed={appearance.icons === icons}
                onClick={() => setAppearance({ ...appearance, icons })}
              >
                <TrackIcon name="voice" style={icons} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
