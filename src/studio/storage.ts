import { repairSound } from './archive'
import { contributorsOf, toStored, type Asset, type Project } from './model'

/** Everything stays on the device, in the browser's own database. */
const NAME = 'melo-studios'
const VERSION = 2
const UNUSED_MS = 14 * 24 * 60 * 60 * 1000

export interface ProjectSummary {
  id: string
  name: string
  modified: number
  /** Its file cannot be read. Opening it brings back the previous version, if there is one. */
  damaged?: boolean
  /** Everybody named by its tracks and its history. */
  people?: string[]
}

/** A folder that stays after its project has been deleted, and one of the files it holds. */
export interface LeftBehind {
  folder: string
  file: string
}

/** Where projects live: the browser's database, or a folder of the computer (`folder.ts`). */
export interface ProjectStore {
  listProjects(): Promise<ProjectSummary[]>
  saveProject(project: Project): Promise<void>
  loadProject(id: string): Promise<unknown>
  /** Files of the artist are never deleted: returns where some remain. */
  deleteProject(id: string): Promise<LeftBehind | null | void>
  saveAudio(project: Project, asset: Asset, file: Blob): Promise<void>
  loadAudio(projectId: string, assetId: string): Promise<Blob | undefined>
  /** Deletes audio that no clip or take uses any more. Only safe when a project has just been opened. */
  pruneAudio(projectId: string, used: Set<string>): Promise<void>
  /** Renames the place of a project after it, where that means something. */
  followName?(project: Project): Promise<void>
}

/** A take being recorded. It outlives a crash until it has safely joined its project. */
export interface RecordingSession {
  id: string
  projectId: string
  trackId: string
  sampleRate: number
  start: number
  latency: number
  /** Set when recording in a loop: each pass becomes a take. */
  loop: { start: number; end: number } | null
  /** Gaps the browser inserted so far, in frames since the start: see `Microphone`. */
  slips?: { frame: number; frames: number }[]
}

type StoredAudio = Blob | { type: string; bytes: ArrayBuffer }

interface StoredProject extends ProjectSummary {
  project: Project
}

const wait = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

const range = (id: string) => IDBKeyRange.bound([id], [id, []])

export class Storage implements ProjectStore {
  private closed = false
  private reopening: Promise<void> | null = null

  private constructor(private readonly name: string, private db: IDBDatabase) {}

  static async open(name = NAME): Promise<Storage> {
    return new Storage(name, await Storage.connect(name))
  }

  private static async connect(name: string): Promise<IDBDatabase> {
    const request = indexedDB.open(name, VERSION)
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result
      db.createObjectStore('settings')
      if (oldVersion >= 1) return
      db.createObjectStore('projects', { keyPath: 'id' })
      db.createObjectStore('audio')
      db.createObjectStore('sessions', { keyPath: 'id' })
      db.createObjectStore('chunks')
    }
    const db = await wait(request)
    // Let a newer version of the app, open in another tab, upgrade the database.
    db.onversionchange = () => db.close()
    return db
  }

  close() {
    this.closed = true
    this.db.close()
  }

  /** The browser closes the database for good after some errors, such as a full disk: open it again. */
  private reopen(): Promise<void> {
    this.reopening ??= Storage.connect(this.name)
      .then((db) => void (this.db = db))
      .catch((e: Error) => {
        throw e.name === 'VersionError' ? new Error('Melo Studios was updated in another tab. Reload this page.') : e
      })
      .finally(() => (this.reopening = null))
    return this.reopening
  }

  private async begin(stores: string[], mode: IDBTransactionMode): Promise<IDBTransaction> {
    // Projects and final takes are written to the disk itself, not only handed to the system: a power
    // cut must not lose them.
    const durability = mode === 'readwrite' && stores.some((s) => s === 'projects' || s === 'audio') ? 'strict' : 'default'
    try {
      return this.db.transaction(stores, mode, { durability })
    } catch (e) {
      if (this.closed || (e as Error).name !== 'InvalidStateError') throw e
      await this.reopen()
      return this.db.transaction(stores, mode, { durability })
    }
  }

  /** Runs one transaction and resolves once it is really written. */
  private async run<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T> | T): Promise<T> {
    const tx = await this.begin(stores, mode)
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () =>
        reject(
          tx.error?.name === 'QuotaExceededError'
            ? new Error('There is no space left on this device to save the project.')
            : (tx.error ?? new Error('Saving was interrupted.')),
        )
    })
    done.catch(() => {})
    const result = await work(tx)
    await done
    return result
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const all = await this.run(['projects'], 'readonly', (tx) => wait<StoredProject[]>(tx.objectStore('projects').getAll()))
    return all.map(({ id, name, modified, project }) => ({ id, name, modified, people: contributorsOf(project) })).sort((a, b) => b.modified - a.modified)
  }

  saveProject(project: Project): Promise<void> {
    const stored: StoredProject = { id: project.id, name: project.name, modified: Date.now(), project: toStored(project) }
    return this.run(['projects'], 'readwrite', (tx) => void tx.objectStore('projects').put(stored))
  }

  async loadProject(id: string): Promise<unknown> {
    const stored = await this.run(['projects'], 'readonly', (tx) => wait<StoredProject | undefined>(tx.objectStore('projects').get(id)))
    if (!stored) throw new Error('This project no longer exists on this device.')
    return stored.project
  }

  deleteProject(id: string): Promise<void> {
    return this.run(['projects', 'audio', 'settings'], 'readwrite', (tx) => {
      tx.objectStore('settings').delete(`unused:${id}`)
      tx.objectStore('projects').delete(id)
      tx.objectStore('audio').delete(range(id))
    })
  }

  /**
   * The bytes are stored, never the Blob itself. Safari keeps a Blob that comes from a chosen file, such
   * as the parts of an imported .melo, as a mere reference: after a reload, the sound cannot be read.
   */
  async saveAudio(project: Project, asset: Asset, file: Blob): Promise<void> {
    const value: StoredAudio = { type: file.type, bytes: await file.arrayBuffer() }
    await this.run(['audio'], 'readwrite', (tx) => void tx.objectStore('audio').put(value, [project.id, asset.id]))
  }

  async loadAudio(projectId: string, assetId: string): Promise<Blob | undefined> {
    const key = [projectId, assetId]
    const stored = await this.run(['audio'], 'readonly', (tx) => wait<StoredAudio | undefined>(tx.objectStore('audio').get(key)))
    if (!stored) return undefined
    if (!(stored instanceof Blob)) return new Blob([stored.bytes], { type: stored.type })
    // Kept by an earlier version. Read through a new Blob, as an export does: Safari may give back the
    // whole imported .melo, from which the sound can be taken again and kept for good.
    const repaired = await repairSound(new Blob([stored], { type: stored.type }), assetId).catch(() => null)
    if (!repaired) return stored
    const value: StoredAudio = { type: repaired.type, bytes: await repaired.arrayBuffer() }
    await this.run(['audio'], 'readwrite', (tx) => void tx.objectStore('audio').put(value, key)).catch(() => {})
    return repaired
  }

  /** Audio is only deleted after days without use, so that a mistake of ours can still be undone. */
  async pruneAudio(projectId: string, used: Set<string>, now = Date.now()): Promise<void> {
    await this.run(['audio', 'settings'], 'readwrite', async (tx) => {
      const store = tx.objectStore('audio')
      const settings = tx.objectStore('settings')
      const setting = `unused:${projectId}`
      const before = ((await wait(settings.get(setting))) ?? {}) as Record<string, number>
      const unused: Record<string, number> = {}
      for (const key of await wait(store.getAllKeys(range(projectId)))) {
        const id = (key as string[])[1]
        if (used.has(id)) continue
        const since = before[id] ?? now
        if (now - since > UNUSED_MS) store.delete(key)
        else unused[id] = since
      }
      if (Object.keys(unused).length) settings.put(unused, setting)
      else settings.delete(setting)
    })
  }

  loadSetting(name: string): Promise<unknown> {
    return this.run(['settings'], 'readonly', (tx) => wait(tx.objectStore('settings').get(name)))
  }

  /** Stores a value, or forgets it when undefined. */
  saveSetting(name: string, value: unknown): Promise<void> {
    return this.run(['settings'], 'readwrite', (tx) => {
      const store = tx.objectStore('settings')
      if (value === undefined) store.delete(name)
      else store.put(value, name)
    })
  }

  startSession(session: RecordingSession): Promise<void> {
    return this.run(['sessions'], 'readwrite', (tx) => void tx.objectStore('sessions').put(session))
  }

  appendChunk(sessionId: string, index: number, samples: Float32Array): Promise<void> {
    return this.run(['chunks'], 'readwrite', (tx) => void tx.objectStore('chunks').put(samples, [sessionId, index]))
  }

  async listSessions(projectId: string): Promise<RecordingSession[]> {
    const all = await this.run(['sessions'], 'readonly', (tx) => wait<RecordingSession[]>(tx.objectStore('sessions').getAll()))
    return all.filter((s) => s.projectId === projectId)
  }

  loadChunks(sessionId: string): Promise<Float32Array[]> {
    return this.run(['chunks'], 'readonly', (tx) => wait(tx.objectStore('chunks').getAll(range(sessionId))))
  }

  endSession(sessionId: string): Promise<void> {
    return this.run(['sessions', 'chunks'], 'readwrite', (tx) => {
      tx.objectStore('sessions').delete(sessionId)
      tx.objectStore('chunks').delete(range(sessionId))
    })
  }
}
