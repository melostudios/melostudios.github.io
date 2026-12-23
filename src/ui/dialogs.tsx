import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { TARGET_MS, type Verification } from '../audio/calibration'
import { canExport, EXPORT_FORMATS, type ExportFormat } from '../studio/codecs'
import * as edit from '../studio/edit'
import { projectDuration } from '../studio/model'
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
      () => open && setError('MP3, FLAC and the other compressed formats could not be loaded. Check your connection, then reload the page. WAV still works.'),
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
      notify(path ? `Saved in ${path}` : `Exported ${file.name}`)
      onClose()
    } catch (e) {
      setError(explain(e))
      setWorking(false)
    }
  }

  return (
    <Dialog title="Export" onClose={onClose}>
      <h2>Export</h2>
      <Field label="What">
        <select value={content} disabled={working} onChange={(e) => setContent(e.target.value as Content)}>
          <option value="mix">Full mix</option>
          <option value="excerpt">Excerpt, for a short post</option>
          <option value="stems">Every track, as separate files</option>
          <option value="project">Complete project, to keep or continue elsewhere</option>
        </select>
      </Field>
      {content === 'excerpt' && (
        <>
          <Segments
            label="Length of the excerpt" value={seconds} onChange={setSeconds}
            options={[...(loop.on ? [['loop', 'The loop'] as [string, string]] : []), ['10', '10 s'], ['15', '15 s'], ['30', '30 s']]}
          />
          <p className="quiet">
            From {formatTime(from)} to {formatTime(to)}, with a soft ending. To choose the section, drag along the top of the timeline.
          </p>
        </>
      )}
      {content !== 'project' && (
        <Field label="Format">
          <select value={format} disabled={working} onChange={(e) => setFormat(e.target.value as ExportFormat)}>
            {available.map((f) => <option key={f} value={f}>{EXPORT_FORMATS[f].label}</option>)}
          </select>
        </Field>
      )}
      <PublishingConditions project={state.project} mix={content === 'mix'} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="button" onClick={onClose}>Cancel</button>
        <button className="button main" disabled={working} onClick={run}>{working ? 'Exporting…' : 'Export'}</button>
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
      if (!(await studio.detectInputChannel())) setMessage('No input stood out. Check the gain on your interface, then sing a little louder.')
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
    <Dialog title="Audio" onClose={onClose}>
      <h2>Audio</h2>
      <div className="in-out">
        <Field label="Input">
          <select value={current?.id ?? ''} disabled={locked || !inputs.length} onChange={(e) => open(e.target.value)}>
            {!current && <option value="">{microphone ?? 'No microphone yet'}</option>}
            {inputs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
        <Field label="Output">
          <select
            value={outputId || systemOutput?.id || ''} disabled={locked || !studio.canChooseOutput || !outputs.length}
            onChange={(e) => setOutput(e.target.value === 'default' ? '' : e.target.value)}
          >
            {!systemOutput && <option value="">Computer default</option>}
            {outputs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
      </div>
      {!studio.canChooseOutput && <p className="quiet">This browser plays through the output chosen in the sound settings of your computer.</p>}
      {!microphone && (
        <>
          <p className="quiet">
            {inputs.length ? '' : 'Your browser lists your devices once you allow the microphone. '}
            Use wired headphones: Bluetooth adds a long, variable delay.
          </p>
          <button className="button main" disabled={locked} onClick={() => open()}>{working === 'opening' ? 'Opening…' : 'Allow microphone'}</button>
        </>
      )}
      {microphone && (
        <>
          <div className="with-button">
            <div className="level" title="Input level"><i ref={meter} /></div>
            <button className="button small" disabled={locked} onClick={() => studio.closeMicrophone()}>Turn off</button>
          </div>
          {inputChannels > 1 && (
            <Field label="Which input of the interface?">
              <span className="with-button">
                <select value={inputChannel ?? ''} disabled={locked} onChange={(e) => run('channel', () => studio.setInputChannel(e.target.value === '' ? null : (+e.target.value as 0 | 1)))}>
                  <option value="">All inputs</option>
                  {Array.from({ length: inputChannels }, (_, i) => <option key={i} value={i}>Input {i + 1}</option>)}
                </select>
                <button className="button" disabled={locked} onClick={(e) => { e.preventDefault(); void findChannel() }}>
                  {working === 'listening' ? 'Sing now…' : 'Find it for me'}
                </button>
              </span>
            </Field>
          )}
          {suggestedOutput && (
            <div className="advice">
              <p>Your microphone has its own headphone output. Plug your headphones into it: your voice and the music then stay in time.</p>
              <button className="button small" disabled={locked} onClick={() => setOutput(suggestedOutput.id)}>Use it</button>
            </div>
          )}
          <div className="option">
            <div>
              <b>Hear yourself with effects</b>
              <p className="quiet">
                Headphones only. {delay !== null && `Your voice comes back about ${Math.round(delay)} ms late. `}
                {tuned ? 'It is corrected to the key as you sing. For that, turn off direct monitoring on your microphone.' : 'If your microphone has a direct monitor button, prefer it.'}
              </p>
            </div>
            <Switch
              label="Hear yourself with effects" on={monitoringTrackId !== null} disabled={locked || !target}
              onChange={(on) => run('monitoring', () => studio.setMonitoring(on && target ? target : null))}
            />
          </div>

          <h3>Timing</h3>
          <p className="quiet">
            Computers record a little late. Hold one earcup against the microphone, or use your speakers, and Melo measures
            the delay with a few short sounds. Do it again each time you open the studio.
          </p>
          <dl>
            <div><dt>Measured delay</dt><dd data-testid="latency">{calibration ? ms(calibration.latencyMs) : 'Not measured'}</dd></div>
            <div>
              <dt>Largest error left</dt>
              <dd data-testid="verification">
                {verification ? `${ms(verification.maxErrorMs)}, ${verification.passed ? 'on target' : `target: under ${TARGET_MS} ms`}` : 'Not checked'}
              </dd>
            </div>
          </dl>
          <div className="buttons">
            <button className={calibration ? 'button' : 'button main'} disabled={locked} onClick={() => run('calibrating', async () => { setVerification(null); await studio.calibrate() })}>
              {working === 'calibrating' ? 'Measuring…' : calibration ? 'Measure again' : 'Measure delay'}
            </button>
            <button className="button" disabled={locked || !calibration} onClick={() => run('checking', async () => {
              const result = await studio.verifyCalibration()
              setVerification(result)
              if (!result.passed) setMessage('The delay moved. Click Measure again, then Check.')
            })}>
              {working === 'checking' ? 'Checking (15 s)…' : 'Check'}
            </button>
            <button className="button" disabled={!calibration} onClick={report}>Download report</button>
          </div>
        </>
      )}
      {message && <p className="error" role="alert">{message}</p>}
      <div className="dialog-actions"><button className="button" onClick={onClose}>Done</button></div>
    </Dialog>
  )
}

/** What a new track can be. */
export function AddDialog({ onClose }: { onClose: () => void }) {
  const { addTrack, addBeat, addInstrument, pickFiles, setDialog, appearance } = useSession()
  const choices: [icon: TrackIconName, name: string, hint: string, run: () => void][] = [
    ['voice', 'Voice', 'Record with your microphone', addTrack],
    ['beat', 'Beat machine', 'Tap a rhythm on a grid', addBeat],
    ['synth', 'Instrument', 'Draw a melody, or play it on a MIDI keyboard', addInstrument],
    ['strings', 'Free music', 'Pick a song or a loop you can use freely', () => setDialog('library')],
    ['audio', 'Audio or MIDI files', 'Import a song, or its separate tracks', pickFiles],
  ]
  return (
    <Dialog title="Add a track" onClose={onClose}>
      <h2>Add a track</h2>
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
    <Dialog title="Tempo" onClose={onClose}>
      <h2>Tempo</h2>
      <Field label="Beats per minute (BPM)">
        <span className="with-button">
          <input
            ref={input} type="number" min="20" max="300" step="0.1" defaultValue={tempo}
            onChange={(e) => { if (e.target.validity.valid && e.target.value) setTempo(+e.target.value) }}
          />
          <button className="button" title="Click in time with the song, at least four times" onClick={(e) => { e.preventDefault(); tap(e.timeStamp) }}>Tap</button>
        </span>
      </Field>
      <Field label="Beats per bar">
        <select value={beatsPerBar} onChange={(e) => { const beats = +e.target.value; studio.edit((p) => ({ ...p, beatsPerBar: beats })) }}>
          {[2, 3, 4, 5, 6, 7, 8, 9, 12].map((n) => <option key={n}>{n}</option>)}
        </select>
      </Field>
      <p className="quiet">Not sure? Click Tap in time with the song. The grid, the metronome and the echo follow. Audio already on the timeline keeps its speed.</p>
      <div className="dialog-actions"><button className="button main" onClick={onClose}>Done</button></div>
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
    <Dialog title="Track" onClose={onClose}>
      <h2>Track</h2>
      <Field label="Name">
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
      <div className="icon-grid" role="group" aria-label="Icon" style={withColor(trackColor(appearance, track.color))}>
        {(Object.keys(TRACK_ICONS) as TrackIconName[]).map((icon) => (
          <button key={icon} aria-pressed={current === icon} onClick={() => set({ icon })}>
            <TrackIcon name={icon} style={appearance.icons} />{TRACK_ICONS[icon].label}
          </button>
        ))}
      </div>
      <div className="color-row" role="group" aria-label="Color">
        {colors.map((color, i) => (
          <button key={i} aria-label={`Color ${i + 1}`} aria-pressed={track.color % colors.length === i} style={withColor(color)} onClick={() => set({ color: i })} />
        ))}
      </div>
      <TrackCredits track={track} />
      <div className="dialog-actions"><button className="button main" onClick={onClose}>Done</button></div>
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
      { name: 'Play or pause', shortcut: 'Space', run: session.togglePlay },
      { name: 'Record', shortcut: 'R', run: session.record },
      { name: 'Loop', shortcut: 'L', run: session.toggleLoop },
      { name: 'Metronome', shortcut: 'K', run: () => studio.setMetronome(!state.metronome) },
      { name: 'Split clip at the playhead', shortcut: 'T', run: session.splitClips },
      { name: 'Duplicate clip', shortcut: '⌘D', run: session.duplicateClips },
      { name: 'Delete clip', shortcut: '⌫', run: session.removeClips },
      { name: 'Add a voice track', run: session.addTrack },
      { name: 'Add a beat', run: session.addBeat },
      { name: 'Add an instrument', run: session.addInstrument },
      ...(track ? [{ name: 'Rename track, change its icon or color', run: () => setDialog('track') }] : []),
      { name: 'Import audio', run: session.pickFiles },
      { name: 'Free music', run: () => setDialog('library') },
      { name: 'Export', shortcut: '⌘E', run: () => setDialog('export') },
      { name: 'Audio input and output', run: () => setDialog('audio') },
      { name: 'Tempo', run: () => setDialog('tempo') },
      { name: 'Projects', run: session.goHome },
      { name: 'Show the arrangement', shortcut: '1', run: () => setView('arrange') },
      { name: 'Show the mixer', shortcut: '2', run: () => setView('mix') },
      { name: 'Show the stage', shortcut: '3', run: () => setView('stage') },
      { name: 'Day or night', run: () => setAppearance({ ...appearance, mode: appearance.theme === 'dark' ? 'light' : 'dark' }) },
      ...(Object.keys(LOOKS) as LookName[]).map((look) => ({ name: `Look: ${LOOKS[look].label}`, run: () => setAppearance({ ...appearance, look }) })),
      ...(track ? STYLES.map((s) => ({ name: `Voice style: ${s.name}`, run: () => session.setStyle(track.id, s) })) : []),
      ...state.project.tracks.flatMap((t) => [
        { name: `${t.solo ? 'Unsolo' : 'Solo'} ${t.name}`, run: () => studio.edit((p) => edit.updateTrack(p, t.id, { solo: !t.solo })) },
        { name: `${t.muted ? 'Unmute' : 'Mute'} ${t.name}`, run: () => studio.edit((p) => edit.updateTrack(p, t.id, { muted: !t.muted })) },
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
    <Dialog title="Commands" onClose={onClose}>
      <input
        className="search" autoFocus aria-label="Command" placeholder="Type a command" value={query}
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
        {!found.length && <p className="quiet">No command found.</p>}
      </div>
    </Dialog>
  )
}
