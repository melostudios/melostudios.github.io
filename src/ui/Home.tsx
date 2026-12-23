import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { locale, t, translateMessage } from '../i18n'
import type { Studio } from '../studio/studio'
import type { ProjectSummary } from '../studio/storage'
import { formatDate } from './format'
import { Icon } from './icons'
import { Mark, type Appearance } from './look'
import { LanguageSwitch } from './LanguageSwitch'
import { explain } from './session'

const REPO = 'https://github.com/melostudios/melostudios.github.io'

/** First screen: create a project, or pick up an earlier one. */
export function Home({ studio, appearance, onOpen, notify }: {
  studio: Studio
  appearance: Appearance
  onOpen: () => void
  notify: (message: string) => void
}) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [busy, setBusy] = useState(true) // Until the projects are listed.
  const [removing, setRemoving] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)

  const { folder, folderNeedsPermission, problem } = useSyncExternalStore(studio.subscribe, () => studio.state)

  const [storage, setStorage] = useState<{ free: number; kept: boolean } | null>(null)
  useEffect(() => {
    if (folder || !navigator.storage?.estimate) return
    Promise.all([navigator.storage.estimate(), navigator.storage.persisted()]).then(([{ quota = 0, usage = 0 }, kept]) => {
      setStorage({ free: (quota - usage) / 1e9, kept })
    }, () => {}) // Only a hint: some browsers refuse to tell.
  }, [folder])

  const refresh = async () => setProjects((await studio.listProjects()).sort((a, b) => b.modified - a.modified))
  async function run(work: () => Promise<unknown>, open: boolean) {
    setBusy(true)
    try {
      await work()
      if (open) return onOpen()
    } catch (e) {
      notify(explain(e))
    }
    setBusy(false)
  }
  useEffect(() => void run(async () => { await studio.flush(); await refresh() }, false), [studio, folder])

  const [before, after] = t('Made with ❤️ in Switzerland').split('❤️')

  return (
    <main className="home">
      <header>
        <Mark look={appearance.look} />
        <h1>Melo Studios</h1>
        <LanguageSwitch />
      </header>
      {problem && (
        <div className="advice" role="alert">
          <p>{translateMessage(problem)}</p>
          <button className="button small" onClick={() => studio.dismissProblem()}>{t('Dismiss')}</button>
        </div>
      )}
      {folderNeedsPermission ? (
        <section className="folder-choice" aria-label={t('Working folder')}>
          <h2>{t('Your working folder is waiting')}</h2>
          <p className="quiet">{t('The browser asks for your permission again before it opens the folder.')}</p>
          <div className="home-actions">
            <button className="button main" disabled={busy} onClick={() => run(() => studio.reconnectFolder(), false)}><Icon name="folder" />{t('Open my folder')}</button>
            <button className="button" disabled={busy} onClick={() => run(() => studio.chooseFolder(), false)}>{t('Choose another one')}</button>
          </div>
        </section>
      ) : studio.folderSupported && !folder && (
        <section className="folder-choice" aria-label={t('Working folder')}>
          <h2>{t('Where do you want to keep your music?')}</h2>
          <p className="quiet">{t('Choose a folder on your computer. Every project is saved there as you work, with its recordings.')}</p>
          <div className="home-actions">
            <button className="button main" disabled={busy} onClick={() => run(() => studio.chooseFolder(), false)}><Icon name="folder" />{t('Choose a folder')}</button>
          </div>
        </section>
      )}
      <div className="home-actions">
        <button className={folder || !studio.folderSupported ? 'button main' : 'button'} disabled={busy} onClick={() => run(() => studio.createProject(), true)}>
          <Icon name="plus" />{t('New project')}
        </button>
        <button className="button" disabled={busy} onClick={() => picker.current!.click()}>
          <Icon name="file" />{t('Open a .melo file')}
        </button>
        <input
          ref={picker} type="file" accept=".melo" hidden aria-label={t('Project file')}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void run(async () => { if ((await studio.importProject(file)) === 'added') notify(t('Added to your projects.')) }, true)
          }}
        />
      </div>

      {projects && projects.length > 0 && (
        <section aria-label={t('Projects')}>
          <h2>{folder ? t('Your projects in “{folder}”. Click one to carry on.', { folder }) : t('Your projects. Click one to carry on.')}</h2>
          <ul>
            {projects.map((p) => (
              <li key={p.id}>
                <button className="project" disabled={busy} onClick={() => run(() => studio.openProject(p.id), true)}>
                  <b>{p.name}</b><span className="quiet">{p.damaged ? t('Damaged file') : formatDate(p.modified)}</span>
                </button>
                {removing === p.id ? (
                  <>
                    <button
                      className="button small danger" disabled={busy}
                      onClick={() => run(async () => {
                        // The engine keeps one project open: move away from this one before deleting it.
                        if (studio.project.id === p.id) await studio.createProject()
                        await studio.deleteProject(p.id)
                        setRemoving(null)
                        await refresh()
                      }, false)}
                    >
                      {folder ? t('Delete its files') : t('Delete for good')}
                    </button>
                    <button className="button small" onClick={() => setRemoving(null)}>{t('Keep')}</button>
                  </>
                ) : (
                  <button className="button small" aria-label={t('Delete {name}', { name: p.name })} onClick={() => setRemoving(p.id)}>{t('Delete')}</button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {folder ? (
        <p className="quiet">
          {t('Projects save themselves in the folder “{folder}”. Each one has its own folder, with a .melo file and its recordings. Copy them to back up your work.', { folder })}{' '}
          <button className="link" disabled={busy} onClick={() => run(() => studio.chooseFolder(), false)}>{t('Change folder')}</button>{' · '}
          <button className="link" disabled={busy} onClick={() => run(() => studio.forgetFolder(), false)}>{t('Stop using it')}</button>
        </p>
      ) : (
        <p className="quiet">
          {t('Without a folder, projects save themselves in this browser, on this device. Clearing the browser data erases them, so export a .melo file to keep a copy or continue on another computer.')}
          {storage && ` ${t('About {size} GB left.', { size: storage.free.toLocaleString(locale(), { maximumFractionDigits: storage.free < 10 ? 1 : 0 }) })}`}
          {storage && !storage.kept && ` ${t('The browser may erase projects by itself when the disk is nearly full.')}`}
        </p>
      )}
      <footer className="quiet">
        <nav aria-label={t('About')}>
          <a href={REPO}>{t('Source code')}</a><a href={`${REPO}/issues`}>{t('Report a problem')}</a>
          <a href="./mockup/">{t('Design preview')}</a><a href="./third-party-licenses.txt">{t('Licenses')}</a>
        </nav>
        <p>© 2026 {t('Melo Studios contributors')} · {before}<span role="img" aria-label={t('love')}>❤️</span>{after}</p>
      </footer>
    </main>
  )
}
