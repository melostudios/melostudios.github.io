import { useState } from 'react'
import { getLanguage, t } from '../i18n'
import { MAX_NAME } from '../studio/model'
import { ARTIST } from '../studio/studio'
import { Dialog } from './dialogs'
import { useSession } from './session'

/** Sends the song to somebody else, takes back what they did, and tells who brought what. */
export function CollaborateDialog({ onClose }: { onClose: () => void }) {
  const { studio, state, attempt, receive } = useSession()
  const [name, setName] = useState(state.settings[ARTIST] ?? '')
  const [file, setFile] = useState<File>()
  const [working, setWorking] = useState(false)
  const prepare = () => {
    setWorking(true)
    attempt(() => studio.invitation(name.trim()).then(setFile).finally(() => setWorking(false)))
  }
  // Sharing has to follow a click at once, which is why the file is prepared first.
  const send = () => attempt(async () => {
    const data = { files: [file!] }
    if (navigator.canShare?.(data)) {
      await navigator.share(data).catch((e: Error) => { if (e.name !== 'AbortError') throw e })
    } else {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(file!)
      link.download = file!.name
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
    }
    onClose()
  })
  const date = new Intl.DateTimeFormat(getLanguage(), { dateStyle: 'medium' })
  const history = [...(state.project.history ?? [])].reverse()
  return (
    <Dialog title={t('Collaborate')} onClose={onClose}>
      <h2>{t('Collaborate')}</h2>
      <label className="field">
        <span>{t('Your name')}</span>
        <input value={name} maxLength={MAX_NAME} placeholder={t('Artist name')} onChange={(e) => { setName(e.target.value); setFile(undefined) }} />
      </label>
      <p>{t('Send the song. The other person opens it in Melo Studios, adds their part and sends it back.')}</p>
      <div className="dialog-actions">
        <button className="button" onClick={() => receive()}>{t('Receive a file')}</button>
        {file
          ? <button className="button main" onClick={send}>{t('Send the file')}</button>
          : <button className="button main" disabled={working || !name.trim()} onClick={prepare}>{working ? t('Working…') : t('Invite')}</button>}
      </div>
      {history.length > 0 && (
        <ul className="history">
          {history.map((c, i) => <li key={i}><b>{c.name}</b><span className="quiet">{date.format(c.at)} · {c.tracks.join(', ')}</span></li>)}
        </ul>
      )}
    </Dialog>
  )
}
