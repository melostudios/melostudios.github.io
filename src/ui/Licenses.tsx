import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { Dialog } from './dialogs'
import { Icon } from './icons'

export interface License {
  name: string
  license: string
  /** The full text, and the name of a file next to it when there is more. */
  text: string
  more?: string
}

/** The files cut their lines at 78 signs, whatever the width of the screen: join what belongs together. */
const flow = (text: string) => text.replace(/([^\n]{50,})\n(?=[^\s\-*•(\d=])/g, '$1 ')

const LINE = `${'='.repeat(78)}\n`

/** Reads the published list of licenses: a title between two lines, then the text. */
export function readLicenses(file: string): License[] {
  const parts = file.replaceAll('\r\n', '\n').split(LINE).slice(1)
  return Array.from({ length: Math.floor(parts.length / 2) }, (_, i) => {
    const [title, ...note] = parts[2 * i].trim().split('\n')
    const [, name, license] = title.match(/^([^(,]+).*\(([^)]*)\)/) ?? [, title, '']
    return {
      name: name.trim(), license,
      text: [note.join('\n'), parts[2 * i + 1].trim()].filter(Boolean).join('\n\n'),
      more: note.join(' ').match(/[\w-]+\.txt/)?.[0],
    }
  })
}

async function load(name: string): Promise<string> {
  const answer = await fetch(`./${name}`)
  if (!answer.ok) throw new Error(name)
  return answer.text()
}

/** The free software inside Melo Studios. The names first, the full text of a license for who opens it. */
export function LicensesDialog({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<License[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    load('third-party-licenses.txt').then((file) => setList(readLicenses(file))).catch(() => setFailed(true))
  }, [])
  return (
    <Dialog title={t('Licenses')} onClose={onClose}>
      <h2>{t('Licenses')}</h2>
      <p className="quiet">{t('Melo Studios is free software, under the Mozilla Public License 2.0. It is built with the work of others:')}</p>
      {failed && <p className="error" role="alert">{t('The list could not be loaded. Check your connection and try again.')}</p>}
      <div className="licenses">{list.map((l) => <Entry key={l.name} {...l} />)}</div>
      <div className="dialog-actions"><button className="button main" onClick={onClose}>{t('Done')}</button></div>
    </Dialog>
  )
}

function Entry({ name, license, text, more }: License) {
  return (
    <details>
      <summary><b>{name}</b><span className="quiet">{license}</span><Icon name="next" /></summary>
      <pre tabIndex={0} aria-label={name} role="region" lang="en">{flow(text)}</pre>
      {more && <p><a href={`./${more}`}>{t('The software it contains')}</a></p>}
    </details>
  )
}
