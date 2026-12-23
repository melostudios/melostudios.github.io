import { describe, expect, it } from 'vitest'
import { newBeat } from '../src/studio/beat'
import * as edit from '../src/studio/edit'
import { newProject, newTrack } from '../src/studio/model'
import { isOurSummary, isSettingsFile, readSettings, summarize, writeSettings } from '../src/studio/markdown'
import { addNotes, newPart } from '../src/studio/notes'
import { deviceName } from '../src/studio/studio'

describe('settings file', () => {
  it('can be read again, and keeps what people write in it', () => {
    const first = writeSettings(undefined, { Look: 'Minimal', Microphone: 'Solo: 4th Gen' })
    expect(isSettingsFile(first)).toBe(true)
    expect(readSettings(first)).toEqual({ Look: 'Minimal', Microphone: 'Solo: 4th Gen' })
    const edited = first.replace('- Look: Minimal', '- Look:   Wave  \n- My own note: hello\nBuy strings!').replaceAll('\n', '\r\n')
    expect(readSettings(edited)).toMatchObject({ Look: 'Wave', 'My own note': 'hello' })
    const next = writeSettings(edited, { Look: 'Reel', Output: '' })
    expect(readSettings(next)).toEqual({ Look: 'Reel', 'My own note': 'hello', Microphone: 'Solo: 4th Gen', Output: '' })
    expect(next).toContain('Buy strings!')
  })

  it('always holds every setting, explained, without touching what is there', () => {
    const all = [{ name: 'Look', value: 'Minimal', choices: ['Minimal', 'Wave'] }, { name: 'Output', value: 'Default', choices: 'Default, or a name' }]
    const empty = writeSettings(undefined, {})
    for (const text of [undefined, empty]) {
      const full = writeSettings(text, {}, all)
      expect(readSettings(full)).toEqual({ Look: 'Minimal', Output: 'Default' })
      expect(full).toContain('| Look | Minimal, Wave |\n| Output | Default, or a name |\n')
      expect(writeSettings(full, {}, all)).toBe(full)
    }
    const mine = `${empty}* Look :   wave\nBuy strings!`.replaceAll('\n', '\r\n')
    const completed = writeSettings(mine, {}, all)
    expect(completed).toContain('* Look :   wave\r\n- Output: Default\r\nBuy strings!\r\n')
    expect(readSettings(completed)).toEqual({ Look: 'wave', Output: 'Default' })
    const later = writeSettings(completed, { Look: 'Minimal' }, [...all, { name: 'New', value: 'a', choices: ['a', 'b'] }])
    expect(readSettings(later)).toEqual({ Look: 'Minimal', Output: 'Default', New: 'a' })
    expect(later.match(/What you can write/g)).toHaveLength(1)
    expect(later).toContain('| New | a, b |')
  })

  it('survives anything', () => {
    for (const text of ['', '- : x', '- a', '- __proto__: x\n- constructor: y', '\u0000\ud800', '- x:'.repeat(50000)]) expect(() => readSettings(text)).not.toThrow()
    expect(Object.keys(readSettings(Array.from({ length: 500 }, (_, i) => `- n${i}: v`).join('\n')))).toHaveLength(100)
    expect(readSettings(writeSettings(undefined, { 'a:b\nc': 'one\n- Look: two' }))).toEqual({ 'a b c': 'one - Look: two' })
  })
})

describe('project summary', () => {
  const song = () => {
    let p = edit.addAsset(edit.addTrack(newProject('My *song*'), newTrack('Lead | voice\n# x')), { id: 'a', name: 'Take <1>', type: 'audio/wav', duration: 70 })
    const [t] = p.tracks
    p = edit.addClip(p, t.id, { assetId: 'a', start: 1.5, duration: 60 })
    return edit.updateTrack(p, t.id, { gain: 0.5, pan: -0.3, tune: { ...t.tune, on: true, key: 2, scale: 'minor' } })
  }

  it('says what is in the song', () => {
    const text = summarize(song())
    for (const part of ['# My \\*song\\*\n', '### 1. Lead \\| voice \\# x\n', '120 BPM', 'Key: D minor', '-6.0 dB, 30 % left', 'pitch correction (D minor, 100 %)', '0:01.5 to 1:01.5: Take \\<1\\>']) {
      expect(text).toContain(part)
    }
  })

  it('names the beats and the instruments', () => {
    let p = edit.addPattern(newProject(), newTrack('Drums'), { beat: newBeat() })
    p = edit.addPattern(p, newTrack('Piano'), { part: addNotes(newPart(), [{ pitch: 60, start: 0, length: 1, strength: 1 }]) })
    expect(summarize(p)).toContain('- Plays: beat machine, punch kit\n')
    expect(summarize(p)).toContain('- Plays: keys, 1 note\n')
  })

  it('knows whether somebody has changed it', () => {
    const text = summarize(song())
    expect(isOurSummary(text)).toBe(true)
    expect(isOurSummary(text.replaceAll('\n', '\r\n'))).toBe(true)
    expect(isOurSummary(text.replace('120', '121'))).toBe(false)
    expect(isOurSummary(`${text}\nMy notes`)).toBe(false)
    expect(isOurSummary('# My song')).toBe(false)
  })
})

it('recognises a device whatever the browser adds to its name', () => {
  expect(deviceName('Default - Scarlett Solo 4th Gen (1235:8218)')).toBe('Scarlett Solo 4th Gen')
  expect(deviceName('MacBook Pro Microphone (Built-in)')).toBe('MacBook Pro Microphone (Built-in)')
})
