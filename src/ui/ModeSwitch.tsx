import { t } from '../i18n'
import { Icon } from './icons'
import { MODES, type Mode } from './look'

/** Day, night, or whatever the computer uses. One icon shows the mode in use, and a click goes to the next one. */
export function ModeSwitch({ mode, onChange, className = '', full }: { mode: Mode; onChange: (mode: Mode) => void; className?: string; full?: boolean }) {
  const names: Record<Mode, string> = { system: t('Same as the computer'), light: t('Day'), dark: t('Night') }
  const next = MODES[(MODES.indexOf(mode) + 1) % MODES.length]
  const label = t('Display: {mode}', { mode: names[mode] })
  return (
    <button
      className={full ? `item mode ${className}` : `icon-button mode ${className}`} aria-label={label}
      title={t('{label}. Click for: {next}', { label, next: names[next] })} data-mode={mode} onClick={() => onChange(next)}
    >
      {full && <span>{label}</span>}
      <Icon name={({ system: 'screen', light: 'sun', dark: 'moon' } as const)[mode]} />
    </button>
  )
}
