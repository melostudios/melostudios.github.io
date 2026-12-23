import type { Track } from '../studio/model'
import { useSession } from './session'

/** Offered on imported music: a beat, a voice recorded here or a part already separated has nothing to be separated from. */
export function SeparateButton({ track }: { track: Track }) {
  const { studio, state, attempt, notify, select } = useSession()
  const takes = new Set(track.takes.map((t) => t.assetId))
  const whole = (assetId: string) => {
    const { name, beat } = state.project.assets[assetId]
    return !beat && !takes.has(assetId) && !/\((voice|instruments)\)$/.test(name)
  }
  if (!track.clips.some((c) => whole(c.assetId))) return null
  return (
    <button
      className="button small" disabled={state.separation !== null || state.recordingTrackId !== null}
      title="Puts the voice and the instruments of this song on two tracks. Works on this device: your music is not sent anywhere."
      onClick={() => attempt(async () => {
        const made = await studio.separateVoice(track.id)
        if (!made) return
        select(made.voice)
        notify('The voice and the instruments are on two new tracks. The original is muted.')
      })}
    >
      Separate voice
    </button>
  )
}

/** Separating takes a while: shows where it is, whatever is on screen. */
export function SeparationStatus() {
  const { studio, state } = useSession()
  const { separation, project } = state
  if (!separation) return null
  const { step, progress, trackId } = separation
  const name = project.tracks.find((t) => t.id === trackId)?.name ?? 'your song'
  const label = state.recordingTrackId ? 'Paused while you record'
    : step === 'loading' ? 'Getting the separation tool, only the first time'
    : `Separating the voice of “${name}”`
  return (
    <div className="work" role="status" aria-live="off">
      <span>{label}</span>
      <progress aria-label={label} value={progress} max={1} />
      <button className="button small" onClick={() => studio.cancelSeparation()}>Cancel</button>
    </div>
  )
}
