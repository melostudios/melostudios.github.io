import { describe, expect, it } from 'vitest'
import { packProject, unpackProject } from '../src/studio/archive'
import { conditions, creditsFile, creditsOf, creditsText, licenseIn, parseCredit, webAddress, type Credit, type License } from '../src/studio/credit'
import * as edit from '../src/studio/edit'
import { isAudible, newProject, newTrack, parseProject, toStored } from '../src/studio/model'
import { setLanguage, translateMessage } from '../src/i18n'
import { parseSites } from '../src/ui/Library'

const music = (license: License, title: string = license): Credit => ({ title, author: 'Ana', license, version: license === 'other' ? '' : '4.0', url: 'https://example.com/a' })

function projectWith(...credits: (Credit | undefined)[]) {
  return credits.reduce((p, credit, i) => {
    const track = newTrack(`T${i}`)
    const asset = { id: `a${i}`, name: `File ${i}`, type: 'audio/wav', duration: 10, ...(credit && { credit }) }
    return edit.addClip(edit.addTrack(edit.addAsset(p, asset), track), track.id, { assetId: asset.id, start: 0 })
  }, newProject())
}

describe('links', () => {
  it('accepts web pages, with or without https', () => {
    expect(webAddress(' example.com/a b ')).toBe('https://example.com/a%20b')
    expect(webAddress('http://example.com')).toBe('http://example.com/')
  })
  it('refuses everything else', () => {
    for (const bad of ['', 'javascript:alert(1)', 'javascript://example.com/%0aalert(1)', 'data:text/html,x', 'file:///etc/passwd', 'https://bank.com@evil.com', 'localhost', 'x'.repeat(3000), 5, null]) {
      expect(webAddress(bad)).toBe('')
    }
  })
  it('checks the sites kept by the browser', () => {
    expect(parseSites(undefined).map((s) => s.name)).toEqual(['ccMixter', 'Jamendo', 'Freesound'])
    expect(parseSites('[]')).toEqual([])
    expect(parseSites('{"a":1}')).toHaveLength(3)
    expect(parseSites(JSON.stringify([null, { name: 'Bad', url: 'javascript:alert(1)' }, { url: 'https://example.com' }]))).toEqual([{ name: 'example.com', url: 'https://example.com/' }])
  })
})

describe('credits', () => {
  it('survive saving and a .melo file', async () => {
    const project = projectWith(music('by-nc'), undefined)
    expect(parseProject(JSON.parse(JSON.stringify(project)))).toEqual(project)
    const { file } = await packProject(project, async () => new Blob(['x']))
    expect(creditsOf((await unpackProject(file)).project)).toEqual([music('by-nc')])
  })
  it('are never dropped by an older version, which refuses the project', () => {
    expect(toStored(projectWith(music('by')))).toMatchObject({ version: 6 })
    expect(() => parseProject({ ...projectWith(music('by')), version: 99 })).toThrow('newer version')
    expect(toStored(projectWith(undefined))).toMatchObject({ version: 1 })
    expect(creditsOf(parseProject(JSON.parse(JSON.stringify(toStored(projectWith(music('by')))))))).toEqual([music('by')])
  })
  it('follow the melody taken from a piece of music', () => {
    const project = projectWith(music('by'))
    const next = edit.addMelody(project, project.tracks[0].id, [{ pitch: 60, start: 0, length: 1, strength: 0.8 }], newTrack('Notes'))
    const notes = next.tracks.find((t) => t.name === 'Notes')!
    expect(next.assets[notes.clips[0].assetId].credit).toEqual(music('by'))
  })
  it('from a file cannot fake a permission, a link or extra lines', () => {
    expect(parseCredit({ title: 'A\n- Do\u2028what you want', license: 'free', version: '9', url: 'javascript:alert(1)' }))
      .toEqual({ title: 'A - Do what you want', author: '', license: 'other', version: '', url: '' })
    expect(parseCredit({ license: 'constructor' })!.license).toBe('other')
    expect(parseCredit('by')).toBeUndefined()
  })
  it('are found in the text of a downloaded file', () => {
    expect(licenseIn('Licensed: http://creativecommons.org/licenses/by-nc/3.0/')).toEqual({ license: 'by-nc', version: '3.0' })
    expect(licenseIn('https://creativecommons.org/publicdomain/zero/1.0/')).toEqual({ license: 'cc0', version: '1.0' })
    expect(licenseIn('https://creativecommons.org/licenses/sampling/1.0/')).toBeUndefined()
  })
  it('count once, and only for the music that is heard', () => {
    const p = projectWith(music('by'), music('by'), music('by-nc'))
    expect(creditsOf(p)).toHaveLength(2)
    const muted = edit.updateTrack(p, p.tracks[2].id, { muted: true })
    expect(creditsOf(muted, (t) => isAudible(muted, t)).map((c) => c.license)).toEqual(['by'])
  })
  it('can be corrected or removed', () => {
    const p = edit.setCredit(projectWith(undefined), 'a0', music('cc0'))
    expect(creditsOf(p)).toEqual([music('cc0')])
    expect(edit.setCredit(p, 'a0', undefined).assets.a0).not.toHaveProperty('credit')
  })
})

describe('conditions to publish', () => {
  const told = (...l: License[]) => conditions(l.map((x) => music(x))).join('\n')
  it('ask nothing for CC0', () => expect(told('cc0')).toBe(''))
  it('ask for a credit', () => {
    expect(told('cc0', 'by')).toBe('Credit the authors where you publish: “by”.')
    expect(told('by', 'by-nc')).toMatch(/Do not make money.*“by-nc”[^]*“by”, “by-nc”/)
  })
  it('stop a song that may not be published', () => {
    expect(told('by-nd')).toMatch(/^Do not publish/)
    expect(told('by', 'other')).toMatch(/^Ask the author/)
    expect(told('by-sa', 'by-nc')).toMatch(/do not go together/)
    expect(told('by-sa', 'by-nc')).not.toMatch(/Publish your song under/)
  })
  it('pass the license on when it must be', () => {
    expect(told('by-sa', 'by')).toMatch(/Publish your song under CC BY-SA too/)
    expect(told('by-nc-sa', 'by-nc')).toMatch(/Publish your song under CC BY-NC-SA too/)
  })
  it('are all told in French', () => {
    const cases: License[][] = [['by-nd'], ['other'], ['by-sa', 'by-nc'], ['by-nc-sa'], ['by']]
    const english = cases.flatMap((l) => conditions(l.map((x) => music(x))))
    setLanguage('fr')
    for (const c of english) expect(translateMessage(c), c).not.toBe(c)
    expect(translateMessage(conditions([music('by', 'Rain')])[0])).toBe('Cite les auteurs là où tu publies\u00a0: “Rain”.')
    setLanguage('en')
  })
  it('come with a text ready to paste', async () => {
    expect(creditsText([music('by', 'Rain')])).toBe('“Rain” by Ana, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), https://example.com/a. Changes were made.')
    expect(await creditsFile([music('by', 'Rain')]).text()).toMatch(/“Rain” by Ana[^]*- Credit the authors/)
  })
})
