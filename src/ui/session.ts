import { createContext, useContext, useEffect, useRef } from 'react'
import type { Credit } from '../studio/credit'
import type { Track } from '../studio/model'
import { t, translateMessage } from '../i18n'
import type { Studio, StudioState } from '../studio/studio'
import type { Appearance } from './look'

export type View = 'arrange' | 'mix' | 'stage'
export type DialogName = 'export' | 'audio' | 'commands' | 'tempo' | 'track' | 'library'

/** Everything the panels share. The song itself lives in the engine; this is only about the screen. */
export interface Session {
  studio: Studio
  state: StudioState
  appearance: Appearance
  view: View
  /** The track shown in the bottom panel. */
  track: Track | undefined
  /** The track that receives the next recording. */
  armedId: string | undefined
  /** Selected clips. */
  clipIds: string[]
  /** The track whose takes are unfolded on the timeline. */
  takesId: string | null
  showTakes: (trackId: string | null) => void
  /** Files are being read: the project must stay open until they are in. */
  importing: boolean
  /** The settings of the selected track are open. */
  adjusting: boolean
  setAdjusting: (adjusting: boolean) => void
  setView: (view: View) => void
  setDialog: (dialog: DialogName | null) => void
  setAppearance: (appearance: Appearance) => void
  select: (trackId: string | undefined, clipIds?: string[]) => void
  arm: (trackId: string) => void
  notify: (message: string) => void
  /** Runs an action and shows its error, if any, instead of failing silently. */
  attempt: (work: () => unknown) => void
  openMicrophone: (deviceId?: string) => Promise<void>
  record: () => void
  togglePlay: () => void
  addTrack: () => void
  addBeat: () => void
  removeTrack: (trackId: string) => void
  /** `credit` is for music by somebody else. */
  importFiles: (files: File[], credit?: Credit) => void
  pickFiles: () => void
  splitClips: () => void
  duplicateClips: () => void
  removeClips: () => void
  toggleLoop: () => void
  undo: () => void
  redo: () => void
  goHome: () => void
}

export const SessionContext = createContext<Session | null>(null)
export const useSession = () => useContext(SessionContext)!

const frameCallbacks = new Set<() => void>()
let running = false

function runFrame() {
  for (const callback of frameCallbacks) callback()
  running = frameCallbacks.size > 0
  if (running) requestAnimationFrame(runFrame)
}

/** Calls `callback` once per screen refresh, for meters and the playhead. */
export function useFrame(callback: () => void) {
  const latest = useRef(callback)
  latest.current = callback
  useEffect(() => {
    const run = () => latest.current()
    frameCallbacks.add(run)
    if (!running) {
      running = true
      requestAnimationFrame(runFrame)
    }
    return () => void frameCallbacks.delete(run)
  }, [])
}

export const MICROPHONE_KEY = 'melo:microphone'
export const OUTPUT_KEY = 'melo:output'

/** Audio devices last until the next visit. The browser may refuse to store anything. */
export function remember(key: string, id: string) {
  try {
    localStorage.setItem(key, id)
  } catch { /* Asked again next time. */ }
}
export function remembered(key: string): string | undefined {
  try {
    return localStorage.getItem(key) || undefined
  } catch {
    return undefined
  }
}

/** Turns errors of the browser or the engine into something a musician can act on, in their language. */
export function explain(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return t('Microphone access was denied. Allow it in your browser settings.')
    if (error.name === 'NotFoundError') return t('No microphone found. Connect one, then try again.')
    if (error.name === 'NotReadableError') return t('Another application is using this microphone. Close it, then try again.')
  }
  return translateMessage(error instanceof Error ? error.message : String(error))
}

export function saveFile(file: File) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
