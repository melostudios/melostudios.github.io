import { aiIn, aiModel } from './ai'
import { SCALES } from './tune'
import { clipEnd, projectDuration, type Project, type Track } from './model'

/**
 * The Markdown files of a working folder, made to be read by a person:
 *
 * - "Melo Studios.md" holds the settings of the app. It is read again when the app opens, and can be
 *   changed by hand, so nothing in it can be trusted.
 * - Each project has a summary next to its .melo file. It is never read again.
 */

export type Settings = Record<string, string>

export interface Setting {
  name: string
  value: string
  /** What can be written: every possible value, or a sentence. */
  choices: string[] | string
}

const SETTINGS_MARK = '<!-- melo-studios:settings -->'
const LINE = /^(\s*[-*]\s+)([^:\n]{1,60}?)(\s*:[ \t]*)(.*?)\s*$/
const MOST_SETTINGS = 100
export const LONGEST_VALUE = 5000

export const isSettingsFile = (text: string) => text.includes(SETTINGS_MARK)

/** Reads lines such as "- Theme: Dark". Anything else is ignored. */
export function readSettings(text: string): Settings {
  const found = new Map<string, string>()
  for (const line of text.slice(0, 100_000).split(/\r?\n/)) {
    const [, , name, , value] = LINE.exec(line) ?? []
    if (name && found.size < MOST_SETTINGS) found.set(name, value.slice(0, LONGEST_VALUE))
  }
  return Object.fromEntries(found)
}

/**
 * Puts new values in the file, and leaves every other line as the artist wrote it. The settings of
 * `all` that are missing are added, and explained in a table.
 */
export function writeSettings(text: string | undefined, change: Settings, all: Setting[] = []): string {
  const eol = text?.includes('\r\n') ? '\r\n' : '\n'
  const left = new Map(Object.entries(change).map(([name, value]) => [oneLine(name).replaceAll(':', ' ').slice(0, 60).trim(), oneLine(value).slice(0, LONGEST_VALUE)]))
  const lines = (text ?? `# Melo Studios\n\nThe settings of the studio. They are read again each time it opens this folder.\nYou can change what follows the colon.\n\n${SETTINGS_MARK}\n`).split(/\r?\n/)
  const missing = new Map(all.map((setting) => [setting.name, oneLine(setting.value)]))
  let last = -1
  const next = lines.map((line, i) => {
    const [, bullet, name, colon] = LINE.exec(line) ?? []
    if (!name) return line
    last = i
    missing.delete(name)
    const value = left.get(name)
    if (value === undefined) return line
    left.delete(name)
    return bullet + name + colon.trimEnd() + (value && ` ${value}`)
  })
  const added = [...new Map([...missing, ...left])].filter(([name]) => name).map(([name, value]) => `- ${name}:${value && ` ${value}`}`)
  if (last >= 0) next.splice(last + 1, 0, ...added)
  else next.splice(next.at(-1) === '' ? next.length - 1 : next.length, 0, ...added)
  if (missing.size) explain(next, all)
  return next.join(eol)
}

const TABLE = '| Setting | What you can write |'

/** Adds what is missing from the table of settings. Its lines are never read as settings. */
function explain(lines: string[], all: Setting[]) {
  if (!lines.includes(TABLE)) {
    if (lines.at(-1) !== '') lines.push('')
    lines.push(TABLE, '| --- | --- |', '')
  }
  const cells = (line: string) => line.split('|').map((cell) => cell.trim())
  let end = lines.indexOf(TABLE)
  const known = new Set<string>()
  for (; lines[end]?.startsWith('|'); end++) known.add(cells(lines[end])[1])
  const rows = all.filter(({ name }) => !known.has(name)).map(({ name, choices }) => `| ${name} | ${typeof choices === 'string' ? choices : choices.join(', ')} |`)
  lines.splice(end, 0, ...rows)
}

const oneLine = (value: string) => String(value).replace(/\s+/g, ' ').trim()

// --- Summary of a project ------------------------------------------------------------------------

const SUMMARY_MARK = /\n<!-- melo-studios:summary ([0-9a-z]+) -->\s*$/

/** Signed, so that a summary the artist has changed is recognised, and never overwritten. */
const sign = (body: string) => {
  let hash = 0x811c9dc5
  for (let i = 0; i < body.length; i++) hash = Math.imul(hash ^ body.charCodeAt(i), 0x01000193) >>> 0
  return hash.toString(36)
}

/** Whether we wrote this text, and nobody has changed it since. */
export function isOurSummary(text: string): boolean {
  const lines = text.replaceAll('\r\n', '\n')
  const mark = SUMMARY_MARK.exec(lines)
  return mark !== null && sign(lines.slice(0, mark.index)) === mark[1]
}

const NOTES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']
/** Names typed by people must not change the layout. */
const plain = (text: string) => oneLine(text).replace(/[\\`*_[\]<>|#~]/g, '\\$&')
const decibels = (gain: number) => (gain > 0 ? `${(20 * Math.log10(gain)).toFixed(1).replace('-0.0', '0.0')} dB` : 'silent')
const clock = (seconds: number) => {
  const tenths = Math.round(seconds * 10)
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`
}
const side = (pan: number) => (Math.abs(pan) < 0.005 ? 'centre' : `${Math.round(Math.abs(pan) * 100)} % ${pan < 0 ? 'left' : 'right'}`)

function effects({ effects: e, tune, automation }: Track): string[] {
  const key = `${NOTES[tune.key]} ${tune.scale}`
  return [
    tune.on && `pitch correction (${tune.scale in SCALES && tune.scale !== 'chromatic' ? key : 'nearest note'}, ${Math.round(tune.amount * 100)} %${tune.harmony ? `, harmony ${tune.harmony > 0 ? '+' : ''}${tune.harmony}` : ''})`,
    e.gate.on && 'noise gate',
    e.eq.on && 'equalizer',
    e.deEsser.on && 'de-esser',
    e.compressor.on && 'compressor',
    e.saturation.on && 'saturation',
    e.double.on && 'doubling',
    e.chorus.on && 'chorus',
    e.delay.on && `delay (${Math.round(e.delay.seconds * 1000)} ms)`,
    e.reverb > 0 && `reverb (${Math.round(e.reverb * 100)} %)`,
    !!automation && 'automation',
  ].filter((x) => x !== false)
}

/** The beats and the instruments of a track. */
function patterns(p: Project, t: Track): string[] {
  const played = new Set(t.clips.map((c) => p.assets[c.assetId]))
  return [...new Set([...played].flatMap((a) => (a?.beat ? [`beat machine, ${a.beat.kit} kit`] : a?.part ? [`${a.part.instrument}, ${a.part.notes.length} ${a.part.notes.length === 1 ? 'note' : 'notes'}`] : [])))]
}

export function summarize(p: Project): string {
  const voices = [...new Set(p.tracks.filter((t) => t.tune.on).map((t) => `${NOTES[t.tune.key]} ${t.tune.scale}`))]
  const lines = [
    `# ${plain(p.name) || 'Untitled'}`,
    '',
    `- Length: ${clock(projectDuration(p))}`,
    `- Tempo: ${+p.tempo.toFixed(2)} BPM, ${p.beatsPerBar} beats per bar`,
    ...(voices.length ? [`- Key: ${voices.join(', ')}`] : []),
    p.mastering ? `- Mastering: on, ${p.mastering.loudness.toFixed(1)} LUFS` : `- Master volume: ${decibels(p.masterGain)}`,
    '',
    '## Tracks',
    '',
    ...(p.tracks.length ? p.tracks.flatMap((t, i) => track(p, t, i)) : ['None yet.', '']),
    'This summary is written by Melo Studios each time the project is saved. The project itself is in the .melo file.',
    'If you change this page, it is yours: Melo Studios will no longer touch it, and will write its summary in another file.',
  ]
  const body = lines.join('\n')
  return `${body}\n<!-- melo-studios:summary ${sign(body)} -->\n`
}

function track(p: Project, t: Track, i: number): string[] {
  const used = effects(t)
  const state = [t.muted && 'muted', t.solo && 'solo'].filter(Boolean)
  return [
    `### ${i + 1}. ${plain(t.name) || 'Track'}`,
    '',
    `- Volume: ${decibels(t.gain)}, ${side(t.pan)}${state.length ? `, ${state.join(', ')}` : ''}`,
    ...(used.length ? [`- Effects: ${used.join(', ')}`] : []),
    ...patterns(p, t).map((played) => `- Plays: ${played}`),
    ...aiIn(p, (other) => other === t).map((tool) => `- AI: separated from a song by a neural network (${aiModel(tool)})`),
    ...(t.takes.length ? [`- Takes: ${t.takes.length}`] : []),
    ...t.clips.slice(0, 50).map((c) => `- ${clock(c.start)} to ${clock(clipEnd(c))}: ${plain(p.assets[c.assetId]?.name ?? 'missing audio')}`),
    ...(t.clips.length > 50 ? [`- and ${t.clips.length - 50} more clips`] : []),
    '',
  ]
}
