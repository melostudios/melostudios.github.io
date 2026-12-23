import { describe, expect, it } from 'vitest'
import { newProject, newTrack, parseProject } from '../src/studio/model'
import { dbToGain, dbToTravel, formatBar, formatDb, formatPan, formatTime, gainToDb, MIN_DB, travelToDb } from '../src/ui/format'
import { trackIcon } from '../src/ui/icons'
import { interfaceSettings, readLanguage } from '../src/ui/preferences'
import { appearanceSettings, LOOKS, readAppearance, textOn } from '../src/ui/look'
import { stepAside } from '../src/ui/stage'
import {
  compressor, compressorAmount, echoAmount, echoMix, gate, gateAmount, matchStyle, STYLES, tappedTempo, unit, unitAmount, withTempo,
} from '../src/ui/presets'

describe('faders', () => {
  it('converts between travel and level both ways', () => {
    for (const db of [-40, -12, 0, 6]) expect(travelToDb(dbToTravel(db))).toBeCloseTo(db)
  })
  it('is silent at the bottom', () => {
    expect(dbToGain(MIN_DB)).toBe(0)
    expect(formatDb(0)).toBe('−∞')
    expect(dbToTravel(gainToDb(0))).toBe(0)
  })
  it('writes levels and pan in plain words', () => {
    expect(formatDb(1)).toBe('0.0')
    expect(formatDb(2)).toBe('+6.0')
    expect(formatPan(-0.5)).toBe('50 % left')
    expect(formatPan(0)).toBe('Center')
  })
})

describe('clock', () => {
  it('shows minutes and tenths', () => {
    expect(formatTime(0)).toBe('0:00.0')
    expect(formatTime(59.96)).toBe('0:59.9')
    expect(formatTime(75.3)).toBe('1:15.3')
  })
  it('counts bars and beats from one', () => {
    expect(formatBar(0, 120, 4)).toBe('1.1')
    expect(formatBar(2.5, 120, 4)).toBe('2.2')
    expect(formatBar(1.5, 120, 3)).toBe('2.1')
  })
})

describe('voice styles', () => {
  it('recognizes an untouched style, even after saving', () => {
    for (const style of STYLES) {
      const track = { ...newTrack('Voice'), effects: style.effects }
      const [saved] = parseProject(JSON.parse(JSON.stringify({ ...newProject(), tracks: [track] }))).tracks
      expect(matchStyle(saved.effects, 120)).toBe(style.name)
    }
  })
  it('tells apart two sounds that differ by a single effect', () => {
    const [style] = STYLES
    expect(matchStyle({ ...style.effects, delay: { ...style.effects.delay, on: true } }, 120)).toBeUndefined()
  })
  it('reads every knob back, and switches the effect off at zero', () => {
    for (const amount of [0, 33, 100]) {
      expect(compressorAmount(compressor(amount))).toBe(amount)
      expect(gateAmount(gate(amount))).toBe(amount)
      expect(unitAmount(unit(amount))).toBe(amount)
      expect(echoAmount({ seconds: 0.3, feedback: 0.3, ...echoMix(amount) })).toBe(amount)
    }
    expect(gate(0).on || compressor(0).on || unit(0).on || echoMix(0).on).toBe(false)
  })
})

describe('track icons', () => {
  it('guesses from the name until somebody picks one', () => {
    expect(trackIcon({ name: 'Lead vocal' })).toBe('voice')
    expect(trackIcon({ name: 'Bass' })).toBe('bass')
    expect(trackIcon({ name: 'My song' })).toBe('audio')
    expect(trackIcon({ name: 'Bass', icon: 'keys' })).toBe('keys')
    expect(trackIcon({ name: 'Bass', icon: 'constructor' })).toBe('bass')
  })
  it('keeps the choice in the project and refuses anything odd', () => {
    const load = (icon: unknown) =>
      parseProject(JSON.parse(JSON.stringify({ ...newProject(), tracks: [{ ...newTrack('A'), icon }] }))).tracks[0].icon
    expect(load('guitar')).toBe('guitar')
    expect(load('<b>')).toBeUndefined()
  })
})

describe('tempo', () => {
  it('is found from taps, once there are enough of them', () => {
    expect(tappedTempo([0, 500, 1000])).toBeNull()
    expect(tappedTempo([0, 490, 1010, 1500])).toBe(120)
  })
  it('keeps the voice style recognizable when it changes', () => {
    const dream = STYLES.find((s) => s.name === 'Dream')!
    const project = { ...newProject(), tracks: [{ ...newTrack('Voice', 0), effects: dream.effects }] }
    const next = withTempo(project, 93)
    expect(matchStyle(next.tracks[0].effects, 93)).toBe('Dream')
  })
  it('keeps echoes on the beat', () => {
    const project = { ...newProject(), tempo: 120, tracks: [newTrack('Voice', 0), newTrack('Free', 1)] }
    project.tracks[0].effects.delay.seconds = 0.5
    project.tracks[1].effects.delay.seconds = 0.33
    expect(withTempo(project, 60).tracks.map((t) => t.effects.delay.seconds)).toEqual([1, 0.33])
  })
})

describe('stage', () => {
  const room = { width: 1000, height: 700 }
  const crowd = Array.from({ length: 10 }, (_, i) => ({ id: `${i}`, x: 500, y: 400 }))
  it('shows every track, even ten at the same spot', () => {
    const at = [...stepAside(crowd, new Map(), room).values()]
    expect(at[0]).toEqual({ dx: 0, dy: 0 })
    at.forEach((a, i) => at.slice(i + 1).forEach((b) => expect(Math.hypot(a.dx - b.dx, a.dy - b.dy)).toBeGreaterThan(88)))
  })
  it('never moves a circle that already has a place', () => {
    const first = stepAside(crowd, new Map(), room)
    const others = new Map([...first].filter(([id]) => id !== '0'))
    const next = stepAside(crowd.map((s) => (s.id === '0' ? { ...s, x: 200 } : s)), others, room)
    for (const [id, offset] of others) expect(next.get(id)).toEqual(offset)
    expect(next.get('0')).toEqual({ dx: 0, dy: 0 })
  })
})

it('writes on every track color in a color that can be read', () => {
  const light = (hex: string) => [0.2126, 0.7152, 0.0722].reduce((sum, k, i) => {
    const v = parseInt((hex.length === 4 ? hex.replace(/\w/g, '$&$&') : hex).slice(1 + 2 * i, 3 + 2 * i), 16) / 255
    return sum + k * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  }, 0)
  for (const { dark, light: day } of Object.values(LOOKS)) for (const color of [...dark, ...day]) {
    const [a, b] = [light(color), light(textOn(color))].sort((x, y) => y - x)
    expect((a + 0.05) / (b + 0.05), color).toBeGreaterThan(4.5)
  }
})

describe('settings file', () => {
  const night = { look: 'reel', mode: 'dark', icons: 'dots' } as const
  const day = { look: 'minimal', mode: 'light', icons: 'solid' } as const
  it('writes the appearance in words, and reads it back', () => {
    expect(appearanceSettings(night)).toEqual({ 'Day or night': 'Night', Look: 'Reel', 'Track icons': 'Dots' })
    expect(readAppearance(appearanceSettings(night), day)).toEqual(night)
  })
  it('forgives what was typed by hand', () => {
    expect(readAppearance({ 'Day or night': ' night ', Look: 'constructor', 'Track icons': '' }, day)).toEqual({ ...day, mode: 'dark' })
    expect(readAppearance({}, day)).toBe(day)
  })

  it('has every setting ready for the file, with a value that can be written', () => {
    const all = interfaceSettings()
    expect(all.map(({ name }) => name)).toEqual(['Language', 'Day or night', 'Look', 'Track icons'])
    for (const { value, choices } of all) expect(choices).toContain(value)
    expect(['Français', ' french', 'FR', 'English', 'klingon', '', undefined].map(readLanguage)).toEqual(['fr', 'fr', 'fr', 'en', undefined, undefined, undefined])
  })
})
