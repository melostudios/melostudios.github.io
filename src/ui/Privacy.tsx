import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { Dialog } from './dialogs'
import { Feedback } from './Feedback'
import { Icon } from './icons'

const GITHUB_PRIVACY = 'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement'

/**
 * What leaves the artist's device, in the same window as the licenses. There are no cookies to accept, so it
 * informs and asks nothing. Keep it true: a new outside request (see `POLICY` in vite.config.ts) belongs here.
 */
export function PrivacyDialog({ onClose }: { onClose: () => void }) {
  const [writing, setWriting] = useState(false)
  // The window would otherwise open with a frame around its first line.
  const done = useRef<HTMLButtonElement>(null)
  useEffect(() => done.current?.focus(), [])
  // Name, the answer in two words, then the whole of it for who opens the line.
  const entries = [
    [t('Your music'), t('Stays with you'), t('Your recordings, projects and settings stay on your device, in the folder you choose or in the browser’s storage. We never receive them. Voice and instrument separation also runs on your device.')],
    [t('What the browser keeps'), t('Only to work'), t('Your projects, your preferences and the files needed to work offline, only to run the studio. You can clear them in your browser settings: projects kept in the browser are then lost. The files of your folder stay yours.')],
    [t('Hosting'), 'GitHub', t('The site is hosted on GitHub Pages (GitHub, Inc., United States), which logs the IP address of visitors for security.')],
    [t('Lyrics search'), 'LRCLIB', t('Only when you press Find, the words you search for (title, artist) are sent to LRCLIB (lrclib.net), which also sees your IP address. The country where this service is hosted is not stated here.')],
    [t('Report a problem'), 'Formspree', t('Only if you send the form: your message, your email if you give it, the version of the studio, what your browser says about itself and the language go through Formspree (United States), which also sees your IP address. We use them to fix the problem and to answer you.')],
    [t('What you share yourself'), t('Your choice'), t('A file sent with Collaborate, or exported, carries your artist name if you typed one. You choose who gets it and how. Outside links (GitHub, web search, free music sites) open sites with their own rules.')],
    [t('Your rights'), t('Data protection'), t('You may ask to see, correct or delete the data about you with the “Report a problem” form, giving your email to get an answer (Swiss data protection law and, where it applies, GDPR).')],
    [t('Controller'), t('Switzerland'), t('The Melo Studios contributors, Switzerland. Contact: the “Report a problem” form.')],
  ]
  return (
    <>
      <Dialog title={t('Privacy')} onClose={onClose}>
        <h2>{t('Privacy')}</h2>
        <p className="quiet">{t('No cookies, no ads, no account, no audience measurement.')}</p>
        <div className="licenses">
          {entries.map(([name, short, text]) => (
            <details key={name}>
              <summary><b>{name}</b><span className="quiet">{short}</span><Icon name="next" /></summary>
              <p>{text}</p>
            </details>
          ))}
          <p>
            <a href={GITHUB_PRIVACY} target="_blank" rel="noreferrer">{t('GitHub privacy statement')}</a>
            {' · '}
            <button type="button" className="link" onClick={() => setWriting(true)}>{t('Report a problem')}</button>
          </p>
        </div>
        <div className="dialog-actions"><button ref={done} className="button main" onClick={onClose}>{t('Done')}</button></div>
      </Dialog>
      {writing && <Feedback onClose={() => setWriting(false)} />}
    </>
  )
}
