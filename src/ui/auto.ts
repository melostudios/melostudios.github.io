import { loudness } from '../audio/loudness'
import { t } from '../i18n'
import { gridShift, onsets } from '../studio/align'
import { slideTracks, updateTrack } from '../studio/edit'
import { defaultEffects, isPattern, type Project, type Track } from '../studio/model'
import type { Studio } from '../studio/studio'
import { DEFAULT_VOICE, matchStyle, withStyle } from './presets'

/** Loudness of the voice and of everything under it, in LUFS: the voice leads by a little. */
const VOICE = -18
const BACKING = -21
/** The most a track can be turned up, see the model. */
const MOST_GAIN = 4

const heard = (track: Track) => !track.muted && track.clips.length > 0
/** A voice is what was sung here: it has takes. An amp is an instrument. */
const isVoice = (track: Track) => heard(track) && track.takes.length > 0 && !track.effects.amp

export const canAutoSetup = (p: Project) => p.tracks.some(isVoice)

/** The volumes that put the voices over the backing, keeping what belongs together in proportion. */
export function balance(voices: { gain: number; loudness: number }[], backing: number): { voices: number[]; backing: number } {
  const toward = (target: number, level: number) => (Number.isFinite(level) ? 10 ** ((target - level) / 20) : 1)
  const wanted = voices.map((v) => v.gain * toward(VOICE, v.loudness))
  const under = toward(BACKING, backing)
  // Rather than let one track stop at the top of its fader, everything goes down together.
  const scale = Math.min(1, ...wanted.map((gain) => MOST_GAIN / gain))
  return { voices: wanted.map((gain) => gain * scale), backing: under * scale }
}

/**
 * One tap to a good starting point: volumes, pans, key and tuning, voice sound, timing, then the
 * mastering. The recordings are not altered and one undo takes it all back. Says what was done.
 */
export async function autoSetup(studio: Studio): Promise<string> {
  const before = studio.state.project
  const voices = before.tracks.filter(isVoice)
  if (!voices.length) throw new Error(t('Record your voice first.'))
  const backing = before.tracks.filter((track) => heard(track) && !voices.includes(track))

  const listen = async (tracks: Track[]) => {
    const plain = { ...before, mastering: undefined, masterGain: 1, tracks: tracks.map((track) => ({ ...track, muted: false, solo: false, pan: 0 })) }
    const sound = await studio.render(plain)
    return { sound, level: loudness([sound.getChannelData(0), sound.getChannelData(1)], sound.sampleRate) }
  }
  const sung = []
  for (const track of voices) sung.push({ track, ...(await listen([track])) })
  const under = backing.length ? (await listen(backing)).level : -Infinity
  const gains = balance(sung.map((s) => ({ gain: s.track.gain, loudness: s.level })), under)
  const key = await studio.findKey()

  // Only a beat or notes are surely on the grid: an imported song may not be.
  const onGrid = backing.some((track) => track.clips.some((c) => isPattern(before.assets[c.assetId])))
  const lead = sung[0].sound
  const shift = onGrid ? gridShift(onsets(lead.getChannelData(0), lead.sampleRate), 30 / before.tempo) : null
  const moved = shift !== null && Math.abs(shift) >= 0.015

  const change = (p: Project) => {
    let next = p
    for (const track of p.tracks) {
      const voice = voices.findIndex((v) => v.id === track.id)
      if (voice >= 0) {
        const plain = same(track.effects, defaultEffects()) || matchStyle(track.effects, p.tempo) === 'Natural'
        if (plain) next = withStyle(next, track.id, DEFAULT_VOICE)
        next = updateTrack(next, track.id, {
          gain: gains.voices[voice],
          pan: 0,
          ...(key && { tune: { ...track.tune, on: true, key: key.key, scale: key.scale, cents: key.cents, amount: 1, speedMs: track.tune.on ? track.tune.speedMs : 60 } }),
        })
      } else if (heard(track)) next = updateTrack(next, track.id, { gain: Math.min(MOST_GAIN, track.gain * gains.backing), pan: 0 })
    }
    return moved ? slideTracks(next, voices.map((v) => v.id), shift) : next
  }
  await studio.editAndMaster(change)
  return [
    t('Volumes and pans set.'),
    key ? t('Tuning on.') : t('No clear key: tuning left as it is.'),
    moved ? t('Voice moved onto the beat.') : t('Timing left as it is.'),
    t('Undo takes it all back.'),
    ...(studio.state.calibration ? [] : [t('For exact timing, measure the recording delay: open Audio input and output.')]),
  ].join(' ')
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
