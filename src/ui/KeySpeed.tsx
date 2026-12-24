import { useState } from 'react'
import { t } from '../i18n'
import { songAssets } from '../studio/edit'
import { MAX_SEMITONES, MAX_SPEED, MIN_SPEED } from '../studio/stretch'
import { Dialog } from './dialogs'
import { shortcut } from './format'
import { useSession } from './session'

/** Higher or lower, slower or faster, for the imported songs: to sing in a comfortable key, or to practise. */
export function KeySpeedDialog({ onClose }: { onClose: () => void }) {
  const { studio, state, attempt, notify } = useSession()
  const songs = songAssets(state.project)
  const current = songs.find((a) => a.shift)?.shift
  const [semitones, setSemitones] = useState(current?.semitones ?? 0)
  const [percent, setPercent] = useState(Math.round((current?.speed ?? 1) * 100))
  const [working, setWorking] = useState(false)
  const recorded = state.project.tracks.some((track) => track.takes.length > 0)
  const changed = semitones !== (current?.semitones ?? 0) || percent !== Math.round((current?.speed ?? 1) * 100)
  const apply = () => {
    setWorking(true)
    attempt(async () => {
      try {
        await studio.changeKeyAndSpeed(semitones, percent / 100)
        notify(t('Done. {undo} brings the song back.', { undo: shortcut('⌘Z') }))
        onClose()
      } finally {
        setWorking(false)
      }
    })
  }
  return (
    <Dialog title={t('Key and speed')} onClose={onClose}>
      <h2>{t('Key and speed')}</h2>
      <p>{t('Changes the imported songs, not your recordings. The pitch and the speed move separately.')}</p>
      <label className="field">
        <span>{t('Key')}: {semitones > 0 ? `+${semitones}` : semitones} {t('semitones')}</span>
        <input type="range" min={-MAX_SEMITONES} max={MAX_SEMITONES} step="1" value={semitones} onChange={(e) => setSemitones(+e.target.value)} />
      </label>
      <label className="field">
        <span>{t('Speed')}: {percent} %</span>
        <input type="range" min={MIN_SPEED * 100} max={MAX_SPEED * 100} step="1" value={percent} onChange={(e) => setPercent(+e.target.value)} />
      </label>
      {recorded && percent !== Math.round((current?.speed ?? 1) * 100) && <p>{t('Your recordings stay at their speed: they will no longer be in time with the song.')}</p>}
      <div className="dialog-actions">
        <button className="button" onClick={() => { setSemitones(0); setPercent(100) }}>{t('As imported')}</button>
        <button className="button main" disabled={working || !changed} onClick={apply}>{working ? t('Working…') : t('Apply')}</button>
      </div>
    </Dialog>
  )
}
