import { describe, expect, it } from 'vitest'
import { packProject, repairSound, unpackProject } from '../src/studio/archive'
import * as edit from '../src/studio/edit'
import { newProject, newTrack } from '../src/studio/model'
import { zipFiles } from '../src/studio/zip'

const text = async (blob: Blob | null) => blob && (await blob.text())

describe('a project file kept in place of a sound (Safari)', () => {
  const inner = () =>
    zipFiles([
      { path: 'project.json', data: new Blob(['{}']) },
      { path: 'audio/one', data: new Blob(['first sound']) },
      { path: 'audio/two', data: new Blob(['second sound']) },
    ])

  it('gives each sound back', async () => {
    const whole = await inner()
    expect(await text(await repairSound(whole, 'one'))).toBe('first sound')
    expect(await text(await repairSound(whole, 'two'))).toBe('second sound')
  })

  it('also from an export that holds the whole file in every place', async () => {
    const whole = await inner()
    const exported = await zipFiles([
      { path: 'audio/one', data: whole },
      { path: 'audio/two', data: whole },
    ])
    expect(await text(await repairSound(exported, 'two'))).toBe('second sound')
  })

  it('opens a damaged export whose index points to wrong places', async () => {
    const track = newTrack('Voice')
    let project = edit.addAsset(edit.addTrack(newProject(), track), { id: 'a', name: 'Take', type: 'audio/wav', duration: 2 })
    project = edit.addClip(project, track.id, { id: 'c', assetId: 'a', start: 0 })
    const { file } = await packProject(project, async () => new Blob(['the real sound']))
    // Safari wrote the whole original file where the sound should be: the index no longer matches.
    const bytes = new Uint8Array(await file.arrayBuffer())
    const at = new TextDecoder('latin1').decode(bytes).indexOf('the real sound')
    const broken = new Blob([bytes.slice(0, at), file, bytes.slice(at + 'the real sound'.length)])
    const opened = await unpackProject(broken)
    expect(await text(opened.audio.get('a')!)).toBe('the real sound')
  })

  it('leaves a real sound and an unknown name alone', async () => {
    expect(await repairSound(new Blob(['RIFF....']), 'one')).toBeNull()
    expect(await repairSound(await inner(), 'three')).toBeNull()
  })
})
