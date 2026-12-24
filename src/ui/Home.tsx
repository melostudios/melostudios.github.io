import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { t, translateMessage } from '../i18n'
import { ARTIST, type Studio } from '../studio/studio'
import type { ProjectSummary } from '../studio/storage'
import { AiDialog } from './Ai'
import { appleTouch, installed } from './device'
import { LicensesDialog } from './Licenses'
import { PrivacyDialog } from './Privacy'
import { Beta } from './Beta'
import { formatDate } from './format'
import { Icon } from './icons'
import { Mark, trackColor, withColor, type Appearance, type Theme } from './look'
import { ModeSwitch } from './ModeSwitch'
import { LanguageSwitch } from './LanguageSwitch'
import { explain } from './session'
import { Wave } from './Wave'
import './home.css'

const REPO = 'https://github.com/melostudios/melostudios.github.io'

/** Projects shown at first, so that the wave stays in sight below them. */
const FEW = 4

/** First screen: pick up a project, or discover the studio and create one. */
/** "with Sam, Léa": everybody named by a project, apart from you. */
function useWithOthers(mine: string) {
  return (people: string[] = []) => {
    const others = people.filter((name) => name !== mine)
    return others.length ? t('with {names}', { names: others.join(', ') }) : ''
  }
}

export function Home({ studio, appearance, setAppearance, onOpen, notify }: {
  studio: Studio
  appearance: Appearance
  setAppearance: (chosen: Pick<Appearance, 'mode'>) => void
  onOpen: () => void
  notify: (message: string) => void
}) {
  const { theme } = appearance
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)

  const { folder, folderNeedsPermission, problem, settings } = useSyncExternalStore(studio.subscribe, () => studio.state)
  const withOthers = useWithOthers(settings[ARTIST] ?? '')

  const [refused, setRefused] = useState(false)
  const [all, setAll] = useState(false)
  const [about, setAbout] = useState<'ai' | 'licenses' | 'privacy' | null>(null)
  const refresh = async () => setProjects((await studio.listProjects()).sort((a, b) => b.modified - a.modified))
  async function run(work: () => Promise<unknown>) {
    setBusy(true)
    try {
      await work()
    } catch (e) {
      notify(explain(e))
    }
    setBusy(false)
  }
  /** Where the browser can open a folder, the music lives in one: it comes before anything else. Call it from a click. */
  async function folderFirst(): Promise<boolean> {
    if (!studio.folderSupported || folder) return true
    const chosen = await (folderNeedsPermission ? studio.reconnectFolder() : studio.chooseFolder())
    setRefused(!chosen)
    return chosen
  }
  /** Opens the studio, once there is a folder. */
  const enter = (work: () => Promise<unknown>) => run(async () => {
    if (!(await folderFirst())) return
    await work()
    onOpen()
  })
  const open = (id: string) => enter(async () => {
    // A project that is open in another tab, or that could not be copied, has not moved to the folder just chosen.
    if (!folder && studio.state.folder && !(await studio.listProjects()).some((p) => p.id === id)) {
      throw new Error(studio.state.problem ?? 'This project is still in the browser. Close it in the other tabs, then choose the folder again.')
    }
    await studio.openProject(id)
  })
  const openFile = () => run(async () => {
    if (!(await folderFirst())) return
    // The browser only opens its window right after a click: choosing the folder may have taken too long.
    if (navigator.userActivation?.isActive ?? true) picker.current!.click()
    else notify(t('Your folder is ready. Now open your file.'))
  })
  useEffect(() => void run(async () => { await studio.flush(); await refresh() }).then(() => setReady(true)), [studio, folder])

  const returning = folderNeedsPermission || (projects !== null && projects.length > 0)
  const last = projects?.find((p) => !p.damaged)
  const start = (
    <>
      {last && (
        <button className="button main continue" disabled={busy} onClick={() => open(last.id)}>
          <Icon name="play" /><span>{t('Continue “{name}”', { name: last.name })}</span>
        </button>
      )}
      <button className={last ? 'button' : 'button main'} disabled={busy} onClick={() => enter(() => studio.createProject(t('Untitled')))}>
        <Icon name="plus" />{t('New project')}
      </button>
      <button className="button" disabled={busy} onClick={openFile}>
        <Icon name="file" />{t('Open a .melo file')}
      </button>
    </>
  )
  const chooseFolder = (label: string, className = 'link') => (
    <button className={className} disabled={busy} onClick={() => run(async () => setRefused(!(await studio.chooseFolder()) && !folder))}>{label}</button>
  )
  const note = (
    <p className="where" role="status">
      {folder ? t('Saved in “{folder}”.', { folder })
        : !studio.folderSupported ? t('Saved in this browser. Export a .melo file to keep a copy.')
          : folderNeedsPermission ? ''
            : refused ? t('Choose a folder to carry on. Your music is saved there.')
              : projects?.length ? t('These projects are still in the browser. They move to the folder you choose.')
                : t('First you choose a folder. Your music stays there.')}{' '}
      {appleTouch() && !installed() && (
        <span className="install">
          {t('On iPad or iPhone, first add Melo to your Home Screen (Share, then Add to Home Screen) and work from that icon: in the browser, Safari may erase your projects after a week without a visit.')}
        </span>
      )}
      {folder ? chooseFolder(t('Change folder')) : studio.folderSupported && !folderNeedsPermission && projects?.length ? chooseFolder(t('Choose a folder')) : null}
    </p>
  )
  const [before, after] = t('Made with ❤️ in Switzerland').split('❤️')

  return (
    <div className="home">
      <header className="home-bar"><div>
        <div className="brand"><Mark />Melo Studios<Beta /></div>
        <nav aria-label={t('Settings')}>
          <LanguageSwitch />
          <ModeSwitch mode={appearance.mode} onChange={(mode) => setAppearance({ mode })} />
        </nav>
      </div></header>
      <input
        ref={picker} type="file" accept={appleTouch() ? undefined : '.melo'} hidden aria-label={t('Project file')}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void enter(async () => { if ((await studio.importProject(file)) === 'added') notify(t('Added to your projects.')) })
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
          <>
            <div className="hero back">
              <h1>{t('A music studio nobody can take away.')}</h1>
            </div>
            <section className="desk" aria-label={t('Your projects')}>
              {folderNeedsPermission && (
                <div className="folder-choice" role="group" aria-label={t('Working folder')}>
                  <h2>{t('Your working folder is waiting')}</h2>
                  <p>{t('The browser asks for your permission again before it opens the folder.')}</p>
                  <div className="home-actions">
                    <button className="button main" disabled={busy} onClick={() => run(() => studio.reconnectFolder())}><Icon name="folder" />{t('Open my folder')}</button>
                    {chooseFolder(t('Choose another one'), 'button')}
                  </div>
                </div>
              )}
              <div className="home-actions">{start}</div>
              {projects && projects.length > 0 && (
                <ul>
                  {(all ? projects : projects.slice(0, FEW)).map((p) => (
                    <li key={p.id}>
                      <button className="project" disabled={busy} onClick={() => open(p.id)}>
                        <Cover id={p.id} theme={theme} />
                        <b>{p.name}</b><span className="quiet">{p.damaged ? t('Damaged file') : [formatDate(p.modified), withOthers(p.people)].filter(Boolean).join(' · ')}</span>
                      </button>
                      {removing === p.id ? (
                        <div className="removal" role="group" aria-label={t('Delete {name}', { name: p.name })}>
                          <button
                            className="button small danger" disabled={busy}
                            onClick={() => run(async () => {
                              // The engine keeps one project open: move away from this one before deleting it.
                              if (studio.project.id === p.id) await studio.createProject(t('Untitled'))
                              await studio.deleteProject(p.id)
                              setRemoving(null)
                              await refresh()
                            })}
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
              {!all && projects && projects.length > FEW && (
                <button className="link" onClick={() => setAll(true)}>{t('All projects ({count})', { count: projects.length })}</button>
              )}
              {note}
            </section>
          </>
        ) : (
          <section className="hero">
            <h1>{t('A music studio nobody can take away.')}</h1>
            <p className="lead">{t('Record your voice, mix and export, right in your browser. Free and open source.')}</p>
            <div className="home-actions">{start}</div>
            {note}
          </section>
        )}
        {ready && <Tour theme={theme} onAi={() => setAbout('ai')} />}
      </main>
      {about === 'ai' && <AiDialog onClose={() => setAbout(null)} />}
      {about === 'licenses' && <LicensesDialog onClose={() => setAbout(null)} />}
      {about === 'privacy' && <PrivacyDialog onClose={() => setAbout(null)} />}
      <footer>
        <nav aria-label={t('About')}>
          <a href={REPO}>{t('Source code')}</a>
          <button onClick={() => setAbout('licenses')}>{t('Licenses')}</button>
          <button onClick={() => setAbout('privacy')}>{t('Privacy')}</button>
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
  const color = trackColor({ theme }, Math.floor(next() * 6))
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
function Tour({ theme, onAi }: { theme: Theme; onAi: () => void }) {
  return (
    <div className="tour">
      <Wave theme={theme} />
      <section>
        <h2>{t('Sing it rough. Make it shine.')}</h2>
        <p className="lead">{t('Pick a voice style in one click, then shape it: clean-up, EQ, tuning, reverb, and backing voices that follow the key of your song.')}</p>
        <div className="shot wide">
          <img src={`./home/voice-${theme}.webp`} width="1440" height="235" loading="lazy" alt={t('The voice panel: voice styles, an equalizer, and knobs to clean up, soften and compress the voice.')} />
        </div>
      </section>
      <section>
        <h2>{t('Walk into the mix.')}</h2>
        <p className="lead">{t('Every track is a circle. Slide it left or right, bring it closer to make it louder.')}</p>
        <img className="shot" src={`./home/stage-${theme}.webp`} width="1440" height="820" loading="lazy" alt={t('The stage: eight circles named after their tracks, spread from left to right around the lead vocal.')} />
      </section>
      <section>
        <h2>{t('Start from anything.')}</h2>
        <p className="lead">{t('A beat, a free track from the library, or a song you love: take its voice out and sing over it, with the lyrics on screen. Hum a melody, and it becomes notes.')}</p>
      </section>
      <section className="promise">
        <h2>{t('No account. No ads. No upload.')}</h2>
        <p className="lead">{t('Your music stays on your device, and you make a song with others by sending them the file. The code is open to everyone, so the studio belongs to the people who use it.')}</p>
        <p className="quiet ai-note">
          {t('Melo Studios generates no music, no voice and no lyrics. One optional tool uses AI, on your device.')}{' '}
          <button className="link" onClick={onAi}>{t('What uses AI?')}</button>
        </p>
      </section>
    </div>
  )
}
