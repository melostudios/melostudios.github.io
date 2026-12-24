import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { mark, t } from '../i18n'
import * as edit from '../studio/edit'
import { songAssets } from '../studio/edit'
import { STEPS_PER_BEAT, type Beat } from '../studio/beat'
import { AMP_MODELS, newAmp, type AmpModel, hasRecording, isPattern, patternOf, roomNames, voiceTracks, type Project, type Room, type Effects, type Track, type Tune } from '../studio/model'
import type { KeyGuess, KeyResult } from '../studio/key'
import { INSTRUMENTS, type Part } from '../studio/notes'
import type { Sample } from '../studio/sample'
import { SCALES, type Scale } from '../studio/tune'
import { BeatPanel } from './Beat'
import { Art, EffectsPanel, useStyleName } from './Effects'
import { arrowSteps, drag, Knob, PanSlider, Segments, Switch } from './controls'
import { clamp, formatPan, shortcut } from './format'
import { Icon, TrackIcon, trackIcon } from './icons'
import { trackColor, withColor } from './look'
import {
  compressor, compressorAmount, ECHO_BEATS, echoAmount, echoMix, gate, gateAmount, GROOVES, HARMONIES, INSTRUMENT_NAMES, KEYS, matchGroove, matchStyle, keyName, STYLES, TUNE_GROUPS, TUNE_MODES, TUNE_STYLES, unit, unitAmount, withGroove, withStyle, type TuneMode,
} from './presets'
import { NotesPanel } from './Notes'
import { SeparatedBadge, SeparateButton } from './Separate'
import { useSession } from './session'
import { prepare } from './waveform'

/** Below this confidence, the artist chooses the key. */
const SURE = 0.5

const ROOM_LABELS: Record<Room, string> = { studio: mark('Studio'), room: mark('Small room'), hall: mark('Hall'), plate: mark('Plate') }

const AMP_LABELS: Record<AmpModel, string> = { clean: mark('Clean'), crunch: mark('Crunch'), lead: mark('Lead'), bass: mark('Bass') }

const AMP_KNOBS = [['bass', mark('Lows')], ['mid', mark('Mids')], ['treble', mark('Highs')]] as const

type Page = 'styles' | 'tone' | 'space' | 'tune'
type PatternPage = 'pattern' | 'tone' | 'space'
type KnobSpec = [label: string, value: number, change: (v: number) => Partial<Effects>]

/** What is used less often, in a small menu above the bar. */
function MoreMenu({ children }: { children: ReactNode }) {
  const menu = useRef<HTMLDivElement>(null)
  return (
    <>
      <button
        className="icon-button more" popoverTarget="clip-more" aria-label={t('More')} title={t('More')}
        onClick={(e) => { menu.current!.style.bottom = `${innerHeight - e.currentTarget.getBoundingClientRect().top + 8}px` }}
      >
        <Icon name="more" />
      </button>
      <div
        ref={menu} id="clip-more" popover="auto" role="group" aria-label={t('More')} className="more-menu"
        // A choice closes the menu.
        onClick={(e) => { if ((e.target as Element).closest('button')) menu.current!.hidePopover() }}
      >
        {children}
      </div>
    </>
  )
}

/** The bottom panel: everything about the selected track. */
export function Channel() {
  const { addSampler, studio, state, track, appearance, adjusting, setAdjusting, clipIds, takesId, showTakes, automationId, showAutomation, view, setView, setDialog, removeTrack, splitClips, duplicateClips, removeClips, copyClips, cutClips, pasteClips, canPaste, selectingMore, setSelectingMore } = useSession()
  const [page, setPage] = useState<Page>('styles')
  const [patternPage, setPatternPage] = useState<PatternPage>('pattern')
  if (!track) return null
  const { effects } = track
  // The selected part of the beat, or else its first part.
  const chosen = track.clips.find((c) => clipIds.includes(c.id) && isPattern(state.project.assets[c.assetId]))
  const asset = chosen ? state.project.assets[chosen.assetId] : patternOf(state.project, track)
  const shown = asset ? patternPage : page
  const set = (change: Partial<Effects>, group?: string) =>
    studio.edit((p) => edit.updateTrack(p, track.id, { effects: { ...effects, ...change } }), group)
  const end = () => studio.endGesture()
  const { delay } = effects
  const beat = 60 / state.project.tempo
  const echoTime = ECHO_BEATS.find(([, beats]) => Math.abs(beats * beat - delay.seconds) < 0.001)?.[1] ?? ''
  const tone: KnobSpec[] = [
    [mark('Clean up'), gateAmount(effects.gate), (v) => ({ gate: gate(v) })],
    [mark('Soften S'), unitAmount(effects.deEsser), (v) => ({ deEsser: unit(v) })],
    [mark('Compressor'), compressorAmount(effects.compressor), (v) => ({ compressor: compressor(v) })],
    [mark('Warmth'), effects.saturation.on ? Math.round(effects.saturation.drive * 100) : 0, (v) => ({ saturation: { on: v > 0, drive: v / 100 } })],
  ]
  const space: KnobSpec[] = [
    [mark('Double'), unitAmount(effects.double), (v) => ({ double: unit(v) })],
    [mark('Chorus'), unitAmount(effects.chorus), (v) => ({ chorus: unit(v) })],
    [mark('Reverb'), Math.round(effects.reverb * 100), (v) => ({ reverb: v / 100 })],
  ]
  const knobs = (specs: KnobSpec[]) => specs.map(([label, value, change]) => (
    <div className="panel effect" key={label}>
      <h3>{t(label)}</h3>
      <Knob label={t('{effect} amount', { effect: t(label) })} value={value} onEnd={end} onChange={(v, group) => set(change(v), group)} />
    </div>
  ))
  const index = state.project.tracks.findIndex((t) => t.id === track.id)
  const reorder = (to: number) => studio.edit((p) => edit.reorderTrack(p, track.id, to))

  return (
    <section id="channel" aria-label={t('Selected track')} className={adjusting ? 'open' : ''} style={withColor(trackColor(appearance, track.color))}>
      <div className="channel-row">
        <h2>
          <button className="track-title" title={t('Change the name, icon and color')} onClick={() => setDialog('track')}>
            <TrackIcon name={trackIcon(track)} /><span className="track-name">{track.name}</span>
          </button>
        </h2>
        {/* One line that never wraps: what does not fit scrolls, what is used less waits under "More". */}
        <div className="scroller">
          {clipIds.length ? (
            <div className="buttons">
              <button className="button small" onClick={copyClips} title={`${t('Copy')} (${shortcut('⌘C')})`}>{t('Copy')}</button>
              <button className="button small" onClick={cutClips} title={`${t('Cut')} (${shortcut('⌘X')})`}>{t('Cut')}</button>
              {canPaste && <button className="button small" onClick={pasteClips} title={`${t('Paste at the playhead')} (${shortcut('⌘V')})`}>{t('Paste')}</button>}
              <button className="button small" aria-pressed={selectingMore} onClick={() => setSelectingMore(!selectingMore)} title={t('Then tap other clips to add them')}>{t('Select more')}</button>
              <button className="button small" onClick={splitClips} title={t('Split at the playhead (T)')}>{t('Split')}</button>
              <button className="button small" onClick={duplicateClips} title={`${t('Duplicate')} (${shortcut('⌘D')})`}>{t('Duplicate')}</button>
              <button className="button small" onClick={removeClips} title={`${t('Delete')} (${shortcut('⌫')})`}>{t('Delete')}</button>
            </div>
          ) : asset?.beat ? (
            <Grooves assetId={asset.id} beat={asset.beat} />
          ) : asset?.part ? (
            <Instruments assetId={asset.id} part={asset.part} />
          ) : (
            !adjusting && <VoiceTools track={track} open={(next) => { setPage(next); setAdjusting(true) }} />
          )}
          {adjusting && (asset
            ? <Segments<PatternPage> label={t('Settings')} value={patternPage} onChange={setPatternPage} options={[['pattern', asset.beat ? t('Beat') : t('Notes')], ['tone', t('Tone')], ['space', t('Space')]]} />
            : <Segments<Page> label={t('Settings')} value={page} onChange={setPage} options={[['styles', t('Effects')], ['tone', t('Tone')], ['space', t('Space')], ['tune', t('Tune')]]} />)}
        </div>
        {!clipIds.length && canPaste && (
          <button className="button small takes-button" onClick={pasteClips} title={`${t('Paste at the playhead')} (${shortcut('⌘V')})`}>{t('Paste')}</button>
        )}
        {!adjusting && <SeparatedBadge track={track} />}
        <MoreMenu>
          {track.takes.length > 1 && (
            <button className="button small" aria-expanded={takesId === track.id} onClick={() => showTakes(takesId === track.id ? null : track.id)}>
              {takesId === track.id ? t('Hide takes') : t('{n} takes', { n: track.takes.length })}
            </button>
          )}
          <button
            className="button small" aria-expanded={view === 'arrange' && automationId === track.id}
            title={t('Change the volume and the reverb along the song')}
            onClick={() => {
              showAutomation(view === 'arrange' && automationId === track.id ? null : track.id)
              setView('arrange')
            }}
          >
            {t('Automation')}
          </button>
          {!adjusting && (track.duck || (track.clips.length > 0 && voiceTracks(state.project).some((v) => v.id !== track.id) && !voiceTracks(state.project).some((v) => v.id === track.id))) && (
            <button
              className="button small" aria-pressed={!!track.duck} title={t('Lower this track while somebody sings')}
              onClick={() => studio.edit((p) => edit.setDuck(p, track.id, !track.duck))}
            >
              {t('Under the voice')}
            </button>
          )}
          {!adjusting && songAssets(state.project).some((a) => track.clips.some((k) => k.assetId === a.id)) && (
            <button className="button small" onClick={() => setDialog('keyspeed')}>{t('Key and speed')}</button>
          )}
          {!adjusting && <SeparateButton track={track} />}
          {!adjusting && hasRecording(state.project, track) && (
            <button className="button small" title={t('An instrument that plays this sound on every note')} onClick={() => addSampler({ trackId: track.id, clipId: clipIds[0] })}>{t('Play it on the keys')}</button>
          )}
        </MoreMenu>
        {(adjusting || asset || clipIds.length > 0) && (
          <button className="button small adjust" aria-expanded={adjusting} onClick={() => setAdjusting(!adjusting)}>
            {adjusting ? t('Close') : t('Adjust')}
          </button>
        )}
      </div>

      {adjusting && (
        <div className={shown === 'pattern' || shown === 'styles' || shown === 'tune' ? 'panels tall' : 'panels'}>
          {shown === 'pattern' && asset?.beat && <BeatPanel track={track} asset={asset} beat={asset.beat} />}
          {shown === 'pattern' && asset?.part && <NotesPanel key={asset.id} track={track} asset={asset} part={asset.part} />}
          {shown === 'styles' && <EffectsPanel key={track.id} track={track} />}
          {shown === 'tone' && (
            <>
              <div className="panel equalizer">
                <h3>{t('EQ')}<Switch label={t('EQ')} on={effects.eq.on} onChange={(on) => set({ eq: { ...effects.eq, on } })} /></h3>
                <Equalizer track={track} onChange={(eq, group) => set({ eq: { ...effects.eq, ...eq, on: true } }, group)} onEnd={end} />
              </div>
              {knobs(tone)}
              <div className="panel effect">
                <h3>{t('Amp')}</h3>
                <Knob
                  label={t('Amp drive')} value={effects.amp ? Math.round(effects.amp.drive * 100) : 0} onEnd={end}
                  onChange={(v, group) => set({ amp: { ...(effects.amp ?? newAmp('clean')), drive: v / 100 } }, group)}
                />
                <select
                  aria-label={t('Amp')} title={t('Plug a guitar or a bass into an amp')} value={effects.amp?.model ?? ''}
                  onChange={(e) => set({ amp: e.target.value ? { ...(effects.amp ?? newAmp(e.target.value as AmpModel)), model: e.target.value as AmpModel } : undefined })}
                >
                  <option value="">{t('Off')}</option>
                  {AMP_MODELS.map((model) => <option key={model} value={model}>{t(AMP_LABELS[model])}</option>)}
                </select>
              </div>
              {effects.amp && AMP_KNOBS.map(([key, label]) => (
                <div className="panel effect" key={key}>
                  <h3>{t(label)}</h3>
                  <Knob
                    label={t('{effect} amount', { effect: t(label) })} value={Math.round(effects.amp![key] * 100)} onEnd={end}
                    onChange={(v, group) => set({ amp: { ...effects.amp!, [key]: v / 100 } }, group)}
                  />
                </div>
              ))}
            </>
          )}
          {shown === 'space' && (
            <>
              {knobs(space)}
              <div className="panel effect">
                <h3>{t('Room')}</h3>
                <select aria-label={t('Room')} title={t('One room for the whole song')} value={state.project.room ?? 'studio'} onChange={(e) => studio.edit((p) => edit.setRoom(p, e.target.value as Room))}>
                  {roomNames.map((name) => <option key={name} value={name}>{t(ROOM_LABELS[name])}</option>)}
                </select>
              </div>
              <div className="panel effect">
                <h3>{t('Echo')}</h3>
                <Knob
                  label={t('Echo amount')} value={echoAmount(delay)} onEnd={end}
                  onChange={(v, group) => set({ delay: { ...delay, ...echoMix(v) } }, group)}
                />
                <select
                  aria-label={t('Echo time')} value={echoTime} disabled={!delay.on}
                  onChange={(e) => set({ delay: { ...delay, seconds: +e.target.value * beat } })}
                >
                  {echoTime === '' && <option value="">{t('Free')}</option>}
                  {ECHO_BEATS.map(([label, beats]) => <option key={beats} value={beats}>{t(label)}</option>)}
                </select>
                {delay.on && state.project.tracks.some(({ effects: { delay: other } }) => other.on && (other.seconds !== delay.seconds || other.feedback !== delay.feedback)) && (
                  <button className="button small" onClick={() => studio.edit((p) => edit.shareEcho(p, track.id))}>{t('Same echo everywhere')}</button>
                )}
              </div>
            </>
          )}
          {shown === 'tune' && <TunePanel track={track} />}
          <div className="panel output">
            <h3>{t('Pan')}</h3>
            <PanSlider track={track} />
            <span className="quiet">{formatPan(track.pan)}</span>
            <div className="buttons">
              <button className="button small" disabled={index === 0} aria-label={t('Move track up')} title={t('Move track up')} onClick={() => reorder(index - 1)}><Icon name="up" /></button>
              <button className="button small" disabled={index === state.project.tracks.length - 1} aria-label={t('Move track down')} title={t('Move track down')} onClick={() => reorder(index + 1)}><Icon name="down" /></button>
              <button className="button small" disabled={state.recordingTrackId === track.id} onClick={() => removeTrack(track.id)}>{t('Delete track')}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

/** The two things a voice is shaped with, always in sight: what they are set to is written on them. */
function VoiceTools({ track, open }: { track: Track; open: (page: Page) => void }) {
  const { studio: style, mine } = useStyleName(track)
  return (
    <div className="buttons voice-tools">
      <button className="button small" title={t('Voice styles')} onClick={() => open('styles')}>
        <Icon name="effects" />{t('Effects')}<span className="quiet">{mine?.name ?? (style ? t(style.name) : t('Custom'))}</span>
      </button>
      <button className="button small" title={t('Stay in tune')} onClick={() => open('tune')}>
        <Icon name="pitch" />{t('Tune')}<span className="quiet">{t(strengthName(track.tune))}</span>
      </button>
    </div>
  )
}

/** Ready-made patterns to start from. */
function Grooves({ assetId, beat }: { assetId: string; beat: Beat }) {
  const { editSong, state } = useSession()
  const perBar = state.project.beatsPerBar * STEPS_PER_BEAT
  const current = matchGroove(beat, perBar)
  return (
    <div className="styles" role="group" aria-label={t('Groove')}>
      {GROOVES.map((g) => (
        <button key={g.name} aria-pressed={current === g.name} onClick={() => editSong((p) => edit.changeBeat(p, assetId, (b) => withGroove(b, g, perBar)))}>{g.name}</button>
      ))}
    </div>
  )
}

function Instruments({ assetId, part }: { assetId: string; part: Part }) {
  const { editSong } = useSession()
  return (
    <div className="styles" role="group" aria-label={t('Instrument')}>
      {INSTRUMENTS.filter((instrument) => instrument !== 'sample' || part.sample).map((instrument) => (
        <button
          key={instrument} aria-pressed={part.instrument === instrument}
          onClick={() => editSong((p) => edit.changePart(p, assetId, (x) => (x.instrument === instrument ? x : { ...x, instrument })))}
        >
          {t(INSTRUMENT_NAMES[instrument])}
        </button>
      ))}
      {part.instrument === 'sample' && part.sample && <SampleSettings assetId={assetId} part={part} sample={part.sample} />}
    </div>
  )
}

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
/** Middle C, 60, is written C4. */
const noteName = (pitch: number) => `${NOTE_NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`

/** How the keys play a sound. */
function SampleSettings({ assetId, part, sample }: { assetId: string; part: Part; sample: Sample }) {
  const { editSong } = useSession()
  const set = (change: Partial<Sample>) => editSong((p) => edit.changePart(p, assetId, (x) => ({ ...x, sample: { ...part.sample!, ...change } })))
  return (
    <>
      <select aria-label={t('Note of the sound')} title={t('The key that plays the sound as it is')} value={sample.root} onChange={(e) => set({ root: +e.target.value })}>
        {Array.from({ length: 73 }, (_, i) => i + 24).map((pitch) => <option key={pitch} value={pitch}>{noteName(pitch)}</option>)}
      </select>
      <button aria-pressed={sample.whole} title={t('Each note plays the whole sound, as a drum does')} onClick={() => set({ whole: !sample.whole })}>{t('Play it all')}</button>
    </>
  )
}

/** Finds the key by listening. When it is not sure, the artist chooses. */
function KeyFinder({ track }: { track: Track }) {
  const { studio, state, attempt, findKey } = useSession()
  const [listening, setListening] = useState(false)
  const [found, setFound] = useState<KeyResult | null>()
  const isKey = ({ tune }: Track, k: KeyGuess, cents = tune.cents) => tune.on && tune.key === k.key && tune.scale === k.scale && tune.cents === cents
  const use = (guess: KeyGuess, cents: number) => studio.edit((p) => {
    if (isKey(p.tracks.find((t) => t.id === track.id)!, guess, cents)) return p // Nothing to undo.
    const keyed = edit.setKey(p, { ...guess, cents })
    const { tune } = keyed.tracks.find((t) => t.id === track.id)!
    return edit.updateTrack(keyed, track.id, { tune: { ...tune, on: true } })
  })
  const listen = () => attempt(async () => {
    setListening(true)
    try {
      const result = await findKey(track.id)
      if (!studio.project.tracks.some((t) => t.id === track.id)) return // The project may have changed meanwhile.
      if (result && result.confidence >= SURE) use(result, result.cents)
      setFound(result)
    } finally {
      setListening(false)
    }
  })
  const silent = !state.project.tracks.some((t) => t.clips.length)
  // Even a sure answer comes with the next one: it is often the relative key, which has the same notes.
  const choices = found ? [found, ...found.alternatives.slice(0, found.confidence >= SURE ? 1 : 3)] : []
  return (
    <div className="key-finder">
      <button className="button small" disabled={listening || silent || state.recordingTrackId !== null} onClick={listen}>{listening ? t('Listening…') : t('Find the key')}</button>
      {choices.map((k) => (
        <button
          key={keyName(k)} className="button small choice" aria-pressed={isKey(track, k)}
          onClick={() => use(k, found!.cents)}
        >
          {keyName(k)}
        </button>
      ))}
      <span className="quiet" role="status">
        {state.tuning ? t('Preparing…') : found === null ? t('Too few notes to tell. Choose the key yourself.') : found && found.confidence < SURE ? t('Not sure: which one sounds right?') : ''}
      </span>
    </div>
  )
}

/** The note alone, as it is written on a key: "C♯", "Do♯". */
const shortKey = (name: string) => name.split(' ')[0]

/**
 * One dial for how firmly the voice is pulled to the notes: off, then through the four strengths.
 * Each point is [dial, amount, speed in ms].
 */
const DIAL = [[0, 0, 100], [25, 0.6, 100], [50, 1, 60], [75, 1, 20], [100, 1, 0]] as const

function fromDial(value: number): Pick<Tune, 'amount' | 'speedMs'> {
  const i = DIAL.findIndex(([at]) => value <= at) || 1
  const [from, amount, speed] = DIAL[i - 1]
  const [to, nextAmount, nextSpeed] = DIAL[i]
  const part = (value - from) / (to - from)
  return { amount: Math.round((amount + (nextAmount - amount) * part) * 100) / 100, speedMs: Math.round(speed + (nextSpeed - speed) * part) }
}

function toDial({ on, amount, speedMs }: Tune): number {
  if (!on) return 0
  if (speedMs >= 100) return Math.round(Math.min(25, (amount / 0.6) * 25))
  const i = DIAL.findIndex(([at, , speed]) => at >= 50 && speed <= speedMs)
  const [from, , speed] = DIAL[i - 1]
  return Math.round(from + ((speed - speedMs) / (speed - DIAL[i][2])) * 25)
}

/** The dial in words: the nearest of the four strengths. */
export const strengthName = (tune: Tune) => {
  const value = toDial(tune)
  return value === 0 ? mark('Off') : TUNE_STYLES[Math.min(3, Math.max(0, Math.round(value / 25) - 1))].name
}

/**
 * The song apart from how one track is tuned. A key found by listening arrives late: it is only
 * written if nothing else has changed, so that "undo" still takes back what the artist did last.
 */
const apartFromTune = (p: Project, trackId: string) => JSON.stringify({ ...p, tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, tune: null } : t)) })

function TunePanel({ track }: { track: Track }) {
  const { studio, findKey } = useSession()
  const voices = useBackingVoices(track)
  const { tune } = track
  // Switched on by hand with no key chosen anywhere: listen for it, and keep what the artist picks meanwhile.
  const listen = () => {
    if (tune.on || tune.key !== 0 || tune.scale !== 'major' || studio.project.tracks.some((t) => t.tune.on)) return
    // Read after the change that switches the correction on.
    const before = apartFromTune(studio.project, track.id)
    void findKey(track.id).catch(() => null).then((found) => {
      if (apartFromTune(studio.project, track.id) !== before) return
      const now = studio.project.tracks.find((t) => t.id === track.id)?.tune
      if (found && now?.on && now.key === 0 && now.scale === 'major') studio.edit((p) => edit.setKey(p, found), 'style')
    })
  }
  // Choosing anything switches the correction on. The song has one key: start from the one already chosen for another voice.
  const set = (change: Partial<Tune>, group?: string) => studio.edit((p) => {
    const other = p.tracks.find((t) => t.id !== track.id && t.tune.on)?.tune
    const current = p.tracks.find((t) => t.id === track.id)!.tune
    const start = !current.on && { on: true, amount: 1, speedMs: 20, ...(other && { key: other.key, scale: other.scale }) }
    return edit.updateTrack(p, track.id, { tune: { ...current, ...start, ...change } })
  }, group)
  const dial = (value: number, group?: string) => {
    if (value > 0) {
      listen()
      set({ on: true, ...fromDial(value) }, group)
    }
    else if (tune.on) studio.edit((p) => edit.updateTrack(p, track.id, { tune: { ...tune, on: false } }), group)
  }
  return (
    <>
      <div className="panel tune-dial">
        <h3>{t('Stay in tune')}</h3>
        <Knob big label={t('Tune')} value={toDial(tune)} text={t(strengthName(tune))} onChange={dial} onEnd={() => studio.endGesture()} />
      </div>
      <TuneModes track={track} voices={voices} />
      <div className="panel tune">
        <h3>{t('Key')}</h3>
        <div className="tune-row keys" role="group" aria-label={t('Key')}>
          {KEYS.map((name, i) => (
            <button key={name} aria-label={t(name)} title={t(name)} aria-pressed={tune.on && tune.key === i} onClick={() => set({ key: i })}>{shortKey(t(name))}</button>
          ))}
        </div>
        <div className="tune-row" role="group" aria-label={t('Scale')}>
          {(Object.keys(SCALES) as Scale[]).map((name) => (
            <button key={name} aria-pressed={tune.on && tune.scale === name} onClick={() => { listen(); set({ scale: name }) }}>{t(name[0].toUpperCase() + name.slice(1))}</button>
          ))}
        </div>
        <KeyFinder key={track.id} track={track} />
      </div>
      <BackingVoices track={track} voices={voices} />
      <NoteWriter key={track.id} track={track} />
    </>
  )
}

/** The backing voices of a lead: which are there, and adding or removing them. */
function useBackingVoices(track: Track) {
  const { state, attempt, addBackingVoice, removeTrack } = useSession()
  const [preparing, setPreparing] = useState<number | null>(null)
  const { tracks, assets } = state.project
  const recordings = new Set(track.clips.filter((c) => !isPattern(assets[c.assetId])).map((c) => c.assetId))
  const voiceOf = (steps: number) =>
    tracks.find((t) => t.id !== track.id && t.tune.on && t.tune.harmony === steps && t.clips.some((c) => recordings.has(c.assetId)))
  const add = (steps: number, name: string) => attempt(async () => {
    setPreparing(steps)
    await addBackingVoice(track.id, steps, `${track.name.slice(0, 180)} ${name.toLowerCase()}`).finally(() => setPreparing(null))
  })
  const present = HARMONIES.filter(({ steps }) => voiceOf(steps)).map(({ steps }) => steps)
  // One after the other: each voice is made from what the song is by then. Those of before are
  // replaced, never piled up: they carry the sound the lead had then.
  const replace = async (wanted: number[]) => {
    for (const { steps } of HARMONIES) {
      const voice = voiceOf(steps)
      if (voice) removeTrack(voice.id)
    }
    try {
      for (const { steps, name } of HARMONIES) {
        if (!wanted.includes(steps)) continue
        setPreparing(steps)
        await addBackingVoice(track.id, steps, `${track.name.slice(0, 180)} ${t(name).toLowerCase()}`)
      }
    } finally {
      setPreparing(null)
    }
  }
  const busy = !recordings.size || preparing !== null || state.recordingTrackId !== null
  return { recordings, voiceOf, add, present, preparing, busy, replace, removeTrack }
}

/** Each button shows whether its voice is there: a second click takes it away. */
function BackingVoices({ track, voices }: { track: Track; voices: ReturnType<typeof useBackingVoices> }) {
  const { recordings, voiceOf, add, preparing, busy, removeTrack } = voices
  return (
    <div className="panel harmonies">
      <h3>{t('Add a backing voice')}</h3>
      {track.tune.on && track.tune.harmony !== 0 ? <p className="quiet">{t('This track is a backing voice. To add another one, select the voice it sings with.')}</p> : (
        <>
          <div className="buttons">
            {HARMONIES.map(({ name, steps }) => {
              const voice = voiceOf(steps)
              return (
                <button
                  key={name} className="button small" aria-pressed={voice !== undefined && preparing !== steps}
                  disabled={busy}
                  onClick={() => (voice ? removeTrack(voice.id) : add(steps, t(name)))}
                >
                  {preparing === steps ? t('Preparing…') : t(name)}
                </button>
              )
            })}
          </div>
          <p className="quiet">{recordings.size ? t('It sings along in the key of the song, on its own track. Melo finds the key if you have not chosen one.') : t('Record a voice first.')}</p>
        </>
      )}
    </div>
  )
}

/** One tap for a way of tuning: how firm, which voices around, and a sound to go with it. */
function TuneModes({ track, voices }: { track: Track; voices: ReturnType<typeof useBackingVoices> }) {
  const { studio, state, attempt, findKey, notify } = useSession()
  const { tempo } = state.project
  const lead = !(track.tune.on && track.tune.harmony !== 0)
  const { amp: _, ...effects } = track.effects
  const sound = matchStyle(effects, tempo)
  const sounds = (mode: TuneMode) => STYLES.some((s) => s.name === sound && s.effects === mode.effects)
  const fits = TUNE_MODES.filter((mode) =>
    track.tune.on && track.tune.amount === mode.tune.amount && track.tune.speedMs === mode.tune.speedMs && (!mode.effects || sounds(mode)) &&
    (!lead || (mode.harmony.length === voices.present.length && mode.harmony.every((s) => voices.present.includes(s)))))
  const current = fits.find((mode) => mode.effects) ?? fits[0]
  const [group, setGroup] = useState<(typeof TUNE_GROUPS)[number]>(() => current?.group ?? TUNE_GROUPS[0])
  const choose = (mode: TuneMode) => attempt(async () => {
    // The key of another voice is the key of the song.
    const known = studio.project.tracks.find((t) => t.tune.on)?.tune
    studio.edit((p) => {
      const q = known ? edit.setKey(p, known) : p
      if (mode.effects) return withStyle(q, track.id, { effects: mode.effects, tuned: mode.tune })
      const { tune } = q.tracks.find((t) => t.id === track.id)!
      return edit.updateTrack(q, track.id, { tune: { ...tune, on: true, ...mode.tune } })
    }, 'style')
    const before = apartFromTune(studio.project, track.id)
    const found = known ? null : await findKey(track.id).catch(() => null)
    if (found && apartFromTune(studio.project, track.id) === before) studio.edit((p) => edit.setKey(p, found), 'style')
    studio.endGesture()
    if (!lead) return
    if (voices.recordings.size) await voices.replace(mode.harmony)
    else if (mode.harmony.length) notify(t('Record a voice, then choose this again for its harmonies.'))
  })
  return (
    <div className="panel effects modes">
      <Segments<(typeof TUNE_GROUPS)[number]> label={t('Kinds of tuning')} value={group} onChange={setGroup} options={TUNE_GROUPS.map((g) => [g, t(g)])} />
      <div className="fx-grid" role="group" aria-label={t('Tuning mode')}>
        {TUNE_MODES.filter((mode) => mode.group === group).map((mode) => (
          <button
            key={mode.name} className="fx" aria-pressed={current === mode}
            disabled={voices.preparing !== null || state.recordingTrackId !== null} onClick={() => choose(mode)}
          >
            <Art seed={mode.name} family={mode.group} />
            <b>{t(mode.name)}</b>
            <span className="quiet">{t(mode.hint)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function NoteWriter({ track }: { track: Track }) {
  const { state, attempt, writeNotes, clipIds } = useSession()
  const [listening, setListening] = useState(false)
  const part = track.clips.some((c) => clipIds.includes(c.id))
  const listen = () => attempt(async () => {
    setListening(true)
    await writeNotes(track.id).finally(() => setListening(false))
  })
  return (
    <div className="panel note-writer">
      <h3>{t('Play it on an instrument')}</h3>
      <div className="buttons">
        <button className="button small" disabled={listening || !hasRecording(state.project, track) || state.recordingTrackId !== null} onClick={listen}>
          {listening ? t('Listening…') : t('Turn into notes')}
        </button>
      </div>
      <p className="quiet">
        {part
          ? t('An instrument plays the selected clips on a new track, and you can change every note.')
          : t('Sing or hum a melody: an instrument plays it on a new track, and you can change every note.')}
      </p>
    </div>
  )
}

const LOW_HZ = 120 // Same corner frequencies as the engine's filters.
const HIGH_HZ = 7000
const RANGE_DB = 20
const hzToX = (hz: number) => Math.log(clamp(hz, 20, 20000) / 20) / Math.log(1000)
const xToHz = (x: number) => 20 * 1000 ** clamp(x, 0, 1)

/** Real filters, never heard, used to draw the exact curve of the engine. */
let filters: BiquadFilterNode[] | undefined
function response(eq: Effects['eq'], points: number): Float32Array {
  if (!filters) {
    const ctx = new OfflineAudioContext(1, 1, 48000)
    filters = (['highpass', 'lowshelf', 'peaking', 'highshelf'] as const).map((type) => {
      const filter = ctx.createBiquadFilter()
      filter.type = type
      return filter
    })
  }
  const [cut, low, mid, high] = filters
  cut.frequency.value = eq.lowCutHz
  low.frequency.value = LOW_HZ
  low.gain.value = eq.lowDb
  mid.frequency.value = eq.midHz
  mid.gain.value = eq.midDb
  high.frequency.value = HIGH_HZ
  high.gain.value = eq.highDb
  const hz = Float32Array.from({ length: points }, (_, i) => xToHz(i / (points - 1)))
  const total = new Float32Array(points)
  const magnitude = new Float32Array(points)
  const phase = new Float32Array(points)
  for (const filter of filters) {
    filter.getFrequencyResponse(hz, magnitude, phase)
    magnitude.forEach((m, i) => (total[i] += 20 * Math.log10(Math.max(1e-6, m))))
  }
  return total
}

type Band = { label: string; x: number; db: number; move: (hz: number, db: number) => Partial<Effects['eq']> }

function Equalizer({ track, onChange, onEnd }: {
  track: Track
  onChange: (eq: Partial<Effects['eq']>, group?: string) => void
  onEnd: () => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { appearance } = useSession()
  const { eq } = track.effects
  const color = trackColor(appearance, track.color)

  useEffect(() => {
    const el = canvas.current!
    const draw = () => {
      const { clientWidth: width, clientHeight: height } = el.parentElement!
      if (!width) return
      const g = prepare(el, width, height)
      const y = (db: number) => height / 2 - (db / RANGE_DB) * (height / 2 - 6)
      g.strokeStyle = getComputedStyle(el).getPropertyValue('--line')
      g.beginPath()
      for (const hz of [100, 1000, 10000]) {
        g.moveTo(hzToX(hz) * width, 0)
        g.lineTo(hzToX(hz) * width, height)
      }
      g.moveTo(0, y(0))
      g.lineTo(width, y(0))
      g.stroke()
      const curve = eq.on ? response(eq, 160) : new Float32Array(160)
      g.beginPath()
      curve.forEach((db, i) => g.lineTo((i / 159) * width, y(clamp(db, -40, 40))))
      g.strokeStyle = color
      g.lineWidth = 2
      g.globalAlpha = eq.on ? 1 : 0.4
      g.stroke()
      g.lineTo(width, y(0))
      g.lineTo(0, y(0))
      g.fillStyle = color
      g.globalAlpha = 0.14
      g.fill()
    }
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(el.parentElement!)
    return () => observer.disconnect()
  }, [eq, color, appearance])

  const gain = (db: number) => clamp(Math.round(db * 2) / 2, -RANGE_DB, RANGE_DB)
  const bands: Band[] = [
    { label: mark('Low cut'), x: hzToX(eq.lowCutHz), db: 0, move: (hz) => ({ lowCutHz: hz <= 22 ? 0 : Math.round(Math.min(hz, 1000)) }) },
    { label: mark('Low'), x: hzToX(LOW_HZ), db: eq.lowDb, move: (_, db) => ({ lowDb: gain(db) }) },
    { label: mark('Mid'), x: hzToX(eq.midHz), db: eq.midDb, move: (hz, db) => ({ midHz: Math.round(clamp(hz, 100, 10000)), midDb: gain(db) }) },
    { label: mark('High'), x: hzToX(HIGH_HZ), db: eq.highDb, move: (_, db) => ({ highDb: gain(db) }) },
  ]

  function follow(e: PointerEvent, band: Band) {
    if (e.button) return
    const box = canvas.current!.parentElement!.getBoundingClientRect()
    drag(e, (at) => {
      const db = ((box.top + box.height / 2 - at.clientY) / (box.height / 2 - 6)) * RANGE_DB
      onChange(band.move(xToHz((at.clientX - box.left) / box.width), db), 'eq')
    }, onEnd)
  }

  return (
    <div className="curve">
      <canvas ref={canvas} />
      {bands.map((band) => (
        <button
          key={band.label} aria-label={t('EQ {band} band', { band: t(band.label).toLowerCase() })}
          title={t(band.label)} className={band.label === 'Low cut' ? 'cut' : ''}
          style={{ left: `${clamp(band.x, 0.03, 0.97) * 100}%`, top: `calc(50% - (50% - 6px) * ${band.db / RANGE_DB})` }}
          onPointerDown={(e) => follow(e, band)}
          onKeyDown={(e) => {
            const step = arrowSteps(e)
            if (step) onChange(band.move(xToHz(band.x + step.x * 0.01), band.db + step.y))
          }}
        />
      ))}
    </div>
  )
}
