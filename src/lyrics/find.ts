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

export interface Search {
  songs: FoundLyrics[]
  /** Nothing has all the words: these songs only come close. */
  close: boolean
}

/** Looks for a song by its title, its artist or both, in any order. `length` is that of the music, in seconds, or 0. */
export async function findLyrics(text: string, length: number): Promise<Search> {
  let words = songWords(text)
  const found: FoundLyrics[] = []
  const add = async (queries: Record<string, string>[]) => {
    found.push(...(await Promise.all(queries.map(ask))).flat())
    return found.some((song) => fit(song, split(words)).sure)
  }
  const answer = (): Search => {
    const songs = rank(found, words, length)
    return { songs, close: songs.length > 0 && fit(songs[0], split(words)).matched < SAME }
  }
  // The first question finds words anywhere, the second one puts a short title before longer ones.
  if (await add([{ q: words }, { track_name: words }])) return answer()
  // "Test tide by Nobody"
  const plain = words.replace(/^(.+) (?:by|de|d['’]|par|von|di)\s+(?=\S+(?: \S+){0,3}$)/iu, '$1 ')
  if (plain !== words) {
    words = plain
    if (await add([{ q: words }])) return answer()
  }
  // The service wants every word. One that is misspelled, or not in its database, must not hide the song.
  const parts = words.split(' ')
  const { length: n } = parts
  if (n < 2 || n > 6) return answer()
  if (await add(parts.map((_, i) => ({ q: parts.filter((__, k) => k !== i).join(' ') })))) return answer()
  // Perhaps the right title with the wrong artist: the title is at the start, or at the end.
  const titles = [...parts.slice(1).map((_, i) => parts.slice(0, i + 1)), ...parts.slice(1).map((_, i) => parts.slice(i + 1))]
  await add(titles.slice(0, 8).map((title) => ({ track_name: title.join(' ') })))
  return answer()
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

/** From here on, words are the same but for a spelling mistake. */
const SAME = 0.8

/** How well a song answers the words that were asked. */
function fit(song: FoundLyrics, wanted: string[]) {
  const artist = split(song.artist)
  const title = split(song.title)
  const known = [...title, ...artist]
  const others = title.filter((w) => !artist.includes(w))
  /** The title, without the name of the artist that is often repeated in it. */
  const own = others.length ? others : title
  const matched = wanted.reduce((sum, w) => sum + Math.max(0, ...known.map((k) => alike(w, k))), 0) / (wanted.length || 1)
  /** The part of the title that nobody asked for. */
  const unasked = own.filter((w) => !wanted.some((x) => alike(x, w))).length / (own.length || 1)
  const first = own.length > 0 && own.every((w, i) => alike(wanted[i] ?? '', w))
  return { artist, own, matched, unasked, first, sure: matched >= SAME && unasked === 0 }
}

/** The best answers first, and one line for the many copies of the same recording. */
export function rank(songs: FoundLyrics[], words: string, length: number): FoundLyrics[] {
  const wanted = split(words)
  const count = (names: string[]) => names.reduce((all, name) => all.set(name, (all.get(name) ?? 0) + 1), new Map<string, number>())
  const artists = count(songs.map((song) => split(song.artist).join(' ')))
  const titles = count(songs.map((song) => split(song.title).join(' ')))
  /** Some copies have the artist in place of the title: they must not hide the songs that have this title. */
  const isArtist = (name: string) => (artists.get(name) ?? 0) > (titles.get(name) ?? 0)

  const groups: { song: FoundLyrics; key: string; score: number }[] = []
  const copies = new Map<string, number>()
  for (const song of songs) {
    const { artist, own, matched, unasked, first } = fit(song, wanted)
    const whole = own.length > 0 && unasked === 0 && !isArtist(own.join(' '))
    if (matched < 0.5 && !(whole && first)) continue
    const gap = Math.abs(song.duration - length)
    const score = matched - 0.4 * unasked + (whole ? 0.2 : 0) + (whole && first ? 0.1 : 0) + (song.timed ? 0.15 : 0) + (length > 30 && gap < 10 ? 0.3 * (1 - gap / 10) : 0)
    const key = `${[...new Set(own)].join(' ')}|${[...new Set(artist)].sort().join(' ')}`
    copies.set(key, (copies.get(key) ?? 0) + 1)
    // The same song in another length is another recording, with other times.
    const same = groups.find((g) => g.key === key && Math.abs(g.song.duration - song.duration) <= 3)
    if (!same) groups.push({ song, key, score })
    else if (score > same.score) Object.assign(same, { song, score })
  }
  // A well-known song has many copies. Its other recordings leave room for the other songs.
  groups.sort((a, b) => b.score - a.score)
  const total = new Map(groups.map((g, i) => [g, g.score + 0.06 * Math.min(6, copies.get(g.key)!) - (groups.findIndex((x) => x.key === g.key) < i ? 0.4 : 0)]))
  return groups.sort((a, b) => total.get(b)! - total.get(a)!).map((g) => g.song)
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
