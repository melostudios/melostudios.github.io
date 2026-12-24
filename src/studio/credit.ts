import type { Project } from './model'

/** Where a piece of music made by somebody else comes from, and what its author allows. */
export interface Credit {
  title: string
  author: string
  license: License
  /** Version of the license, such as '4.0', or '' when the artist does not know. */
  version: string
  /** Page the music was downloaded from, or ''. */
  url: string
}

/** `path` is the address of the license on creativecommons.org. */
export const LICENSES = {
  cc0: { name: 'CC0', path: 'publicdomain/zero', summary: 'Publish freely, even for money. No credit needed.' },
  by: { name: 'CC BY', path: 'licenses/by', summary: 'Publish, even for money, if you credit the author.' },
  'by-nc': { name: 'CC BY-NC', path: 'licenses/by-nc', summary: 'Publish if you credit the author, but never make money with it.' },
  'by-sa': { name: 'CC BY-SA', path: 'licenses/by-sa', summary: 'Publish, even for money, if you credit the author and share your song under the same license.' },
  'by-nc-sa': { name: 'CC BY-NC-SA', path: 'licenses/by-nc-sa', summary: 'Publish if you credit the author, share your song under the same license and never make money with it.' },
  'by-nd': { name: 'CC BY-ND', path: 'licenses/by-nd', summary: 'Do not publish: the author does not allow changes, and singing over it is one.' },
  'by-nc-nd': { name: 'CC BY-NC-ND', path: 'licenses/by-nc-nd', summary: 'Do not publish: the author does not allow changes, and singing over it is one.' },
  other: { name: 'Another license, or not sure', path: '', summary: 'Ask the author before you publish.' },
} as const
export type License = keyof typeof LICENSES
export const VERSIONS = ['4.0', '3.0', '2.5', '2.0', '1.0']

/** Accepts a link typed by somebody or read from a file, and returns '' unless it leads to a web page. */
export function webAddress(value: unknown): string {
  if (typeof value !== 'string') return ''
  const typed = value.trim()
  if (!typed || typed.length > 2000) return ''
  try {
    const url = new URL(typed.includes('://') ? typed : `https://${typed}`)
    // A name before an @ can disguise the real address.
    return /^https?:$/.test(url.protocol) && url.hostname.includes('.') && !url.username && !url.password ? url.href : ''
  } catch {
    return ''
  }
}

// On one line, so that a file cannot add lines of its own to the credits.
const line = (v: unknown) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim().slice(0, 200) : '')

/** Reads a credit from an untrusted file. An unknown license is never taken for a permission. */
export function parseCredit(raw: unknown): Credit | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const c = raw as Record<string, unknown>
  const license = typeof c.license === 'string' && Object.hasOwn(LICENSES, c.license) ? (c.license as License) : 'other'
  return {
    title: line(c.title) || 'Untitled',
    author: line(c.author),
    license,
    version: license === 'cc0' ? '1.0' : license !== 'other' && VERSIONS.includes(c.version as string) ? (c.version as string) : '',
    url: webAddress(c.url),
  }
}

/** Finds a Creative Commons license in the text that a downloaded file carries. */
export function licenseIn(text: string): Pick<Credit, 'license' | 'version'> | undefined {
  const found = /creativecommons\.org\/(publicdomain\/zero|licenses\/[a-z-]+)\/(\d\.\d)/i.exec(text)
  if (!found) return undefined
  const license = (Object.keys(LICENSES) as License[]).find((l) => LICENSES[l].path === found[1].toLowerCase())
  return license && { license, version: VERSIONS.includes(found[2]) ? found[2] : '' }
}

/** Credits of the music on the timeline. `heard` leaves out what a mix would not contain. */
export function creditsOf(p: Project, heard: (track: Project['tracks'][number]) => boolean = () => true): Credit[] {
  const found = new Map<string, Credit>()
  for (const { assetId } of p.tracks.filter(heard).flatMap((t) => t.clips)) {
    const credit = p.assets[assetId]?.credit
    if (credit) found.set(JSON.stringify(credit), credit)
  }
  return [...found.values()]
}

/** What the artist must respect to publish a song made with this music, the strictest first. */
export function conditions(credits: Credit[]): string[] {
  const names = (test: (l: License) => boolean) => credits.filter((c) => test(c.license)).map((c) => `“${c.title}”`).join(', ')
  const has = (part: string) => (l: License) => l.split('-').includes(part)
  const changes = names(has('nd'))
  const unknown = names((l) => l === 'other')
  const money = names(has('nc'))
  const share = [...new Set(credits.map((c) => c.license).filter(has('sa')))]
  const credit = names(has('by'))
  // A song has one license: "BY-SA" allows sales, which any "NC" music forbids.
  const clash = share.includes('by-sa') && money
  return [
    changes && `Do not publish this song: the license of ${changes} does not allow changes.`,
    unknown && `Ask the author before you publish: the license of ${unknown} is not known.`,
    clash && `Do not publish this song without asking the authors: the licenses of ${names(has('sa'))} and ${money} do not go together.`,
    money && `Do not make money with this song: ${money} is for non-commercial use only.`,
    !clash && share.length > 0 && `Publish your song under ${LICENSES[share[0]].name} too, because of ${names(has('sa'))}.`,
    credit && `Credit the authors where you publish: ${credit}.`,
  ].filter((c) => typeof c === 'string' && c !== '') as string[]
}

/** Ready to paste under a published song. */
export function creditsText(credits: Credit[]): string {
  return credits.map((c) => {
    const { name, path } = LICENSES[c.license]
    const license = !path ? 'license to check' : c.version ? `${name} ${c.version} (https://creativecommons.org/${path}/${c.version}/)` : `${name}, version on the source page`
    return `“${c.title}” by ${c.author || 'unknown author'}, ${license}${c.url && `, ${c.url}`}. Changes were made.`
  }).join('\n')
}

/** For the file that goes with the separate tracks. */
export function creditsFile(credits: Credit[], people: string[] = []): Blob {
  const by = people.length ? `Made by\n\n${people.map((name) => `- ${name}\n`).join('')}` : ''
  const music = credits.length ? `Music by other authors\n\n${creditsText(credits)}\n\nTo publish\n\n${conditions(credits).map((c) => `- ${c}\n`).join('')}` : ''
  return new Blob([[by, music].filter(Boolean).join('\n')], { type: 'text/plain' })
}
