import type { Peaks } from '../studio/peaks'

/** Sizes a canvas for the screen and returns a context measured in CSS pixels. */
export function prepare(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D {
  const ratio = Math.min(devicePixelRatio || 1, 2)
  canvas.width = Math.max(1, Math.round(width * ratio))
  canvas.height = Math.max(1, Math.round(height * ratio))
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  const g = canvas.getContext('2d')!
  g.scale(ratio, ratio)
  return g
}

const PITCH = 4
const BAR = 2.5

/** Draws the pairs from index `from` to `to` across the whole canvas, as the rounded bars of the home page. */
export function drawWaveform(
  canvas: HTMLCanvasElement, width: number, height: number,
  data: Peaks['data'] | readonly number[], from: number, to: number, color: string,
) {
  if (width <= 0 || to <= from) return
  const g = prepare(canvas, width, height)
  const middle = height / 2
  const pairs = data.length / 2
  const perPixel = (to - from) / width
  // Each bar belongs to a moment of the audio, so it does not flicker when the timeline scrolls or a clip is cut.
  const first = Math.floor(from / perPixel / PITCH)
  g.beginPath()
  for (let bar = first; ; bar++) {
    const x = bar * PITCH - from / perPixel
    if (x >= width) break
    const start = Math.floor(bar * PITCH * perPixel)
    const end = Math.max(start + 1, Math.floor((bar + 1) * PITCH * perPixel))
    let peak = 0
    for (let i = Math.max(0, start); i < end && i < pairs; i++) peak = Math.max(peak, -data[2 * i], data[2 * i + 1])
    // Quiet passages stay visible.
    const half = Math.max(BAR / 2, Math.min(1, peak) ** 0.8 * middle)
    g.roundRect(x, middle - half, BAR, 2 * half, BAR / 2)
  }
  g.fillStyle = color
  g.fill()
}
