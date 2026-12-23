/**
 * Lyrics of released songs, from LRCLIB: an open database that anyone may query, without a key.
 * This is the only other site that the studio may contact (see `POLICY` in vite.config.ts). It gets the
 * words that somebody typed to find a song, only when they press Find. Terms: https://lrclib.net/developers/terms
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

/** What people and music sites add to the name of a song, which no database knows. */
const EXTRAS = /\b(?:official|officiel(?:le)?|lyrics?|paroles|karaoke|instrumental|visuali[sz]er|remaster(?:ed|is[ée]e?)?|[mc]\/?v|clip|audio|video|vid[ée]o|hd|hq|4k)(?![\p{L}\p{N}])/iu
const EXTRA_PHRASES = /\b(?:official (?:music |lyrics? )?(?:video|audio)|(?:music|lyrics?) video|clip officiel|(?:with|avec) (?:lyrics|paroles)|karaok[ée]|lyrics|paroles)(?![\p{L}\p{N}])/giu

/** Keeps the words that name a song: "03 - BTS - Dynamite (Official Video).mp3" gives "BTS Dynamite". */
export function songWords(text: string): string {
  const tidy = (words: string) => words.replace(/\s+/g, ' ').trim()
  const words = tidy(text
    .replace(/\.(?:mp3|wav|flac|m4a|aac|ogg|opus|aiff?|webm|mp4)$/i, '')
    .replace(/_/g, ' ')
    .replace(/^\s*\d{1,3}\s*[-.)]\s+(?=\S)/, '')
    .replace(/[([{【「]([^)\]}】」]*)[)\]}】」]/g, (_, inside: string) => (EXTRAS.test(inside) ? ' ' : ` ${inside} `))
    .replace(EXTRA_PHRASES, ' ')
    .replace(/(^|\s)(?:feat|ft|featuring)\.?(?=\s)/gi, ' ')
    .replace(/\s[-–—|/•·:]+(?=\s)|[|"“”]/g, ' '))
  return words || tidy(text)
}

/** Looks for a song by its title, its artist or both, in any order. `length` is that of the music, in seconds, or 0. */
export async function findLyrics(text: string, length: number): Promise<FoundLyrics[]> {
  const words = songWords(text)
  // The first question finds words anywhere, the second one puts a short title before longer ones.
  const found = (await Promise.all([ask({ q: words }), ask({ track_name: words })])).flat()
  if (found.length) return rank(found, words, length)
  // The service wants every word. One that is misspelled, or not in its database, must not hide the song.
  const parts = words.split(' ')
  if (parts.length < 2 || parts.length > 6) return []
  const others = await Promise.all(parts.map((_, i) => ask({ q: parts.filter((__, k) => k !== i).join(' ') })))
  return rank(others.flat(), words, length)
}

async function ask(query: Record<string, string>): Promise<FoundLyrics[]> {
  let response: Response
  try {
    response = await fetch(`${SERVICE}/api/search?${new URLSearchParams(query)}`, {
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

/** Without accents, capitals or signs. */
const split = (text: string): string[] => text.normalize('NFKD').replace(/\p{M}/gu, '').normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** From 0 to 1, how much two words look alike: "dynamte" and "dynamite" are close. */
function alike(a: string, b: string): number {
  if (a === b) return 1
  const pairs = (word: string) => Array.from({ length: Math.max(0, word.length - 1) }, (_, i) => word.slice(i, i + 2))
  const left = pairs(b)
  const all = pairs(a)
  const shared = all.filter((pair) => {
    const at = left.indexOf(pair)
    if (at >= 0) left.splice(at, 1)
    return at >= 0
  }).length
  const score = (2 * shared) / (all.length + Math.max(0, b.length - 1) || 1)
  return score >= 0.5 ? score : 0
}

/** The best answers first, and one line for the many copies of the same recording. */
export function rank(songs: FoundLyrics[], words: string, length: number): FoundLyrics[] {
  const wanted = split(words)
  const groups: { song: FoundLyrics; key: string; score: number; copies: number }[] = []
  for (const song of songs) {
    const artist = split(song.artist)
    const title = split(song.title)
    const known = [...title, ...artist]
    const own = title.filter((w) => !artist.includes(w))
    const matched = wanted.reduce((sum, w) => sum + Math.max(0, ...known.map((k) => alike(w, k))), 0) / (wanted.length || 1)
    if (matched < 0.5) continue
    const unasked = own.filter((w) => !wanted.some((x) => alike(x, w))).length / (own.length || 1)
    const gap = Math.abs(song.duration - length)
    const score = matched - 0.4 * unasked + (song.timed ? 0.15 : 0) + (length > 30 && gap < 10 ? 0.3 * (1 - gap / 10) : 0)
    const key = `${(own.length ? own : title).join(' ')}|${[...new Set(artist)].sort().join(' ')}`
    // The same song in another length is another recording, with other times.
    const same = groups.find((g) => g.key === key && Math.abs(g.song.duration - song.duration) <= 3)
    if (!same) groups.push({ song, key, score, copies: 1 })
    else {
      same.copies++
      if (score > same.score) Object.assign(same, { song, score })
    }
  }
  const total = (g: (typeof groups)[number]) => g.score + 0.05 * Math.min(4, g.copies)
  return groups.sort((a, b) => total(b) - total(a)).slice(0, 12).map((g) => g.song)
}

/** Checks what the service sent, which may be anything. The same text on several albums is kept once. */
export function readAnswer(raw: unknown): FoundLyrics[] {
  const seen = new Set<string>()
  const text = (v: unknown, limit: number) => (typeof v === 'string' ? v.slice(0, limit) : '')
  // Several names are sometimes joined by a sign that cannot be read.
  const name = (v: unknown) => [...new Set(text(v, 200).split(/\p{Cc}+/u).map((n) => n.trim()).filter(Boolean))].join(', ')
  return (Array.isArray(raw) ? raw : []).flatMap((item: unknown): FoundLyrics[] => {
    if (typeof item !== 'object' || item === null) return []
    const song = item as Record<string, unknown>
    const timed = text(song.syncedLyrics, 200_000)
    const words = timed || text(song.plainLyrics, 200_000)
    if (!words.trim() || seen.has(words)) return []
    seen.add(words)
    const { duration } = song
    return [{
      title: name(song.trackName), artist: name(song.artistName), album: name(song.albumName),
      duration: typeof duration === 'number' && duration > 0 && duration < 86_400 ? duration : 0,
      text: words, timed: timed !== '',
    }]
  })
}
