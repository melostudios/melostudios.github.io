import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type Dispatch, type SetStateAction } from 'react'

export type Theme = 'dark' | 'light'
/** What the artist chose. "system" follows the computer, also when it changes during the day. */
export type Mode = 'system' | Theme
export const MODES: Mode[] = ['light', 'dark', 'system']
export interface Appearance {
  mode: Mode
  /** The mode on the screen, once the computer has been asked. */
  theme: Theme
}

/**
 * Track colors, for the night and day modes. A project keeps the number of a color:
 * add new ones at the end, so that saved songs keep theirs. The other colors live in style.css.
 */
export const TRACK_COLORS: Record<Theme, string[]> = {
  dark: [
    '#ff9c9c', '#bda9ff', '#ffb27a', '#8fc3ff', '#ff9fd0', '#f5d565',
    '#7ddcff', '#dda0f5', '#a3b0ff', '#ff8a9e', '#dfb08c', '#c9c9c9',
  ],
  light: [
    '#e66a6a', '#8d72ee', '#ee8636', '#4a90e0', '#e0589f', '#dba510',
    '#45b1ea', '#b565d8', '#5468e0', '#cc3d5e', '#b0744c', '#747474',
  ],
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
    if (MODES.includes(saved?.mode)) return { mode: saved.mode }
  } catch {
    // Private browsing or damaged value: use the default.
  }
  return { mode: 'light' }
}

const MODE_NAMES: Record<Mode, string> = { light: 'Day', dark: 'Night', system: 'Same as the computer' }

/** The appearance in words, for the settings file of the working folder. */
export const appearanceSettings = ({ mode }: Settings): Record<string, string> => ({ 'Day or night': MODE_NAMES[mode] })

/** What can be written there. */
export const appearanceChoices = (): Record<string, string[]> => ({ 'Day or night': Object.values(MODE_NAMES) })

/** Reads the words back. The file may have been changed by hand: what makes no sense keeps its current value. */
export function readAppearance(settings: Record<string, string>, current: Settings): Settings {
  const written = settings['Day or night']?.trim().toLowerCase()
  const mode = MODES.find((m) => MODE_NAMES[m].toLowerCase() === written) ?? current.mode
  return mode === current.mode ? current : { mode }
}

/** The mode, shared by the first screen and the studio, and kept for the next visit. */
export function useAppearance(): [Appearance, Dispatch<SetStateAction<Settings>>] {
  const [settings, setSettings] = useState(savedAppearance)
  const { mode } = settings
  const system: Theme = useSyncExternalStore(subscribe, () => night?.matches ?? false) ? 'dark' : 'light'
  const theme = mode === 'system' ? system : mode
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ mode }))
    } catch {
      // Private browsing: the choice lasts until the page closes.
    }
  }, [mode])
  return [useMemo(() => ({ mode, theme }), [mode, theme]), setSettings]
}

export function showAppearance({ theme }: Pick<Appearance, 'theme'>, screen: 'home' | 'studio') {
  Object.assign(document.documentElement.dataset, { theme, screen })
  const color = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', color)
}

export function trackColor({ theme }: Pick<Appearance, 'theme'>, color: number): string {
  const colors = TRACK_COLORS[theme]
  return colors[color % colors.length]
}

/** Dark text on a track color, unless it is too dark for that. */
export function textOn(color: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => (parseInt(color.slice(i, i + 2), 16) / 255) ** 2.2)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.19 ? '#17151c' : '#fff'
}

export const withColor = (color: string) => ({ '--c': color, '--on-color': textOn(color) }) as CSSProperties

/** The logo: an M made of the blocks of a song, with the voice in the middle. */
export function Mark() {
  return (
    <span className="mark">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <g fill="var(--ink)">
          <rect x="2" y="8" width="19" height="84" rx="6" />
          <rect x="24" y="8" width="15" height="36" rx="6" />
          <rect x="61" y="8" width="15" height="36" rx="6" />
          <rect x="79" y="8" width="19" height="84" rx="6" />
        </g>
        <rect x="42" y="32" width="16" height="36" rx="6" fill="var(--record)" />
      </svg>
    </span>
  )
}
