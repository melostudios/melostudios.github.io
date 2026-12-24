import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { t } from '../i18n'
import { aiIn } from '../studio/ai'
import { canExport, EXPORT_FORMATS, type ExportFormat } from '../studio/codecs'
import * as edit from '../studio/edit'
import { hasRecording, isAudible, projectDuration } from '../studio/model'
import { AiInExport } from './Ai'
import { Field, MasteringSwitch, Segments } from './controls'
import { clamp, formatTime, shortcut } from './format'
import { TRACK_ICONS, TrackIcon, trackIcon, type TrackIconName } from './icons'
import { PublishingConditions, TrackCredits } from './Library'
import { TRACK_COLORS, trackColor, withColor } from './look'
import { STYLES, tappedTempo, withTempo } from './presets'
import { appleTouch } from './device'
import { explain, saveFile, useSession } from './session'

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current!.showModal()
  }, [])
  return (
    <dialog ref={dialog} aria-label={title} onClose={onClose} onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <div className="dialog-body">{children}</div>
    </dialog>
  )
}

type Content = 'mix' | 'excerpt' | 'stems' | 'project'

/** Hears the song as it will be exported, with the mastering on or off, before deciding. */
function Audition({ from }: { from: number }) {
  const { studio, state, attempt } = useSession()
  const [listening, setListening] = useState(false)
  useEffect(() => {
    if (!listening) return
    return () => { void studio.stop() }
  }, [listening, studio])
  return (
    <button
      className="button small" disabled={state.mastering || state.recordingTrackId !== null}
      onClick={() => {
        const next = !(listening && state.playing)
        setListening(next)
        if (next) attempt(async () => { await studio.stop(); studio.seek(from); await studio.play() })
      }}
    >
      {listening && state.playing ? t('Stop') : t('Listen')}
    </button>
  )
}

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const { studio, state, notify } = useSession()
  // When saving fails, what matters is a copy of the whole project.
  const [content, setContent] = useState<Content>(state.saving === 'failed' ? 'project' : 'mix')
  const [format, setFormat] = useState<ExportFormat>('wav24')
  const [available, setAvailable] = useState<ExportFormat[]>(['wav24', 'wav16', 'wav32'])
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  // On iPad and iPhone, the finished file is handed over with a second touch, which opens "Save to Files".
  const [ready, setReady] = useState<File | null>(null)
  const { loop } = state.project
  // An excerpt starts where the loop does or, without a loop, where the song is stopped.
  const [playhead] = useState(() => (studio.position < projectDuration(state.project) ? studio.position : 0))
  const [seconds, setSeconds] = useState('15')
  const from = loop.on ? loop.start : playhead
  const to = seconds === 'loop' ? loop.end : Math.min(from + Number(seconds), projectDuration(state.project))

  useEffect(() => {
    let open = true
    const all = Object.keys(EXPORT_FORMATS) as ExportFormat[]
    Promise.all(all.map((f) => canExport(f))).then(
      (ok) => open && setAvailable(all.filter((_, i) => ok[i])),
      () => open && setError(t('MP3, FLAC and the other compressed formats could not be loaded. Check your connection, then reload the page. WAV still works.')),
    )
    return () => void (open = false)
  }, [])

  async function run() {
    setWorking(true)
    setError('')
    try {
      const file = await (content === 'mix' ? studio.exportMix(format) : content === 'excerpt' ? studio.exportExcerpt(format, { start: from, end: to }) : content === 'stems' ? studio.exportStems(format) : studio.exportProject())
      // A copy of the project is meant to go elsewhere. The rest belongs next to the song, when there is a folder.
      const path = content === 'project' ? null : await studio.saveExport(file).catch(() => null)
      if (!path && appleTouch() && navigator.canShare?.({ files: [file] })) {
        setReady(file)
        setWorking(false)
        return
      }
      if (!path) saveFile(file)
      notify(path ? t('Saved in {folder}', { folder: path }) : t('Exported {name}', { name: file.name }))
      onClose()
    } catch (e) {
      setError(explain(e))
      setWorking(false)
    }
  }

  async function share(file: File) {
    try {
      await navigator.share({ files: [file] })
    } catch (e) {
      if ((e as Error).name === 'AbortError') return // Closed without choosing: the file is still here.
      saveFile(file)
    }
    onClose()
  }

  if (ready) {
    return (
      <Dialog title={t('Export')} onClose={onClose}>
        <h2>{t('Your file is ready')}</h2>
        <p className="quiet">{ready.name}</p>
        <div className="dialog-actions">
          <button className="button" onClick={onClose}>{t('Cancel')}</button>
          <button className="button main" onClick={() => share(ready)}>{t('Save or share')}</button>
        </div>
      </Dialog>
    )
  }

  return (
    <Dialog title={t('Export')} onClose={onClose}>
      <h2>{t('Export')}</h2>
      <Field label={t('What')}>
        <select value={content} disabled={working} onChange={(e) => setContent(e.target.value as Content)}>
          <option value="mix">{t('Full mix')}</option>
          <option value="excerpt">{t('Excerpt, for a short post')}</option>
          <option value="stems">{t('Every track, as separate files')}</option>
          <option value="project">{t('Complete project, to keep or continue elsewhere')}</option>
        </select>
      </Field>
      {content === 'excerpt' && (
        <>
          <Segments
            label={t('Length of the excerpt')} value={seconds} onChange={setSeconds}
            options={[...(loop.on ? [['loop', t('The loop')] as [string, string]] : []), ['10', '10 s'], ['15', '15 s'], ['30', '30 s']]}
          />
          <p className="quiet">
            {t('From {start} to {end}, with a soft ending. To choose the section, drag along the top of the timeline.', { start: formatTime(from), end: formatTime(to) })}
          </p>
        </>
      )}
      {(content === 'mix' || content === 'excerpt') && (
        <div className="option">
          <span><b>{t('Mastering')}</b><span className="quiet">{state.mastering ? t('Measuring…') : t('Ready to publish: even, full, and as loud as on music sites')}</span></span>
          <MasteringSwitch />
          <Audition from={from} />
        </div>
      )}
      {content !== 'project' && (
        <Field label={t('Format')}>
          <select value={format} disabled={working} onChange={(e) => setFormat(e.target.value as ExportFormat)}>
            {available.map((f) => <option key={f} value={f}>{t(EXPORT_FORMATS[f].label)}</option>)}
          </select>
        </Field>
      )}
      {content !== 'project' && (
        <AiInExport
          several={content === 'stems'}
          tools={aiIn(state.project, content === 'stems' ? undefined : (k) => isAudible(state.project, k), content === 'excerpt' ? { start: from, end: to } : undefined)}
        />
      )}
      <PublishingConditions project={state.project} mix={content === 'mix'} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="button" onClick={onClose}>{t('Cancel')}</button>
        <button className="button main" disabled={working || state.mastering} onClick={run}>{working ? t('Exporting…') : t('Export')}</button>
      </div>
    </Dialog>
  )
}

/** What a new track can be. */
export function AddDialog({ onClose }: { onClose: () => void }) {
  const { addTrack, addAmp, pickSample, addBeat, addInstrument, pickFiles, setDialog, appearance } = useSession()
  const choices: [icon: TrackIconName, name: string, hint: string, run: () => void][] = [
    ['voice', t('Voice'), t('Record with your microphone'), addTrack],
    ['guitar', t('Guitar or bass'), t('Plug it in and play through an amp'), addAmp],
    ['beat', t('Beat machine'), t('Tap a rhythm on a grid'), addBeat],
    ['synth', t('Instrument'), t('Draw a melody, or play it on a MIDI keyboard'), addInstrument],
    ['synth', t('Sampler'), t('Play any sound of yours on the keys'), pickSample],
    ['strings', t('Free music'), t('Pick a song or a loop you can use freely'), () => setDialog('library')],
    ['audio', t('Audio or MIDI files'), t('Import a song, or its separate tracks'), pickFiles],
    ['audio', t('Tracks from a .melo file'), t('Add the tracks somebody else recorded on this song'), () => setDialog('merge')],
  ]
  return (
    <Dialog title={t('Add a track')} onClose={onClose}>
      <h2>{t('Add a track')}</h2>
      <div className="choices">
        {choices.map(([icon, name, hint, run], i) => (
          <button key={name} style={withColor(trackColor(appearance, i))} onClick={() => { onClose(); run() }}>
            <span className="choice-icon"><TrackIcon name={icon} /></span>
            <span><b>{name}</b><span className="quiet">{hint}</span></span>
          </button>
        ))}
      </div>
    </Dialog>
  )
}

/** Below this, a song has no beat steady enough to follow. */
const STEADY = 0.3

export function TempoDialog({ onClose }: { onClose: () => void }) {
  const { studio, state, notify } = useSession()
  const { tempo, beatsPerBar } = state.project
  const taps = useRef<number[]>([])
  const input = useRef<HTMLInputElement>(null)
  const setTempo = (bpm: number) => studio.edit((p) => withTempo(p, bpm), 'tempo')
  const tap = (now: number) => {
    // After a pause, a new count starts.
    if (now - (taps.current.at(-1) ?? 0) > 2000) taps.current = []
    taps.current = [...taps.current, now].slice(-8)
    const bpm = tappedTempo(taps.current)
    if (!bpm) return
    setTempo(bpm)
    input.current!.value = String(bpm)
  }
  useEffect(() => () => studio.endGesture(), [studio])

  // The tempo found by listening, and the recording it was found in.
  const [listening, setListening] = useState(false)
  const [found, setFound] = useState<Awaited<ReturnType<typeof studio.findTempo>> | 'unsure' | 'none'>(null)
  const follow = (guess: NonNullable<Exclude<typeof found, string>>, bpm: number) => {
    studio.edit((p) => edit.lineUp(withTempo(p, bpm), guess.clipId, guess.firstBar))
    input.current!.value = String(bpm)
  }
  // Listening takes a while: nothing is applied once the window is closed or the song has changed.
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => void (open.current = false)
  }, [])
  const listen = async () => {
    setListening(true)
    const song = studio.project.id
    try {
      const guess = await studio.findTempo()
      if (!open.current || studio.project.id !== song || studio.recording) return
      if (!guess) setFound('none')
      else if (guess.confidence < STEADY) setFound('unsure')
      else {
        setFound(guess)
        follow(guess, guess.bpm)
      }
    } catch (e) {
      notify(explain(e))
    } finally {
      setListening(false)
    }
  }
  const recorded = state.project.tracks.some((track) => hasRecording(state.project, track))
  return (
    <Dialog title={t('Tempo')} onClose={onClose}>
      <h2>{t('Tempo')}</h2>
      <Field label={t('Beats per minute (BPM)')}>
        <span className="with-button">
          <input
            ref={input} type="number" min="20" max="300" step="0.1" defaultValue={tempo}
            onChange={(e) => { if (e.target.validity.valid && e.target.value) setTempo(+e.target.value) }}
          />
          <button className="button" title={t('Click in time with the song, at least four times')} onClick={(e) => { e.preventDefault(); tap(e.timeStamp) }}>{t('Tap')}</button>
        </span>
      </Field>
      {recorded && (
        <div className="tempo-finder">
          <div className="key-finder">
            <button className="button small" disabled={listening || state.recordingTrackId !== null} onClick={listen}>{listening ? t('Listening…') : t('Find the tempo of the song')}</button>
          {found && typeof found === 'object' && [found.bpm, ...found.alternatives].filter((bpm) => bpm !== tempo).map((bpm) => (
            <button key={bpm} className="button small choice" onClick={() => follow(found, bpm)}>{Math.round(bpm * 10) / 10} BPM</button>
          ))}
          </div>
          <p className="quiet" role="status">
            {found === 'unsure' || found === 'none' ? t('No steady beat heard. Set the tempo by hand, or tap it.') : found ? t('{bpm} BPM, the bars now start with the song. Too slow or too fast? Choose another.', { bpm: String(found.bpm) }) : ''}
          </p>
        </div>
      )}
      <Field label={t('Beats per bar')}>
        <select value={beatsPerBar} onChange={(e) => { const beats = +e.target.value; studio.edit((p) => ({ ...p, beatsPerBar: beats })) }}>
          {[2, 3, 4, 5, 6, 7, 8, 9, 12].map((n) => <option key={n}>{n}</option>)}
        </select>
      </Field>
      <p className="quiet">{t('Not sure? Click Tap in time with the song. The grid, the metronome and the echo follow. Audio already on the timeline keeps its speed.')}</p>
      <div className="dialog-actions"><button className="button main" onClick={onClose}>{t('Done')}</button></div>
    </Dialog>
  )
}

export function TrackDialog({ onClose }: { onClose: () => void }) {
  const { studio, track, appearance, duplicateTrack } = useSession()
  if (!track) return null
  const set = (change: { name?: string; icon?: string; color?: number }) => studio.edit((p) => edit.updateTrack(p, track.id, change))
  const colors = TRACK_COLORS[appearance.theme]
  const current = trackIcon(track)
  return (
    <Dialog title={t('Track')} onClose={onClose}>
      <h2>{t('Track')}</h2>
      <Field label={t('Name')}>
        <input
          key={track.name} defaultValue={track.name} maxLength={200} spellCheck={false}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }}
          onBlur={(e) => {
            const name = e.target.value.trim()
            if (!name) e.target.value = track.name
            else if (name !== track.name) set({ name })
          }}
        />
      </Field>
      <div className="icon-grid" role="group" aria-label={t('Icon')} style={withColor(trackColor(appearance, track.color))}>
        {(Object.keys(TRACK_ICONS) as TrackIconName[]).map((icon) => (
          <button key={icon} aria-pressed={current === icon} onClick={() => set({ icon })}>
            <TrackIcon name={icon} />{t(TRACK_ICONS[icon].label)}
          </button>
        ))}
      </div>
      <div className="color-row" role="group" aria-label={t('Color')}>
        {colors.map((color, i) => (
          <button key={i} aria-label={t('Color {n}', { n: i + 1 })} aria-pressed={track.color % colors.length === i} style={withColor(color)} onClick={() => set({ color: i })} />
        ))}
      </div>
      <TrackCredits track={track} />
      <div className="dialog-actions"><button className="button" onClick={() => { duplicateTrack(track.id); onClose() }}>{t('Duplicate track')}</button><button className="button main" onClick={onClose}>{t('Done')}</button></div>
    </Dialog>
  )
}

interface Command {
  name: string
  shortcut?: string
  run: () => void
}

export function CommandDialog({ onClose }: { onClose: () => void }) {
  const session = useSession()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const list = useRef<HTMLDivElement>(null)

  const commands = useMemo<Command[]>(() => {
    const { studio, state, setView, setDialog, appearance, setAppearance, track } = session
    return [
      { name: t('Play or pause'), shortcut: 'Space', run: session.togglePlay },
      { name: t('Record'), shortcut: 'R', run: session.record },
      { name: t('Loop'), shortcut: 'L', run: session.toggleLoop },
      { name: t('Metronome'), shortcut: 'K', run: () => studio.setMetronome(!state.metronome) },
      { name: t('Split clip at the playhead'), shortcut: 'T', run: session.splitClips },
      { name: t('Duplicate clip'), shortcut: '⌘D', run: session.duplicateClips },
      { name: t('Copy clip'), shortcut: '⌘C', run: session.copyClips },
      { name: t('Cut clip'), shortcut: '⌘X', run: session.cutClips },
      { name: t('Paste at the playhead'), shortcut: '⌘V', run: session.pasteClips },
      ...(track ? [{ name: t('Duplicate track'), run: () => session.duplicateTrack(track.id) }] : []),
      { name: t('Delete clip'), shortcut: '⌫', run: session.removeClips },
      { name: t('Add a voice track'), run: session.addTrack },
      { name: t('Add a beat'), run: session.addBeat },
      { name: t('Add an instrument'), run: session.addInstrument },
      ...(track ? [{ name: t('Rename track, change its icon or color'), run: () => setDialog('track') }] : []),
      ...(track && hasRecording(state.project, track) ? [{ name: t('Turn {name} into notes', { name: track.name }), run: () => session.attempt(() => session.writeNotes(track.id)) }] : []),
      { name: t('Import audio'), run: session.pickFiles },
      { name: t('Collaborate'), run: () => setDialog('collaborate') },
      { name: t('Tracks from a .melo file'), run: () => setDialog('merge') },
      { name: t('Free music'), run: () => setDialog('library') },
      { name: t('Export'), shortcut: '⌘E', run: () => setDialog('export') },
      { name: t('Audio input and output'), run: () => setDialog('audio') },
      { name: t('Measure the recording delay'), run: () => setDialog('latency') },
      { name: t('Tempo'), run: () => setDialog('tempo') },
      { name: t('What uses AI?'), run: () => setDialog('ai') },
      { name: t('Projects'), run: session.goHome },
      { name: t('Show the arrangement'), shortcut: '1', run: () => setView('arrange') },
      { name: t('Show the mixer'), shortcut: '2', run: () => setView('mix') },
      { name: t('Show the stage'), shortcut: '3', run: () => setView('stage') },
      { name: t('Day or night'), run: () => setAppearance({ mode: appearance.theme === 'dark' ? 'light' : 'dark' }) },
      ...(track ? STYLES.map((s) => ({ name: t('Voice style: {name}', { name: t(s.name) }), run: () => session.setStyle(track.id, s) })) : []),
      ...state.project.tracks.flatMap((track) => [
        { name: track.solo ? t('Unsolo {name}', { name: track.name }) : t('Solo {name}', { name: track.name }), run: () => studio.edit((p) => edit.updateTrack(p, track.id, { solo: !track.solo })) },
        { name: track.muted ? t('Unmute {name}', { name: track.name }) : t('Mute {name}', { name: track.name }), run: () => studio.edit((p) => edit.updateTrack(p, track.id, { muted: !track.muted })) },
      ]),
    ]
  }, [session])
  const found = commands.filter((c) => c.name.toLowerCase().includes(query.trim().toLowerCase()))
  const index = clamp(active, 0, Math.max(0, found.length - 1))
  const run = (command?: Command) => {
    if (!command) return
    onClose()
    command.run()
  }
  useEffect(() => {
    // Recent browsers return a promise here, which React would take for a cleanup function.
    void list.current?.children[index]?.scrollIntoView({ block: 'nearest' })
  }, [index])

  return (
    <Dialog title={t('Commands')} onClose={onClose}>
      <input
        className="search" autoFocus aria-label={t('Command')} placeholder={t('Type a command')} value={query}
        onChange={(e) => { setQuery(e.target.value); setActive(0) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setActive(index + 1)
          else if (e.key === 'ArrowUp') setActive(index - 1)
          else if (e.key === 'Enter') run(found[index])
          else return
          e.preventDefault()
        }}
      />
      <div className="results" ref={list}>
        {found.map((c, i) => (
          <button key={c.name + i} className={i === index ? 'active' : ''} onClick={() => run(c)}>
            <span>{c.name}</span><span className="quiet">{c.shortcut && shortcut(c.shortcut)}</span>
          </button>
        ))}
        {!found.length && <p className="quiet">{t('No command found.')}</p>}
      </div>
    </Dialog>
  )
}
