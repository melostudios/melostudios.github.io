import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { TARGET_MS, type Verification } from '../audio/calibration'
import { t } from '../i18n'
import { aiIn } from '../studio/ai'
import { canExport, EXPORT_FORMATS, type ExportFormat } from '../studio/codecs'
import * as edit from '../studio/edit'
import { hasRecording, isAudible, projectDuration } from '../studio/model'
import { AiInExport } from './Ai'
import { Field, Segments, Switch } from './controls'
import { clamp, dbToTravel, formatTime, gainToDb, shortcut } from './format'
import { TRACK_ICONS, TrackIcon, trackIcon, type TrackIconName } from './icons'
import { PublishingConditions, TrackCredits } from './Library'
import { LOOKS, trackColor, withColor, type LookName } from './look'
import { STYLES, tappedTempo, withTempo } from './presets'
import { explain, saveFile, useFrame, useSession } from './session'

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

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const { studio, state, notify } = useSession()
  // When saving fails, what matters is a copy of the whole project.
  const [content, setContent] = useState<Content>(state.saving === 'failed' ? 'project' : 'mix')
  const [format, setFormat] = useState<ExportFormat>('wav24')
  const [available, setAvailable] = useState<ExportFormat[]>(['wav24', 'wav16', 'wav32'])
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const { loop } = state.project
  // An excerpt starts where the loop does or, without a loop, where the song is stopped.
  const [playhead] = useState(() => (studio.position < projectDuration(state.project) ? studio.position : 0))
  const [seconds, setSeconds] = useState(loop.on ? 'loop' : '15')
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
      if (!path) saveFile(file)
      notify(path ? t('Saved in {folder}', { folder: path }) : t('Exported {name}', { name: file.name }))
      onClose()
    } catch (e) {
      setError(explain(e))
      setWorking(false)
    }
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
        <button className="button main" disabled={working} onClick={run}>{working ? t('Exporting…') : t('Export')}</button>
      </div>
    </Dialog>
  )
}

const ms = (v: number) => `${v.toFixed(1)} ms`

export function AudioDialog({ onClose }: { onClose: () => void }) {
  const { studio, state, track, armedId } = useSession()
  const [working, setWorking] = useState('')
  const [message, setMessage] = useState('')
  const [verification, setVerification] = useState<Verification | null>(null)
  const meter = useRef<HTMLElement>(null)
  const { microphone, calibration, inputs, inputChannels, inputChannel, outputs, outputId, suggestedOutput, monitoringTrackId } = state
  const locked = working !== '' || state.recordingTrackId !== null
  const target = armedId ?? track?.id

  useFrame(() => {
    if (meter.current) meter.current.style.transform = `scaleX(${dbToTravel(gainToDb(studio.inputLevel()))})`
  })

  async function run(label: string, work: () => unknown) {
    setWorking(label)
    setMessage('')
    try {
      await work()
    } catch (e) {
      setMessage(explain(e))
    }
    setWorking('')
  }
  const open = (id?: string) => run('opening', async () => { setVerification(null); await studio.openMicrophone(id) })
  const setOutput = (id: string) => run('output', async () => { setVerification(null); await studio.setOutput(id) })
  const findChannel = () =>
    run('listening', async () => {
      if (!(await studio.detectInputChannel())) setMessage(t('No input stood out. Check the gain on your interface, then sing a little louder.'))
    })

  const report = () =>
    saveFile(new File([JSON.stringify({
      date: new Date().toISOString(), userAgent: navigator.userAgent, input: microphone, ...studio.audioInfo,
      targetMs: TARGET_MS, calibration, verification,
    }, null, 2)], 'melo-latency.json', { type: 'application/json' }))

  const current = inputs.find((d) => d.name === microphone)
  const systemOutput = outputs.find((d) => d.id === 'default')
  const delay = studio.monitoringDelayMs
  const tuned = state.project.tracks.some((t) => t.id === target && t.tune.on)
  return (
    <Dialog title={t('Audio')} onClose={onClose}>
      <h2>{t('Audio')}</h2>
      <div className="in-out">
        <Field label={t('Input')}>
          <select value={current?.id ?? ''} disabled={locked || !inputs.length} onChange={(e) => open(e.target.value)}>
            {!current && <option value="">{microphone ?? t('No microphone yet')}</option>}
            {inputs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
        <Field label={t('Output')}>
          <select
            value={outputId || systemOutput?.id || ''} disabled={locked || !studio.canChooseOutput || !outputs.length}
            onChange={(e) => setOutput(e.target.value === 'default' ? '' : e.target.value)}
          >
            {!systemOutput && <option value="">{t('Computer default')}</option>}
            {outputs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
      </div>
      {!studio.canChooseOutput && <p className="quiet">{t('This browser plays through the output chosen in the sound settings of your computer.')}</p>}
      {!microphone && (
        <>
          <p className="quiet">
            {!inputs.length && `${t('Your browser lists your devices once you allow the microphone.')} `}
            {t('Use wired headphones: Bluetooth adds a long, variable delay.')}
          </p>
          <button className="button main" disabled={locked} onClick={() => open()}>{working === 'opening' ? t('Opening…') : t('Allow microphone')}</button>
        </>
      )}
      {microphone && (
        <>
          <div className="with-button">
            <div className="level" title={t('Input level')}><i ref={meter} /></div>
            <button className="button small" disabled={locked} onClick={() => studio.closeMicrophone()}>{t('Turn off')}</button>
          </div>
          {inputChannels > 1 && (
            <Field label={t('Which input of the interface?')}>
              <span className="with-button">
                <select value={inputChannel ?? ''} disabled={locked} onChange={(e) => run('channel', () => studio.setInputChannel(e.target.value === '' ? null : (+e.target.value as 0 | 1)))}>
                  <option value="">{t('All inputs')}</option>
                  {Array.from({ length: inputChannels }, (_, i) => <option key={i} value={i}>{t('Input {n}', { n: i + 1 })}</option>)}
                </select>
                <button className="button" disabled={locked} onClick={(e) => { e.preventDefault(); void findChannel() }}>
                  {working === 'listening' ? t('Sing now…') : t('Find it for me')}
                </button>
              </span>
            </Field>
          )}
          {suggestedOutput && (
            <div className="advice">
              <p>{t('Your microphone has its own headphone output. Plug your headphones into it: your voice and the music then stay in time.')}</p>
              <button className="button small" disabled={locked} onClick={() => setOutput(suggestedOutput.id)}>{t('Use it')}</button>
            </div>
          )}
          <div className="option">
            <div>
              <b>{t('Hear yourself with effects')}</b>
              <p className="quiet">
                {t('Headphones only.')} {delay !== null && `${t('Your voice comes back about {n} ms late.', { n: Math.round(delay) })} `}
                {tuned ? t('It is corrected to the key as you sing. For that, turn off direct monitoring on your microphone.') : t('If your microphone has a direct monitor button, prefer it.')}
              </p>
            </div>
            <Switch
              label={t('Hear yourself with effects')} on={monitoringTrackId !== null} disabled={locked || !target}
              onChange={(on) => run('monitoring', () => studio.setMonitoring(on && target ? target : null))}
            />
          </div>

          <h3>{t('Timing')}</h3>
          <p className="quiet">
            {t('Computers record a little late. Hold one earcup against the microphone, or use your speakers, and Melo measures the delay with a few short sounds. Do it again each time you open the studio.')}
          </p>
          <dl>
            <div><dt>{t('Measured delay')}</dt><dd data-testid="latency">{calibration ? ms(calibration.latencyMs) : t('Not measured')}</dd></div>
            <div>
              <dt>{t('Largest error left')}</dt>
              <dd data-testid="verification">
                {verification ? `${ms(verification.maxErrorMs)}, ${verification.passed ? t('on target') : t('target: under {n} ms', { n: TARGET_MS })}` : t('Not checked')}
              </dd>
            </div>
          </dl>
          <div className="buttons">
            <button className={calibration ? 'button' : 'button main'} disabled={locked} onClick={() => run('calibrating', async () => { setVerification(null); await studio.calibrate() })}>
              {working === 'calibrating' ? t('Measuring…') : calibration ? t('Measure again') : t('Measure delay')}
            </button>
            <button className="button" disabled={locked || !calibration} onClick={() => run('checking', async () => {
              const result = await studio.verifyCalibration()
              setVerification(result)
              if (!result.passed) setMessage(t('The delay moved. Click Measure again, then Check.'))
            })}>
              {working === 'checking' ? t('Checking (15 s)…') : t('Check')}
            </button>
            <button className="button" disabled={!calibration} onClick={report}>{t('Download report')}</button>
          </div>
        </>
      )}
      {message && <p className="error" role="alert">{message}</p>}
      <div className="dialog-actions"><button className="button" onClick={onClose}>{t('Done')}</button></div>
    </Dialog>
  )
}

/** What a new track can be. */
export function AddDialog({ onClose }: { onClose: () => void }) {
  const { addTrack, addBeat, addInstrument, pickFiles, setDialog, appearance } = useSession()
  const choices: [icon: TrackIconName, name: string, hint: string, run: () => void][] = [
    ['voice', t('Voice'), t('Record with your microphone'), addTrack],
    ['beat', t('Beat machine'), t('Tap a rhythm on a grid'), addBeat],
    ['synth', t('Instrument'), t('Draw a melody, or play it on a MIDI keyboard'), addInstrument],
    ['strings', t('Free music'), t('Pick a song or a loop you can use freely'), () => setDialog('library')],
    ['audio', t('Audio or MIDI files'), t('Import a song, or its separate tracks'), pickFiles],
  ]
  return (
    <Dialog title={t('Add a track')} onClose={onClose}>
      <h2>{t('Add a track')}</h2>
      <div className="choices">
        {choices.map(([icon, name, hint, run], i) => (
          <button key={name} style={withColor(trackColor(appearance, i))} onClick={() => { onClose(); run() }}>
            <span className="choice-icon"><TrackIcon name={icon} style={appearance.icons} /></span>
            <span><b>{name}</b><span className="quiet">{hint}</span></span>
          </button>
        ))}
      </div>
    </Dialog>
  )
}

export function TempoDialog({ onClose }: { onClose: () => void }) {
  const { studio, state } = useSession()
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
  const { studio, track, appearance } = useSession()
  if (!track) return null
  const set = (change: { name?: string; icon?: string; color?: number }) => studio.edit((p) => edit.updateTrack(p, track.id, change))
  const colors = LOOKS[appearance.look][appearance.theme]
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
            <TrackIcon name={icon} style={appearance.icons} />{t(TRACK_ICONS[icon].label)}
          </button>
        ))}
      </div>
      <div className="color-row" role="group" aria-label={t('Color')}>
        {colors.map((color, i) => (
          <button key={i} aria-label={t('Color {n}', { n: i + 1 })} aria-pressed={track.color % colors.length === i} style={withColor(color)} onClick={() => set({ color: i })} />
        ))}
      </div>
      <TrackCredits track={track} />
      <div className="dialog-actions"><button className="button main" onClick={onClose}>{t('Done')}</button></div>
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
      { name: t('Delete clip'), shortcut: '⌫', run: session.removeClips },
      { name: t('Add a voice track'), run: session.addTrack },
      { name: t('Add a beat'), run: session.addBeat },
      { name: t('Add an instrument'), run: session.addInstrument },
      ...(track ? [{ name: t('Rename track, change its icon or color'), run: () => setDialog('track') }] : []),
      ...(track && hasRecording(state.project, track) ? [{ name: t('Turn {name} into notes', { name: track.name }), run: () => session.attempt(() => session.writeNotes(track.id)) }] : []),
      { name: t('Import audio'), run: session.pickFiles },
      { name: t('Free music'), run: () => setDialog('library') },
      { name: t('Export'), shortcut: '⌘E', run: () => setDialog('export') },
      { name: t('Audio input and output'), run: () => setDialog('audio') },
      { name: t('Tempo'), run: () => setDialog('tempo') },
      { name: t('What uses AI?'), run: () => setDialog('ai') },
      { name: t('Projects'), run: session.goHome },
      { name: t('Show the arrangement'), shortcut: '1', run: () => setView('arrange') },
      { name: t('Show the mixer'), shortcut: '2', run: () => setView('mix') },
      { name: t('Show the stage'), shortcut: '3', run: () => setView('stage') },
      { name: t('Day or night'), run: () => setAppearance({ ...appearance, mode: appearance.theme === 'dark' ? 'light' : 'dark' }) },
      ...(Object.keys(LOOKS) as LookName[]).map((look) => ({ name: t('Look: {name}', { name: LOOKS[look].label }), run: () => setAppearance({ ...appearance, look }) })),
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
