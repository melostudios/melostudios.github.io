import { mark } from '../i18n'

/** The words of the song, kept in the project. Times are in seconds. */
export interface LyricLine {
  text: string
  /** When the line starts. A line without a time never lights up. */
  at?: number
  /** How to pronounce it, corrected by the artist, for each reader. What the studio writes by itself is not kept here. */
  sounds?: Partial<Record<Reader, string>>
}

/** Korean and Japanese are recognised by their letters. The others must be chosen. */
export const LANGUAGES = {
  auto: mark('Korean and Japanese'),
  en: mark('English'),
  es: mark('Spanish'),
  it: mark('Italian'),
  de: mark('German'),
  fr: mark('French'),
  other: mark('Another language, I write it myself'),
} as const
export type Language = keyof typeof LANGUAGES

/** The language of the person who reads: the same sound is not written the same way for everybody. */
export const READERS = ['en', 'fr'] as const
export type Reader = (typeof READERS)[number]

export interface Lyrics {
  lines: LyricLine[]
  language: Language
}

const MAX_LINES = 2000
const MAX_TEXT = 500
const MAX_SOUND = 1500
const MAX_TIME = 24 * 60 * 60

/** Rebuilds lyrics from an untrusted project file. Damaged lyrics must not prevent the song from opening. */
export function parseLyrics(raw: unknown): Lyrics | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const { lines, language } = raw as Record<string, unknown>
  if (!Array.isArray(lines)) return undefined
  const parsed = lines.slice(0, MAX_LINES).flatMap((line: unknown): LyricLine[] => {
    if (typeof line !== 'object' || line === null) return []
    const { text, at, sounds } = line as Record<string, unknown>
    if (typeof text !== 'string') return []
    const own = parseSounds(sounds)
    return [{
      text: text.slice(0, MAX_TEXT),
      ...(typeof at === 'number' && Number.isFinite(at) && at >= 0 && at <= MAX_TIME ? { at } : {}),
      ...(own && { sounds: own }),
    }]
  })
  if (!parsed.length) return undefined
  return {
    lines: inOrder(parsed),
    language: typeof language === 'string' && Object.hasOwn(LANGUAGES, language) ? (language as Language) : 'auto',
  }
}

function parseSounds(raw: unknown): LyricLine['sounds'] {
  if (typeof raw !== 'object' || raw === null) return undefined
  const all = READERS.flatMap((reader) => {
    const sound = (raw as Record<string, unknown>)[reader]
    return typeof sound === 'string' && sound.trim() ? [[reader, sound.slice(0, MAX_SOUND)]] : []
  })
  return all.length ? Object.fromEntries(all) : undefined
}

/** Reads pasted text, with or without the `[01:23.45]` times of an LRC file. */
export function readText(pasted: string): LyricLine[] {
  const lines: LyricLine[] = []
  let timed = false
  for (const raw of pasted.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    if (/^\s*\[(ti|ar|al|au|by|re|ve|length|offset|la):[^\]]*\]\s*$/i.test(raw)) continue
    const times: number[] = []
    let rest = raw
    for (let stamp; (stamp = /^\s*\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/.exec(rest)); rest = rest.slice(stamp[0].length)) {
      times.push(Number(stamp[1]) * 60 + Number(stamp[2].replace(':', '.')))
    }
    const text = (times.length ? rest.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '') : rest).trim().slice(0, MAX_TEXT)
    if (times.length) timed = true
    // A chorus may be written once with all its times.
    lines.push(...(times.length ? times.map((at) => ({ text, at })) : [{ text }]))
  }
  if (timed) lines.sort((a, b) => (a.at === undefined || b.at === undefined ? 0 : a.at - b.at))
  while (lines.length && !lines[0].text) lines.shift()
  while (lines.length && !lines[lines.length - 1].text) lines.pop()
  return inOrder(lines.slice(0, MAX_LINES))
}

export const writeText = (lines: LyricLine[]) => lines.map((l) => l.text).join('\n')

/** Puts new text in place, and keeps the times and pronunciations of the lines that did not change. */
export function withText(old: LyricLine[], pasted: string): LyricLine[] {
  const known = new Map<string, LyricLine[]>()
  for (const line of old) known.set(line.text, [...(known.get(line.text) ?? []), line])
  return inOrder(
    readText(pasted).map((line) => {
      const same = known.get(line.text)
      if (!same) return line
      // A chorus added once more is pronounced like the others, but has no time yet.
      const before = same.length > 1 ? same.shift()! : same[0]
      const { at, ...rest } = before
      if (same[0] === before) known.set(line.text, [rest])
      return { ...before, ...line }
    }),
  )
}

/** Drops the times that would go back. */
function inOrder(lines: LyricLine[]): LyricLine[] {
  let last = -1
  return lines.map((line) => {
    if (line.at === undefined) return line
    if (line.at > last) {
      last = line.at
      return line
    }
    const { at: _, ...rest } = line
    return rest
  })
}

/** Sets when a line starts. Times around it that no longer make sense are forgotten. */
export function setTime(lines: LyricLine[], index: number, at: number): LyricLine[] {
  return lines.map((line, i) => {
    if (i === index) return { ...line, at }
    if (line.at === undefined || (i < index ? line.at < at : line.at > at)) return line
    const { at: _, ...rest } = line
    return rest
  })
}

/** Moves every time, for a recording that starts earlier or later than the one the times were made for. */
export const shiftTimes = (lines: LyricLine[], seconds: number): LyricLine[] =>
  inOrder(lines.map((line) => (line.at === undefined ? line : { ...line, at: Math.min(MAX_TIME, Math.max(0, line.at + seconds)) })))

/** A pronunciation written by the artist, for this line and every identical one. Empty: back to automatic. */
export function setSound(lines: LyricLine[], text: string, reader: Reader, sound: string): LyricLine[] {
  return lines.map((line) => {
    if (line.text !== text) return line
    const { sounds, ...rest } = line
    const { [reader]: _, ...others } = sounds ?? {}
    const all = sound.trim() ? { ...others, [reader]: sound.trim().slice(0, MAX_SOUND) } : others
    return Object.keys(all).length ? { ...rest, sounds: all } : rest
  })
}

/** The line being sung, or -1 before the first one. */
export function lineAt(lines: LyricLine[], position: number): number {
  let found = -1
  for (let i = 0; i < lines.length; i++) {
    const { at } = lines[i]
    if (at === undefined) continue
    if (at > position) break
    found = i
  }
  return found
}
