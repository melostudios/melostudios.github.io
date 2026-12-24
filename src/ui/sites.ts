import { mark } from '../i18n'
import { webAddress } from '../studio/credit'
import { LONGEST_VALUE, type Setting, type Settings } from '../studio/markdown'

export interface Site { name: string; url: string; note?: string }

/** The first three are shown from the start, the others are suggestions. */
export const SITES: Site[] = [
  { name: 'ccMixter', url: 'https://ccmixter.org/', note: mark('Made for remixing, good for singing over') },
  { name: 'Jamendo', url: 'https://www.jamendo.com/', note: mark('Complete songs. Some do not allow changes (ND)') },
  { name: 'Freesound', url: 'https://freesound.org/', note: mark('Sounds and loops') },
  { name: 'Openverse', url: 'https://openverse.org/', note: mark('Searches several free collections at once') },
  { name: 'Free Music Archive', url: 'https://freemusicarchive.org/', note: mark('Complete songs, all styles') },
  { name: 'OpenGameArt', url: 'https://opengameart.org/', note: mark('Music and loops made for games') },
]
export const MAX_SITES = 50
const MUSIC_SITES = 'Music sites'

/** The list as one line of the settings file: "ccMixter https://ccmixter.org/; My site https://example.com/". */
export function writeSites(sites: Site[]): string {
  let line = ''
  for (const { name, url } of sites.slice(0, MAX_SITES)) {
    const next = `${line && `${line}; `}${name.replace(/[;\s]+/g, ' ').trim()} ${url}`.trim()
    if (next.length <= LONGEST_VALUE) line = next // Never half an address.
  }
  return line
}

/** People can write this line: what is not a web address is left out. */
export function readSites(line: string): Site[] {
  const sites = new Map<string, Site>()
  for (const entry of line.split(/;(?:\s+|$)/)) {
    const [, name, address] = /^(.*?)\s*(\S+)$/.exec(entry.trim()) ?? []
    addSite(sites, name, address)
  }
  return [...sites.values()].slice(0, MAX_SITES)
}

/** The list that the browser alone used to keep. */
export function parseSites(stored: string | null): Site[] {
  try {
    const list: unknown = JSON.parse(stored ?? '')
    if (!Array.isArray(list)) throw new Error()
    const sites = new Map<string, Site>()
    for (const site of list as (Partial<Site> | null)[]) addSite(sites, site?.name, site?.url)
    return [...sites.values()].slice(0, MAX_SITES)
  } catch {
    return SITES.slice(0, 3)
  }
}

function addSite(sites: Map<string, Site>, name: unknown, address: unknown) {
  const url = webAddress(address)
  if (url && !sites.has(url)) sites.set(url, SITES.find((s) => s.url === url) ?? { name: String(name || new URL(url).hostname).slice(0, 60), url })
}

function firstSites(): Site[] {
  try {
    return parseSites(localStorage.getItem('melo:music-sites'))
  } catch {
    return parseSites(null) // Private browsing.
  }
}

export const sitesIn = (settings: Settings): Site[] => {
  const line = settings[MUSIC_SITES]
  return line === undefined ? firstSites() : readSites(line)
}
export const sitesSettings = (sites: Site[]): Settings => ({ [MUSIC_SITES]: writeSites(sites) })

/** For the settings file, which starts with the list the browser had. */
export const sitesSetting = (): Setting => ({
  name: MUSIC_SITES, value: writeSites(firstSites()), choices: 'The name and the web address of each site, with a semicolon between two sites',
})
