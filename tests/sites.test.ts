import { afterEach, describe, expect, it, vi } from 'vitest'
import { readSettings, writeSettings } from '../src/studio/markdown'
import { parseSites, readSites, SITES, sitesIn, sitesSetting, sitesSettings, writeSites } from '../src/ui/sites'

const mine = { name: 'Beats, by Ana', url: 'https://example.com/beats?a=1;b' }
afterEach(() => vi.unstubAllGlobals())

describe('music sites', () => {
  it('are one line of the settings file, and come back the same', () => {
    const sites = [SITES[0], mine, SITES[4]]
    const file = writeSettings(undefined, sitesSettings(sites))
    expect(file).toContain('- Music sites: ccMixter https://ccmixter.org/; Beats, by Ana https://example.com/beats?a=1;b; Free Music Archive https://freemusicarchive.org/\n')
    expect(sitesIn(readSettings(file))).toEqual(sites)
    expect(sitesIn(readSettings(writeSettings(file, sitesSettings([]))))).toEqual([])
  })
  it('can be written by hand, and only lead to web pages', () => {
    expect(readSites('example.com ;  My loops   http://loops.example/ ; Bad javascript:alert(1); Bank https://bank.com@evil.com; nothing;; Again https://example.com;')).toEqual([
      { name: 'example.com', url: 'https://example.com/' }, { name: 'My loops', url: 'http://loops.example/' },
    ])
    expect(readSites(Array.from({ length: 200 }, (_, i) => `s${i}.example`).join('; '))).toHaveLength(50)
  })
  it('never keep a name that adds a site, or half an address', () => {
    expect(readSites(writeSites([{ name: 'A; evil.example\n', url: mine.url }]))).toEqual([{ name: 'A evil.example', url: mine.url }])
    const long = { name: 'Long', url: `https://example.com/${'x'.repeat(1900)}` }
    const many = [1, 2, 3].map((n) => ({ ...long, url: long.url + n }))
    expect(readSites(readSettings(writeSettings(undefined, sitesSettings(many)))['Music sites'])).toEqual(many.slice(0, 2))
  })
  it('start with the list that the browser kept, until the settings have one', () => {
    expect(sitesIn({})).toEqual(SITES.slice(0, 3))
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify([SITES[1], mine]) })
    expect(sitesIn({})).toEqual([SITES[1], mine])
    expect(readSites(sitesSetting().value)).toEqual([SITES[1], mine])
    expect(sitesIn({ 'Music sites': '' })).toEqual([])
  })
  it('checks what the browser kept', () => {
    expect(parseSites('[]')).toEqual([])
    expect(parseSites('{"a":1}')).toHaveLength(3)
    expect(parseSites(JSON.stringify([null, { name: 'Bad', url: 'javascript:alert(1)' }, { url: 'https://example.com' }]))).toEqual([{ name: 'example.com', url: 'https://example.com/' }])
  })
})
