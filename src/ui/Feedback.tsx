import { useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { getLanguage, t } from '../i18n'
import { Field } from './controls'
import { Dialog } from './dialogs'

/** The form that receives the messages, from vite.config.ts, which also allows the page to reach it. */
declare const __FEEDBACK_FORM__: string
declare const __VERSION__: string

/** Kept while the page is open, so that a click beside the window loses nothing. */
const draft = { message: '', email: '' }

/** A few words to the people who make the studio, without an account. Nothing about the project goes with them. */
export function Feedback({ onClose }: { onClose: () => void }) {
  const [message, setMessage] = useState(draft.message)
  const [email, setEmail] = useState(draft.email)
  const [copied, setCopied] = useState(false)
  const [state, setState] = useState<'writing' | 'sending' | 'failed' | 'sent'>('writing')
  const details = { version: __VERSION__, browser: navigator.userAgent, language: getLanguage() }

  async function send(e: FormEvent) {
    e.preventDefault()
    setState('sending')
    const body = new FormData()
    const fields = { _subject: 'Melo Studios', message: message.trim(), ...(email && { email }), ...details }
    for (const [name, value] of Object.entries(fields)) body.append(name, value)
    try {
      const answer = await fetch(__FEEDBACK_FORM__, { method: 'POST', body, headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) })
      if (!answer.ok) throw new Error(answer.statusText)
      draft.message = ''
      setState('sent')
    } catch {
      setState('failed')
    }
  }

  // At the root of the page, so that it looks the same wherever it is opened from.
  return createPortal(
    <Dialog title={t('Report a problem')} onClose={onClose}>
      <h2>{t('Report a problem')}</h2>
      {state === 'sent' ? (
        <>
          <p role="status">{t('Thank you, your message is sent.')}</p>
          <form method="dialog" className="dialog-actions"><button className="button main" autoFocus>{t('Close')}</button></form>
        </>
      ) : (
        <form className="feedback" onSubmit={send}>
          <Field label={t('What happened?')}>
            <textarea
              value={message} required maxLength={5000} rows={6} autoFocus
              onChange={(e) => { e.target.setCustomValidity(e.target.value.trim() ? '' : t('Write a few words first.')); setMessage(draft.message = e.target.value) }}
            />
          </Field>
          <Field label={t('Your email, only if you want an answer')}>
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(draft.email = e.target.value)} />
          </Field>
          <p className="quiet">
            {t('Sent with your message: version {version}, {browser}. Nothing from your songs.', details)}
          </p>
          <p className="quiet">{t('Messages go through Formspree, in the United States, which may keep them. Your address is only used to answer you.')}</p>
          {state === 'failed' && (
            <p role="alert">
              {t('The message could not be sent. Your text is still here: try again, or copy it for later.')}{' '}
              <button type="button" className="link" onClick={() => navigator.clipboard.writeText(message).then(() => setCopied(true), () => {})}>{copied ? t('Copied') : t('Copy')}</button>
            </p>
          )}
          <div className="dialog-actions">
            <button type="button" className="button" onClick={(e) => e.currentTarget.closest('dialog')!.close()}>{t('Close')}</button>
            <button className="button main" disabled={state === 'sending'}>{state === 'sending' ? t('Sending…') : state === 'failed' ? t('Try again') : t('Send')}</button>
          </div>
        </form>
      )}
    </Dialog>,
    document.body,
  )
}
