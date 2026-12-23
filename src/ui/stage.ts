export interface Spot { id: string; x: number; y: number }
export interface Offset { dx: number; dy: number }

/** Closer than this, two circles of 88 pixels hide each other's name. */
const APART = 92

/**
 * Tracks at the same spot would hide each other, and every new track starts at the same one. Those
 * in the way step aside, to the nearest free place. Circles already placed never move.
 */
export function stepAside(spots: Spot[], placed: Map<string, Offset>, room: { width: number; height: number }): Map<string, Offset> {
  const result = new Map<string, Offset>()
  const taken: { x: number; y: number }[] = []
  for (const { id, x, y } of spots) {
    const offset = placed.get(id)
    if (!offset) continue
    result.set(id, offset)
    taken.push({ x: x + offset.dx, y: y + offset.dy })
  }
  for (const { id, x, y } of spots) {
    if (result.has(id)) continue
    const free = around().find(({ dx, dy }) => {
      const inside = (dx === 0 && dy === 0) || (x + dx > 50 && x + dx < room.width - 50 && y + dy > 50 && y + dy < room.height - 100)
      return inside && taken.every((t) => Math.hypot(t.x - x - dx, t.y - y - dy) >= APART - 0.01)
    }) ?? { dx: 0, dy: 0 }
    result.set(id, free)
    taken.push({ x: x + free.dx, y: y + free.dy })
  }
  return result
}

/** The spot itself, then places around it, nearest first. */
let places: Offset[] | undefined
function around(): Offset[] {
  if (places) return places
  places = []
  for (let row = -6; row <= 6; row++) {
    for (let column = -8; column <= 8; column++) {
      places.push({ dx: (column + (row % 2 ? 0.5 : 0)) * APART, dy: row * APART * Math.sqrt(0.75) })
    }
  }
  return places.sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy))
}
