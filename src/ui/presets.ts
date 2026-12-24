import { mark, t } from '../i18n'
import { DRUMS, MAX_STEPS, newBeat, STEPS_PER_BEAT, type Beat, type Drum, type Kit } from '../studio/beat'
import { setTempo, updateTrack } from '../studio/edit'
import type { Instrument, Note } from '../studio/notes'
import { defaultEffects, type Effects, type Project } from '../studio/model'

interface Recipe {
  eq: [lowCutHz: number, lowDb: number, midHz: number, midDb: number, highDb: number]
  squeeze?: number
  cleanUp?: number
  soften?: number
  echo?: number
  reverb?: number
  grit?: number
  double?: number
  chorus?: number
}

const sound = ({ eq: [lowCutHz, lowDb, midHz, midDb, highDb], squeeze = 0, cleanUp = 0, soften = 0, echo = 0, reverb = 0, grit = 0, double = 0, chorus = 0 }: Recipe): Effects => ({
  ...defaultEffects(),
  gate: gate(cleanUp),
  eq: { on: true, lowCutHz, lowDb, midHz, midDb, highDb },
  deEsser: unit(soften),
  saturation: { on: grit > 0, drive: grit / 100 },
  double: unit(double),
  chorus: unit(chorus),
  compressor: compressor(squeeze),
  delay: { ...defaultEffects().delay, seconds: 0.375, ...echoMix(echo) },
  reverb,
})

// One knob per effect, from 0 (off) to 100. Each pair converts the knob to engine settings and back.

export const gate = (amount: number): Effects['gate'] => ({ on: amount > 0, thresholdDb: -80 + amount * 0.5, releaseMs: 200 })
export const gateAmount = (g: Effects['gate']) => (g.on ? knob((g.thresholdDb + 80) / 0.5) : 0)

/** The further it turns, the lower the threshold and the stronger the ratio. */
export const compressor = (amount: number): Effects['compressor'] => ({
  on: amount > 0,
  thresholdDb: -amount * 0.36,
  ratio: 2 + amount * 0.04,
  attackMs: 8,
  releaseMs: 140,
  makeupDb: amount * 0.09,
})
export const compressorAmount = (c: Effects['compressor']) => (c.on ? knob(-c.thresholdDb / 0.36) : 0)

/** Past 60 % the echo would be as loud as the voice. */
export const echoMix = (amount: number) => ({ on: amount > 0, mix: amount * 0.006 })
export const echoAmount = (d: Effects['delay']) => (d.on ? knob(d.mix / 0.006) : 0)

/** For the effects whose engine setting already goes from 0 to 1. */
export const unit = (amount: number) => ({ on: amount > 0, amount: amount / 100 })
export const unitAmount = (e: { on: boolean; amount: number }) => (e.on ? knob(e.amount * 100) : 0)

const knob = (value: number) => Math.round(Math.min(100, Math.max(0, value)))

export const KEYS = [mark('C'), mark('C♯ / D♭'), mark('D'), mark('D♯ / E♭'), mark('E'), mark('F'), mark('F♯ / G♭'), mark('G'), mark('G♯ / A♭'), mark('A'), mark('A♯ / B♭'), mark('B')]
export const keyName = ({ key, scale }: { key: number; scale: string }) => scale === 'minor' ? t('{note} minor', { note: t(KEYS[key]) }) : t('{note} major', { note: t(KEYS[key]) })

/** How strongly the voice is pulled to the notes. */
export const TUNE_STYLES: { name: string; amount: number; speedMs: number }[] = [
  { name: mark('Gentle'), amount: 0.6, speedMs: 100 },
  { name: mark('Natural'), amount: 1, speedMs: 60 },
  { name: mark('Tight'), amount: 1, speedMs: 20 },
  { name: mark('Robot'), amount: 1, speedMs: 0 },
]

/** Backing voices, in steps of the scale away from the lead. */
export const HARMONIES: { name: string; steps: number }[] = [
  { name: mark('High|voice'), steps: 2 },
  { name: mark('Low|voice'), steps: -2 },
  { name: mark('Higher|voice'), steps: 4 },
  { name: mark('Deep|voice'), steps: -5 },
]

/** Echo times that follow the tempo, in beats. */
export const ECHO_BEATS: [label: string, beats: number][] = [[mark('Short'), 0.5], [mark('Bouncing'), 0.75], [mark('On the beat'), 1], [mark('Long'), 1.5]]

/** Changes the tempo. Beats follow, and echoes set to a number of beats keep that number. */
export function withTempo(p: Project, tempo: number): Project {
  const from = 60 / p.tempo
  const to = 60 / tempo
  p = setTempo(p, tempo)
  return {
    ...p,
    tracks: p.tracks.map((t) => {
      const { delay } = t.effects
      const beats = ECHO_BEATS.find(([, n]) => Math.abs(n * from - delay.seconds) < 0.001)?.[1]
      if (!beats || beats * to > 2) return t // The longest echo of the engine is 2 seconds.
      return { ...t, effects: { ...t.effects, delay: { ...delay, seconds: beats * to } } }
    }),
  }
}

/** Beats per minute from the times of taps, in milliseconds. Three taps are not enough to trust. */
export function tappedTempo(taps: number[]): number | null {
  if (taps.length < 4) return null
  const beat = (taps[taps.length - 1] - taps[0]) / (taps.length - 1)
  return Math.round(Math.min(300, Math.max(20, 60000 / beat)))
}

/** Starting points for a voice, listed family by family. Every value stays adjustable afterwards. */
export const STYLE_GROUPS = [mark('Voice'), mark('Tune'), mark('Space'), mark('Character')] as const
export interface Style {
  group: (typeof STYLE_GROUPS)[number]
  name: string
  hint: string
  effects: Effects
  /** Also locks the voice to the notes of the key, this firmly. */
  tuned?: { amount: number; speedMs: number }
}
export const STYLES: Style[] = [
  { group: 'Voice', name: mark('Natural'), hint: mark('Just you'), effects: sound({ eq: [70, 0, 1000, 0, 0] }) },
  { group: 'Voice', name: mark('Studio'), hint: mark('Polished'), effects: sound({ eq: [90, -2, 420, -3, 4], cleanUp: 50, soften: 50, squeeze: 50, reverb: 0.14 }) },
  { group: 'Voice', name: mark('Warm'), hint: mark('Close and round'), effects: sound({ eq: [60, 3, 2600, -2, -1.5], soften: 40, squeeze: 45, reverb: 0.08 }) },
  { group: 'Voice', name: mark('Bright'), hint: mark('Cuts through'), effects: sound({ eq: [120, -3, 3200, 4, 5], cleanUp: 50, soften: 65, squeeze: 60, reverb: 0.1 }) },
  { group: 'Voice', name: mark('Podcast'), hint: mark('Clear speech'), effects: sound({ eq: [90, -2, 2500, 2, 1], cleanUp: 55, soften: 55, squeeze: 65 }) },
  { group: 'Voice', name: mark('Soft'), hint: mark('Gentle and airy'), effects: sound({ eq: [80, 0, 300, -2, 3], cleanUp: 30, soften: 45, squeeze: 30, reverb: 0.22 }) },
  { group: 'Voice', name: mark('Power'), hint: mark('Big and steady'), effects: sound({ eq: [90, 2, 1500, 2, 3], cleanUp: 50, soften: 55, squeeze: 80, grit: 12, reverb: 0.1 }) },
  { group: 'Tune', name: mark('Soft tune'), hint: mark('Barely heard'), tuned: { amount: 0.6, speedMs: 100 }, effects: sound({ eq: [90, -1, 420, -2, 3], cleanUp: 50, soften: 45, squeeze: 45, reverb: 0.13 }) },
  { group: 'Tune', name: mark('Pop tune'), hint: mark('Clean and in key'), tuned: { amount: 1, speedMs: 30 }, effects: sound({ eq: [100, -2, 400, -2, 4], cleanUp: 50, soften: 55, squeeze: 60, echo: 8, reverb: 0.12 }) },
  { group: 'Tune', name: mark('Hard tune'), hint: mark('In key'), tuned: { amount: 1, speedMs: 0 }, effects: sound({ eq: [100, -2, 3000, 1, 4], cleanUp: 50, soften: 55, squeeze: 60, echo: 14, reverb: 0.16 }) },
  { group: 'Tune', name: mark('Robot choir'), hint: mark('Synthetic crowd'), tuned: { amount: 1, speedMs: 0 }, effects: sound({ eq: [120, -3, 2000, 2, 3], squeeze: 60, double: 80, chorus: 45, reverb: 0.3 }) },
  { group: 'Space', name: mark('Small room'), hint: mark('Right here'), effects: sound({ eq: [80, -1, 1000, 0, 1], soften: 30, squeeze: 35, reverb: 0.2 }) },
  { group: 'Space', name: mark('Slapback'), hint: mark('One quick echo'), effects: sound({ eq: [90, -1, 2000, 1, 2], soften: 40, squeeze: 50, echo: 30, reverb: 0.04 }) },
  { group: 'Space', name: mark('Echo'), hint: mark('Repeats on the beat'), effects: sound({ eq: [110, -2, 900, -1, 2], soften: 45, squeeze: 45, echo: 60, reverb: 0.15 }) },
  { group: 'Space', name: mark('Dream'), hint: mark('Far away'), effects: sound({ eq: [160, -5, 500, -3, 5], soften: 50, squeeze: 40, echo: 40, reverb: 0.6 }) },
  { group: 'Space', name: mark('Stadium'), hint: mark('Huge'), effects: sound({ eq: [130, -3, 2500, 2, 2], soften: 50, squeeze: 60, echo: 55, reverb: 0.7 }) },
  { group: 'Space', name: mark('Canyon'), hint: mark('Endless'), effects: sound({ eq: [150, -4, 800, -2, 1], soften: 50, squeeze: 40, echo: 75, reverb: 0.85 }) },
  { group: 'Character', name: mark('Double'), hint: mark('Wide'), effects: { ...sound({ eq: [100, -2, 420, -2, 3], cleanUp: 50, soften: 50, squeeze: 50, reverb: 0.18 }), double: { on: true, amount: 0.7 } } },
  { group: 'Character', name: mark('Choir'), hint: mark('Many voices'), effects: sound({ eq: [120, -2, 500, -2, 3], cleanUp: 40, soften: 55, squeeze: 45, double: 85, chorus: 55, reverb: 0.4 }) },
  { group: 'Character', name: mark('Rock'), hint: mark('Gritty'), effects: sound({ eq: [110, -2, 2200, 3, 2], soften: 40, squeeze: 70, grit: 45, echo: 10, reverb: 0.12 }) },
  { group: 'Character', name: mark('Radio'), hint: mark('Lo-fi'), effects: sound({ eq: [520, -18, 1700, 9, -20], squeeze: 85 }) },
  { group: 'Character', name: mark('Megaphone'), hint: mark('Loud and narrow'), effects: sound({ eq: [650, -18, 2100, 10, -18], squeeze: 70, grit: 75 }) },
  { group: 'Character', name: mark('Phone'), hint: mark('Down the line'), effects: sound({ eq: [350, -12, 1800, 6, -24], squeeze: 55 }) },
  { group: 'Character', name: mark('Muffled'), hint: mark('Behind a door'), effects: sound({ eq: [40, 3, 600, 0, -24], squeeze: 30, reverb: 0.1 }) },
]

/** One-tap ways of staying in tune, family by family. */
export const TUNE_GROUPS = [mark('Essentials'), mark('Hip-hop'), mark('Hyperpop'), mark('Sci-fi')] as const
export interface TuneMode {
  group: (typeof TUNE_GROUPS)[number]
  name: string
  hint: string
  tune: { amount: number; speedMs: number }
  /** Backing voices to add, in steps of the scale away from the lead. */
  harmony: number[]
  /** A sound that goes with it. None leaves the track's own. */
  effects?: Effects
}
const styled = (name: string) => STYLES.find((s) => s.name === name)!.effects
const mode = (group: TuneMode['group'], name: string, hint: string, amount: number, speedMs: number, harmony: number[] = [], effects?: Effects): TuneMode =>
  ({ group, name, hint, tune: { amount, speedMs }, harmony, ...(effects && { effects }) })
export const TUNE_MODES: TuneMode[] = [
  mode('Essentials', mark('Natural'), mark('Barely heard'), 1, 60),
  mode('Essentials', mark('Snap'), mark('Clearly tuned'), 1, 0),
  mode('Essentials', mark('Two voices'), mark('A voice above'), 1, 25, [2]),
  mode('Essentials', mark('Full stack'), mark('Three more voices'), 1, 25, [2, -2, -5]),
  mode('Hip-hop', mark('Trap'), mark('Fast and dry'), 1, 8, [], styled('Pop tune')),
  mode('Hip-hop', mark('Melodic'), mark('Sung rap'), 1, 20, [], styled('Slapback')),
  mode('Hip-hop', mark('Shadow'), mark('A voice below'), 1, 10, [-2], styled('Power')),
  mode('Hyperpop', mark('Sugar'), mark('Bright and high'), 1, 0, [4], styled('Bright')),
  mode('Hyperpop', mark('Glitter'), mark('Two voices above'), 1, 0, [2, 4], styled('Double')),
  mode('Sci-fi', mark('Android'), mark('Synthetic crowd'), 1, 0, [], styled('Robot choir')),
  mode('Sci-fi', mark('Swarm'), mark('Many machines'), 1, 0, [2, -2], styled('Choir')),
]

/** What a voice gets for its first take, so that it sounds good with nothing to set. "Natural" takes it off. */
export const DEFAULT_VOICE = STYLES.find((s) => s.name === 'Studio')!
/** Where a first voice take is brought to, in LUFS, so that it is heard over the backing. */
const VOICE_LOUDNESS = -20

/**
 * Gives that sound to a track nobody has recorded on or set yet. One with an amp, an instrument's,
 * is left alone. The recording itself is never altered.
 */
export function withDefaultVoice(p: Project, trackId: string, loudness = -Infinity): Project {
  const t = p.tracks.find((t) => t.id === trackId)
  if (!t || t.clips.length || t.takes.length || !same(t.effects, defaultEffects())) return p
  const styled = withStyle(p, trackId, DEFAULT_VOICE)
  // A quiet take is turned up with the fader, as far as it goes. A fader already moved stays.
  if (t.gain !== 1 || !Number.isFinite(loudness)) return styled
  const gain = Math.min(4, Math.max(1, 10 ** ((VOICE_LOUDNESS - loudness) / 20)))
  return updateTrack(styled, trackId, { gain })
}

/** The effects of a style, with its echo on the beat of the song. */
export const styleEffects = ({ effects }: { effects: Effects }, tempo: number): Effects => ({
  ...effects, delay: { ...effects.delay, seconds: Math.min(2, 0.75 * (60 / tempo)) },
})

/** Gives a style to a track. Leaving a tuned style also stops the correction it had turned on. */
export function withStyle(p: Project, trackId: string, style: Pick<Style, 'effects' | 'tuned'>): Project {
  return {
    ...p,
    tracks: p.tracks.map((t) => {
      if (t.id !== trackId) return t
      const before = STYLES.find((s) => s.name === matchStyle(t.effects, p.tempo))
      const tune = style.tuned ? { ...t.tune, on: true, ...style.tuned } : before?.tuned ? { ...t.tune, on: false } : t.tune
      // A style is for the sound of the voice or the instrument: the amp it is plugged into stays.
      return { ...t, effects: { ...styleEffects(style, p.tempo), ...(t.effects.amp && { amp: t.effects.amp }) }, tune }
    }),
  }
}

export const matchStyle = (effects: Effects, tempo: number) => STYLES.find((style) => same(styleEffects(style, tempo), effects))?.name

function same(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9)
  return Object.keys(a).every((key) => same(a[key as never], b[key as never]))
}

export const DRUM_NAMES: Record<Drum, string> = {
  kick: 'Kick', snare: 'Snare', clap: 'Clap', hat: 'Hat', open: mark('Open hat'), tom: 'Tom', rim: 'Rim', shaker: 'Shaker',
}
export const KIT_NAMES: Record<Kit, string> = { punch: 'Punch', deep: 'Deep', dust: 'Dust' }

/** One bar each. "x" is a full hit, "o" a soft one. */
export const GROOVES: { name: string; swing: number; rows: Partial<Record<Drum, string>> }[] = [
  { name: 'Easy', swing: 0, rows: { kick: 'x.......x.x.....', snare: '....x.......x...', hat: 'x.o.x.o.x.o.x.o.' } },
  { name: 'Head nod', swing: 0.45, rows: { kick: 'x..o...x..x.....', snare: '....x.......x..o', hat: 'x.x.x.x.x.x.x...', open: '..............x.' } },
  { name: 'Night drive', swing: 0, rows: { kick: 'x.....x...x.....', clap: '........x.......', hat: 'x.xxx.x.x.xxxooo', rim: '...........o....' } },
  { name: 'Floor', swing: 0, rows: { kick: 'x...x...x...x...', clap: '....x.......x...', open: '..x...x...x...x.', shaker: 'o.oxo.oxo.oxo.ox' } },
  { name: 'Island', swing: 0.15, rows: { kick: 'x...x...x...x...', snare: '...x..x....x..x.', hat: 'x.x.x.x.x.x.x.x.', rim: '......o.......o.' } },
  { name: 'Drive', swing: 0, rows: { kick: 'x.....x.x.......', snare: '....x.......x...', open: 'x...............', hat: '..x.x.x.x.x.x.x.', tom: '..............oo' } },
]

const HITS: Record<string, number> = { x: 1, o: 0.45 }

/** Fills a beat with a groove, bar after bar, and keeps its sounds. */
export function withGroove(beat: Beat, groove: (typeof GROOVES)[number], stepsPerBar: number): Beat {
  const rows = { ...newBeat(beat.length).rows }
  for (const drum of DRUMS) {
    const bar = groove.rows[drum]
    rows[drum] = { ...rows[drum], level: beat.rows[drum].level }
    if (bar) rows[drum].steps = rows[drum].steps.map((_, i) => HITS[bar[(i % stepsPerBar) % bar.length]] ?? 0)
  }
  return { ...beat, swing: groove.swing, rows }
}

export const matchGroove = (beat: Beat, stepsPerBar: number) =>
  GROOVES.find((g) => {
    const wanted = withGroove(beat, g, stepsPerBar)
    return wanted.swing === beat.swing && DRUMS.every((d) => wanted.rows[d].steps.every((s, i) => s === beat.rows[d].steps[i]))
  })?.name

export const INSTRUMENT_NAMES: Record<Instrument, string> = {
  keys: mark('Keys'), organ: mark('Organ'), bells: mark('Bells'), pluck: mark('Pluck'), pad: mark('Pad'), lead: mark('Lead'), bass: mark('Bass'), sample: mark('My sound'),
}

/** Drums of MIDI files, by key. */
const MIDI_DRUMS: Record<Drum, number[]> = {
  kick: [35, 36], snare: [38, 40], clap: [39], hat: [42, 44], open: [46, 49, 51, 52, 55, 57, 59],
  tom: [41, 43, 45, 47, 48, 50], rim: [37, 56, 75, 76, 77], shaker: [54, 69, 70, 82],
}

/** Turns the notes of a drum track into steps. */
export function drumBeat(notes: Note[], beats: number): Beat {
  const beat = newBeat(Math.min(MAX_STEPS, beats * STEPS_PER_BEAT))
  const rows = { ...beat.rows }
  for (const drum of DRUMS) {
    const steps = [...rows[drum].steps]
    for (const n of notes) {
      const step = Math.round(n.start * STEPS_PER_BEAT)
      if (MIDI_DRUMS[drum].includes(n.pitch) && step < steps.length) steps[step] = Math.max(steps[step], n.strength)
    }
    rows[drum] = { ...rows[drum], steps }
  }
  return { ...beat, rows }
}
