import type { Credit } from '../studio/credit'

/** Music served with the studio. Sources and licenses are in `public/music/README.md`. */
export interface Piece { file: string; about: string; credit: Credit }

const FMA = 'https://freemusicarchive.org/music'
const ketsa = (file: string, title: string, length: string): Piece => ({
  file, about: length,
  credit: { title, author: 'Ketsa', license: 'by', version: '4.0', url: `${FMA}/Ketsa/cc-by-free-to-use-for-anything/${file}/` },
})
const holizna = (file: string, title: string, length: string, album: string): Piece => ({
  file, about: length,
  credit: { title, author: 'HoliznaCC0', license: 'cc0', version: '1.0', url: `${FMA}/holiznacc0/${album}/${file}/` },
})

export const MUSIC: Piece[] = [
  ketsa('my-deal', 'My Deal', '3:10'),
  ketsa('that-feeling', 'That Feeling', '3:07'),
  ketsa('too-fly', 'Too Fly', '3:06'),
  ketsa('toronto', 'Toronto', '3:04'),
  ketsa('soul-trap', 'Soul Trap', '2:59'),
  ketsa('turning-up', 'Turning Up', '2:58'),
  holizna('i-need-you', 'I Need You', '3:25', 'be-happy-with-who-you-are'),
  holizna('endless-grind', 'Endless Grind', '3:56', 'city-slacker'),
]
