import { mark } from '../i18n'
import { compressor, echoMix, gate, unit, STYLES, type Style } from './presets'

/** "Describe your sound": plain keywords, in French and English, matched against a short list. */
export type Described = Pick<Style, 'effects' | 'tuned'> & {
  /** What was recognised, as English texts to translate. */
  understood: string[]
}

type Effects = Style['effects']
type Sound = { effects: Effects; tuned?: Style['tuned'] }
/** `much` is 0.5 for "a little", 1 by default, 1.5 for "very", and 0 for "without". */
type Change = (sound: Sound, much: number) => void

const limit = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v))
const eq = (e: Effects, change: Partial<Effects['eq']>) => (e.eq = { ...e.eq, ...change, on: true })
const tilt = (e: Effects, low: number, high: number) => eq(e, { lowDb: limit(e.eq.lowDb + low, -18, 18), highDb: limit(e.eq.highDb + high, -24, 18) })
const echo = (e: Effects, amount: number) => (e.delay = { ...e.delay, ...echoMix(limit(amount, 0, 100)) })
/** A whole style, for words that name a place or a machine. */
const like = (name: string): Change => (sound, much) => {
  const style = STYLES.find((s) => s.name === name)!
  if (much) Object.assign(sound, { effects: structuredClone(style.effects), tuned: style.tuned })
}

/** Styles come first: what follows then adjusts them, whatever the order of the words. */
const WHOLE: [name: string, words: string, change: Change][] = [
  [mark('Radio'), 'radio|lofi|lo fi', like('Radio')],
  [mark('Phone'), 'phone|telephone', like('Phone')],
  [mark('Megaphone'), 'megaphone|porte voix', like('Megaphone')],
  [mark('Stadium'), 'stadium|stade|arena', like('Stadium')],
  [mark('Dream'), 'dream|dreamy|reve|reveur|planant', like('Dream')],
  [mark('Podcast'), 'podcast|speech|parole|interview', like('Podcast')],
  [mark('Rock'), 'rock|gritty|sature|saturation|crunch|rugueux|distortion', like('Rock')],
]

const PARTS: [name: string, words: string, change: Change][] = [
  [mark('Warm'), 'warm|chaud|chaude|chaleureux|chaleureuse|round|rond|ronde', ({ effects }, m) => tilt(effects, 3 * m, -1.5 * m)],
  [mark('Bright'), 'bright|brillant|brillante|clair|claire|clear|crisp|air|aerien|aerienne', ({ effects }, m) => tilt(effects, -1.5 * m, 3.5 * m)],
  [mark('Deep|sound'), 'deep|bass|basses|grave|graves|profond|profonde', ({ effects }, m) => tilt(effects, 5 * m, 0)],
  [mark('Echo'), 'echo|echos|delay', ({ effects }, m) => echo(effects, 40 * m)],
  [mark('Reverb'), 'reverb|reverberation|room|salle|hall|piece', (s, m) => (s.effects.reverb = limit(0.3 * m, 0, 1))],
  [mark('Huge'), 'huge|big|cathedral|church|cathedrale|eglise|immense|enorme', (s, m) => (s.effects.reverb = limit(Math.max(s.effects.reverb, 0.6 * m), 0, 1))],
  [mark('Far away'), 'far|distant|loin|lointain|lointaine', (s, m) => { s.effects.reverb = limit(0.55 * m, 0, 1); tilt(s.effects, -3 * m, -2 * m) }],
  [mark('Up close'), 'close|intimate|proche|intime|dry|sec|seche', (s, m) => { if (m) { s.effects.reverb = 0.03; echo(s.effects, 0) } }],
  [mark('Soft'), 'soft|gentle|doux|douce|calm|calme', (s, m) => { s.effects.compressor = compressor(30 * m); tilt(s.effects, 0, -2 * m) }],
  [mark('Power'), 'power|powerful|strong|punchy|puissant|puissante|fort|forte', (s, m) => (s.effects.compressor = compressor(limit(75 * m, 0, 100)))],
  [mark('Double'), 'double|doubled|doublee|wide|large', (s, m) => (s.effects.double = unit(limit(70 * m, 0, 100)))],
  [mark('Choir'), 'choir|chorus|choeur|chorale', (s, m) => { s.effects.chorus = unit(limit(55 * m, 0, 100)); s.effects.double = unit(limit(75 * m, 0, 100)) }],
  [mark('In tune'), 'tune|tuned|autotune|auto tune|pitch|justesse|juste', (s, m) => (s.tuned = m ? { amount: m < 1 ? 0.6 : 1, speedMs: m > 1 ? 0 : 30 } : undefined)],
  [mark('Robot'), 'robot|robotic|robotique', (s, m) => (s.tuned = m ? { amount: 1, speedMs: 0 } : undefined)],
  [mark('Clean up'), 'clean|noise|propre|bruit|souffle', (s, m) => (s.effects.gate = gate(limit(55 * m, 0, 100)))],
]

const WITHOUT = /(?:^| )(?:no|without|sans|pas|aucun|aucune)(?: de| d| du| any)?$/
const LITTLE = /(?:^| )(?:a little|a bit|slightly|little|un peu|legerement|leger|legere)(?: de| d| plus)?$/
const VERY = /(?:^| )(?:very|much|more|lots of|a lot of|tres|beaucoup|plein)(?: de| d| plus)?$/

const plain = (text: string) =>
  text.toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim()

/** The effects that a few words ask for, starting from the studio sound. Null when none is known. */
export function describeSound(text: string): Described | null {
  const said = plain(text)
  const sound: Sound = { effects: structuredClone(STYLES.find((s) => s.name === 'Studio')!.effects) }
  const understood: string[] = []
  for (const [name, words, change] of [...WHOLE, ...PARTS]) {
    const found = new RegExp(`(?:^| )(?:${words})(?= |$)`).exec(said)
    if (!found) continue
    const before = said.slice(0, found.index).trim()
    const much = WITHOUT.test(before) ? 0 : LITTLE.test(before) ? 0.5 : VERY.test(before) ? 1.5 : 1
    change(sound, much)
    understood.push(name)
    if (much) continue
    if (name === 'Echo') echo(sound.effects, 0)
    else if (name === 'Reverb') sound.effects.reverb = 0
  }
  return understood.length ? { ...sound, understood } : null
}
