import { createContext, useContext, useEffect, useRef } from 'react'
import { t, translateMessage } from '../i18n'
import type { Credit } from '../studio/credit'
import type { KeyResult } from '../studio/key'
import type { Project, Track } from '../studio/model'
import type { Studio, StudioState } from '../studio/studio'
import type { Appearance } from './look'
import type { Style } from './presets'

export type View = 'arrange' | 'mix' | 'stage'
export type DialogName = 'export' | 'audio' | 'commands' | 'feedback' | 'ai' | 'add' | 'latency' | 'tempo' | 'track' | 'library' | 'collaborate' | 'keyspeed' | 'merge'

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
  /** The track whose automation is unfolded on the timeline. */
  automationId: string | null
  showAutomation: (trackId: string | null) => void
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
  setStyle: (trackId: string, style: Pick<Style, 'effects' | 'tuned'>) => void
  /** Adds a voice that sings along, `steps` notes of the scale away, after finding the key if nobody chose it yet. */
  addBackingVoice: (trackId: string, steps: number, name: string) => Promise<void>
  /** Like `studio.edit`, for what must not change under a take in progress. */
  editSong: (change: (project: Project) => Project, group?: string) => void
  setView: (view: View) => void
  setDialog: (dialog: DialogName | null) => void
  setAppearance: (chosen: Pick<Appearance, 'mode'>) => void
  select: (trackId: string | undefined, clipIds?: string[]) => void
  arm: (trackId: string) => void
  notify: (message: string) => void
  /** Runs an action and shows its error, if any, instead of failing silently. */
  attempt: (work: () => unknown) => void
  record: () => void
  togglePlay: () => void
  addTrack: () => void
  /** A track plugged into an amp, ready for a guitar or a bass. */
  addAmp: () => void
  /** Asks for a sound, then makes an instrument of it. */
  pickSample: () => void
  /** An instrument that plays a sound file, or the sound of a track. */
  addSampler: (source: File | { trackId: string; clipId?: string }) => void
  addBeat: () => void
  addInstrument: () => void
  removeTrack: (trackId: string) => void
  /** `credit` is for music by somebody else. */
  importFiles: (files: File[], credit?: Credit) => void
  pickFiles: () => void
  splitClips: () => void
  duplicateClips: () => void
  removeClips: () => void
  copyClips: () => void
  cutClips: () => void
  /** At the playhead, on the selected track. */
  pasteClips: () => void
  /** Something was copied from this project. */
  canPaste: boolean
  duplicateTrack: (trackId: string) => void
  /** While on, each tap or click on a clip adds it to the selection, or takes it out. */
  selectingMore: boolean
  setSelectingMore: (on: boolean) => void
  toggleLoop: () => void
  undo: () => void
  /** Reads a `.melo` file somebody sent back. */
  receive: (file?: File) => void
  /** The file that was just dropped, for the window that reads it. */
  received: File | undefined
  /** Tracks just brought in, waiting to be kept or ignored. */
  review: (from: string, trackIds: string[]) => void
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
