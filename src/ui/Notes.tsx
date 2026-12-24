import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { mark, t } from '../i18n'
import * as edit from '../studio/edit'
import type { Asset, Track } from '../studio/model'
import { addNotes, changeNotes, HIGHEST, LOWEST, removeNotes, resizePart, SHORTEST_NOTE, snapNotes, type Note, type Part } from '../studio/notes'
import { barCount } from './Beat'
import { arrowSteps, drag, Field, Switch } from './controls'
import { noteName } from './format'
import { listenToMidi, midiAllowed, midiSupported, openMidi } from './midi'
import { useFrame, useSession } from './session'

const ROW = 14
const ROWS = HIGHEST - LOWEST + 1
const PITCHES = Array.from({ length: ROWS }, (_, i) => HIGHEST - i)
const SOFT = 0.4
const STRONG = 0.8
const GRIDS: [label: string, beats: number][] = [[mark('1 beat'), 1], [mark('1/2 beat'), 1 / 2], [mark('1/3 beat'), 1 / 3], [mark('1/4 beat'), 1 / 4], [mark('1/8 beat'), 1 / 8]]

const isBlack = (pitch: number) => [1, 3, 6, 8, 10].includes(pitch % 12)

/** The notes of an instrument: time from left to right, pitch from bottom to top. */
export function NotesPanel({ track, asset, part }: { track: Track; asset: Asset; part: Part }) {
  const { studio, state, attempt, editSong, notify, clipIds, select } = useSession()
  const { beatsPerBar } = state.project
  const [grid, setGrid] = useState(1 / 4)
  const [writing, setWriting] = useState(false)
  const [midi, setMidi] = useState<string | null>(null)
  const [window, setWindow] = useState({ from: 0, to: 32 })
  const lastLength = useRef(1)
  const scroller = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const playhead = useRef<HTMLElement>(null)
  const change = (next: (p: Part) => Part, group?: string) => editSong((p) => edit.changePart(p, asset.id, next), group)
  const uses = track.clips.filter((c) => c.assetId === asset.id)
  const chosen = uses.find((c) => clipIds.includes(c.id))
  const bars = part.length / beatsPerBar

  /** Where the song is inside the part, in beats, or null when the part is not playing. */
  const beatNow = () => {
    const { position } = studio
    const clip = studio.state.playing && track.clips.find((c) => c.assetId === asset.id && c.start <= position && position < c.start + c.duration)
    return clip ? (((position - clip.start + clip.offset) * studio.project.tempo) / 60) % part.length : null
  }

  /** Plays a key, and writes it down if asked. Returns what to do when the key is released. */
  const press = (pitch: number, strength: number) => {
    const release = studio.pressKey(track.id, part.instrument, pitch, strength, part.sample)
    const from = writing ? beatNow() : null
    return () => {
      release()
      const to = beatNow()
      if (from === null || to === null) return
      const start = Math.round(from / grid) * grid
      const held = (to - from + part.length) % part.length
      const length = Math.max(grid, Math.round(held / grid) * grid)
      change((p) => addNotes(p, [{ pitch, start: start >= p.length - 1e-6 ? 0 : start, length, strength }]))
    }
  }
  const pressRef = useRef(press)
  pressRef.current = press

  const connect = async () => setMidi(await openMidi())
  useEffect(() => {
    // Once allowed, a keyboard works without asking again.
    void midiAllowed().then((yes) => { if (yes) void openMidi().then(setMidi, () => {}) })
  }, [])
  useEffect(() => {
    if (midi === null) return
    const held = new Map<number, () => void>()
    const stop = listenToMidi((pitch, strength) => {
      held.get(pitch)?.()
      held.delete(pitch)
      if (strength > 0 && pitch >= LOWEST && pitch <= HIGHEST) held.set(pitch, pressRef.current(pitch, strength))
    })
    return () => {
      stop()
      held.forEach((release) => release())
    }
  }, [midi, track.id])

  // Show the notes first, or the middle of the keyboard.
  useLayoutEffect(() => {
    const el = scroller.current!
    const average = part.notes.length ? part.notes.reduce((sum, n) => sum + n.pitch, 0) / part.notes.length : 64
    el.scrollTop = (HIGHEST - average) * ROW - el.clientHeight / 2
    el.scrollLeft = 0
  }, [asset.id])

  const measure = () => {
    const el = scroller.current!
    const perBeat = sheet.current!.clientWidth / part.length
    const from = Math.max(0, Math.floor(el.scrollLeft / perBeat / 16) * 16 - 16)
    const to = Math.ceil((el.scrollLeft + el.clientWidth) / perBeat / 16) * 16 + 16
    setWindow((w) => (w.from === from && w.to === to ? w : { from, to }))
  }
  useLayoutEffect(measure, [part.length])

  useFrame(() => {
    const beat = beatNow()
    const line = playhead.current
    if (!line) return
    line.hidden = beat === null
    if (beat !== null) line.style.left = `${(100 * beat) / part.length}%`
  })

  const at = (e: { clientX: number; clientY: number }) => {
    const box = sheet.current!.getBoundingClientRect()
    return {
      beat: ((e.clientX - box.left) / box.width) * part.length,
      pitch: Math.min(HIGHEST, Math.max(LOWEST, HIGHEST - Math.floor((e.clientY - box.top) / ROW))),
    }
  }
  const snap = (beat: number, free = false) => (free ? beat : Math.round(beat / grid) * grid)

  function draw(e: PointerEvent) {
    if (e.button || e.target !== e.currentTarget) return
    const { beat, pitch } = at(e)
    const start = Math.floor(beat / grid + 1e-6) * grid
    const strength = e.shiftKey ? SOFT : STRONG
    const release = studio.pressKey(track.id, part.instrument, pitch, strength, part.sample)
    const write = (length: number) => change((p) => addNotes(p, [{ pitch, start, length, strength }]), 'note')
    write(lastLength.current)
    let dragged = false
    drag(e, (to) => {
      if (!dragged && Math.abs(to.clientX - e.clientX) < 4) return
      dragged = true
      lastLength.current = Math.max(grid, snap(at(to).beat, to.altKey) - start)
      write(lastLength.current)
    }, () => {
      release()
      studio.endGesture()
    })
  }

  function grab(e: PointerEvent<HTMLElement>, note: Note) {
    if (e.button) return
    e.stopPropagation()
    const from = at(e)
    const box = e.currentTarget.getBoundingClientRect()
    const resizing = box.right - e.clientX < Math.min(8, box.width / 3)
    let moved = false
    let heard = note.pitch
    let release = () => {}
    drag(e, (to) => {
      if (!moved && Math.hypot(to.clientX - e.clientX, to.clientY - e.clientY) < 4) return
      moved = true
      const now = at(to)
      if (resizing) {
        lastLength.current = Math.max(to.altKey ? SHORTEST_NOTE : grid, snap(note.start + note.length + now.beat - from.beat, to.altKey) - note.start)
        change((p) => changeNotes(p, [note], (n) => ({ ...n, length: lastLength.current })), 'note')
        return
      }
      const pitch = note.pitch + now.pitch - from.pitch
      const start = Math.min(part.length - grid, Math.max(0, snap(note.start + now.beat - from.beat, to.altKey)))
      change((p) => changeNotes(p, [note], (n) => ({ ...n, pitch, start })), 'note')
      if (pitch !== heard && !studio.state.playing) {
        release()
        release = studio.pressKey(track.id, part.instrument, pitch, note.strength, part.sample)
        heard = pitch
      }
    }, () => {
      release()
      // A simple click removes the note, as it does on a beat.
      if (!moved) change((p) => removeNotes(p, [note]))
      studio.endGesture()
    })
  }

  function onKey(e: KeyboardEvent<HTMLElement>, note: Note) {
    if (e.key === 'Delete' || e.key === 'Backspace' || e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      change((p) => removeNotes(p, [note]))
      return
    }
    const step = arrowSteps(e)
    if (step) change((p) => changeNotes(p, [note], (n) => ({ ...n, pitch: n.pitch + step.y, start: Math.min(p.length - grid, Math.max(0, n.start + step.x * grid)) })))
  }

  const place = (n: Note): CSSProperties => ({
    left: `${(100 * n.start) / part.length}%`, width: `${(100 * n.length) / part.length}%`, top: (HIGHEST - n.pitch) * ROW, opacity: 0.45 + 0.55 * n.strength,
  })
  const lengths = [1, 2, 4, 8, 16].filter((n) => n * beatsPerBar !== part.length)

  return (
    <>
      <div className="panel notes" ref={scroller} role="group" aria-label={t('Notes')} onScroll={measure}>
        <div className="notes-content" style={{ width: `max(100%, ${46 + part.length * 34}px)`, height: ROWS * ROW }}>
          <div className="piano">
            {PITCHES.map((pitch) => (
              <button
                key={pitch} tabIndex={-1} className={isBlack(pitch) ? 'black' : ''} aria-label={t('Play {note}', { note: noteName(pitch) })}
                onPointerDown={(e) => { if (!e.button) drag(e, () => {}, press(pitch, STRONG)) }}
              >
                {pitch % 12 === 0 && noteName(pitch)}
              </button>
            ))}
          </div>
          <div
            className="sheet" ref={sheet} onPointerDown={draw}
            style={{ '--beats': part.length, '--bars': bars, '--row': `${ROW}px` } as CSSProperties}
          >
            {part.notes.map((n) => n.start < window.to && n.start + n.length > window.from && (
              <button
                key={`${n.pitch} ${n.start}`} className="note" style={place(n)}
                aria-label={t('{note}, beat {n}', { note: noteName(n.pitch), n: Math.round((n.start + 1) * 100) / 100 })} title={t('Drag to move, drag the end to change its length, click to remove')}
                onPointerDown={(e) => grab(e, n)} onKeyDown={(e) => onKey(e, n)}
              />
            ))}
            {part.notes.length === 0 && <p className="quiet">{t('Click to add notes, or play them on a MIDI keyboard.')}</p>}
            <i className="note-playhead" ref={playhead} hidden />
          </div>
        </div>
      </div>
      <div className="panel notes-settings">
        <div className="notes-fields">
          <Field label={t('Grid')}>
            <select value={GRIDS.find(([, beats]) => beats === grid)?.[1]} onChange={(e) => setGrid(+e.target.value)}>
              {GRIDS.map(([label, beats]) => <option key={label} value={beats}>{t(label)}</option>)}
            </select>
          </Field>
          <Field label={t('Length')}>
            <select value={part.length} onChange={(e) => { const length = +e.target.value; change((p) => resizePart(p, length)) }}>
              {!lengths.includes(bars) && <option value={part.length}>{barCount(bars)}</option>}
              {lengths.map((n) => <option key={n} value={n * beatsPerBar}>{barCount(n)}</option>)}
            </select>
          </Field>
        </div>
        <button
          className="button small" disabled={!part.notes.length} title={t('Move every note to the nearest line of the grid')}
          onClick={() => change((p) => snapNotes(p, grid))}
        >
          {t('Snap to grid')}
        </button>
        <h3>{t('Write what I play')}<Switch
          label={t('Write what I play')} on={writing}
          onChange={(on) => {
            setWriting(on)
            if (on) notify(t('Press Play, then play your notes. They are placed on the grid.'))
          }}
        /></h3>
        {midiSupported && (midi === null
          ? <button className="button small" onClick={() => attempt(connect)}>{t('Connect a MIDI keyboard')}</button>
          : <span className="quiet">{midi || t('No MIDI keyboard found. Plug one in: it will just work.')}</span>)}
        {uses.length > 1 && chosen && (
          <button
            className="button small" title={t('Change this clip without changing the others')}
            onClick={() => attempt(() => { editSong((p) => edit.separatePattern(p, chosen.id)); select(track.id, [chosen.id]) })}
          >
            {t('Make a variation')}
          </button>
        )}
      </div>
    </>
  )
}
