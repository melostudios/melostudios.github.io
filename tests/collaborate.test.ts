import { describe, expect, it } from 'vitest'
import { creditsFile } from '../src/studio/credit'
import * as edit from '../src/studio/edit'
import { senderOf } from '../src/studio/merge'
import { contributorsOf, newProject, newTrack, parseProject, toStored } from '../src/studio/model'

const song = edit.addTrack(edit.addTrack(newProject(), { ...newTrack('Voice'), id: 'v' }), { ...newTrack('Guitar'), id: 'g', author: 'Léa' })

describe('a song made by several people', () => {
  const signed = edit.signTracks(song, 'Sam')
  const kept = edit.addContribution(signed, 'Léa', ['g'], 1000)

  it('puts a name only on the tracks that have none', () => {
    expect(signed.tracks.map((t) => t.author)).toEqual(['Sam', 'Léa'])
    expect(edit.signTracks(signed, 'Max')).toBe(signed)
  })

  it('keeps names and history, in a format older pages refuse', () => {
    expect(toStored(song).version).toBe(11)
    expect(toStored(newProject()).version).toBe(1)
    const read = parseProject(JSON.parse(JSON.stringify(toStored(kept))))
    expect(read.history).toEqual([{ name: 'Léa', at: 1000, tracks: ['Guitar'] }])
    expect(read.tracks.map((t) => t.author)).toEqual(['Sam', 'Léa'])
    expect(contributorsOf(read)).toEqual(['Sam', 'Léa'])
  })

  it('finds who sent tracks, apart from yourself', () => {
    expect(senderOf(signed, ['v', 'g'], 'Sam')).toBe('Léa')
    expect(senderOf(signed, ['v'], 'Sam')).toBeUndefined()
  })

  it('names everybody in the credits', async () => {
    expect(await creditsFile([], ['Sam', 'Léa']).text()).toBe('Made by\n\n- Sam\n- Léa\n')
  })
})
