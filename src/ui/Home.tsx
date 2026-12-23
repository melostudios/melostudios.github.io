import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { locale, t, translateMessage } from '../i18n'
import type { Studio } from '../studio/studio'
import type { ProjectSummary } from '../studio/storage'
import { formatDate } from './format'
import { Icon } from './icons'
import { Mark, trackColor, withColor, type Theme } from './look'
import { LanguageSwitch } from './LanguageSwitch'
import { explain } from './session'
import { Wave } from './Wave'
import './home.css'

const REPO = 'https://github.com/melostudios/melostudios.github.io'

/** First screen: pick up a project, or discover the studio and create one. */
export function Home({ studio, theme, setTheme, onOpen, notify }: {
  studio: Studio
  theme: Theme
  setTheme: (theme: Theme) => void
  onOpen: () => void
  notify: (message: string) => void
}) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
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
  useEffect(() => void run(async () => { await studio.flush(); await refresh() }, false).then(() => setReady(true)), [studio, folder])

  const returning = folder !== null || folderNeedsPermission || (projects !== null && projects.length > 0)
  const start = (
    <>
      <button className="button main" disabled={busy} onClick={() => run(() => studio.createProject(), true)}>
        <Icon name="plus" />{t('New project')}
      </button>
      <button className="button" disabled={busy} onClick={() => picker.current!.click()}>
        <Icon name="file" />{t('Open a .melo file')}
      </button>
    </>
  )
  const chooseFolder = (label: string, className: string) => (
    <button className={className} disabled={busy} onClick={() => run(() => studio.chooseFolder(), false)}>{label}</button>
  )
  const withoutFolder = [
    t('Projects are saved in this browser, on this device. Clearing the browser data erases them, so export a .melo file to keep a copy or continue on another computer.'),
    storage && t('About {size} GB left.', { size: storage.free.toLocaleString(locale(), { maximumFractionDigits: storage.free < 10 ? 1 : 0 }) }),
    storage && !storage.kept && t('The browser may erase projects by itself when the disk is nearly full.'),
  ].filter(Boolean).join(' ')
  const [before, after] = t('Made with ❤️ in Switzerland').split('❤️')

  return (
    <div className="home">
      <header className="home-bar">
        <span className="brand"><Mark look="minimal" />Melo Studios</span>
        <nav aria-label={t('Settings')}>
          <a className="wide-only" href={REPO}>{t('Source code')}</a>
          <LanguageSwitch />
          <button
            className="icon-button" aria-label={t('Night mode')} aria-pressed={theme === 'dark'} title={theme === 'dark' ? t('Day') : t('Night')}
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
        </nav>
      </header>
      <input
        ref={picker} type="file" accept=".melo" hidden aria-label={t('Project file')}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void run(async () => { if ((await studio.importProject(file)) === 'added') notify(t('Added to your projects.')) }, true)
        }}
      />
      <main>
        {problem && (
          <div className="advice" role="alert">
            <p>{translateMessage(problem)}</p>
            <button className="button small" onClick={() => studio.dismissProblem()}>{t('Dismiss')}</button>
          </div>
        )}
        {/* Until the projects are read, nobody knows which of the two to show. */}
        {!ready ? <div className="hero" /> : returning ? (
          <section className="desk" aria-label={t('Projects')}>
            <h1>{t('Your projects')}</h1>
            {folderNeedsPermission && (
              <div className="folder-choice" role="group" aria-label={t('Working folder')}>
                <h2>{t('Your working folder is waiting')}</h2>
                <p>{t('The browser asks for your permission again before it opens the folder.')}</p>
                <div className="home-actions">
                  <button className="button main" disabled={busy} onClick={() => run(() => studio.reconnectFolder(), false)}><Icon name="folder" />{t('Open my folder')}</button>
                  {chooseFolder(t('Choose another one'), 'button')}
                </div>
              </div>
            )}
            <div className="home-actions">{start}</div>
            {projects && projects.length > 0 && (
              <ul>
                {projects.map((p) => (
                  <li key={p.id}>
                    <button className="project" disabled={busy} onClick={() => run(() => studio.openProject(p.id), true)}>
                      <Cover id={p.id} theme={theme} />
                      <b>{p.name}</b><span className="quiet">{p.damaged ? t('Damaged file') : formatDate(p.modified)}</span>
                    </button>
                    {removing === p.id ? (
                      <div className="buttons">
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
                      </div>
                    ) : (
                      <button className="link delete" aria-label={t('Delete {name}', { name: p.name })} onClick={() => setRemoving(p.id)}>{t('Delete')}</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {folder ? (
              <p className="note">
                {t('Projects save themselves in the folder “{folder}”. Each one has its own folder, with a .melo file and its recordings. Copy them to back up your work.', { folder })}{' '}
                {chooseFolder(t('Change folder'), 'link')}{' · '}
                <button className="link" disabled={busy} onClick={() => run(() => studio.forgetFolder(), false)}>{t('Stop using it')}</button>
              </p>
            ) : (
              <p className="note">
                {withoutFolder}{' '}
                {studio.folderSupported && !folderNeedsPermission && chooseFolder(t('Save them in a folder instead'), 'link')}
              </p>
            )}
          </section>
        ) : (
          <section className="hero">
            <h1>{t('A music studio nobody can take away.')}</h1>
            <p className="lead">{t('Record your voice, mix and export, right in your browser. Free and open source.')}</p>
            <div className="home-actions">{start}</div>
            {studio.folderSupported ? (
              <p className="note" role="group" aria-label={t('Working folder')}>
                {t('Without a folder, projects stay in this browser, and clearing its data erases them.')}{' '}
                {chooseFolder(t('Choose a folder for your music'), 'link')}
              </p>
            ) : <p className="note">{withoutFolder}</p>}
          </section>
        )}
        {ready && <Tour theme={theme} />}
      </main>
      <footer>
        <nav aria-label={t('About')}>
          <a href={REPO}>{t('Source code')}</a><a href={`${REPO}/issues`}>{t('Report a problem')}</a>
          <a href="./mockup/">{t('Design preview')}</a><a href="./third-party-licenses.txt">{t('Licenses')}</a>
        </nav>
        <p>© 2026 {t('Melo Studios contributors')} · {before}<span role="img" aria-label={t('love')}>❤️</span>{after}</p>
      </footer>
    </div>
  )
}

/** A small wave of its own for each project, so that they can be told apart at a glance. */
function Cover({ id, theme }: { id: string; theme: Theme }) {
  let seed = [...id].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 7)
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const color = trackColor({ look: 'minimal', theme, icons: 'solid' }, Math.floor(next() * 6))
  const slow = 0.12 + next() * 0.2
  const phase = next() * 6
  return (
    <svg className="cover" style={withColor(color)} viewBox="0 0 240 96" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {Array.from({ length: 24 }, (_, i) => {
        const height = 8 + 56 * Math.abs(Math.sin(i * slow + phase)) * (0.45 + 0.55 * next())
        return <rect key={i} x={i * 10 + 2.5} y={48 - height / 2} width="5" height={height} rx="2.5" />
      })}
    </svg>
  )
}

/** What the studio does, with real pictures of it (design/home-images.mjs). Only features that are online. */
function Tour({ theme }: { theme: Theme }) {
  return (
    <div className="tour">
      <Wave theme={theme} />
      <section>
        <h2>{t('Sing it rough. Make it shine.')}</h2>
        <p className="lead">{t('Pick a voice style in one click, then shape it: clean-up, EQ, tuning, reverb, and backing voices that follow the key of your song.')}</p>
        <div className="shot wide">
          <img src={`./home/voice-${theme}.webp`} width="1440" height="235" loading="lazy" alt={t('The voice panel: six styles, an equalizer, and knobs to clean up, soften and compress the voice.')} />
        </div>
      </section>
      <section>
        <h2>{t('Walk into the mix.')}</h2>
        <p className="lead">{t('Every track is a circle. Slide it left or right, bring it closer to make it louder.')}</p>
        <img className="shot" src={`./home/stage-${theme}.webp`} width="1440" height="820" loading="lazy" alt={t('The stage: eight circles named after their tracks, spread from left to right around the lead vocal.')} />
      </section>
      <section className="promise">
        <h2>{t('No account. No ads. No upload.')}</h2>
        <p className="lead">{t('Your music stays on your device. The code is open to everyone, so the studio belongs to the people who use it.')}</p>
      </section>
    </div>
  )
}
