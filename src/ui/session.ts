import { createContext, useContext, useEffect, useRef } from 'react'
import type { KeyResult } from '../studio/key'
import type { Track } from '../studio/model'
import type { Studio, StudioState } from '../studio/studio'
import type { Appearance } from './look'
import type { Style } from './presets'

export type View = 'arrange' | 'mix' | 'stage'
export type DialogName = 'export' | 'audio' | 'commands' | 'add' | 'tempo' | 'track'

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
  /** Listens to the song, or to the voice when it is alone, and finds its key. Null if there are too few notes. */
  findKey: (trackId: string) => Promise<KeyResult | null>
  /** Adds an instrument that plays what is sung on a track, or in its selected clips. */
  writeNotes: (trackId: string) => Promise<void>
  /** Gives a style to a voice, and finds the key if the style needs one and nobody chose it yet. */
  setStyle: (trackId: string, style: Style) => void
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
  addInstrument: () => void
  removeTrack: (trackId: string) => void
  importFiles: (files: File[]) => void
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

/** Turns browser errors into something a musician can act on. */
export function explain(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return 'Microphone access was denied. Allow it in your browser settings.'
    if (error.name === 'NotFoundError') return 'No microphone found. Connect one, then try again.'
    if (error.name === 'NotReadableError') return 'Another application is using this microphone. Close it, then try again.'
  }
  return error instanceof Error ? error.message : String(error)
}

export function saveFile(file: File) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
