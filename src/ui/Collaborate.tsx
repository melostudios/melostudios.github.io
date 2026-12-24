import { useState } from 'react'
import { getLanguage, t } from '../i18n'
import { MAX_NAME, voiceTracks } from '../studio/model'
import { ARTIST } from '../studio/studio'
import { Segments } from './controls'
import { Dialog } from './dialogs'
import { saveFile, useSession } from './session'

/** Sends the song to somebody else, takes back what they did, and tells who brought what. */
export function CollaborateDialog({ onClose }: { onClose: () => void }) {
  const { studio, state, attempt, notify, receive } = useSession()
  const [name, setName] = useState(state.settings[ARTIST] ?? '')
  const [file, setFile] = useState<File>()
  const [working, setWorking] = useState(false)
  const [what, setWhat] = useState<'all' | 'voices'>('all')
  const voices = voiceTracks(state.project)
  const onlyVoices = what === 'voices' && voices.length > 0
  const prepare = () => {
    setWorking(true)
    attempt(() => studio.invitation(name.trim(), onlyVoices).then(setFile).finally(() => setWorking(false)))
  }
  // Sharing has to follow a click at once, which is why the file is prepared first.
  const send = () => attempt(async () => {
    const data = { files: [file!] }
    // Some browsers say they can share a .melo file and then refuse to: it is downloaded instead.
    const shared = navigator.canShare?.(data)
      ? await navigator.share(data).then(() => true, (e: Error) => e.name === 'AbortError')
      : false
    if (!shared) {
      saveFile(file!)
      notify(t('{name} is in your downloads. Send it as you like.', { name: file!.name }))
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
      <p className="quiet">{t('Your name goes with the song, and in the files you export.')}</p>
      {voices.length > 0 && voices.length < state.project.tracks.length && (
        <>
          <Segments<'all' | 'voices'> label={t('What to send')} value={what} onChange={(next) => { setWhat(next); setFile(undefined) }} options={[['all', t('Whole song')], ['voices', t('Voices only')]]} />
          {onlyVoices && <p className="quiet">{voices.map((v) => v.name).join(', ')}</p>}
        </>
      )}
      <p>{onlyVoices ? t('Send your voices. The other person adds them to their copy of the song.') : t('Send the song. The other person opens it in Melo Studios, adds their part and sends it back.')}</p>
      <p className="quiet">{t('Received a .melo file in Messages? On iPhone or iPad, tap it, then the share button, then “Save to Files”. Then open it here with “Receive a file”, or with “Open a .melo file” on the home screen.')}</p>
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
