import { mark } from '../i18n'
import type { Credit } from '../studio/credit'

/** Music served with the studio. Sources and licenses are in `public/music/README.md`. */
export interface Piece { file: string; about: string; credit: Credit }

const beat = (file: string, title: string, length: string): Piece => ({
  file, about: length,
  credit: { title, author: 'Loyalty Freak Music', license: 'cc0', version: '1.0', url: 'https://archive.org/details/LoyaltyFreakMusic-INSTRUMENTALRBBEATSTOSINGORRAPON' },
})
const drums = (number: number): Piece => ({
  file: `modular-drums-${number}`, about: mark('Loop, 8 bars at 127 BPM'),
  credit: { title: `Modular Drums ${number}`, author: 'Chris Beckstrom', license: 'by', version: '4.0', url: 'https://archive.org/details/beckstrom-modular-drum-loops-1' },
})

export const MUSIC: Piece[] = [
  beat('sunglasses', 'Sunglasses', '2:50'),
  beat('friend-to-friend', 'Friend to Friend', '2:43'),
  beat('dirty-shoes-blues', 'Dirty Shoes Blues', '3:04'),
  beat('talk-to-me', 'Talk to Me', '3:24'),
  beat('walking-shoes', 'Walking Shoes', '2:47'),
  beat('summer-pride', 'Summer Pride', '2:53'),
  drums(12),
  drums(19),
]
