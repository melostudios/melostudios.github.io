import { useLayoutEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import * as edit from '../studio/edit'
import { arrowSteps, drag, Fader, MasteringSwitch, MuteSoloArm, PanSlider } from './controls'
import { clamp, dbToGain, dbToTravel, formatDb, formatLufs, formatPan, gainToDb, MAX_DB } from './format'
import { TrackIcon, trackIcon } from './icons'
import { trackColor, withColor } from './look'
import { stepAside, type Offset, type Spot } from './stage'
import { useFrame, useSession } from './session'

export function Mix() {
  const { state, appearance, track: current, select } = useSession()
  return (
    <section id="mix" aria-label={t('Mix')}>
      {state.project.tracks.map((track) => (
        <div
          key={track.id} className={current?.id === track.id ? 'strip selected' : 'strip'}
          style={withColor(trackColor(appearance, track.color))}
        >
          <button className="track-icon" aria-label={t('Select {name}', { name: track.name })} onClick={() => select(track.id)}>
            <TrackIcon name={trackIcon(track)} />
          </button>
          <button className="track-name" onClick={() => select(track.id)}>{track.name}</button>
          <PanSlider track={track} />
          <span className="value">{formatPan(track.pan)}</span>
          <Fader track={track} vertical />
          <span className="value">{formatDb(track.gain)}</span>
          <MuteSoloArm track={track} />
        </div>
      ))}
      <Master />
    </section>
  )
}

function Master() {
  const { studio, state } = useSession()
  const label = useRef<HTMLElement>(null)
  const peak = useRef(0)
  const { mastering } = state.project
  useFrame(() => {
    if (!state.playing) return
    peak.current = Math.max(studio.level(), peak.current * 0.995)
    if (label.current) label.current.textContent = formatDb(peak.current)
  })
  return (
    <div className="strip master">
      <span className="track-icon"><TrackIcon name="audio" /></span>
      <span className="track-name">{t('Master')}</span>
      <span className="value" title={t('Highest recent level')}>{t('Peak')} <b ref={label}>−∞</b></span>
      <Fader vertical />
      <span className="value">{state.mastering ? '…' : mastering ? `${formatLufs(mastering.loudness)} LUFS` : formatDb(state.project.masterGain)}</span>
      <div className="mastering" title={t('Ready to publish: even, full, and as loud as on music sites')}><span>{t('Mastering')}</span><MasteringSwitch /></div>
    </div>
  )
}

const FLOOR_DB = -30

/** Tracks placed like musicians in a room: left to right is pan, back to front is volume. */
export function Stage() {
  const { studio, state, appearance, track: current, select } = useSession()
  const room = useRef<HTMLElement>(null)
  const [size, setSize] = useState({ width: 800, height: 500 })
  useLayoutEffect(() => {
    const el = room.current!
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight })
    measure() // Before the first picture, so that nothing jumps.
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const reach = size.width * 0.4
  const depth = Math.max(80, size.height - 230)
  const toTop = (db: number) => 70 + ((Math.max(FLOOR_DB, db) - FLOOR_DB) / (MAX_DB - FLOOR_DB)) * depth

  const move = (id: string, pan: number, db: number, group?: string) =>
    studio.edit((p) => edit.updateTrack(p, id, {
      pan: Math.abs(pan) < 0.015 ? 0 : clamp(Math.round(pan * 100) / 100, -1, 1),
      gain: dbToGain(clamp(Math.round(db * 10) / 10, FLOOR_DB, MAX_DB)),
    }), group)

  const toDb = (top: number) => FLOOR_DB + ((top - 70) / depth) * (MAX_DB - FLOOR_DB)

  const spots = state.project.tracks.map((t) => ({ id: t.id, x: size.width / 2 + t.pan * reach, y: toTop(gainToDb(t.gain)) }))
  // Remember who stepped aside, so that moving one circle never moves the others.
  const memory = useRef(new Map<string, Spot & Offset>())
  const moved = useRef<string>(undefined)
  const [dragging, setDragging] = useState(false)
  const kept = new Map<string, Offset>()
  for (const { id, x, y } of spots) {
    const before = memory.current.get(id)
    if (before?.x === x && before.y === y && id !== moved.current) kept.set(id, before)
  }
  // The one moved by hand is exactly where it was put, unless that would hide another one.
  const own = spots.find((s) => s.id === moved.current)
  const hides = own && spots.some((s) => {
    const at = kept.get(s.id)
    return at && Math.hypot(s.x + at.dx - own.x, s.y + at.dy - own.y) < 24
  })
  if (own && (dragging || !hides)) kept.set(own.id, { dx: 0, dy: 0 })
  const offsets = stepAside(spots, kept, size)
  memory.current = new Map(spots.map((s) => [s.id, { ...s, ...offsets.get(s.id)! }]))

  return (
    <section id="stage" aria-label={t('Stage')} ref={room}>
      <svg className="floor" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((n) => (
          <ellipse key={n} cx={size.width / 2} cy={size.height - 70} rx={(size.width * 0.56 * n) / 5} ry={((size.height - 110) * n) / 5} />
        ))}
        {spots.map((s) => {
          const { dx, dy } = offsets.get(s.id)!
          // Stepped aside: a line leads to where the track really is.
          return (dx !== 0 || dy !== 0) && <g key={s.id} className="tether"><line x1={s.x} y1={s.y} x2={s.x + dx} y2={s.y + dy} /><circle cx={s.x} cy={s.y} r="4" /></g>
        })}
      </svg>
      <span className="axis left">{t('Left')}</span>
      <span className="axis right">{t('Right')}</span>
      <span className="axis back">{t('Further back')}</span>
      <span className="axis front">{t('Closer')}</span>
      {state.project.tracks.map((track, index) => {
        const { dx, dy } = offsets.get(track.id)!
        const left = spots[index].x + dx
        const top = spots[index].y + dy
        const db = Math.max(FLOOR_DB, gainToDb(track.gain))
        return (
          <button
            key={track.id} title={`${formatDb(track.gain)} dB, ${formatPan(track.pan)}`}
            className={`musician ${current?.id === track.id ? 'selected' : ''} ${track.muted ? 'muted' : ''}`}
            style={{ ...withColor(trackColor(appearance, track.color)), left, top }}
            aria-label={t('{name}: {volume} dB, {pan}. Use the arrow keys to move.', { name: track.name, volume: formatDb(track.gain), pan: formatPan(track.pan) })}
            onClick={() => select(track.id)}
            onPointerDown={(e) => {
              if (e.button) return
              select(track.id)
              let started = false
              drag(e, (at) => {
                const right = at.clientX - e.clientX
                const down = at.clientY - e.clientY
                if (!started && Math.hypot(right, down) < 3) return
                // The circle stays under the pointer, and the sound follows what is on the screen.
                if (!started) setDragging(true)
                started = true
                moved.current = track.id
                move(track.id, (left + right - size.width / 2) / reach, toDb(top + down), 'stage')
              }, () => {
                setDragging(false)
                studio.endGesture()
              })
            }}
            onKeyDown={(e) => {
              const step = arrowSteps(e)
              if (!step) return
              moved.current = track.id
              move(track.id, track.pan + step.x * 0.05, db - step.y)
            }}
          >
            <Pulse trackId={track.id} />
            <span>{track.name}</span>
          </button>
        )
      })}
    </section>
  )
}

function Pulse({ trackId }: { trackId: string }) {
  const { studio } = useSession()
  const halo = useRef<HTMLElement>(null)
  const shown = useRef(0)
  useFrame(() => {
    shown.current = Math.max(dbToTravel(gainToDb(studio.level(trackId))), shown.current * 0.88)
    if (halo.current) halo.current.style.transform = `scale(${1 + shown.current * 0.7})`
  })
  return <i ref={halo} />
}
