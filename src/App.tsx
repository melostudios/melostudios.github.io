import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { t, translateMessage, useLanguage } from './i18n'
import { newBeat, STEPS_PER_BEAT } from './studio/beat'
import { IMPORT_ACCEPT } from './studio/codecs'
import type { Credit } from './studio/credit'
import * as edit from './studio/edit'
import { readMidi } from './studio/midi'
import { type Track, defaultEffects, newAmp, newTrack, patternOf } from './studio/model'
import { addNotes, MAX_PART, newPart } from './studio/notes'
import { Studio } from './studio/studio'
import { Arrange } from './ui/Arrange'
import { Channel } from './ui/Channel'
import { AudioButton, IconButton, Segments } from './ui/controls'
import { AiDialog } from './ui/Ai'
import { KeySpeedDialog } from './ui/KeySpeed'
import { CollaborateDialog } from './ui/Collaborate'
import { MergeDialog } from './ui/Merge'
import { AddDialog, CommandDialog, ExportDialog, TempoDialog, TrackDialog } from './ui/dialogs'
import { formatBar, formatTime, shortcut } from './ui/format'
import { AudioMenu } from './ui/Audio'
import { Beta } from './ui/Beta'
import { AutoButton } from './ui/AutoButton'
import { Feedback } from './ui/Feedback'
import { Home } from './ui/Home'
import { Icon } from './ui/icons'
import { LanguageSwitch } from './ui/LanguageSwitch'
import { LatencyDialog } from './ui/Latency'
import { appearanceSettings, readAppearance, showAppearance, useAppearance, type Appearance } from './ui/look'
import { LibraryDialog } from './ui/Library'
import { LyricsPanel } from './ui/Lyrics'
import { Menu } from './ui/Menu'
import { Mix, Stage } from './ui/Mix'
import { ModeSwitch } from './ui/ModeSwitch'
import { drumBeat, GROOVES, keyName, withDefaultVoice, withGroove, withStyle } from './ui/presets'
import { interfaceSettings, shareLanguage } from './ui/preferences'
import { Start } from './ui/Start'
import { UpdateNotice } from './ui/UpdateNotice'
import { SeparationStatus } from './ui/Separate'
import { explain, saveFile, SessionContext, useFrame, useSession, type DialogName, type Session, type View } from './ui/session'

/** Below this share of sound with a clear pitch, a melody was probably mixed with something else. */
const UNCLEAR = 0.5

export function App() {
  useLanguage() // Draws everything again when it changes.
  const [studio, setStudio] = useState<Studio | null>(null)
  const [failure, setFailure] = useState('')
  const [home, setHome] = useState(true)
  const [appearance, setAppearance] = useAppearance()
  const [message, setMessage] = useState('')

  // Before the screen is painted, so that a change of screen never flashes.
  useLayoutEffect(() => {
    showAppearance(appearance, home ? 'home' : 'studio')
  }, [home, appearance])
  // The settings file of the folder has the last word: it may have been changed by hand, or on another computer.
  useEffect(() => {
    if (!studio) return
    let last: object | null = null
    const read = () => {
      const { settings } = studio.state
      if (settings !== last) setAppearance((current) => readAppearance(settings, current))
      last = settings
    }
    read()
    return studio.subscribe(read)
  }, [studio])
  useEffect(() => (studio ? shareLanguage(studio) : undefined), [studio])
  const changeAppearance = useCallback((next: Pick<Appearance, 'mode'>) => {
    setAppearance(next)
    studio?.saveSettings(appearanceSettings(next))
  }, [studio])
  useEffect(() => {
    let opened: Studio | undefined
    let gone = false
    Studio.create({ settings: interfaceSettings() }).then(
      (s) => {
        opened = s
        if (gone) void s.dispose()
        else setStudio(s)
      },
      (e: unknown) => setFailure(explain(e)),
    )
    return () => {
      gone = true
      void opened?.dispose()
    }
  }, [])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 5000)
    return () => clearTimeout(timer)
  }, [message])
  const goHome = useCallback(() => {
    setMessage('') // It was about the studio.
    setHome(true)
  }, [])

  return (
    <>
      {failure && (
        <main className="home failure">
          <h1>{t('The studio could not start')}</h1>
          <p>{failure}</p>
          <p>{t('Use a recent version of Chrome or Edge, and check that the browser may store data for this site.')}</p>
        </main>
      )}
      {studio && home && <Home studio={studio} appearance={appearance} setAppearance={changeAppearance} onOpen={() => setHome(false)} notify={setMessage} />}
      {studio && !home && (
        <Workspace studio={studio} appearance={appearance} setAppearance={changeAppearance} notify={setMessage} goHome={goHome} />
      )}
      <UpdateNotice />
      <div className={message ? 'toast shown' : 'toast'} role="status">{message}</div>
    </>
  )
}

interface WorkspaceProps {
  studio: Studio
  appearance: Appearance
  setAppearance: (chosen: Pick<Appearance, 'mode'>) => void
  notify: (message: string) => void
  goHome: () => void
}

function Workspace({ studio, appearance, setAppearance, notify, goHome }: WorkspaceProps) {
  const language = useLanguage()
  const state = useSyncExternalStore(studio.subscribe, () => studio.state)
  const { project, recordingTrackId } = state
  const [view, setView] = useState<View>('arrange')
  const [dialog, setDialog] = useState<DialogName | null>(() => (studio.delayIsUnknown ? 'latency' : null))
  const [selection, setSelection] = useState<{ trackId?: string; clipIds: string[] }>({ clipIds: [] })
  const [armed, setArmed] = useState<string>()
  // Kept here, not in the clipboard of the system: sounds only exist inside their project.
  const [clipboard, setClipboard] = useState<{ projectId: string; clips: edit.Copied[] }>()
  const [selectingMore, setSelectingMore] = useState(false)
  const [received, setReceived] = useState<File>()
  const [pending, setPending] = useState<{ projectId: string; from: string; trackIds: string[] }>()
  const [takesId, showTakes] = useState<string | null>(null)
  const [automationId, showAutomation] = useState<string | null>(null)
  const [importing, setImporting] = useState(0)
  const [lyrics, showLyrics] = useState(false)
  const [adjusting, setAdjusting] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const sampler = useRef<HTMLInputElement>(null)
  const starting = useRef(false)
  const listening = useRef(false)

  const session = useMemo<Session>(() => {
    const track = project.tracks.find((t) => t.id === selection.trackId) ?? project.tracks[0]
    // Edits and undo can remove clips that were selected.
    const existing = new Set(project.tracks.flatMap((t) => t.clips.map((c) => c.id)))
    const clipIds = selection.clipIds.filter((id) => existing.has(id))
    const armedId = project.tracks.some((t) => t.id === armed) ? armed : undefined

    const select = (trackId: string | undefined, ids: string[] = []) => setSelection({ trackId, clipIds: ids })
    const attempt = (work: () => unknown) => {
      Promise.resolve().then(work).catch((e: unknown) => notify(explain(e)))
    }
    /** For what would change the song under a take in progress. */
    const unlessRecording = <A extends unknown[]>(work: (...args: A) => void) => (...args: A) => {
      if (studio.state.recordingTrackId) notify(t('Stop recording first.'))
      else work(...args)
    }
    const findKey = (trackId: string) => {
      const { tracks, assets } = studio.project
      const music = tracks.some((t) => t.id !== trackId && !t.muted && t.clips.some((c) => !assets[c.assetId].beat))
      return studio.findKey(music ? undefined : trackId)
    }
    /** "Voice", then "Voice 2" and so on. */
    const numbered = (name: string) => {
      const taken = new Set(studio.project.tracks.map((t) => t.name))
      for (let n = 1; ; n++) if (!taken.has(n > 1 ? `${name} ${n}` : name)) return n > 1 ? `${name} ${n}` : name
    }
    const addPattern = (name: string, pattern: Parameters<typeof edit.addPattern>[2], alone: number) => attempt(() => {
      const { tracks } = studio.project
      const added = { ...newTrack(numbered(name), tracks.length), icon: 'beat' in pattern ? 'beat' : 'keys' }
      studio.edit((p) => edit.addPattern(p, added, pattern, { alone }))
      select(added.id)
      setView('arrange')
      setAdjusting(true)
    })
    const importMidi = async (file: File, credit?: Credit) => {
      const { tempo, tracks } = readMidi(await file.arrayBuffer())
      const played = tracks.filter((t) => t.notes.length)
      if (!played.length) throw new Error(`${file.name}: there are no notes in this file.`)
      studio.edit((p) => {
        // An empty project takes the tempo of the file. Otherwise the notes follow the song.
        let next = p.tracks.length || !tempo ? p : edit.setTempo(p, Math.min(300, Math.max(20, tempo)))
        for (const { name, notes, drums } of played) {
          const end = notes.reduce((last, n) => Math.max(last, n.start + n.length), 0)
          const beats = Math.min(MAX_PART, Math.max(1, Math.ceil(end / p.beatsPerBar - 0.01)) * p.beatsPerBar)
          const track = { ...newTrack((name || (drums ? t('Beat') : t('Keys'))).slice(0, 200), next.tracks.length), ...(drums && { icon: 'drums' }) }
          const pattern = drums ? { beat: drumBeat(notes, beats) } : { part: addNotes(newPart(beats), notes) }
          next = edit.addPattern(next, track, pattern, { times: 1 })
          if (credit) next = edit.setCredit(next, next.tracks.at(-1)!.clips[0].assetId, credit)
        }
        return next
      })
      notify(played.length === 1 ? t('1 track imported.') : t('{n} tracks imported.', { n: played.length }))
    }
    const createTrack = (name: string, extra: Partial<Track> = {}) => {
      const added = { ...newTrack(name, studio.project.tracks.length), ...extra }
      studio.edit((p) => edit.addTrack(p, added))
      select(added.id)
      setArmed(added.id)
      return added.id
    }

    return {
      studio, state, appearance, view, track, armedId, clipIds, takesId, showTakes, automationId, showAutomation, adjusting, setAdjusting,
      importing: importing > 0, setView, setAppearance, select, notify, attempt,
      editSong: unlessRecording((change, group) => studio.edit(change, group)),
      setDialog: (next) => (next === 'tempo' || next === 'export' || next === 'add' || next === 'library' || next === 'latency' || next === 'keyspeed' || next === 'merge' || next === 'collaborate' ? unlessRecording(setDialog)(next) : setDialog(next)),
      goHome: unlessRecording(() => attempt(async () => {
        if (importing) throw new Error(t('Wait for the import to finish.'))
        await studio.stop()
        studio.closeMicrophone() // Nobody expects to be listened to on the first screen.
        goHome()
      })),
      arm: (id) => {
        setArmed(armedId === id ? undefined : id)
        select(id)
      },
      togglePlay: () => attempt(() => (studio.state.playing ? studio.stop() : studio.play())),
      record: () => attempt(async () => {
        if (studio.state.recordingTrackId) return studio.stop()
        // The browser may be asking for permission: a second click must not start a second take.
        if (starting.current) return
        starting.current = true
        try {
          const voice = track && !patternOf(studio.project, track) ? track.id : undefined
          const target = armedId ?? voice ?? createTrack(t('Voice'))
          setArmed(target)
          select(target)
          if (!studio.state.microphone) await studio.openMicrophone()
          // The singer hears the track being recorded, whichever was open when they turned this on.
          if (studio.state.monitoringTrackId) studio.setMonitoring(target)
          // A voice sounds good from its first take, and one Undo takes back both.
          await studio.record(target, { countInBars: 1, finish: withDefaultVoice })
          if (!studio.state.calibration) notify(t('Recording. For exact timing, open Audio input and output, then Recording delay.'))
        } finally {
          starting.current = false
        }
      }),
      addTrack: () => attempt(() => createTrack(numbered(t('Voice')))),
      addAmp: () => attempt(() => createTrack(numbered(t('Guitar')), { icon: 'guitar', effects: { ...defaultEffects(), amp: newAmp('clean') } })),
      findKey,
      writeNotes: async (trackId) => {
        if (listening.current) return notify(t('Already listening. The notes will be there in a moment.'))
        listening.current = true
        try {
          const from = studio.project
          const { notes, clarity } = await studio.findMelody(trackId, clipIds)
          const sung = studio.project.tracks.find((t) => t.id === trackId)
          if (studio.project.id !== from.id || !sung) return // Another project was opened, or the track was removed.
          if (!notes.length) return notify(t('No melody found. This works with one voice or one instrument at a time, not with a full song.'))
          if (studio.state.recordingTrackId) return notify(t('The notes were not added because you are recording. Try again after the take.'))
          const added = { ...newTrack(numbered(t('{name} notes', { name: sung.name.slice(0, 180) })), studio.project.tracks.length), icon: 'keys' }
          studio.edit((p) => edit.addMelody(p, trackId, notes, added))
          select(added.id)
          setView('arrange')
          setAdjusting(true)
          notify(clarity < UNCLEAR
            ? t('Some notes were hard to hear, so check them. It works best with one voice or one instrument at a time.')
            : notes.length === 1
              ? t('1 note written, with the timing of {name}. Choose an instrument, or change any note.', { name: sung.name })
              : t('{n} notes written, with the timing of {name}. Choose an instrument, or change any note.', { n: notes.length, name: sung.name }))
        } finally {
          listening.current = false
        }
      },
      addBackingVoice: async (trackId, steps, name) => {
        const isHere = (id: string) => studio.project.tracks.some((t) => t.id === id)
        const { id: projectId, tracks } = studio.project
        // The key of another voice is the key of the song.
        const known = tracks.find((t) => t.tune.on)?.tune
        const key = known ?? (await findKey(trackId).catch(() => null))
        if (studio.project.id !== projectId || !isHere(trackId) || studio.state.recordingTrackId) return
        studio.edit((p) => edit.addHarmony(key ? edit.setKey(p, key) : p, trackId, steps, name))
        const added = studio.project.tracks[studio.project.tracks.findIndex((t) => t.id === trackId) + 1].id
        const sings = await studio.hasMelody(added)
        if (studio.project.id !== projectId || !isHere(added)) return // Undone, or another project was opened.
        if (!sings) {
          if (studio.state.recordingTrackId) return
          studio.edit((p) => edit.removeTrack(p, added))
          throw new Error(t('No melody found on this track, so there is nothing to sing along with. This works with one voice at a time, not with a full song.'))
        }
        notify(key
          ? t('{name} is ready, in {key}. Press play to hear it.', { name, key: keyName(key) })
          : t('{name} is ready. If it sounds wrong, choose the key of your song just above.', { name }))
      },
      setStyle: (trackId, style) => attempt(async () => {
        // The key of another voice is the key of the song.
        const known = studio.project.tracks.find((t) => t.tune.on)?.tune
        const search = style.tuned && !known
        studio.edit((p) => withStyle(known && style.tuned ? edit.setKey(p, known) : p, trackId, style), 'style')
        const found = search ? await findKey(trackId).catch(() => null) : null
        // Something else may have been changed while listening.
        if (found && studio.project.tracks.some((t) => t.id === trackId && t.tune.on)) {
          studio.edit((p) => withStyle(edit.setKey(p, found), trackId, style), 'style')
          notify(t('Tuned to {key}. You can change the key in Adjust, Tune.', { key: keyName(found) }))
        } else if (search) notify(t('Choose the key of your song in Adjust, Tune.'))
        studio.endGesture()
      }),
      addBeat: unlessRecording(() => {
        const perBar = studio.project.beatsPerBar * STEPS_PER_BEAT
        addPattern(t('Beat'), { beat: withGroove(newBeat(perBar), GROOVES[0], perBar) }, 8)
      }),
      addInstrument: unlessRecording(() => addPattern(t('Keys'), { part: newPart(4 * studio.project.beatsPerBar) }, 2)),
      removeTrack: unlessRecording((id) => {
        studio.edit((p) => edit.removeTrack(p, id))
        notify(t('Track deleted. {undo} brings it back.', { undo: shortcut('⌘Z') }))
      }),
      pickFiles: unlessRecording(() => picker.current!.click()),
      pickSample: unlessRecording(() => sampler.current!.click()),
      addSampler: unlessRecording((source) => attempt(async () => {
        const of = source instanceof File ? undefined : studio.project.tracks.find((t) => t.id === source.trackId)
        const id = await studio.addSampler(source, numbered(of ? t('{name} keys', { name: of.name.slice(0, 180) }) : t('Sampler')))
        select(id)
        setView('arrange')
        setAdjusting(true)
      })),
      importFiles: unlessRecording((files, credit) => attempt(async () => {
        const midi = files.filter((f) => /\.midi?$/i.test(f.name))
        for (const file of midi) await importMidi(file, credit)
        files = files.filter((f) => !midi.includes(f))
        if (!files.length) return
        const empty = studio.project.tracks.length === 0
        setImporting((n) => n + files.length)
        const { imported, failed } = await studio.importFiles(files, 0, credit).finally(() => setImporting((n) => n - files.length))
        if (empty && imported === 1) {
          // One song in an empty project: get ready to sing over it.
          const id = createTrack(t('Voice'))
          studio.edit((p) => edit.reorderTrack(p, id, 0))
          notify(t('Your song is ready. Press Record to sing over it.'))
        } else if (imported) {
          notify(imported === 1 ? t('1 file imported.') : t('{n} files imported.', { n: imported }))
        }
        if (failed.length) notify(`${failed[0].name} · ${translateMessage(failed[0].reason)}${failed.length > 1 ? ` (${t('{n} more failed', { n: failed.length - 1 })})` : ''}`)
      })),
      splitClips: unlessRecording(() => {
        const at = studio.position
        const ids = clipIds.length ? clipIds : (track?.clips.map((c) => c.id) ?? [])
        studio.edit((p) => edit.splitClips(p, ids, at))
      }),
      duplicateClips: unlessRecording(() => attempt(() => studio.edit((p) => edit.duplicateClips(p, clipIds)))),
      removeClips: unlessRecording(() => studio.edit((p) => (clipIds.length ? edit.removeClips(p, clipIds) : p))),
      received,
      receive: unlessRecording((file) => {
        setReceived(file)
        setDialog('merge')
      }),
      review: (from, trackIds) => setPending({ projectId: project.id, from, trackIds }),
      canPaste: clipboard?.projectId === project.id,
      copyClips: () => {
        if (!clipIds.length) return
        setClipboard({ projectId: project.id, clips: edit.copyClips(studio.project, clipIds) })
        notify(clipIds.length === 1 ? t('1 clip copied.') : t('{n} clips copied.', { n: clipIds.length }))
      },
      cutClips: unlessRecording(() => {
        if (!clipIds.length) return
        setClipboard({ projectId: project.id, clips: edit.copyClips(studio.project, clipIds) })
        studio.edit((p) => edit.removeClips(p, clipIds))
      }),
      pasteClips: unlessRecording(() => attempt(() => {
        if (clipboard?.projectId !== project.id || !track) return
        let pasted: string[] = []
        studio.edit((p) => {
          const made = edit.pasteClips(p, clipboard.clips, studio.position, track.id)
          pasted = made.clipIds
          return made.project
        })
        select(track.id, pasted)
      })),
      duplicateTrack: unlessRecording((id) => attempt(() => {
        const source = studio.project.tracks.find((t) => t.id === id)
        if (!source) return
        let added = ''
        studio.edit((p) => {
          const made = edit.duplicateTrack(p, id, numbered(source.name))
          added = made.trackId
          return made.project
        })
        select(added)
      })),
      selectingMore,
      setSelectingMore,
      toggleLoop: unlessRecording(() => studio.edit((p) => ({ ...p, loop: { ...p.loop, on: !p.loop.on } }))),
      undo: unlessRecording(() => studio.undo()),
      redo: unlessRecording(() => studio.redo()),
    }
  }, [studio, state, project, appearance, view, selection, armed, takesId, automationId, adjusting, importing, clipboard, selectingMore, received, setAppearance, notify, goHome, language])

  // Selecting several ends with the selection: the next tap on a clip picks that one alone.
  const nothingSelected = !session.clipIds.length
  useEffect(() => {
    if (nothingSelected) setSelectingMore(false)
  }, [nothingSelected])

  useEffect(() => {
    if (state.recovered) notify(t('A take from an interrupted session was recovered.'))
  }, [state.recovered, notify])

  // The disk accepts takes again: the warning about them is no longer true.
  const takesAtRisk = state.unsavedTakes.length > 0
  const wereAtRisk = useRef(false)
  useEffect(() => {
    if (wereAtRisk.current && !takesAtRisk) {
      studio.dismissProblem()
      notify(t('Your take is saved.'))
    }
    wereAtRisk.current = takesAtRisk
  }, [studio, takesAtRisk, notify])

  // Several takes just came in: unfold them, so that the best parts can be picked.
  const recorded = useRef<{ id: string; takes: number } | null>(null)
  useEffect(() => {
    const takesOf = (id: string) => studio.project.tracks.find((t) => t.id === id)?.takes.length ?? 0
    if (recordingTrackId) recorded.current = { id: recordingTrackId, takes: takesOf(recordingTrackId) }
    else if (recorded.current) {
      const { id, takes } = recorded.current
      recorded.current = null
      if (studio.state.inputClipped) {
        notify(t('This take was too loud and may crackle. Turn the gain of your microphone down, then sing again.'))
        return
      }
      if (takesOf(id) > Math.max(1, takes)) {
        showTakes(id)
        notify(t('Drag across a take to use that part. Click it to use all of it.'))
      }
    }
  }, [studio, recordingTrackId, notify])

  const shortcuts = useRef<(e: KeyboardEvent) => void>(() => {})
  shortcuts.current = (e) => {
    const target = e.target as HTMLElement
    if (dialog || (/INPUT|SELECT|TEXTAREA/.test(target.tagName) && (target as HTMLInputElement).type !== 'range')) return
    const { track } = session
    const key = e.key.toLowerCase()
    const toggle = (field: 'muted' | 'solo') => () =>
      track && studio.edit((p) => edit.updateTrack(p, track.id, { [field]: !track[field] }))
    const action = e.metaKey || e.ctrlKey
      ? ({ z: () => (e.shiftKey ? session.redo() : session.undo()), y: session.redo, d: session.duplicateClips,
        // Text that is selected on the page keeps the usual copy and paste.
        ...(!getSelection()?.toString() && { c: session.copyClips, x: session.cutClips, v: session.pasteClips }), e: () => session.setDialog('export'), k: () => setDialog('commands') } as Record<string, () => void>)[key]
      : e.altKey ? undefined : ({
          ' ': session.togglePlay, r: session.record, l: session.toggleLoop, t: session.splitClips,
          k: () => studio.setMetronome(!state.metronome), m: toggle('muted'), s: toggle('solo'),
          backspace: session.removeClips, delete: session.removeClips, home: () => studio.seek(0),
          1: () => setView('arrange'), 2: () => setView('mix'), 3: () => setView('stage'),
        } as Record<string, () => void>)[key]
    if (!action || (e.repeat && key === ' ')) return
    e.preventDefault()
    action()
  }
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => shortcuts.current(e)
    // Space always means play, even just after a click on a button.
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ' && (e.target as HTMLElement).tagName === 'BUTTON' && !(e.target as HTMLElement).closest('dialog')) e.preventDefault()
    }
    addEventListener('keydown', onKeyDown)
    addEventListener('keyup', onKeyUp)
    return () => {
      removeEventListener('keydown', onKeyDown)
      removeEventListener('keyup', onKeyUp)
    }
  }, [])
  useEffect(() => {
    // Closing the page now would lose something.
    if (!recordingTrackId && !importing && !state.separation && state.saving === 'saved' && !state.unsavedTakes.length) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [recordingTrackId, importing, state.separation, state.saving, state.unsavedTakes])

  const close = () => setDialog(null)
  return (
    <SessionContext value={session}>
      <div
        className="studio"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          const files = [...e.dataTransfer.files]
          const project = files.find((f) => /\.melo$/i.test(f.name))
          if (project) session.receive(project)
          else session.importFiles(files)
        }}
      >
        <TopBar lyrics={lyrics} showLyrics={showLyrics} />
        <SeparationStatus />
        {pending?.projectId === project.id && pending.trackIds.some((id) => project.tracks.some((t) => t.id === id)) && (
          <div className="work review" role="status">
            <span>{pending.trackIds.length === 1 ? t('1 new track from {name}. Listen, then keep it or not.', { name: pending.from }) : t('{n} new tracks from {name}. Listen, then keep them or not.', { n: pending.trackIds.length, name: pending.from })}</span>
            <button className="button small main" onClick={() => { studio.keepTracks(pending.from, pending.trackIds); setPending(undefined) }}>{t('Keep')}</button>
            <button className="button small" onClick={() => session.attempt(() => { studio.ignoreTracks(pending.trackIds); setPending(undefined) })}>{t('Ignore')}</button>
          </div>
        )}
        {state.unsavedTakes.map((take) => (
          <div className="problem" role="alert" key={take.assetId}>
            <span>{t('“{name}” ({time}) is not saved yet. Melo keeps trying. Download it to be safe.', { name: take.name, time: formatTime(take.duration) })}</span>
            <button className="button small" onClick={() => session.attempt(() => saveFile(studio.unsavedTakeFile(take.assetId)))}>{t('Download this take')}</button>
          </div>
        ))}
        {state.problem && (
          <div className="problem" role="alert">
            <span>{translateMessage(state.problem)}</span>
            {state.saving === 'failed' && <button className="button small" onClick={() => setDialog('export')}>{t('Export a copy')}</button>}
            <button className="button small" onClick={() => studio.dismissProblem()}>{t('Dismiss')}</button>
          </div>
        )}
        <main className="workspace">
          {project.tracks.length === 0 ? <Start /> : view === 'arrange' ? <Arrange /> : view === 'mix' ? <Mix /> : <Stage />}
          {lyrics && <LyricsPanel onClose={() => showLyrics(false)} />}
          <TransportBar />
        </main>
        <Channel />
      </div>
      <input
        ref={picker} type="file" accept={`${IMPORT_ACCEPT},.mid,.midi`} multiple hidden aria-label={t('Audio files')}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          session.importFiles(files)
        }}
      />
      <input
        ref={sampler} type="file" accept={IMPORT_ACCEPT} hidden aria-label={t('Sound for the sampler')}
        onChange={(e) => {
          const [file] = e.target.files ?? []
          e.target.value = ''
          if (file) session.addSampler(file)
        }}
      />
      {importing > 0 && <div className="toast shown" role="status">{importing === 1 ? t('Importing your file…') : t('Importing {n} files…', { n: importing })}</div>}
      {dialog === 'export' && <ExportDialog onClose={close} />}
      {dialog === 'audio' && <AudioMenu onClose={close} />}
      {dialog === 'latency' && <LatencyDialog onClose={close} />}
      {dialog === 'add' && <AddDialog onClose={close} />}
      {dialog === 'tempo' && <TempoDialog onClose={close} />}
      {dialog === 'track' && <TrackDialog onClose={close} />}
      {dialog === 'library' && <LibraryDialog onClose={close} />}
      {dialog === 'keyspeed' && <KeySpeedDialog onClose={close} />}
      {dialog === 'merge' && <MergeDialog onClose={close} />}
      {dialog === 'collaborate' && <CollaborateDialog onClose={close} />}
      {dialog === 'ai' && <AiDialog onClose={close} />}
      {dialog === 'commands' && <CommandDialog onClose={close} />}
      {dialog === 'feedback' && <Feedback onClose={close} />}
    </SessionContext>
  )
}

function TopBar({ lyrics, showLyrics }: { lyrics: boolean; showLyrics: (shown: boolean) => void }) {
  const { studio, state, view, setView, setDialog, goHome, undo, redo, importing, appearance, setAppearance } = useSession()
  const { project, folder, saving } = state
  const busy = state.recordingTrackId !== null
  return (
    <header className="top-bar">
      <div className="identity">
        <button className="home-button" aria-label={t('Projects')} title={t('Open another project')} disabled={busy || importing} onClick={goHome}>
          <Icon name="back" /><span>{t('Projects')}</span>
        </button>
        <input
          key={project.id + project.name} className="project-name" defaultValue={project.name} aria-label={t('Project name')} maxLength={200} spellCheck={false}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
          onBlur={(e) => {
            const name = e.target.value.trim()
            if (!name) e.target.value = project.name
            else if (name !== project.name) studio.edit((p) => ({ ...p, name }))
          }}
        />
        <span className="quiet saving" role="status">
          {saving === 'saving' ? t('Saving…') : saving === 'failed' ? t('Not saved') : folder ? t('Saved in {folder}', { folder }) : t('Saved in this browser')}
        </span>
        <span className="wide-only"><Beta /></span>
      </div>
      <Segments<View> label={t('View')} value={view} onChange={setView} options={[['arrange', t('Arrange')], ['mix', t('Mix')], ['stage', t('Stage')]]} />
      <div className="actions">
        <IconButton icon="undo" label={t('Undo')} shortcut="⌘Z" disabled={!state.canUndo || busy} onClick={undo} />
        <IconButton icon="redo" label={t('Redo')} shortcut="⇧⌘Z" disabled={!state.canRedo || busy} onClick={redo} />
        <IconButton icon="lyrics" label={t('Lyrics')} pressed={lyrics} onClick={() => showLyrics(!lyrics)} />
        <LanguageSwitch className="wide-only" />
        <ModeSwitch className="wide-only" mode={appearance.mode} onChange={(mode) => setAppearance({ mode })} />
        <Menu />
        <button className="button small collab-wide" disabled={busy || !project.tracks.length} onClick={() => setDialog('collaborate')}>{t('Collaborate')}</button>
        <IconButton className="collab-narrow" icon="people" label={t('Collaborate')} disabled={busy || !project.tracks.length} onClick={() => setDialog('collaborate')} />
        <AutoButton className="button small collab-wide" />
        <button className="button main" disabled={busy || !project.tracks.length} onClick={() => setDialog('export')}>{t('Export')}</button>
      </div>
    </header>
  )
}

function TransportBar() {
  const { studio, state, togglePlay, record, toggleLoop, setDialog } = useSession()
  const { project, playing, recordingTrackId } = state
  const [inBars, setInBars] = useState(false)
  const clock = useRef<HTMLButtonElement>(null)
  useFrame(() => {
    const { position } = studio
    const text = inBars ? formatBar(position, project.tempo, project.beatsPerBar) : formatTime(position)
    if (clock.current && clock.current.textContent !== text) clock.current.textContent = text
  })
  return (
    <div className="transport" role="toolbar" aria-label={t('Transport')}>
      <IconButton icon="start" label={t('Back to start')} shortcut="Home" disabled={recordingTrackId !== null} onClick={() => studio.seek(0)} />
      <IconButton className="play" icon={playing ? 'pause' : 'play'} label={playing ? t('Pause') : t('Play')} shortcut="Space" onClick={togglePlay} />
      <IconButton className="record" icon="record" label={recordingTrackId ? t('Stop recording') : t('Record')} shortcut="R" pressed={recordingTrackId !== null} onClick={record} />
      <AudioButton />
      <button ref={clock} className="clock" title={inBars ? t('Bars and beats. Click for time.') : t('Time. Click for bars and beats.')} onClick={() => setInBars(!inBars)}>0:00.0</button>
      <IconButton icon="loop" label={t('Loop')} shortcut="L" disabled={recordingTrackId !== null} pressed={project.loop.on} onClick={toggleLoop} />
      <IconButton icon="metronome" label={t('Metronome')} shortcut="K" pressed={state.metronome} onClick={() => studio.setMetronome(!state.metronome)} />
      <button className="tempo" aria-label={t('Tempo: {n} BPM', { n: Math.round(project.tempo) })} title={t('Tempo')} disabled={recordingTrackId !== null} onClick={() => setDialog('tempo')}>
        {Math.round(project.tempo)} <small>BPM</small>
      </button>
    </div>
  )
}
