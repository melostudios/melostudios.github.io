/**
 * Lyrics of released songs, from LRCLIB: an open database that anyone may query, without a key.
 * This is the only other site that the studio may contact (see `POLICY` in vite.config.ts). It gets the
 * title and the artist, only when somebody presses Find. Terms: https://lrclib.net/developers/terms
 */
export const SERVICE = 'https://lrclib.net'
const CLIENT = 'Melo Studios (https://github.com/melostudios/melostudios.github.io)'

export interface FoundLyrics {
  title: string
  artist: string
  album: string
  /** In seconds, or 0 when unknown. */
  duration: number
  /** Plain text, or LRC text with times. */
  text: string
  timed: boolean
}

const TROUBLE = 'LRCLIB does not answer. Check your connection, or paste the lyrics yourself.'

export async function findLyrics(title: string, artist: string): Promise<FoundLyrics[]> {
  const query = new URLSearchParams({ track_name: title.trim() })
  if (artist.trim()) query.set('artist_name', artist.trim())
  let response: Response
  try {
    response = await fetch(`${SERVICE}/api/search?${query}`, {
      headers: { 'Lrclib-Client': CLIENT }, credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new Error(TROUBLE)
  }
  if (response.status === 429 || response.status === 503) {
    const wait = Number(response.headers.get('Retry-After'))
    throw new Error(wait > 0 && wait < 3600 ? `LRCLIB is busy. Try again in ${Math.ceil(wait)} s.` : 'LRCLIB is busy. Try again in a minute.')
  }
  if (!response.ok) throw new Error(TROUBLE)
  return readAnswer(await response.json().catch(() => []))
}

/** Checks what the service sent, which may be anything. The same text on several albums is kept once. */
export function readAnswer(raw: unknown): FoundLyrics[] {
  const seen = new Set<string>()
  const text = (v: unknown, limit: number) => (typeof v === 'string' ? v.slice(0, limit) : '')
  return (Array.isArray(raw) ? raw : []).flatMap((item: unknown): FoundLyrics[] => {
    if (typeof item !== 'object' || item === null) return []
    const song = item as Record<string, unknown>
    const timed = text(song.syncedLyrics, 200_000)
    const words = timed || text(song.plainLyrics, 200_000)
    if (!words.trim() || seen.has(words)) return []
    seen.add(words)
    const { duration } = song
    return [{
      title: text(song.trackName, 200), artist: text(song.artistName, 200), album: text(song.albumName, 200),
      duration: typeof duration === 'number' && duration > 0 && duration < 86_400 ? duration : 0,
      text: words, timed: timed !== '',
    }]
  }).slice(0, 20)
}
