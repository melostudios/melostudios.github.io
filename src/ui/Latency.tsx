import { useEffect, useRef, useState } from 'react'
import { TARGET_MS, type Verification } from '../audio/calibration'
import { t } from '../i18n'
import { Level } from './Audio'
import { Dialog } from './dialogs'
import { explain, saveFile, useSession } from './session'

const ms = (v: number) => `${v.toFixed(1)} ms`

/** Measures the delay of recordings. Offered at the first visit, then from the audio menu. */
export function LatencyDialog({ onClose }: { onClose: () => void }) {
  const { studio, state, setDialog } = useSession()
  const [working, setWorking] = useState<'measuring' | 'checking' | ''>('')
  const [message, setMessage] = useState('')
  const [verification, setVerification] = useState<Verification | null>(null)
  const [first] = useState(() => studio.delayIsUnknown)
  const cancel = useRef<AbortController | null>(null)
  const { calibration, microphone } = state
  const measured = calibration !== null && !calibration.kept

  useEffect(() => () => cancel.current?.abort(), [])

  const run = async (label: 'measuring' | 'checking', work: (signal: AbortSignal) => Promise<unknown>) => {
    const control = (cancel.current = new AbortController())
    setWorking(label)
    setMessage('')
    setVerification(null)
    try {
      await work(control.signal)
    } catch (e) {
      if (!control.signal.aborted) setMessage(explain(e))
    }
    setWorking('')
  }
  const measure = () => run('measuring', (signal) => studio.calibrate(signal))
  const check = () => run('checking', async () => {
    const result = await studio.verifyCalibration()
    setVerification(result)
    if (!result.passed) setMessage(t('The delay moved. Measure it again, then check.'))
  })
  const close = () => {
    studio.skipCalibration()
    onClose()
  }
  const report = () =>
    saveFile(new File([JSON.stringify({
      date: new Date().toISOString(), userAgent: navigator.userAgent, input: microphone, ...studio.audioInfo,
      targetMs: TARGET_MS, calibration, verification,
    }, null, 2)], 'melo-latency.json', { type: 'application/json' }))

  return (
    <Dialog title={t('Recording delay')} onClose={close}>
      <h2>{measured ? t('Your voice will be in time') : t('Record in time with the music')}</h2>
      {measured ? (
        <p>{t('Your computer records {delay} late. Melo now moves each take back by exactly that much, and remembers it in your music folder.', { delay: ms(calibration.latencyMs) })}</p>
      ) : (
        <>
          <p>{t('Every computer records a little late. Melo plays a few short sounds, listens to them through the microphone, and corrects the delay. It takes about ten seconds.')}</p>
          <p className="quiet">{t('With headphones, hold one earcup against the microphone. With speakers, there is nothing to do. Avoid Bluetooth.')}</p>
        </>
      )}
      {calibration?.kept && <p className="quiet">{t('Measured on an earlier visit: {delay}. It can change a little each time the browser opens: for a perfect timing, measure it again before you record.', { delay: ms(calibration.latencyMs) })}</p>}
      {microphone && !measured && <Level />}
      <span hidden data-testid="latency">{calibration ? ms(calibration.latencyMs) : ''}</span>
      <p className="quiet" data-testid="verification" hidden={!verification}>
        {verification && `${t('Largest error left')}: ${ms(verification.maxErrorMs)}, ${verification.passed ? t('on target') : t('target: under {n} ms', { n: TARGET_MS })}`}
      </p>
      {message && (
        <div className="error" role="alert">
          <p>{message}</p>
          {!calibration && <p className="quiet">{t('You can record all the same: Melo then uses the delay the browser announces, which is less exact.')}</p>}
          {microphone && <button className="link" onClick={() => setDialog('audio')}>{t('Choose another input or output')}</button>}
        </div>
      )}
      <div className="dialog-actions">
        {measured && !working && <button className="link" onClick={report}>{t('Download report')}</button>}
        {measured && <button className="button" disabled={working !== ''} onClick={check}>{working === 'checking' ? t('Checking (15 s)…') : t('Check')}</button>}
        {working === 'measuring' && <button className="button" onClick={() => cancel.current?.abort()}>{t('Cancel')}</button>}
        {!working && !measured && <button className="button" onClick={close}>{first ? t('Not now') : t('Close')}</button>}
        <button className={measured ? 'button' : 'button main'} disabled={working !== ''} onClick={measure}>
          {working === 'measuring' ? t('Measuring…') : calibration ? t('Measure again') : message ? t('Try again') : t('Measure delay')}
        </button>
        {measured && <button className="button main" disabled={working !== ''} onClick={close}>{t('Done')}</button>}
      </div>
    </Dialog>
  )
}
