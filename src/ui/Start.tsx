import type { ReactNode } from 'react'
import { t } from '../i18n'
import { Icon } from './icons'
import { trackColor, withColor } from './look'
import { useSession } from './session'

type Bar = [x: number, y: number, height: number, color?: number]

/** Pictures made of the rounded bars of the home page. Heights are around the middle of a 132 by 72 area. */
const wave = (heights: number[]): Bar[] => heights.map((h, i) => [i * 8 + 2, 36 - h / 2, h])
const VOICE = wave([6, 12, 26, 44, 58, 48, 30, 16, 8, 14, 34, 52, 40, 24, 12, 6])
const SONG = [[14, 18], [20, 26], [16, 14, 10], [24, 18, 12], [18, 22, 16], [26, 14, 18], [20, 24, 14], [14, 18, 20], [22, 16, 24], [16, 26, 14], [24, 14, 18], [18, 20, 12], [12, 24, 10], [16, 14], [20, 10], [10, 14]]
  .flatMap((stack, column) => {
    let y = 36 - (stack.reduce((a, b) => a + b, 0) + 3 * (stack.length - 1)) / 2
    return stack.map((height, i): Bar => {
      const bar: Bar = [column * 8 + 2, y, height, [2, 3, 4][(i + (column > 7 ? 1 : 0)) % 3]]
      y += height + 3
      return bar
    })
  })
const NOTES: [x: number, y: number, width: number][] = [[2, 50, 26], [32, 38, 14], [50, 26, 32], [50, 50, 14], [86, 14, 14], [86, 38, 26], [104, 26, 26]]

function Bars({ bars }: { bars: Bar[] }) {
  const { appearance } = useSession()
  return bars.map(([x, y, height, color], i) => (
    <rect
      key={i} x={x} y={y} width="5" height={height} rx="2.5" style={{ transitionDelay: `${x * 2}ms`, fill: color === undefined ? undefined : trackColor(appearance, color) }}
    />
  ))
}

/** A project without tracks: four ways to begin, the voice first. */
export function Start() {
  const { record, pickFiles, addBeat, addInstrument, setDialog, appearance } = useSession()
  const card = (color: number, title: string, words: string, picture: ReactNode, run: () => void) => (
    <button className="start-card" aria-label={title} style={withColor(trackColor(appearance, color))} onClick={run}>
      <svg viewBox="0 0 132 72" aria-hidden="true">{picture}</svg>
      <b>{title}</b>
      <span className="quiet">{words}</span>
    </button>
  )
  return (
    <div className="empty">
      <h1>{t('How do you want to start?')}</h1>
      <div className="start-cards">
        {card(2, t('Record your voice'), t('Plug in a microphone and sing.'), <Bars bars={VOICE} />, record)}
        {card(3, t('Import a song'), t('Bring a song, then sing over it.'), <Bars bars={SONG} />, pickFiles)}
        {card(0, t('Make a beat'), t('Drums, one step at a time.'), Array.from({ length: 32 }, (_, i) => (
          <rect
            key={i} className={[0, 6, 10, 13, 16, 18, 20, 22, 25, 29].includes(i) ? '' : 'off'} x={(i % 8) * 16.5 + 1} y={Math.floor(i / 8) * 17 + 4} width="13" height="13" rx="4"
            style={{ transitionDelay: `${(i % 8) * 30}ms` }}
          />
        )), addBeat)}
        {card(1, t('Play an instrument'), t('Keys, bass, bells and more.'), NOTES.map(([x, y, width], i) => (
          <rect key={i} x={x} y={y} width={width} height="8" rx="4" style={{ transitionDelay: `${x * 2}ms` }} />
        )), addInstrument)}
      </div>
      <div className="start-more">
        <button className="drop" onClick={() => setDialog('library')}><Icon name="search" />{t('Find free music')}</button>
        <button className="drop" onClick={pickFiles}><Icon name="file" />{t('You can also drop audio or MIDI files here.')}</button>
      </div>
    </div>
  )
}
