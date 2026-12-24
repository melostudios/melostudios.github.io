import { t } from '../i18n'
import { aiIn } from '../studio/ai'
import type { NamePart } from '../studio/edit'
import { isPattern, type Project, type Track } from '../studio/model'
import type { Split } from '../studio/separation/separator'
import { AiBadge } from './Ai'
import { useSession } from './session'

const nameOf: NamePart = (name, part) => ({
  voice: () => t('{name} (voice)', { name }),
  instruments: () => t('{name} (instruments)', { name }),
  drums: () => t('{name} (drums)', { name }),
  bass: () => t('{name} (bass)', { name }),
  other: () => t('{name} (rest)', { name }),
})[part]()

/** Labelled as AI, and so are the parts it made. Offered on imported music: a beat, notes, a voice recorded here or a part already separated has nothing to be separated from. */
/** A whole song: not a part already, not a beat, not a take of the singer. */
function canSeparate(project: Project, track: Track) {
  const takes = new Set(track.takes.map((k) => k.assetId))
  return track.clips.some(({ assetId }) => {
    const asset = project.assets[assetId]
    return !asset.stem && !isPattern(asset) && !takes.has(assetId)
  })
}

/** On a track that came out of a separation: it says so in the bar itself, not in a menu. */
export function SeparatedBadge({ track }: { track: Track }) {
  const { state } = useSession()
  return !canSeparate(state.project, track) && aiIn(state.project, (t) => t.id === track.id).length ? <AiBadge made /> : null
}

export function SeparateButton({ track }: { track: Track }) {
  const { studio, state, attempt, notify, select } = useSession()
  if (!canSeparate(state.project, track)) return null
  const split = (kind: Split, message: string) => () => attempt(async () => {
    const made = await studio.separateVoice(track.id, nameOf, kind)
    if (!made) return
    select(made.voice)
    notify(message)
  })
  const busy = state.separation !== null || state.recordingTrackId !== null
  return (
    <span className="separate">
      <button
        className="button small" disabled={busy}
        title={t('Puts the voice and the instruments of this song on two tracks. Works on this device: your music is not sent anywhere.')}
        onClick={split('voice', t('The voice and the instruments are on two new tracks. The original is muted.'))}
      >
        {t('Separate voice')}
      </button>
      <button
        className="button small" disabled={busy}
        title={t('Puts the voice, the drums, the bass and the rest of this song on four tracks. Takes longer. Works on this device: your music is not sent anywhere.')}
        onClick={split('band', t('The voice, the drums, the bass and the rest are on four new tracks. The original is muted.'))}
      >
        {t('Voice, drums, bass')}
      </button>
      <AiBadge />
    </span>
  )
}

/** Separating takes a while: shows where it is, whatever is on screen. */
export function SeparationStatus() {
  const { studio, state } = useSession()
  const { separation, project } = state
  if (!separation) return null
  const { step, progress, trackId } = separation
  const name = project.tracks.find((k) => k.id === trackId)?.name
  const label = state.recordingTrackId ? t('Paused while you record')
    : step === 'loading' ? t('Getting the separation tool, only the first time')
    : name === undefined ? t('Splitting the song')
    : t('Splitting “{name}” into parts', { name })
  return (
    <div className="work" role="status" aria-live="off">
      <span>{label}</span>
      <progress aria-label={label} value={progress} max={1} />
      <button className="button small" onClick={() => studio.cancelSeparation()}>{t('Cancel')}</button>
    </div>
  )
}
