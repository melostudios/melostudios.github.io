import { useState } from 'react'
import { t } from '../i18n'
import { autoSetup, canAutoSetup } from './auto'
import { Icon } from './icons'
import { explain, useSession } from './session'

export function AutoButton({ className, onRun }: { className: string; onRun?: () => void }) {
  const { studio, state, notify } = useSession()
  const [working, setWorking] = useState(false)
  const run = async () => {
    onRun?.()
    setWorking(true)
    try {
      notify(await autoSetup(studio))
    } catch (e) {
      notify(explain(e))
    }
    setWorking(false)
  }
  return (
    <button className={className} title={t('Set up the whole song')} disabled={working || state.recordingTrackId !== null || !canAutoSetup(state.project)} onClick={run}>
      <Icon name="effects" />{t('Auto')}
    </button>
  )
}
