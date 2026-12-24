import { useEffect, useRef, useState } from 'react'
import { LANGUAGES as READING, mark, setLanguage, t, translateMessage, useLanguage } from '../i18n'
import { findLyrics, songWords, type FoundLyrics } from '../lyrics/find'
import { isJapanese, KANA } from '../lyrics/japanese'
import { HANGUL } from '../lyrics/korean'
import {
  guessLanguage, LANGUAGES, lineAt, setSound, setTime, shiftTimes, withText, writeText, type Language, type LyricLine, type Lyrics, type Reader,
} from '../lyrics/lyrics'
import { pronounce } from '../lyrics/pronounce'
import { readCredit } from '../studio/codecs'
import { projectDuration, playedAssets, type Asset, type Project } from '../studio/model'
import { Field, IconButton, Segments, Switch } from './controls'
import { formatTime } from './format'
import { useFrame, useSession } from './session'

type Mode = 'sing' | 'words' | 'sounds' | 'timing'
/** The name of our setting, as people read it in the file of settings. */
const PRONUNCIATION = 'Pronunciation'
const EMPTY: Lyrics = { lines: [], language: 'auto' }

/** The words of the song. They follow the music, with a line below that tells how to pronounce them. */
export function LyricsPanel({ onClose }: { onClose: () => void }) {
  const { studio, state } = useSession()
  const lyrics = state.project.lyrics ?? EMPTY
  const [mode, setMode] = useState<Mode>(lyrics.lines.length ? 'sing' : 'words')
  const [large, setLarge] = useState(false)
  const sounds = state.settings[PRONUNCIATION]?.trim().toLowerCase() !== 'hidden'
  const reader: Reader = useLanguage()
  const { written, note, problem, retry } = useSounds(lyrics, reader)
  const soundOf = (line: LyricLine) => line.sounds?.[reader] ?? written.get(line.text)

  const save = (change: (lyrics: Lyrics) => Lyrics) =>
    studio.edit((p) => {
      const next = change(p.lyrics ?? EMPTY)
      return { ...p, lyrics: next.lines.length ? next : undefined }
    })
  const timed = lyrics.lines.some((l) => l.at !== undefined)
  return (
    <aside className={large ? 'lyrics large' : 'lyrics'} aria-label={t('Lyrics')}>
      <header>
        <Segments<Mode>
          label={t('Lyrics')} value={mode} onChange={setMode}
          options={lyrics.lines.length ? [['sing', t('Sing')], ['words', t('Words')], ['sounds', t('Sounds')], ['timing', t('Timing')]] : [['words', t('Words')]]}
        />
        <IconButton className="enlarge" icon="expand" label={large ? t('Smaller') : t('Larger')} pressed={large} onClick={() => setLarge(!large)} />
        <IconButton icon="close" label={t('Close the lyrics')} onClick={onClose} />
      </header>
      {note && <p className="lyrics-note quiet" role="status">{note}</p>}
      {problem && (
        <p className="lyrics-note" role="alert">
          {translateMessage(problem)} <button className="link" onClick={retry}>{t('Try again')}</button>
        </p>
      )}
      {mode === 'words' || !lyrics.lines.length ? (
        <Words lyrics={lyrics} save={save} onDone={() => setMode('sing')} />
      ) : mode === 'sounds' ? (
        <Sounds lyrics={lyrics} save={save} reader={reader} soundOf={soundOf} shown={sounds} show={(on) => studio.saveSettings({ [PRONUNCIATION]: on ? 'Shown' : 'Hidden' })} />
      ) : mode === 'timing' ? (
        <Timing lyrics={lyrics} onDone={() => setMode('sing')} />
      ) : (
        <Sing lyrics={lyrics} soundOf={sounds ? soundOf : undefined} timed={timed} />
      )}
    </aside>
  )
}

/** Kept while the studio is open, so that closing and opening the panel costs nothing. */
let lastSounds: { key: string; found: Map<string, string> } | undefined
const NONE = new Map<string, string>()

/** Writes how the lines sound, again whenever the words, their language or the reader change. */
function useSounds({ lines, language }: Lyrics, reader: Reader) {
  const texts = JSON.stringify(lines.map((l) => l.text))
  const key = [language, reader, texts].join()
  const [written, setWritten] = useState(lastSounds?.key === key ? lastSounds.found : NONE)
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (lastSounds?.key === key) return setWritten(lastSounds.found)
    const work = new AbortController()
    const { signal } = work
    const words = JSON.parse(texts) as string[]
    setProblem('')
    if (!words.length || language === 'other') return setWritten(NONE)
    // Most songs take an instant: only a longer wait needs a word.
    const slow = setTimeout(() => setNote(t('Writing the pronunciation…')), 300)
    const downloading = () => setNote(isJapanese(words) ? t('Downloading a dictionary (17 MB), only once…') : t('Downloading a dictionary, only once…'))
    pronounce(words, language, reader, signal, downloading).then(
      (found) => {
        if (signal.aborted) return
        lastSounds = { key, found }
        setWritten(found)
      },
      (e: unknown) => !signal.aborted && setProblem((e as Error).message),
    ).finally(() => {
      clearTimeout(slow)
      if (!signal.aborted) setNote('')
    })
    return () => {
      work.abort()
      clearTimeout(slow)
      setNote('')
    }
  }, [key, attempt])
  return { written, note, problem, retry: () => setAttempt((n) => n + 1) }
}

type SoundOf = (line: LyricLine) => string | undefined

interface EditorProps {
  lyrics: Lyrics
  save: (change: (lyrics: Lyrics) => Lyrics) => void
}

const languageOf = (lines: LyricLine[]) => (isJapanese(lines.map((l) => l.text)) ? 'ja' : undefined)

/** What the singer looks at. The current line stays in the upper half, with the next ones below. */
function Sing({ lyrics: { lines }, soundOf, timed }: { lyrics: Lyrics; soundOf?: SoundOf; timed: boolean }) {
  const { studio, state } = useSession()
  const [current, setCurrent] = useState(-1)
  const box = useRef<HTMLDivElement>(null)
  const touched = useRef(-Infinity)

  useFrame(() => {
    if (timed) {
      setCurrent(lineAt(lines, studio.position))
      return
    }
    // Without times, the text moves with the song. Somebody who scrolls by hand is left alone for a while.
    const el = box.current
    if (!el || !studio.state.playing || performance.now() - touched.current < 4000) return
    const length = Math.max(projectDuration(state.project), 1)
    el.scrollTop = Math.min(1, studio.position / length) * (el.scrollHeight - el.clientHeight)
  })
  useEffect(() => {
    const el = box.current
    const line = el?.children[Math.max(0, current)] as HTMLElement | undefined
    if (!el || !line || !timed) return
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ top: line.offsetTop - el.clientHeight * 0.3, behavior: calm ? 'auto' : 'smooth' })
  }, [current, timed])

  const byHand = () => void (touched.current = performance.now())
  return (
    <div className="lyric-lines" ref={box} lang={languageOf(lines)} onWheel={byHand} onTouchMove={byHand} onPointerDown={byHand}>
      {lines.map((line, i) => (
        <button
          key={i} dir="auto" className={i === current ? 'lyric on' : timed ? (i < current ? 'lyric past' : 'lyric waiting') : 'lyric'} aria-current={i === current || undefined}
          disabled={line.at === undefined || state.recordingTrackId !== null} onClick={() => studio.seek(line.at!)}
        >
          {line.text || '\u00a0'}
          {soundOf?.(line) && <small lang="">{soundOf(line)}</small>}
        </button>
      ))}
    </div>
  )
}

function Words({ lyrics, save, onDone }: EditorProps & { onDone: () => void }) {
  const { notify } = useSession()
  const before = writeText(lyrics.lines)
  const field = useRef<HTMLTextAreaElement>(null)
  const keep = () => {
    const text = field.current!.value
    if (text !== before) save((l) => ({ ...l, lines: withText(l.lines, text) }))
  }
  const use = (found: FoundLyrics) => {
    save((l) => ({ ...l, lines: withText([], found.text) }))
    notify(found.timed ? t('Lyrics added, with their timing.') : t('Lyrics added. Set their timing when you are ready.'))
    onDone()
  }
  return (
    <div className="lyric-editor">
      <Finder onPick={use} />
      <textarea
        key={before} ref={field} defaultValue={before} onBlur={keep} aria-label={t('Words of the song')} dir="auto" spellCheck={false}
        placeholder={t('Write or paste the words here, in any language. Timed lyrics (LRC) work too.')}
      />
      <button className="button main" onClick={() => field.current!.value.trim() && onDone()}>{t('Done')}</button>
    </div>
  )
}

/** Looks up a released song. Nothing leaves the device before the button is pressed. */
function Finder({ onPick }: { onPick: (lyrics: FoundLyrics) => void }) {
  const { studio, state } = useSession()
  const song = importedSong(state.project)
  const [typed, setTyped] = useState<string>()
  const [tags, setTags] = useState('')
  const text = typed ?? (tags || songWords(song?.name ?? ''))
  // The file often says better than its name which song it is. It is read on this device.
  useEffect(() => {
    if (!song) return
    let open = true
    studio.audioFile(song.id).then(readCredit).then(({ title, author }) => open && author && title && setTags(songWords(`${author} - ${title}`)), () => {})
    return () => {
      open = false
      setTags('')
    }
  }, [studio, song?.id])
  const [found, setFound] = useState<FoundLyrics[] | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const search = async () => {
    setBusy(true)
    setMessage('')
    setFound(null)
    try {
      const { songs, close } = await findLyrics(text, projectDuration(state.project))
      setFound(songs)
      if (!songs.length) setMessage(mark('No lyrics found. Check the spelling, or paste them below.'))
      else if (close) setMessage(mark('No song has all these words. Is it one of these? Check the artist.'))
    } catch (e) {
      setMessage((e as Error).message)
    }
    setBusy(false)
  }
  return (
    <form className="finder" onSubmit={(e) => { e.preventDefault(); void search() }}>
      <div className="finder-fields">
        <input type="search" value={text} onChange={(e) => setTyped(e.target.value)} placeholder={t('Song and artist')} aria-label={t('Song and artist')} maxLength={200} />
        <button className="button" disabled={busy || !text.trim()}>{busy ? t('Finding…') : t('Find')}</button>
      </div>
      <p className="quiet">{t('Find sends these words to this public database:')} <a href="https://lrclib.net" target="_blank" rel="noreferrer">LRCLIB</a>. {t('Lyrics belong to their authors: get their permission before you publish them.')}</p>
      {message && <p role="alert">{translateMessage(message)}</p>}
      {found && found.length > 0 && (
        <div className="found">
          {found.map((song, i) => (
            <button type="button" key={i} onClick={() => onPick(song)}>
              <b>{song.title}</b>
              <span className="quiet">{[song.artist, song.album, song.duration ? formatTime(song.duration).replace(/\.\d$/, '') : '', song.timed ? t('timed') : ''].filter(Boolean).join(' · ')}</span>
            </button>
          ))}
        </div>
      )}
      {(found || message) && text.trim() && (
        <p className="quiet">
          {t('Not there?')} <a href={`https://duckduckgo.com/?${new URLSearchParams({ q: `${songWords(text)} ${t('lyrics|web search')}` })}`} target="_blank" rel="noreferrer">{t('Search the web')}</a>{t(', then paste the words below.')}
        </p>
      )}
    </form>
  )
}

/** The longest file that was imported, which is often a whole song. */
function importedSong(project: Project): Asset | undefined {
  const songs = [...playedAssets(project)].map((id) => project.assets[id]).filter((a) => a && !a.beat && !a.part && !a.stem && a.duration > 60 && a.name !== 'Recording')
  return songs.sort((a, b) => b.duration - a.duration)[0]
}

function Sounds({ lyrics, save, reader, soundOf, shown, show }: EditorProps & { reader: Reader; soundOf: SoundOf; shown: boolean; show: (on: boolean) => void }) {
  const { lines, language } = lyrics
  const correct = (text: string, sound: string) => save((l) => ({ ...l, lines: setSound(l.lines, text, reader, sound) }))
  // A chorus is corrected once.
  const different = lines.filter((line, i) => line.text && lines.findIndex((l) => l.text === line.text) === i)
  const texts = lines.map((l) => l.text)
  const spoken = language === 'auto' ? guessLanguage(texts) : language
  const other: Reader = reader === 'fr' ? 'en' : 'fr'
  /** Why there is nothing to show. */
  const silent = texts.some((text) => HANGUL.test(text) || KANA.test(text)) ? undefined
    : spoken === reader ? 'own' : !spoken || spoken === 'other' ? 'unknown' : undefined
  const empty = silent && !lines.some((l) => l.sounds?.[reader])
  return (
    <div className="lyric-editor">
      <div className="option"><b>{t('Show how to pronounce')}</b><Switch label={t('Show how to pronounce')} on={shown && !(empty && silent === 'own')} disabled={empty && silent === 'own'} onChange={show} /></div>
      {empty && silent === 'own' && (
        <p>
          {t('This song is in your language, so there is nothing to add. The sounds are written for people who read the other language of the studio.')}{' '}
          <button type="button" className="link" lang={other} onClick={() => setLanguage(other)}>{READING[other].invite}</button>
        </p>
      )}
      {empty && silent === 'unknown' && <p>{t('The language was not recognized. Choose it here, or write the sounds yourself.')}</p>}
      <Field label={t('Language of the song')}>
        <select value={language} onChange={(e) => save((l) => ({ ...l, language: e.target.value as Language }))}>
          {Object.entries(LANGUAGES).map(([key, name]) => <option key={key} value={key}>{t(name)}</option>)}
        </select>
      </Field>
      {shown && <p className="quiet">{t('Written automatically, so listen to the song and correct what sounds different. One hyphen, one syllable.')}</p>}
      {shown && <div className="sound-list">
        {different.map((line) => (
          <label key={line.text}>
            <span dir="auto" lang={languageOf(lines)}>{line.text}</span>
            <span className="sound-field">
              <input
                key={soundOf(line) ?? ''} defaultValue={soundOf(line) ?? ''} placeholder={t('Write how it sounds')} maxLength={1500} spellCheck={false} aria-label={t('How to pronounce: {words}', { words: line.text })}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                onBlur={(e) => { if (e.target.value.trim() !== (soundOf(line) ?? '')) correct(line.text, e.target.value) }}
              />
              {line.sounds?.[reader] && <button type="button" className="link" onClick={() => correct(line.text, '')}>{t('Automatic')}</button>}
            </span>
          </label>
        ))}
      </div>}
    </div>
  )
}

/** Plays the song while somebody marks the start of each line. */
function Timing({ lyrics, onDone }: { lyrics: Lyrics; onDone: () => void }) {
  const { studio, state, togglePlay } = useSession()
  const { lines } = lyrics
  const list = useRef<HTMLDivElement>(null)
  const following = (from: number) => lines.findIndex((l, i) => i >= from && l.text)
  const [next, setNext] = useState(() => following(0))
  const recording = state.recordingTrackId !== null

  const put = (change: (lines: LyricLine[]) => LyricLine[]) =>
    studio.edit((p) => (p.lyrics ? { ...p, lyrics: { ...p.lyrics, lines: change(p.lyrics.lines) } } : p))
  const press = () => {
    if (!state.playing) return togglePlay()
    const at = studio.position
    put((all) => setTime(all, next, at))
    const after = following(next + 1)
    if (after < 0) onDone()
    else setNext(after)
  }
  useEffect(() => {
    list.current?.children[next]?.scrollIntoView({ block: 'center' })
  }, [next])

  return (
    <div className="lyric-editor">
      <button className="button main mark-line" autoFocus disabled={recording || next < 0 || !state.project.tracks.length} onClick={press}>
        {state.playing ? <span dir="auto">{t('Now: {words}', { words: lines[next]?.text ?? '' })}</span> : t('Play the song')}
      </button>
      <p className="quiet">{t('Press this button, or Enter, at the first word of each line. Click a line to start again from there.')}</p>
      <div className="buttons">
        <button className="button small" onClick={() => put((all) => shiftTimes(all, -0.5))}>{t('All 0.5 s earlier')}</button>
        <button className="button small" onClick={() => put((all) => shiftTimes(all, 0.5))}>{t('All 0.5 s later')}</button>
      </div>
      <div className="time-list" ref={list}>
        {lines.map((line, i) => (
          <button
            key={i} hidden={!line.text} aria-pressed={i === next} disabled={recording}
            onClick={() => {
              setNext(i)
              // A little before the line, to hear it coming.
              if (line.at !== undefined) studio.seek(Math.max(0, line.at - 2))
            }}
          >
            <span className="quiet">{line.at === undefined ? '–' : formatTime(line.at)}</span><span dir="auto">{line.text}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
