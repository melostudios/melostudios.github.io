import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { DRUMS, resizeBeat, setStep, STEPS_PER_BEAT, stepSeconds, type Beat, type Drum, type Kit } from '../studio/beat'
import { t } from '../i18n'
import * as edit from '../studio/edit'
import type { Asset, Track } from '../studio/model'
import { arrowSteps, drag, Knob, Segments } from './controls'
import { DRUM_NAMES, KIT_NAMES } from './presets'
import { useFrame, useSession } from './session'

const SOFT = 0.45

export const barCount = (n: number) => (n === 1 ? t('1 bar') : t('{n} bars', { n: Math.round(n * 100) / 100 }))

/** The steps of a beat, one row per drum. */
export function BeatPanel({ track, asset, beat }: { track: Track; asset: Asset; beat: Beat }) {
  const { studio, state, attempt, editSong, clipIds, select } = useSession()
  const { beatsPerBar, tempo } = state.project
  const perBar = beatsPerBar * STEPS_PER_BEAT
  const bars = beat.length / perBar
  const grid = useRef<HTMLDivElement>(null)
  const [focus, setFocus] = useState<[drum: number, step: number]>([0, 0])
  const change = (next: (b: Beat) => Beat, group?: string) => editSong((p) => edit.changeBeat(p, asset.id, next), group)
  const hear = (drum: Drum) => attempt(() => studio.playDrum(track.id, beat.kit, drum))
  const uses = track.clips.filter((c) => c.assetId === asset.id)
  const chosen = uses.find((c) => clipIds.includes(c.id))

  /** Fills steps of a row, or clears them if the first one was on. */
  const fill = (drum: Drum, steps: Set<number>, strength: number) =>
    change((b) => [...steps].reduce((next, step) => setStep(next, drum, step, strength), b), 'steps')
  const toggle = (drum: Drum, step: number, soft: boolean) => {
    const strength = beat.rows[drum].steps[step] ? 0 : soft ? SOFT : 1
    fill(drum, new Set([step]), strength)
    // During playback, the pattern itself is heard.
    if (strength && !state.playing) hear(drum)
    return strength
  }
  const paint = (e: PointerEvent, drum: Drum, step: number) => {
    if (e.button) return
    const strength = toggle(drum, step, e.shiftKey)
    const painted = new Set([step])
    drag(e, (at) => {
      const over = document.elementFromPoint(at.clientX, at.clientY)?.closest<HTMLElement>('[data-step]')
      if (over?.dataset.drum !== drum || painted.has(Number(over.dataset.step))) return
      painted.add(Number(over.dataset.step))
      fill(drum, painted, strength)
    }, () => studio.endGesture())
  }
  const move = (e: KeyboardEvent, row: number, step: number) => {
    const by = arrowSteps(e)
    if (!by) return
    const next: [number, number] = [Math.min(DRUMS.length - 1, Math.max(0, row - Math.sign(by.y))), Math.min(beat.length - 1, Math.max(0, step + Math.sign(by.x)))]
    setFocus(next)
    grid.current?.querySelector<HTMLElement>(`[data-drum=${DRUMS[next[0]]}][data-step='${next[1]}']`)?.focus()
  }

  return (
    <>
      <div className="panel beat" ref={grid} role="group" aria-label={t('Steps')} style={{ '--steps': beat.length } as React.CSSProperties}>
        {DRUMS.map((drum, row) => (
          <div className="beat-row" key={drum}>
            <button className="drum" title={t('Listen')} onClick={() => hear(drum)}>{t(DRUM_NAMES[drum])}</button>
            <input
              type="range" min="0" max="1.5" step="0.05" value={beat.rows[drum].level} aria-label={t('{drum} level', { drum: t(DRUM_NAMES[drum]) })} title={t('Level')}
              onChange={(e) => { const level = +e.target.value; change((b) => ({ ...b, rows: { ...b.rows, [drum]: { ...b.rows[drum], level } } }), 'level') }}
              onPointerUp={() => studio.endGesture()} onBlur={() => studio.endGesture()}
            />
            {beat.rows[drum].steps.map((strength, step) => (
              <button
                key={step} data-drum={drum} data-step={step} tabIndex={focus[0] === row && focus[1] === step ? 0 : -1}
                className={`step ${step % STEPS_PER_BEAT ? '' : 'on-beat'} ${bars > 1 && step % perBar === 0 ? 'new-bar' : ''} ${strength > 0 && strength < 0.7 ? 'soft' : ''}`}
                aria-pressed={strength > 0} aria-label={t('{drum}, step {n}', { drum: t(DRUM_NAMES[drum]), n: step + 1 })}
                onPointerDown={(e) => paint(e, drum, step)} onKeyDown={(e) => move(e, row, step)}
                onClick={(e) => { if (e.detail === 0) { toggle(drum, step, e.shiftKey); studio.endGesture() } }}
              />
            ))}
          </div>
        ))}
        <PlayingStep grid={grid} track={track} asset={asset} beat={beat} tempo={tempo} />
      </div>
      <div className="panel beat-settings">
        <h3>{t('Sound')}</h3>
        <Segments<Kit> label={t('Drum sounds')} value={beat.kit} onChange={(kit) => change((b) => ({ ...b, kit }))} options={Object.entries(KIT_NAMES) as [Kit, string][]} />
        <h3>{t('Length')}</h3>
        <div className="segments" role="group" aria-label={t('Length of the pattern')}>
          {[1, 2, 4].map((n) => (
            <button key={n} aria-pressed={bars === n} onClick={() => change((b) => resizeBeat(b, n * perBar))}>{barCount(n)}</button>
          ))}
        </div>
        {uses.length > 1 && chosen && (
          <button
            className="button small" title={t('Change this clip without changing the others')}
            onClick={() => attempt(() => { editSong((p) => edit.separatePattern(p, chosen.id)); select(track.id, [chosen.id]) })}
          >
            {t('Make a variation')}
          </button>
        )}
      </div>
      <div className="panel effect">
        <h3>{t('Swing')}</h3>
        <Knob label={t('Swing')} value={Math.round(beat.swing * 100)} onEnd={() => studio.endGesture()} onChange={(v, group) => change((b) => ({ ...b, swing: v / 100 }), group)} />
      </div>
    </>
  )
}

/** Lights the column being played. */
function PlayingStep({ grid, track, asset, beat, tempo }: { grid: React.RefObject<HTMLDivElement | null>; track: Track; asset: Asset; beat: Beat; tempo: number }) {
  const { studio } = useSession()
  const lit = useRef(-1)
  const show = (step: number) => {
    if (step === lit.current) return
    grid.current?.querySelectorAll(`.playing`).forEach((el) => el.classList.remove('playing'))
    if (step >= 0) grid.current?.querySelectorAll(`[data-step='${step}']`).forEach((el) => el.classList.add('playing'))
    lit.current = step
  }
  useFrame(() => {
    const { position } = studio
    const clip = studio.state.playing && track.clips.find((c) => c.assetId === asset.id && c.start <= position && position < c.start + c.duration)
    show(clip ? Math.floor((position - clip.start + clip.offset) / stepSeconds(tempo) + 1e-6) % beat.length : -1)
  })
  // React may have replaced the class names since.
  useEffect(() => { lit.current = -2 })
  return null
}
