import { useEffect, useRef, useState } from 'react'
import { t, translateMessage } from '../i18n'
import { senderOf, type Difference } from '../studio/merge'
import { ARTIST, type OtherCopy } from '../studio/studio'
import { Dialog } from './dialogs'
import { useSession } from './session'

const WHAT: Record<Difference, () => string> = {
  recordings: () => t('recordings'),
  effects: () => t('effects'),
  mix: () => t('volume or balance'),
  tuning: () => t('pitch correction'),
  automation: () => t('automation'),
  name: () => t('name'),
}

/** Picks a `.melo` file sent by somebody else, and the tracks of it to add to this song. */
export function MergeDialog({ onClose }: { onClose: () => void }) {
  const { studio, state, attempt, notify, received, review } = useSession()
  const [other, setOther] = useState<OtherCopy>()
  const [wanted, setWanted] = useState<string[]>([])
  const [working, setWorking] = useState(false)
  const work = (job: () => Promise<unknown>) => {
    setWorking(true)
    attempt(() => job().finally(() => setWorking(false)))
  }
  const read = (file: File) => work(async () => {
    const found = await studio.readOtherCopy(file)
    setOther(found)
    setWanted(found.tracks.map((k) => k.trackId))
  })
  // A file dropped on the studio is read at once.
  const dropped = useRef(false)
  useEffect(() => {
    if (!received || dropped.current) return
    dropped.current = true
    read(received)
  })
  const add = () => work(async () => {
    const from = senderOf(other!.project, wanted, state.settings[ARTIST] ?? '') ?? t('someone else')
    const { added, missing } = await studio.importTracks(other!, wanted, (name) => `${name} (${from})`)
    review(from, added)
    if (missing.length) notify(t('Missing in the file: {name}', { name: translateMessage(missing[0]) }))
    onClose()
  })
  return (
    <Dialog title={t('Tracks from a .melo file')} onClose={onClose}>
      <h2>{t('Tracks from a .melo file')}</h2>
      <p>{t('For a song worked on by several people: ask for an export of the whole project. Your tracks are never replaced, and your tempo and key stay.')}</p>
      <p className="quiet">{t('Received in Messages on iPhone or iPad? Tap the contact at the top, then “i”, find the file under Documents, tap the share button and “Save to Files”. Then pick it here.')}</p>
      {/* No `accept`: Files on an iPad would gray out an extension it does not know. */}
      <label className="button">
        {other ? t('Pick another file') : t('Pick a file')}
        <input type="file" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) read(file); e.target.value = '' }} />
      </label>
      {other && (other.tracks.length ? (
        <ul className="merge-list">
          {other.tracks.map((k) => (
            <li key={k.trackId}>
              <label>
                <input
                  type="checkbox" checked={wanted.includes(k.trackId)}
                  onChange={(e) => setWanted(e.target.checked ? [...wanted, k.trackId] : wanted.filter((id) => id !== k.trackId))}
                />
                <span>
                  <b>{k.name}</b>
                  <span className="quiet">{[other.project.tracks.find((track) => track.id === k.trackId)?.author, k.kind === 'new' ? t('New') : t('Changed: {what}', { what: k.differences.map((d) => WHAT[d]()).join(', ') })].filter(Boolean).join(' · ')}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : <p>{t('Nothing new in this file: you already have all its tracks.')}</p>)}
      <div className="dialog-actions">
        <button className="button main" disabled={working || !wanted.length} onClick={add}>{working ? t('Working…') : t('Add the tracks')}</button>
      </div>
    </Dialog>
  )
}
