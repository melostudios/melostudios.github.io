import { mark } from '../i18n'

/** Original icons, drawn on a 24 by 24 grid. */
const CONTROLS = {
  undo: 'M9 7L5 11l4 4M5 11h9a5 5 0 0 1 0 10h-2',
  redo: 'M15 7l4 4-4 4M19 11h-9a5 5 0 0 0 0 10h2',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  start: 'M6 6v12M18 6l-8 6 8 6z',
  play: 'M8 5.5l11 6.5-11 6.5z',
  pause: 'M8 6v12M16 6v12',
  record: 'M12 6.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z',
  loop: 'M7 7h8a5 5 0 0 1 0 10H9a5 5 0 0 1-4.5-7M9 4L6 7l3 3',
  metronome: 'M9 4h6l3 16H6zM12 15l6-9',
  file: 'M7 3h7l4 4v14H7zM14 3v4h4',
  folder: 'M3 6h6l2 2.5h10V19H3z',
  headphones: 'M4 18v-5a8 8 0 0 1 16 0v5M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3v6h2a1 1 0 0 0 1-1z',
  plus: 'M12 5v14M5 12h14',
  people: 'M9 5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM3 20a6 6 0 0 1 12 0M16 5.5a3 3 0 0 1 0 6M17.5 14.5A5.5 5.5 0 0 1 21 20',
  lyrics: 'M4 6h16M4 11h11M4 16h14M4 21h7',
  expand: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7',
  close: 'M6 6l12 12M18 6L6 18',
  effects: 'M11 4l1.8 5.2L18 11l-5.2 1.8L11 18l-1.8-5.2L4 11l5.2-1.8zM18 3.5v4M16 5.5h4M18.5 16v4M16.5 18h4',
  pitch: 'M3 17h4v-4h5v-4h4V6h5',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  back: 'M14.5 5.5L8 12l6.5 6.5',
  next: 'M9.5 5.5L16 12l-6.5 6.5',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.4 15.4L20 20',
  screen: 'M3.5 5h17v11h-17zM9 20h6M12 16v4',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
  moon: 'M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z',
} as const

export type IconName = keyof typeof CONTROLS

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={CONTROLS[name]} />
    </svg>
  )
}

/** Icons of the tracks, with the words that suggest them. */
export const TRACK_ICONS = {
  voice: {
    label: mark('Voice'),
    words: /voice|vocal|vox|sing|lead|take|rap|voix|chant/i,
    line: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4',
  },
  choir: {
    label: mark('Choir'),
    words: /choir|backing|harmon|ooh|aah|ch(oe|œ)ur/i,
    line: 'M8 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM16 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM3 19c0-5 10-5 10 0M14 15c4-1 7 1 7 4',
  },
  drums: {
    label: mark('Drums'),
    words: /drum|kick|snare|perc|kit|hat|cymbal|shaker|batterie/i,
    line: 'M4 9c0-2 16-2 16 0v7c0 2.5-16 2.5-16 0zM4 9c0 2 16 2 16 0M7 3l4 4M18 3l-4 4',
  },
  beat: {
    label: mark('Beat'),
    words: /beat|loop|machine/i,
    line: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  },
  bass: {
    label: mark('Bass'),
    words: /bass|sub/i,
    line: 'M3 14c3-8 6-8 9 0s6 8 9 0',
  },
  guitar: {
    label: mark('Guitar'),
    words: /guitar|pick|strum|acoustic/i,
    line: 'M7 4v16M12 4v16M17 4v16M4 9h16',
  },
  keys: {
    label: mark('Keys'),
    words: /key|piano|organ|pad|rhodes|clavier|orgue/i,
    line: 'M4 5h16v14H4zM9 5v8M15 5v8',
  },
  synth: {
    label: mark('Synth'),
    words: /synth|arp|pluck|electro/i,
    line: 'M3 17V7l6 10V7l6 10V7l6 10',
  },
  strings: {
    label: mark('Strings'),
    words: /string|violin|cello|orchestra|corde|violon/i,
    line: 'M4 20C4 11 11 4 20 4M8.5 20.5c0-6.5 5.5-12 12-12M13 21c0-4.5 3.5-8 8-8',
  },
  audio: {
    label: mark('Audio'),
    words: /./,
    line: 'M4 10v4M8 6v12M12 9v6M16 4v16M20 10v4',
  },
} satisfies Record<string, { label: string; words: RegExp; line: string }>

export type TrackIconName = keyof typeof TRACK_ICONS

/** The icon somebody picked, or a guess from the name of the track. */
export function trackIcon({ name, icon }: { name: string; icon?: string }): TrackIconName {
  if (icon && Object.hasOwn(TRACK_ICONS, icon)) return icon as TrackIconName
  return (Object.keys(TRACK_ICONS) as TrackIconName[]).find((key) => TRACK_ICONS[key].words.test(name)) ?? 'audio'
}

export function TrackIcon({ name }: { name: TrackIconName }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={TRACK_ICONS[name].line} /></svg>
}
