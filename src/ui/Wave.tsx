import { useEffect, useRef } from 'react'
import { t } from '../i18n'
import { clamp } from './format'
import song from './hero-song.json'
import { LOOKS, type Theme } from './look'

interface Bar { lane: number; x: number; y: number; size: number; column: number }

const COLUMNS = 96
const LEFT = Math.min(...song.flatMap((lane) => lane.bars.map(([x]) => x)))
const RIGHT = Math.max(...song.flatMap((lane) => lane.bars.map(([x]) => x)))

/** Each bar of the picture, and the column of the wave it belongs to: same moment of the song, same column. */
const BARS: Bar[] = song.flatMap(({ y, bars }, lane) => bars.map(([x, size]) => ({
  lane, x: x / 1e4, y: y / 1e4, size: size / 1e4,
  column: Math.round(((x - LEFT) / (RIGHT - LEFT)) * (COLUMNS - 1)),
})))
const STACKS = Array.from({ length: COLUMNS }, (_, column) => {
  const seen = new Set<number>()
  // A column holds each track once; the bars left over wait behind the first one.
  const first = BARS.filter((bar) => bar.column === column && !seen.has(bar.lane) && seen.add(bar.lane))
  return { first, rest: BARS.filter((bar) => bar.column === column && !first.includes(bar)) }
})

const smooth = (t: number) => t * t * (3 - 2 * t)
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** A soft plucked string, only ever started by a click. */
function pluck(ctx: AudioContext, column: number) {
  const steps = [0, 3, 5, 7, 10]
  const note = 45 + Math.floor((column / COLUMNS) * 20)
  const pitch = 45 + 12 * Math.floor((note - 45) / 5) + steps[(note - 45) % 5]
  const tone = ctx.createOscillator()
  const filter = ctx.createBiquadFilter()
  const level = ctx.createGain()
  const now = ctx.currentTime
  tone.type = 'triangle'
  tone.frequency.value = 440 * 2 ** ((pitch - 69) / 12)
  filter.frequency.setValueAtTime(3200, now)
  filter.frequency.exponentialRampToValueAtTime(500, now + 0.5)
  level.gain.setValueAtTime(0, now)
  level.gain.linearRampToValueAtTime(0.14, now + 0.006)
  level.gain.exponentialRampToValueAtTime(0.0005, now + 1.1)
  tone.connect(filter).connect(level).connect(ctx.destination)
  tone.start(now)
  tone.stop(now + 1.2)
}

/**
 * A song drawn as one wave, with all its tracks stacked. Scrolling takes the stack apart, until every
 * bar sits on its track in a picture of the studio. Click or drag across it to play it.
 * As a strip, it stays a wave, in the height that the style sheet gives it.
 */
export function Wave({ theme, strip = false }: { theme: Theme; strip?: boolean }) {
  const scene = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const frame = useRef<HTMLImageElement>(null)

  useEffect(() => {
    const area = scene.current!
    const image = frame.current
    const node = canvas.current!
    const g = node.getContext('2d')!
    const colors = LOOKS.minimal[theme]
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    const swell = new Float32Array(COLUMNS)
    const pointer = { x: -1e4, y: 0, down: false, column: -1 }
    let audio: AudioContext | undefined
    let request = 0
    let visible = false
    let drawn = ''

    const draw = (now: number) => {
      request = 0
      const width = node.clientWidth
      const height = node.clientHeight
      const ratio = Math.min(devicePixelRatio || 1, 2)
      if (node.width !== Math.round(width * ratio) || node.height !== Math.round(height * ratio)) {
        node.width = Math.round(width * ratio)
        node.height = Math.round(height * ratio)
        drawn = ''
      }
      const calm = still.matches
      const top = area.getBoundingClientRect().top
      const screen = innerHeight
      // From the moment the scene is half in view, until it has been pinned for a while.
      const from = Math.min(top + scrollY, screen * 0.5)
      const progress = calm || strip ? 0 : clamp((from - top) / (from + screen * 0.45), 0, 1)
      const arrived = clamp((progress - 0.9) / 0.1, 0, 1)
      if (image) image.style.opacity = calm ? '' : String(smooth(clamp((progress - 0.55) / 0.35, 0, 1)))

      // Nothing moves: keep the last drawing.
      const state = calm || arrived === 1 ? `${progress} ${theme} ${width}` : ''
      if (!state || state !== drawn) {
        drawn = state
        g.setTransform(ratio, 0, 0, ratio, 0, 0)
        g.clearRect(0, 0, width, height)
        g.globalAlpha = 1 - arrived
        const box = { x: image?.offsetLeft ?? 0, y: image?.offsetTop ?? 0, width: image?.offsetWidth ?? 0, height: image?.offsetHeight ?? 0 }
        const pitch = (width * 1.02) / COLUMNS
        const thick = clamp(pitch * 0.58, 2, 9)
        // The wave fills what the first screen leaves free under the words.
        const free = clamp(screen - top - scrollY, screen * 0.34, screen * 0.5)
        const tall = calm || strip ? height * 0.72 : Math.min(free * 0.78, 400)
        const middle = calm || strip ? height / 2 : free * 0.52
        const time = calm ? 0 : now / 1000

        for (let column = 0; column < COLUMNS; column++) {
          const { first, rest } = STACKS[column]
          const x = (column + 0.5) * pitch - width * 0.01
          const near = pointer.y < 0 ? 0 : Math.exp(-(((x - pointer.x) / 90) ** 2))
          swell[column] += (near - swell[column]) * 0.12
          const breath = 0.86 + 0.14 * Math.sin(time * 1.3 + column * 0.22) + 0.35 * swell[column]
          const heights = first.map((bar) => Math.max(thick, (0.35 + bar.size * 42) * tall * 0.135 * breath))
          const gap = 3
          let y = middle - (heights.reduce((a, b) => a + b, 0) + gap * (heights.length - 1)) / 2
          const paint = (bar: Bar, fromY: number, fromHeight: number, alpha: number) => {
            // The tracks leave the stack one after the other.
            const t = smooth(clamp((progress - bar.lane * 0.025 - 0.05) / 0.7, 0, 1))
            const w = mix(thick, Math.max(1.5, box.width * 0.0035), t)
            const h = mix(fromHeight, Math.max(1.5, bar.size * box.height), t)
            g.globalAlpha = (1 - arrived) * mix(alpha, 1, t)
            g.fillStyle = colors[bar.lane % colors.length]
            g.beginPath()
            g.roundRect(mix(x, box.x + bar.x * box.width, t) - w / 2, mix(fromY + fromHeight / 2, box.y + bar.y * box.height, t) - h / 2, w, h, w / 2)
            g.fill()
          }
          first.forEach((bar, i) => {
            const own = rest.filter((other) => other.lane === bar.lane)
            for (const other of own) if (progress > 0.05) paint(other, y, heights[i], 0)
            paint(bar, y, heights[i], 1)
            y += heights[i] + gap
          })
        }
        g.globalAlpha = 1
      }
      if (visible && !calm) request = requestAnimationFrame(draw)
    }
    const wake = () => { if (!request) request = requestAnimationFrame(draw) }

    const strum = (e: PointerEvent) => {
      const box = node.getBoundingClientRect()
      pointer.x = e.clientX - box.left
      pointer.y = 0
      const column = clamp(Math.floor((pointer.x / box.width) * COLUMNS), 0, COLUMNS - 1)
      if (pointer.down && audio && Math.floor(column / 4) !== Math.floor(pointer.column / 4)) {
        pointer.column = column
        pluck(audio, column)
      }
    }
    const press = (e: PointerEvent) => {
      if (e.button !== 0) return
      audio ??= new AudioContext()
      void audio.resume()
      pointer.down = true
      pointer.column = -9
      strum(e)
    }
    const release = () => { pointer.down = false }
    const leave = () => { pointer.y = -1 }

    const watcher = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible) wake()
    })
    watcher.observe(area)
    node.addEventListener('pointermove', strum)
    node.addEventListener('pointerdown', press)
    node.addEventListener('pointerleave', leave)
    addEventListener('pointerup', release)
    addEventListener('pointercancel', release)
    addEventListener('resize', wake)
    still.addEventListener('change', wake)
    wake()
    return () => {
      cancelAnimationFrame(request)
      watcher.disconnect()
      node.removeEventListener('pointermove', strum)
      node.removeEventListener('pointerdown', press)
      node.removeEventListener('pointerleave', leave)
      removeEventListener('pointerup', release)
      removeEventListener('pointercancel', release)
      removeEventListener('resize', wake)
      still.removeEventListener('change', wake)
      void audio?.close()
    }
  }, [theme, strip])

  if (strip) return <div className="wave-strip" ref={scene}><canvas ref={canvas} aria-hidden="true" /></div>
  return (
    <div className="scene" ref={scene}>
      <div className="scene-view">
        <img
          ref={frame} className="shot" src={`./home/arrange-${theme}.webp`} width="1440" height="820"
          alt={t('The studio: a song with eight tracks, from the lead vocal to the shaker, on a timeline.')}
        />
        <canvas ref={canvas} aria-hidden="true" />
      </div>
    </div>
  )
}
