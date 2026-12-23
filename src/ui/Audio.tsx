import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { TARGET_MS, type Verification } from '../audio/calibration'
import { t } from '../i18n'
import type { AudioDevice } from '../studio/studio'
import { Segments, Switch } from './controls'
import { dbToTravel, gainToDb } from './format'
import { Icon } from './icons'
import { explain, saveFile, useFrame, useSession } from './session'

const ms = (v: number) => `${v.toFixed(1)} ms`

/** What the studio hears and where it plays, in a small menu above the transport bar. The delay has its own page. */
export function AudioMenu({ onClose }: { onClose: () => void }) {
  const { studio, state, track, armedId } = useSession()
  const [page, setPage] = useState<'main' | 'timing'>('main')
  const [working, setWorking] = useState('')
  const [message, setMessage] = useState('')
  const [verification, setVerification] = useState<Verification | null>(null)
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
  const open = (id?: string) => run('opening', async () => { setVerification(null); await studio.openMicrophone(id) })
  const setOutput = (id: string) => run('output', async () => { setVerification(null); await studio.setOutput(id === 'default' ? '' : id) })
  const findChannel = () =>
    run('listening', async () => {
      if (!(await studio.detectInputChannel())) setMessage(t('No input stood out. Check the gain on your interface, then sing a little louder.'))
    })
  const check = () =>
    run('checking', async () => {
      const result = await studio.verifyCalibration()
      setVerification(result)
      if (!result.passed) setMessage(t('The delay moved. Click Measure again, then Check.'))
    })
  const report = () =>
    saveFile(new File([JSON.stringify({
      date: new Date().toISOString(), userAgent: navigator.userAgent, input: microphone, ...studio.audioInfo,
      targetMs: TARGET_MS, calibration, verification,
    }, null, 2)], 'melo-latency.json', { type: 'application/json' }))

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
  const tuned = state.project.tracks.some((t) => t.id === target && t.tune.on)
  return (
    <dialog
      ref={dialog} className="audio-menu" aria-label={page === 'main' ? t('Audio input and output') : t('Timing')}
      onClose={onClose} onClick={(e) => e.target === dialog.current && dialog.current.close()}
    >
      {page === 'main' ? (
        <div className="audio-page">
          <h2>{t('Input')}{microphone && <button className="link" disabled={locked} onClick={() => studio.closeMicrophone()}>{t('Turn off')}</button>}</h2>
          {microphone ? (
            <>
              {devices(t('Input'), inputs, inputs.find((d) => d.name === microphone)?.id, open)}
              <Level />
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
              <button className="item" onClick={() => { setMessage(''); setPage('timing') }}>
                <span>{t('Timing')}</span><span className="quiet">{calibration ? ms(calibration.latencyMs) : t('Not measured')}</span><Icon name="next" />
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="audio-page">
          <button className="item back" disabled={working !== ''} onClick={() => { setMessage(''); setPage('main') }}><Icon name="back" /><span>{t('Timing')}</span></button>
          <p className="quiet">
            {t('Computers record a little late. Hold one earcup against the microphone, or use your speakers, and Melo measures the delay with a few short sounds. Do it again each time you open the studio.')}
          </p>
          <dl>
            <div><dt>{t('Measured delay')}</dt><dd data-testid="latency">{calibration ? ms(calibration.latencyMs) : t('Not measured')}</dd></div>
            <div>
              <dt>{t('Largest error left')}</dt>
              <dd data-testid="verification">
                {verification ? `${ms(verification.maxErrorMs)}, ${verification.passed ? t('on target') : t('target: under {n} ms', { n: TARGET_MS })}` : t('Not checked')}
              </dd>
            </div>
          </dl>
          <button className={calibration ? 'button' : 'button main'} disabled={locked} onClick={() => run('calibrating', async () => { setVerification(null); await studio.calibrate() })}>
            {working === 'calibrating' ? t('Measuring…') : calibration ? t('Measure again') : t('Measure delay')}
          </button>
          {calibration && (
            <>
              <button className="button" disabled={locked} onClick={check}>{working === 'checking' ? t('Checking (15 s)…') : t('Check')}</button>
              <button className="link" onClick={report}>{t('Download report')}</button>
            </>
          )}
        </div>
      )}
      {message && <p className="error" role="alert">{message}</p>}
    </dialog>
  )
}

function Level() {
  const { studio } = useSession()
  const meter = useRef<HTMLElement>(null)
  useFrame(() => {
    if (meter.current) meter.current.style.transform = `scaleX(${dbToTravel(gainToDb(studio.inputLevel()))})`
  })
  return <div className="level" title={t('Input level')}><i ref={meter} /></div>
}
