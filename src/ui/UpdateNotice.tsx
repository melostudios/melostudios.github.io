import { useEffect, useState } from 'react'
import { t } from '../i18n'

const CHECK_EVERY_MS = 30 * 60 * 1000

/** A page left open keeps the version it started with. This offers the new one, and never forces it: a song may be open. */
export function UpdateNotice() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const worker = navigator.serviceWorker
    if (!worker?.controller) return // The first visit already has the latest version.
    const changed = () => setReady(true)
    const look = () => { if (!document.hidden) worker.getRegistration().then((r) => r?.update()).catch(() => {}) }
    const timer = setInterval(look, CHECK_EVERY_MS)
    worker.addEventListener('controllerchange', changed)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearInterval(timer)
      worker.removeEventListener('controllerchange', changed)
      document.removeEventListener('visibilitychange', look)
    }
  }, [])
  if (!ready) return null
  return (
    <div className="update" role="status">
      {t('A new version is ready.')}
      <button className="button small main" onClick={() => location.reload()}>{t('Reload')}</button>
      <button className="button small" onClick={() => setReady(false)}>{t('Later')}</button>
    </div>
  )
}
