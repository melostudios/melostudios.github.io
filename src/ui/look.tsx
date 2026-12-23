import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type Dispatch, type SetStateAction } from 'react'
import { ICON_STYLES, type IconStyle } from './icons'

export type Theme = 'dark' | 'light'
/** What the artist chose. "system" follows the computer, also when it changes during the day. */
export type Mode = 'system' | Theme
export const MODES: Mode[] = ['light', 'dark', 'system']
export type LookName = 'minimal' | 'clips' | 'wave' | 'reel'
export interface Appearance {
  look: LookName
  mode: Mode
  /** The mode on the screen, once the computer has been asked. */
  theme: Theme
  icons: IconStyle
}

/** Track colors, for the night and day modes. The rest of each style lives in style.css. */
export const LOOKS: Record<LookName, { label: string; dark: string[]; light: string[] }> = {
  minimal: {
    label: 'Minimal',
    dark: ['#ff9c9c', '#bda9ff', '#ffb27a', '#8fc3ff', '#ff9fd0', '#f5d565'],
    light: ['#e66a6a', '#8d72ee', '#ee8636', '#4a90e0', '#e0589f', '#dba510'],
  },
  clips: {
    label: 'Clips',
    dark: ['#ff8f4a', '#cdbbff', '#f5a9c8', '#f7dc7a', '#b7c9ff', '#ffb889'],
    light: ['#ee6a1c', '#9a7df0', '#d9578f', '#d1a92a', '#6d86e8', '#f08a45'],
  },
  wave: {
    label: 'Wave',
    dark: ['#ff9d85', '#8d97ff', '#b3baff', '#8d97ff', '#b3baff', '#8d97ff'],
    light: ['#e2603f', '#2f3be8', '#5964f0', '#2f3be8', '#5964f0', '#2f3be8'],
  },
  reel: {
    label: 'Reel',
    dark: ['#f27ba2', '#b9a2e8', '#f2a65e', '#ffd466', '#e7b9d6', '#d3a5f0'],
    light: ['#de5584', '#9a7adb', '#dd7f28', '#cf9b10', '#bb6f9f', '#7a58c4'],
  },
}

const KEY = 'melo:appearance'

const night = globalThis.matchMedia?.('(prefers-color-scheme: dark)')
const subscribe = (listener: () => void) => {
  night?.addEventListener('change', listener)
  return () => night?.removeEventListener('change', listener)
}

type Settings = Omit<Appearance, 'theme'>

/** What this browser remembers, until the folder of the artist is open. */
export function savedAppearance(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    // Before modes existed, the theme was saved without having been chosen.
    if (saved && Object.hasOwn(LOOKS, saved.look) && Object.hasOwn(ICON_STYLES, saved.icons)) {
      return { look: saved.look, icons: saved.icons, mode: MODES.includes(saved.mode) ? saved.mode : 'light' }
    }
  } catch {
    // Private browsing or damaged value: use the default.
  }
  return { look: 'minimal', icons: 'solid', mode: 'light' }
}

const MODE_NAMES: Record<Mode, string> = { light: 'Day', dark: 'Night', system: 'Same as the computer' }

/** The appearance in words, for the settings file of the working folder. */
export const appearanceSettings = ({ look, mode, icons }: Settings): Record<string, string> =>
  ({ 'Day or night': MODE_NAMES[mode], Look: LOOKS[look].label, 'Track icons': ICON_STYLES[icons] })

/** What can be written for each of them. */
export const appearanceChoices = (): Record<string, string[]> =>
  ({ 'Day or night': Object.values(MODE_NAMES), Look: Object.values(LOOKS).map(({ label }) => label), 'Track icons': Object.values(ICON_STYLES) })

/** Reads the words back. The file may have been changed by hand: what makes no sense keeps its current value. */
export function readAppearance(settings: Record<string, string>, current: Settings): Settings {
  const find = <T extends string>(names: Record<T, string>, written: string | undefined, otherwise: T): T =>
    (Object.keys(names) as T[]).find((k) => names[k].toLowerCase() === written?.trim().toLowerCase()) ?? otherwise
  const looks = Object.fromEntries(Object.entries(LOOKS).map(([k, v]) => [k, v.label])) as Record<LookName, string>
  const next: Settings = {
    mode: find(MODE_NAMES, settings['Day or night'], current.mode),
    look: find(looks, settings.Look, current.look),
    icons: find(ICON_STYLES, settings['Track icons'], current.icons),
  }
  return next.mode === current.mode && next.look === current.look && next.icons === current.icons ? current : next
}

/** The look and the mode, shared by the first screen and the studio, and kept for the next visit. */
export function useAppearance(): [Appearance, Dispatch<SetStateAction<Settings>>] {
  const [settings, setSettings] = useState(savedAppearance)
  const { look, icons, mode } = settings
  const system: Theme = useSyncExternalStore(subscribe, () => night?.matches ?? false) ? 'dark' : 'light'
  const theme = mode === 'system' ? system : mode
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ look, icons, mode }))
    } catch {
      // Private browsing: the choice lasts until the page closes.
    }
  }, [look, icons, mode])
  return [useMemo(() => ({ look, icons, mode, theme }), [look, icons, mode, theme]), setSettings]
}

export function showAppearance({ look, theme }: Pick<Appearance, 'look' | 'theme'>, screen: 'home' | 'studio') {
  Object.assign(document.documentElement.dataset, { look, theme, screen })
  const color = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', color)
}

export function trackColor({ look, theme }: Pick<Appearance, 'look' | 'theme'>, color: number): string {
  const colors = LOOKS[look][theme]
  return colors[color % colors.length]
}

/** Dark text on a track color, unless it is too dark for that. */
export function textOn(color: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => (parseInt(color.slice(i, i + 2), 16) / 255) ** 2.2)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.19 ? '#17151c' : '#fff'
}

export const withColor = (color: string) => ({ '--c': color, '--on-color': textOn(color) }) as CSSProperties

const BLOCKS = (
  <>
    <g fill="var(--mark)">
      <rect x="2" y="8" width="19" height="84" rx="6" />
      <rect x="24" y="8" width="15" height="36" rx="6" />
      <rect x="61" y="8" width="15" height="36" rx="6" />
      <rect x="79" y="8" width="19" height="84" rx="6" />
    </g>
    <rect x="42" y="32" width="16" height="36" rx="6" fill="var(--mark-dot)" />
  </>
)

const MARKS: Record<LookName, React.ReactNode> = {
  minimal: BLOCKS,
  clips: BLOCKS,
  wave: (
    <path
      d="M13 80C13 38 19 20 31 20S43 62 50 62S57 20 69 20S87 38 87 80"
      fill="none" stroke="var(--mark)" strokeWidth="15" strokeLinecap="round"
    />
  ),
  reel: (
    <>
      <path
        d="M12 82V46a19 19 0 0 1 38 0V82M50 46a19 19 0 0 1 38 0V82"
        fill="none" stroke="var(--mark)" strokeWidth="13" strokeLinecap="round"
      />
      <circle cx="31" cy="47" r="6.5" fill="var(--mark-dot)" />
      <circle cx="69" cy="47" r="6.5" fill="var(--mark-dot)" />
    </>
  ),
}

export function Mark({ look }: { look: LookName }) {
  return (
    <span className="mark" data-look={look}>
      <svg viewBox="0 0 100 100" aria-hidden="true">{MARKS[look]}</svg>
    </span>
  )
}
