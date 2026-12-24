import { useState, type FormEvent } from 'react'
import { mark, t } from '../i18n'
import type { Track } from '../studio/model'
import { Segments } from './controls'
import { Icon } from './icons'
import { isMyStyle, MY_STYLES, myStyleOf, readMyStyles, withMyStyle, writeMyStyles, type MyStyle } from './myStyles'
import { matchStyle, STYLES, type Style } from './presets'
import { useSession } from './session'
import * as edit from '../studio/edit'

const FAMILIES: Record<string, string> = { Voice: mark('Voice'), Tune: mark('Tune'), Space: mark('Space'), Character: mark('Character') }
const MINE = 'Mine'

const familyOf = (style: Style) => (style as Style & { group?: string }).group ?? (style.tuned ? 'Tune' : 'Voice')

/** The style of a track, and its name: one of the studio, or one of the artist. */
export function useStyleName(track: Track): { studio?: Style; mine?: MyStyle } {
  const { state } = useSession()
  const matched = matchStyle(track.effects, state.project.tempo)
  const studio = STYLES.find((s) => s.name === matched && (!s.tuned || track.tune.on))
  const mine = readMyStyles(state.settings).find((m) => isMyStyle(track, m, state.project.tempo))
  return mine ? { mine } : { studio }
}

/** The sounds of a voice, by family, with a small picture for each. */
export function EffectsPanel({ track }: { track: Track }) {
  const { studio, state, setStyle, findKey, attempt } = useSession()
  const current = useStyleName(track)
  const list = readMyStyles(state.settings)
  const families = [...new Set(STYLES.map(familyOf))]
  const [family, setFamily] = useState(() => (current.mine ? MINE : current.studio ? familyOf(current.studio) : families[0]))
  const save = (next: MyStyle[]) => {
    const line = writeMyStyles(next)
    if (line !== null) studio.saveSettings({ [MY_STYLES]: line })
    return line !== null
  }
  const use = (mine: MyStyle) => attempt(async () => {
    // The key of another voice is the key of the song.
    const known = state.project.tracks.find((t) => t.tune.on)?.tune
    studio.edit((p) => withMyStyle(known && mine.tune ? edit.setKey(p, known) : p, track.id, mine), 'style')
    const found = mine.tune && !known ? await findKey(track.id).catch(() => null) : null
    if (found && studio.project.tracks.some((t) => t.id === track.id && t.tune.on)) {
      studio.edit((p) => withMyStyle(edit.setKey(p, found), track.id, mine), 'style')
    }
  })
  return (
    <div className="panel effects">
      <Segments<string>
        label={t('Families')} value={family} onChange={setFamily}
        options={[...families.map((f): [string, string] => [f, t(FAMILIES[f] ?? f)]), [MINE, t('My styles')]]}
      />
      <div className="fx-grid" role="group" aria-label={t('Voice style')}>
        {family !== MINE && STYLES.filter((s) => familyOf(s) === family).map((s) => (
          <button key={s.name} className="fx" aria-pressed={current.studio?.name === s.name} onClick={() => setStyle(track.id, s)}>
            <Art seed={s.name} family={family} />
            <b>{t(s.name)}</b>
            <span className="quiet">{t(s.hint)}</span>
          </button>
        ))}
        {family === MINE && (
          <>
            {list.map((mine) => (
              <div key={mine.name} className="fx-mine">
                <button className="fx" aria-pressed={current.mine?.name === mine.name} onClick={() => use(mine)}>
                  <Art seed={mine.name} family={MINE} />
                  <b>{mine.name}</b>
                </button>
                <button
                  className="fx-remove" aria-label={t('Delete {name}', { name: mine.name })} title={t('Delete {name}', { name: mine.name })}
                  onClick={() => save(list.filter((m) => m.name !== mine.name))}
                >
                  <Icon name="close" />
                </button>
              </div>
            ))}
            <SaveStyle track={track} list={list} save={save} />
          </>
        )}
      </div>
    </div>
  )
}

function SaveStyle({ track, list, save }: { track: Track; list: MyStyle[]; save: (next: MyStyle[]) => boolean }) {
  const { state, notify } = useSession()
  let number = list.length + 1
  while (list.some((m) => m.name === t('My style {n}', { n: number }))) number++
  const [name, setName] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const chosen = name.trim() || t('My style {n}', { n: number })
    // A name that is already there is replaced.
    if (save([...list.filter((m) => m.name !== chosen), myStyleOf(track, chosen, state.project.tempo)])) setName('')
    else notify(t('There is no room for another style. Delete one first.'))
  }
  return (
    <form className="fx-save" onSubmit={submit}>
      <input
        aria-label={t('Name of the style')} placeholder={t('My style {n}', { n: number })} maxLength={40} spellCheck={false}
        value={name} onChange={(e) => setName(e.target.value)}
      />
      <button type="submit" className="button small">{t('Save this sound')}</button>
    </form>
  )
}

/** A small picture of its own for each style, drawn in the color of the track. */
function Art({ seed, family }: { seed: string; family: string }) {
  let n = [...seed].reduce((sum, c) => (Math.imul(sum, 31) + c.charCodeAt(0)) >>> 0, 11)
  const next = () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const phase = next() * 6
  const pace = 0.35 + next() * 0.5
  const bars = Array.from({ length: 13 }, (_, i) => {
    const wave = Math.abs(Math.sin(i * pace + phase))
    // Tune climbs in steps, space fades away like an echo, character is rough.
    const height = family === 'Tune' ? 6 : family === 'Space' ? 36 * (1 - (i % 5) / 6) * (0.4 + 0.6 * wave) : family === 'Character' ? 6 + 32 * next() : 8 + 28 * wave * (0.5 + 0.5 * next())
    const y = family === 'Tune' ? 34 - Math.round(wave * 4) * 6.5 : 22 - height / 2
    return <rect key={i} x={i * 7 + 2} y={y} width={family === 'Tune' ? 6 : 4} height={height} rx="2" opacity={family === 'Space' ? 1 - (i % 5) / 7 : 1} />
  })
  return <svg className="fx-art" viewBox="0 0 94 44" preserveAspectRatio="xMidYMid slice" aria-hidden="true">{bars}</svg>
}
