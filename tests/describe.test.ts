import { describe, expect, it } from 'vitest'
import { describeSound } from '../src/ui/describe'

describe('describing a sound in words', () => {
  it('understands French and English, with or without accents', () => {
    for (const text of ['chaude, écho, radio', 'warm radio with echo']) {
      const found = describeSound(text)!
      expect(found.understood).toEqual(['Radio', 'Warm', 'Echo'])
      expect(found.effects.delay.on).toBe(true)
      expect(found.effects.eq.lowCutHz).toBe(520)
    }
  })

  it('weighs "a little", "very" and "without"', () => {
    const reverb = (text: string) => describeSound(text)!.effects.reverb
    expect(reverb('un peu de réverbération')).toBeLessThan(reverb('reverb'))
    expect(reverb('beaucoup de reverb')).toBeGreaterThan(reverb('reverb'))
    expect(reverb('sans réverb')).toBe(0)
    expect(describeSound('stade sans écho')!.effects.delay.on).toBe(false)
  })

  it('asks for pitch correction only when the words do', () => {
    expect(describeSound('robot')!.tuned).toEqual({ amount: 1, speedMs: 0 })
    expect(describeSound('chaud')!.tuned).toBeUndefined()
  })

  it('says nothing was understood', () => {
    expect(describeSound('')).toBeNull()
    expect(describeSound('quelque chose de joli')).toBeNull()
  })
})
