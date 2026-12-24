import { useState, type CSSProperties, type PointerEvent } from 'react'
import { t } from '../i18n'
import * as edit from '../studio/edit'
import { RIDES, type Point, type Ride, type Track } from '../studio/model'
import { valueAt } from '../studio/schedule'
import { arrowSteps, drag, Segments } from './controls'
import { clamp, formatTime } from './format'
import { useSession } from './session'

const HEIGHT = 96
const PAD = 10

/** The curve of one setting of a track, under its clips: click to add a point, drag it, double-click to remove it. */
export function AutomationRow({ track, scale, width, snap, color, grid }: {
  track: Track
  scale: number
  width: number
  snap: (time: number, free: boolean) => number
  color: CSSProperties
  grid: CSSProperties
}) {
  const { studio, state } = useSession()
  const [ride, setRide] = useState<Ride>('volume')
  const points = track.automation?.[ride] ?? []
  const { max, rest } = RIDES[ride]
  const busy = state.recordingTrackId !== null
  const y = (value: number) => PAD + (1 - value / max) * (HEIGHT - 2 * PAD)
  const valueOf = (top: number) => clamp((1 - (top - PAD) / (HEIGHT - 2 * PAD)) * max, 0, max)
  const percent = (value: number) => Math.round(value * 100)
  const write = (next: Point[], group?: string) => studio.edit((p) => edit.setPoints(p, track.id, ride, next), group)

  const move = (index: number, time: number, value: number, group?: string) => {
    // A point stays between its neighbours, so that dragging never changes their order.
    const from = points[index - 1]?.time ?? 0
    const to = points[index + 1]?.time ?? Infinity
    write(points.map((p, i) => (i === index ? { time: clamp(time, from, to), value } : p)), group)
  }

  const grab = (e: PointerEvent<Element>, list: Point[], index: number) => {
    const lane = e.currentTarget.closest('.lane')!.getBoundingClientRect()
    const before = list[index - 1]?.time ?? 0
    const after = list[index + 1]?.time ?? Infinity
    drag(e, (at) => {
      const time = clamp(snap((at.clientX - lane.left) / scale, at.altKey), before, after)
      write(list.map((p, i) => (i === index ? { time, value: valueOf(at.clientY - lane.top) } : p)), 'curve')
    }, () => studio.endGesture())
  }

  const add = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button || busy || e.target !== e.currentTarget) return
    const box = e.currentTarget.getBoundingClientRect()
    const point = { time: snap((e.clientX - box.left) / scale, e.altKey), value: valueOf(e.clientY - box.top) }
    const next = [...points, point].sort((a, b) => a.time - b.time)
    write(next, 'curve')
    grab(e, next, next.indexOf(point))
  }

  const line = points.length
    ? [`0,${y(points[0].value)}`, ...points.map((p) => `${p.time * scale},${y(p.value)}`), `${width},${y(points.at(-1)!.value)}`]
    : [`0,${y(rest)}`, `${width},${y(rest)}`]

  return (
    <div className="row automation" style={color}>
      <div className="track-header">
        <Segments<Ride> label={t('Automation')} value={ride} onChange={setRide} options={[['volume', t('Volume')], ['reverb', t('Reverb')]]} />
        <div className="automation-actions">
          <button
            className="button small" disabled={busy} title={t('Add a point where the song is')}
            onClick={() => { const time = studio.position; write([...points, { time, value: valueAt(points, time, rest) }]) }}
          >
            {t('Add point')}
          </button>
          <button className="button small" disabled={busy || !points.length} onClick={() => write([])}>{t('Clear')}</button>
        </div>
      </div>
      <div className="lane" style={grid} onPointerDown={add}>
        <svg width={width} height={HEIGHT} aria-hidden="true">
          <polyline points={line.join(' ')} className={points.length ? '' : 'rest'} />
        </svg>
        {points.map((point, i) => (
          <button
            key={i} className="point" disabled={busy} style={{ left: point.time * scale, top: y(point.value) }}
            aria-label={t('{name} at {time}: {value} %', { name: t(ride === 'volume' ? 'Volume' : 'Reverb'), time: formatTime(point.time), value: String(percent(point.value)) })}
            title={t('Drag to move. Double-click to remove.')}
            onPointerDown={(e) => { if (e.button) return; e.stopPropagation(); grab(e, points, i) }}
            onDoubleClick={() => write(points.filter((_, j) => j !== i))}
            onKeyDown={(e) => {
              if (e.key === 'Delete' || e.key === 'Backspace') {
                e.preventDefault()
                e.stopPropagation()
                return write(points.filter((_, j) => j !== i))
              }
              const step = arrowSteps(e)
              if (step) move(i, snap(point.time + step.x * (60 / state.project.tempo), false), clamp(point.value + step.y * 0.05 * max, 0, max))
            }}
          />
        ))}
      </div>
    </div>
  )
}
