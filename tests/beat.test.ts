import { describe, expect, it } from 'vitest'
import { beatSeconds, DRUMS, drumSound, KITS, newBeat, parseBeat, renderBeat, resizeBeat, setStep } from '../src/studio/beat'
import { packProject, unpackProject } from '../src/studio/archive'
import { addAsset, addPattern, addClip, addTrack, changeBeat, moveClips, separatePattern, setTempo, splitClips, trimClip } from '../src/studio/edit'
import { patternOf, newId, newProject, newTrack, parseProject } from '../src/studio/model'
import { GROOVES, matchGroove, withGroove } from '../src/ui/presets'

const RATE = 48000
const loudest = (x: Float32Array, from = 0, to = x.length) => x.subarray(from, to).reduce((m, v) => Math.max(m, Math.abs(v)), 0)

describe('beat', () => {
  it('gives every drum a clean sound: no offset, no click at the end, no overload', () => {
    for (const kit of KITS) {
      for (const drum of DRUMS) {
        const sound = drumSound(kit, drum, RATE)
        expect(sound.every(Number.isFinite)).toBe(true)
        expect(loudest(sound)).toBeGreaterThan(0.1)
        expect(loudest(sound)).toBeLessThanOrEqual(0.81)
        expect(Math.abs(sound.at(-1)!)).toBeLessThan(1e-4)
        expect(Math.abs(sound.reduce((a, b) => a + b, 0) / sound.length)).toBeLessThan(0.02)
      }
    }
  })

  it('plays each step on time, again and again', () => {
    const beat = setStep(newBeat(), 'rim', 4, 1)
    expect(beatSeconds(beat, 120)).toBe(2)
    const out = renderBeat(beat, 120, 6, RATE)
    expect(out.length).toBe(6 * RATE)
    for (const bar of [0, 1, 2]) {
      const at = (bar * 2 + 0.5) * RATE
      expect(loudest(out, at - 4800, at)).toBe(0)
      expect(loudest(out, at, at + 480)).toBeGreaterThan(0.3)
    }
  })

  it('does not drift at a tempo that falls between samples', () => {
    const out = renderBeat(setStep(newBeat(), 'rim', 0, 1), 97, 200, RATE)
    const at = Math.round(80 * (240 / 97) * RATE)
    expect(loudest(out, at - 480, at)).toBe(0)
    expect(loudest(out, at, at + 480)).toBeGreaterThan(0.3)
  })

  it('swings every other step only', () => {
    const beat = { ...setStep(setStep(newBeat(), 'rim', 1, 1), 'rim', 8, 1), swing: 1 }
    const out = renderBeat(beat, 120, 2, RATE)
    expect(loudest(out, 0, RATE / 6 - 2)).toBe(0)
    expect(loudest(out, RATE / 6, RATE / 6 + 480)).toBeGreaterThan(0.3)
    expect(loudest(out, RATE, RATE + 480)).toBeGreaterThan(0.3)
  })

  it('stops the open hat when the closed one plays', () => {
    const open = setStep(newBeat(), 'open', 0, 1)
    const hat = setStep(newBeat(), 'hat', 1, 1)
    const both = renderBeat(setStep(open, 'hat', 1, 1), 120, 2, RATE)
    const alone = renderBeat(hat, 120, 2, RATE)
    const rest = both.map((v, i) => v - alone[i])
    expect(loudest(rest, 0, 0.12 * RATE)).toBeGreaterThan(0.05)
    expect(loudest(rest, 0.125 * RATE)).toBe(0)
  })

  it('repeats the pattern when it gets longer', () => {
    const beat = resizeBeat(setStep(newBeat(), 'kick', 3, 1), 32)
    expect(beat.rows.kick.steps[19]).toBe(1)
    expect(resizeBeat(beat, 16)).toEqual(setStep(newBeat(), 'kick', 3, 1))
  })

  it('survives saving, and damaged files', () => {
    const beat = { ...setStep(newBeat(32), 'clap', 30, 0.5), kit: 'dust' as const, swing: 0.4 }
    expect(parseBeat(JSON.parse(JSON.stringify(beat)))).toEqual(beat)
    expect(parseBeat(null)).toEqual(newBeat())
    expect(parseBeat({ length: 1e9, kit: '__proto__', rows: { kick: { steps: ['x', 9], level: -1 } } }).rows.kick.steps.slice(0, 3)).toEqual([0, 1, 0])
  })
})

describe('beats in a song', () => {
  const song = addPattern(newProject(), newTrack('Beat'), { beat: setStep(newBeat(), 'kick', 0, 1) })
  const [clip] = song.tracks[0].clips

  it('fills an empty song with eight patterns, or an existing one to its end', () => {
    expect(clip.duration).toBe(16)
    const other = addPattern(trimClip(song, clip.id, 'end', 9), newTrack('Other'), { beat: newBeat() })
    expect(other.tracks[1].clips[0].duration).toBe(10)
  })

  it('stays on the same bars when the tempo changes', () => {
    const slow = setTempo(moveClips(song, [clip.id], 4), 60)
    expect(slow.tracks[0].clips[0]).toMatchObject({ start: 8, duration: 32 })
    expect(setTempo(slow, 120).tracks[0].clips[0]).toMatchObject({ start: 4, duration: 16 })
  })

  it('leaves recordings alone when the tempo changes', () => {
    const voice = newTrack('Voice')
    const asset = { id: newId(), name: 'Take', type: 'audio/wav', duration: 5 }
    const mixed = addClip(addAsset(addTrack(song, voice), asset), voice.id, { assetId: asset.id, start: 3 })
    expect(setTempo(mixed, 90).tracks[1]).toBe(mixed.tracks[1])
  })

  it('can be dragged longer than it was', () => {
    const long = trimClip(song, clip.id, 'end', 100)
    expect(long.tracks[0].clips[0].duration).toBe(100)
    expect(long.assets[clip.assetId].duration).toBe(120)
  })

  it('gives a part its own variation', () => {
    const split = splitClips(song, [clip.id], 8)
    const varied = separatePattern(split, split.tracks[0].clips[1].id)
    const [a, b] = varied.tracks[0].clips
    const changed = changeBeat(varied, b.assetId, (x) => setStep(x, 'clap', 4, 1))
    expect(changed.assets[a.assetId].beat!.rows.clap.steps[4]).toBe(0)
    expect(changed.assets[b.assetId].beat!.rows.clap.steps[4]).toBe(1)
  })

  it('is saved as a pattern, without a file', async () => {
    expect(parseProject(JSON.parse(JSON.stringify(song)))).toEqual(song)
    const { file, missing } = await packProject(song, async () => undefined)
    expect(missing).toEqual([])
    const { project, audio } = await unpackProject(file)
    expect(audio.size).toBe(0)
    expect(patternOf(project, project.tracks[0])!.beat).toEqual(song.assets[clip.assetId].beat)
  })
})

describe('grooves', () => {
  it('are recognized, in any meter and length', () => {
    for (const groove of GROOVES) {
      expect(Object.values(groove.rows).every((r) => r.length === 16)).toBe(true)
      for (const perBar of [12, 16]) expect(matchGroove(withGroove(newBeat(2 * perBar), groove, perBar), perBar)).toBe(groove.name)
    }
  })
})
