import { useEffect, useRef, useState } from 'react'
import { IMPORT_ACCEPT, readCredit } from '../studio/codecs'
import { conditions, creditsOf, creditsText, LICENSES, VERSIONS, webAddress, type Credit, type License } from '../studio/credit'
import * as edit from '../studio/edit'
import { isAudible, type Project, type Track } from '../studio/model'
import { Field, IconButton } from './controls'
import { Dialog } from './dialogs'
import { MUSIC, type Piece } from './music'
import { remember, remembered, useSession } from './session'

interface Site { name: string; url: string; note?: string }

/** The first three are shown from the start, the others are suggestions. */
const SITES: Site[] = [
  { name: 'ccMixter', url: 'https://ccmixter.org/', note: 'Made for remixing, good for singing over' },
  { name: 'Jamendo', url: 'https://www.jamendo.com/', note: 'Complete songs. Some do not allow changes (ND)' },
  { name: 'Freesound', url: 'https://freesound.org/', note: 'Sounds and loops' },
  { name: 'Openverse', url: 'https://openverse.org/', note: 'Searches several free collections at once' },
  { name: 'Free Music Archive', url: 'https://freemusicarchive.org/', note: 'Complete songs, all styles' },
  { name: 'OpenGameArt', url: 'https://opengameart.org/', note: 'Music and loops made for games' },
]
const musicUrl = (piece: Piece) => `./music/${piece.file}.opus`
const OFFLINE = 'This music could not be loaded. Check your connection, then try again.'
const SITES_KEY = 'melo:music-sites'
const MAX_SITES = 50

/** The list kept by the browser is checked like any other file. */
export function parseSites(stored: string | undefined): Site[] {
  try {
    const list: unknown = JSON.parse(stored ?? '')
    if (!Array.isArray(list)) throw new Error()
    return list.slice(0, MAX_SITES).flatMap((s: Partial<Site> | null) => {
      const url = webAddress(s?.url)
      return url ? [SITES.find((k) => k.url === url) ?? { name: String(s?.name ?? '').slice(0, 60) || new URL(url).hostname, url }] : []
    })
  } catch {
    return SITES.slice(0, 3)
  }
}

export function LibraryDialog({ onClose }: { onClose: () => void }) {
  const { importFiles } = useSession()
  const [playing, setPlaying] = useState('')
  const [fetching, setFetching] = useState(false)
  const player = useRef<HTMLAudioElement>(null)
  const [sites, setSites] = useState(() => parseSites(remembered(SITES_KEY)))
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [draft, setDraft] = useState<Partial<Credit>>({})
  const picker = useRef<HTMLInputElement>(null)
  const name = useRef<HTMLInputElement>(null)
  const address = useRef<HTMLInputElement>(null)

  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => void (open.current = false)
  }, [])

  const keep = (next: Site[]) => {
    setSites(next)
    remember(SITES_KEY, JSON.stringify(next))
  }
  const add = () => {
    const url = webAddress(address.current!.value)
    if (!url) return setError('This is not a web address. It should look like https://example.com')
    if (sites.some((s) => s.url === url)) return setError('This site is already in your list.')
    if (sites.length >= MAX_SITES) return setError(`Your list can hold ${MAX_SITES} sites.`)
    keep([...sites, { name: name.current!.value.trim() || new URL(url).hostname, url }])
    setError('')
    setAdding(false)
  }
  /** One at a time, straight from the site, without touching the project. */
  const listen = (piece: Piece) => {
    const audio = player.current!
    setError('')
    if (playing === piece.file) return audio.pause()
    audio.src = musicUrl(piece)
    setPlaying(piece.file)
    // Choosing another piece interrupts this one, which is not a failure.
    audio.play().catch((e: DOMException) => { if (e.name !== 'AbortError') { setPlaying(''); setError(OFFLINE) } })
  }
  const use = async (piece: Piece) => {
    player.current!.pause()
    setError('')
    setFetching(true)
    try {
      const answer = await fetch(musicUrl(piece))
      if (!answer.ok) throw new Error()
      const file = new File([await answer.blob()], `${piece.credit.title}.opus`, { type: 'audio/ogg' })
      if (!open.current) return // Closed in the meantime: the artist changed their mind.
      onClose()
      importFiles([file], piece.credit)
    } catch {
      setError(OFFLINE)
      setFetching(false)
    }
  }
  const suggestions = SITES.filter((s) => !sites.some((k) => k.url === s.url))

  if (files.length) {
    return (
      <Dialog title="Free music" onClose={onClose}>
        <h2>{files.length === 1 ? 'Where does it come from?' : `Where do these ${files.length} files come from?`}</h2>
        <p className="quiet">Look at the page you downloaded from. Melo keeps this with your project and reminds you of the conditions when you export.</p>
        <CreditForm
          credit={draft} titled={files.length === 1} submit="Add to project" onCancel={onClose}
          onSubmit={(credit) => {
            onClose()
            importFiles(files, credit)
          }}
        />
      </Dialog>
    )
  }
  return (
    <Dialog title="Free music" onClose={onClose}>
      <h2>Free music</h2>
      <h3>Ready to sing over</h3>
      <ul className="sites music">
        {MUSIC.map((m) => (
          <li key={m.file}>
            <IconButton icon={playing === m.file ? 'pause' : 'play'} label={`${playing === m.file ? 'Stop' : 'Listen to'} ${m.credit.title}`} onClick={() => listen(m)} />
            <span className="piece" title={LICENSES[m.credit.license].summary}>
              <b>{m.credit.title}</b><span className="quiet">{m.credit.author} · {LICENSES[m.credit.license].name} · {m.about}</span>
            </span>
            <button className="button small" aria-label={`Add ${m.credit.title}`} disabled={fetching} onClick={() => use(m)}>Add</button>
          </li>
        ))}
      </ul>
      <audio ref={player} onPause={(e) => e.currentTarget.paused && setPlaying('')} onEnded={() => setPlaying('')} />
      <h3>On other sites</h3>
      <p className="quiet">Find music that its author lets you use, download it, then add it here. Each site opens in a new tab.</p>
      <ul className="sites">
        {sites.map((s) => (
          <li key={s.url}>
            <a href={s.url} target="_blank" rel="noopener noreferrer"><b>{s.name}</b><span className="quiet">{s.note ?? new URL(s.url).hostname}</span></a>
            <button className="button small" aria-label={`Remove ${s.name}`} onClick={() => keep(sites.filter((k) => k !== s))}>Remove</button>
          </li>
        ))}
      </ul>
      <div className="buttons">
        <button className="button main" onClick={() => picker.current!.click()}>Add downloaded music</button>
        {!adding && <button className="button" onClick={() => setAdding(true)}>Add a site</button>}
      </div>
      {adding && (
        <>
          {suggestions.length > 0 && (
            <div className="buttons" role="group" aria-label="Suggestions">
              {suggestions.map((s) => <button key={s.url} className="button small" title={s.note} onClick={() => keep([...sites, s])}>+ {s.name}</button>)}
            </div>
          )}
          <form className="site-form" onSubmit={(e) => { e.preventDefault(); add() }}>
            <Field label="Web address"><input ref={address} autoFocus placeholder="https://" spellCheck={false} maxLength={2000} /></Field>
            <Field label="Name"><input ref={name} maxLength={60} /></Field>
            <div className="buttons">
              <button className="button">Add this site</button>
              <button className="button" type="button" onClick={() => { setAdding(false); setError('') }}>Cancel</button>
            </div>
          </form>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <details open>
        <summary>What may I publish?</summary>
        <dl className="licenses">
          {(['cc0', 'by', 'by-nc', 'by-sa', 'by-nd'] as License[]).map((l) => <div key={l}><dt>{LICENSES[l].name}</dt><dd className="quiet">{LICENSES[l].summary}</dd></div>)}
        </dl>
        <p className="quiet">The license is on the page of each piece. This is a summary, not legal advice.</p>
      </details>
      <div className="dialog-actions"><button className="button" onClick={onClose}>Close</button></div>
      <input
        ref={picker} type="file" accept={IMPORT_ACCEPT} multiple hidden aria-label="Downloaded music"
        onChange={async (e) => {
          const picked = [...(e.target.files ?? [])]
          e.target.value = ''
          if (!picked.length) return
          setDraft(await readCredit(picked[0]))
          setFiles(picked)
        }}
      />
    </Dialog>
  )
}

function CreditForm({ credit, titled = true, submit, onSubmit, onCancel }: {
  credit: Partial<Credit>
  /** Several files keep their own names. */
  titled?: boolean
  submit: string
  onSubmit: (credit: Credit) => void
  onCancel?: () => void
}) {
  const [license, setLicense] = useState<License | ''>(credit.license ?? '')
  const [error, setError] = useState('')
  return (
    <form
      className="credit-form"
      onSubmit={(e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        const field = (key: string) => String(data.get(key) ?? '').trim()
        const url = webAddress(field('url'))
        if (field('url') && !url) return setError('The link is not a web address. It should look like https://example.com')
        setError('')
        onSubmit({ title: field('title'), author: field('author'), license: license as License, version: license === 'cc0' ? '1.0' : field('version'), url })
      }}
    >
      {titled && <Field label="Title"><input name="title" defaultValue={credit.title} required maxLength={200} /></Field>}
      <Field label="Author"><input name="author" defaultValue={credit.author} required={license !== 'cc0' && license !== 'other'} maxLength={200} /></Field>
      <Field label="License">
        <select value={license} required onChange={(e) => setLicense(e.target.value as License)}>
          <option value="" disabled>Choose</option>
          {(Object.keys(LICENSES) as License[]).map((l) => <option key={l} value={l}>{LICENSES[l].name}</option>)}
        </select>
      </Field>
      {license && <p className="quiet" role="status">{LICENSES[license].summary}</p>}
      {license && license !== 'cc0' && license !== 'other' && (
        <Field label="Version of the license">
          <select name="version" defaultValue={credit.version ?? ''}>
            <option value="">Not sure</option>
            {VERSIONS.map((v) => <option key={v}>{v}</option>)}
          </select>
        </Field>
      )}
      <Field label="Link to its page"><input name="url" defaultValue={credit.url} placeholder="https://" spellCheck={false} maxLength={2000} /></Field>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="dialog-actions">
        {onCancel && <button className="button" type="button" onClick={onCancel}>Cancel</button>}
        <button className="button main">{submit}</button>
      </div>
    </form>
  )
}

/** In the settings of a track: where its imported music comes from. */
export function TrackCredits({ track }: { track: Track }) {
  const { studio, state, notify } = useSession()
  const { assets } = state.project
  const recorded = new Set(track.takes.map((t) => t.assetId))
  const imported = [...new Set(track.clips.map((c) => c.assetId))].filter((id) => !recorded.has(id) && !assets[id].beat)
  return imported.map((id) => {
    const { name, credit } = assets[id]
    return (
      <details key={id + JSON.stringify(credit)}>
        <summary>{credit ? `${credit.title}: ${LICENSES[credit.license].name}` : `Is “${name}” by somebody else?`}</summary>
        <CreditForm
          credit={credit ?? { title: name }} submit="Save the source"
          onSubmit={(next) => {
            studio.edit((p) => edit.setCredit(p, id, next))
            notify('Source saved with the project.')
          }}
        />
        {credit && <button className="button small" onClick={() => studio.edit((p) => edit.setCredit(p, id, undefined))}>This is my own music</button>}
      </details>
    )
  })
}

/** In the export: what the licenses of the music ask for. */
export function PublishingConditions({ project, mix }: { project: Project; mix: boolean }) {
  const { notify, attempt } = useSession()
  const credits = creditsOf(project, mix ? (t) => isAudible(project, t) : undefined)
  const list = conditions(credits)
  if (!list.length) return null
  return (
    <section className="conditions" aria-label="Before you publish">
      <h3>Before you publish</h3>
      <ul>{list.map((c) => <li key={c}>{c}</li>)}</ul>
      <button className="button small" onClick={() => attempt(async () => {
        await navigator.clipboard.writeText(creditsText(credits))
        notify('Credits copied. Paste them where you publish.')
      })}>Copy the credits</button>
    </section>
  )
}
