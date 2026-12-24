import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import type { AudioDevice } from '../studio/studio'
import { Fader, Segments, Switch } from './controls'
import { dbToTravel, gainToDb, inputAdvice } from './format'
import { Icon } from './icons'
import { explain, useFrame, useSession } from './session'

const ms = (v: number) => `${v.toFixed(1)} ms`

/** What the studio hears and where it plays, in a small menu above the transport bar. The delay has its own window. */
export function AudioMenu({ onClose }: { onClose: () => void }) {
  const { studio, state, track, armedId, setDialog } = useSession()
  const [working, setWorking] = useState('')
  const [message, setMessage] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const { microphone, calibration, inputs, inputChannels, inputChannel, outputs, outputId, suggestedOutput, monitoringTrackId } = state
  const locked = working !== '' || state.recordingTrackId !== null
  const target = armedId ?? track?.id

  useLayoutEffect(() => {
    const bar = document.querySelector('.transport')!.getBoundingClientRect()
    dialog.current!.style.setProperty('--above', `${innerHeight - bar.top + 10}px`)
  }, [])
  useEffect(() => {
    dialog.current!.showModal()
  }, [])

  async function run(label: string, work: () => unknown) {
    setWorking(label)
    setMessage('')
    try {
      await work()
    } catch (e) {
      setMessage(explain(e))
    }
    setWorking('')
  }
  const open = (id?: string) => run('opening', () => studio.openMicrophone(id))
  const setOutput = (id: string) => run('output', () => studio.setOutput(id === 'default' ? '' : id))
  const findChannel = () =>
    run('listening', async () => {
      if (!(await studio.detectInputChannel())) setMessage(t('No input stood out. Check the gain on your interface, then sing a little louder.'))
    })

  const devices = (label: string, list: Pick<AudioDevice, 'id' | 'name'>[], chosen: string | undefined, choose: (id: string) => void) => (
    <div role="group" aria-label={label}>
      {list.map((d) => (
        <button key={d.id} className="item" aria-pressed={d.id === chosen} disabled={locked} title={d.name} onClick={() => d.id !== chosen && choose(d.id)}>
          <span>{d.name}</span>{d.id === chosen && <Icon name="check" />}
        </button>
      ))}
    </div>
  )
  const systemOutput = outputs.find((d) => d.id === 'default')
  const delay = studio.monitoringDelayMs
  const facts = studio.microphoneFacts
  const voice = state.project.tracks.find((t) => t.id === target)
  const tuned = state.project.tracks.some((t) => t.id === target && t.tune.on)
  return (
    <dialog
      ref={dialog} className="audio-menu" aria-label={t('Audio input and output')}
      onClose={onClose} onClick={(e) => e.target === dialog.current && dialog.current.close()}
    >
      <div className="audio-page">
        <h2>{t('Input')}{microphone && <button className="link" disabled={locked} onClick={() => studio.closeMicrophone()}>{t('Turn off')}</button>}</h2>
        {microphone ? (
          <>
            {devices(t('Input'), inputs, inputs.find((d) => d.name === microphone)?.id, open)}
            <Level />
            <Advice />
            {voice && (
              <div className="audio-line">
                <b>{t('Voice level')}</b>
                <Fader track={voice} />
              </div>
            )}
            {facts && (
              <p className="quiet">
                {t('Received: {mic} kHz, {channels} channel(s). Studio: {app} kHz.', { mic: facts.sampleRate ? facts.sampleRate / 1000 : '?', channels: facts.channels, app: facts.appRate / 1000 })}{' '}
                {facts.processing.length ? t('The browser still processes this sound: {list}.', { list: facts.processing.join(', ') }) : t('No processing reported by the browser.')}
              </p>
            )}
            {inputChannels > 1 && (
              <div className="audio-line">
                <Segments
                  label={t('Which input of the interface?')} value={String(inputChannel ?? '')}
                  options={[['', t('All inputs')], ...Array.from({ length: inputChannels }, (_, i): [string, string] => [String(i), String(i + 1)])]}
                  onChange={(n) => !locked && run('channel', () => studio.setInputChannel(n === '' ? null : (+n as 0 | 1)))}
                />
                <button className="link" disabled={locked} onClick={findChannel}>{working === 'listening' ? t('Sing now…') : t('Find it for me')}</button>
              </div>
            )}
          </>
        ) : (
          <>
            <button className="button main" disabled={locked} onClick={() => open()}>{working === 'opening' ? t('Opening…') : t('Allow microphone')}</button>
            <p className="quiet">{t('Use wired headphones: Bluetooth adds a long, variable delay.')}</p>
          </>
        )}

        <hr />
        <h2>{t('Output')}</h2>
        {studio.canChooseOutput && outputs.length > 0
          ? devices(t('Output'), systemOutput ? outputs : [{ id: 'default', name: t('Computer default') }, ...outputs], outputId || 'default', setOutput)
          : <p className="quiet">{studio.canChooseOutput ? t('Your browser lists your devices once you allow the microphone.') : t('This browser plays through the output chosen in the sound settings of your computer.')}</p>}
        {suggestedOutput && (
          <p className="quiet">
            {t('Your microphone has its own headphone output. Plug your headphones into it: your voice and the music then stay in time.')}{' '}
            <button className="link" disabled={locked} onClick={() => setOutput(suggestedOutput.id)}>{t('Use it')}</button>
          </p>
        )}

        {microphone && (
          <>
            <hr />
            <div className="audio-line">
              <b>{t('Hear yourself with effects')}</b>
              <Switch
                label={t('Hear yourself with effects')} on={monitoringTrackId !== null} disabled={locked || !target}
                onChange={(on) => run('monitoring', () => studio.setMonitoring(on && target ? target : null))}
              />
            </div>
            {monitoringTrackId !== null && (
              <p className="quiet">
                {t('Headphones only.')} {delay !== null && `${t('Your voice comes back about {n} ms late.', { n: Math.round(delay) })} `}
                {tuned ? t('It is corrected to the key as you sing. For that, turn off direct monitoring on your microphone.') : t('If your microphone has a direct monitor button, prefer it.')}
              </p>
            )}
            <button className="item" disabled={locked} onClick={() => setDialog('latency')}>
              <span>{t('Recording delay')}</span><span className="quiet">{calibration ? ms(calibration.latencyMs) : t('Not measured')}</span><Icon name="next" />
            </button>
          </>
        )}
      </div>
      {message && <p className="error" role="alert">{message}</p>}
    </dialog>
  )
}

/** Says in words what the meter shows, over the last three seconds. */
function Advice() {
  const { studio } = useSession()
  const [advice, setAdvice] = useState<ReturnType<typeof inputAdvice>>('silent')
  const recent = useRef<[number, number][]>([])
  useFrame(() => {
    const now = performance.now()
    recent.current = [...recent.current.filter(([at]) => now - at < 3000), [now, studio.inputLevel()]]
    setAdvice(inputAdvice(gainToDb(Math.max(...recent.current.map(([, level]) => level)))))
  })
  const words = {
    silent: t('Sing or speak to check the level.'),
    quiet: t('Too quiet: raise the input level of your microphone in your computer’s sound settings, or move closer.'),
    good: t('Good level.'),
    loud: t('Too loud: lower the input level of your microphone, or move back.'),
  }
  return <p className="quiet" aria-live="polite">{words[advice]}</p>
}

export function Level() {
  const { studio } = useSession()
  const meter = useRef<HTMLElement>(null)
  useFrame(() => {
    if (meter.current) meter.current.style.transform = `scaleX(${dbToTravel(gainToDb(studio.inputLevel()))})`
  })
  return <div className="level" title={t('Input level')}><i ref={meter} /></div>
}
