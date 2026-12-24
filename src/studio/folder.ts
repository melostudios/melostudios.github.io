import type { Asset, Project } from './model'
import { isIdentifier, contributorsOf, mentionedAudio, withOriginals, newId, toStored } from './model'
import { isOurSummary, isSettingsFile, readSettings, summarize, writeSettings, type Setting, type Settings } from './markdown'
import type { LeftBehind, ProjectStore, ProjectSummary } from './storage'

/**
 * Projects kept in a folder the artist chose on their computer (Chrome and Edge only):
 *
 *     Melo Studios.md                             the settings of the app
 *     My song/My song.melo                        the project
 *     My song/My song.md                          a summary, for people
 *     My song/audio/Lead voice 1b4e28ba-….wav     the recordings, as they were
 *     My song/exports/My song.mp3                 finished mixes
 *     My song/backup/previous.json                an earlier version of the project
 *     My song/backup/Before a deletion ….json     versions that held more recordings
 *
 * The files belong to the artist, who may move, copy or back them up. So nothing is deleted here
 * unless they delete the project, or once a verified copy exists, and files we did not write are
 * never touched.
 */

// Not yet in TypeScript's own definitions.
export type FolderHandle = FileSystemDirectoryHandle & {
  queryPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>
}
type Picker = (options: { id: string; mode: 'readwrite'; startIn: 'music' }) => Promise<FolderHandle>

export const folderSupported = 'showDirectoryPicker' in globalThis

/** Asks for a folder. Resolves to null if the person changes their mind. */
export async function pickFolder(): Promise<FolderHandle | null> {
  try {
    const { showDirectoryPicker } = globalThis as unknown as { showDirectoryPicker: Picker }
    return await showDirectoryPicker({ id: 'melo-studios', mode: 'readwrite', startIn: 'music' })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return null
    throw e
  }
}

const EXTENSION = '.melo'
/** Name used by the first versions. */
const OLD_FILE = 'project.json'
const AUDIO_FOLDER = 'audio'
const EXPORTS_FOLDER = 'exports'
const BACKUP_FOLDER = 'backup'
/** The second name is used when the artist has a file of their own with the first one. */
const SETTINGS_FILES = ['Melo Studios.md', 'Melo Studios settings.md']
const SUMMARIES = ['.md', ' - summary.md']
const BACKUP_FILE = 'previous.json'
const BEFORE_DELETION = 'Before a deletion '
const MOST_DELETIONS = 30
/** Marks a folder being filled by a renaming, until it is complete. */
const UNFINISHED = 'unfinished-copy.txt'
const BACKUP_EVERY_MS = 2 * 60 * 1000
/** Stands for a project we can see but not read, so that it does not vanish from the list. */
const DAMAGED = 'damaged:'

interface Place {
  folder: FileSystemDirectoryHandle
  /** Name of the project file in it. */
  file: string
  /** Name of the project when last read or saved. */
  name: string
  modified: number
  damaged: boolean
  people?: string[]
  /** Name of the project the folder was named after, when it has changed since. */
  followed?: string
}
const EXTENSIONS: Record<string, string> = {
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3',
  'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac',
}

export class FolderStore implements ProjectStore {
  private places = new Map<string, Place>()
  /** When a good version of each project was last set aside. */
  private backedUp = new Map<string, number>()
  private last: Promise<unknown> = Promise.resolve()

  constructor(readonly root: FolderHandle) {}

  /** One operation at a time: a save must not land in a folder that is being renamed. */
  private alone<T>(work: () => Promise<T>): Promise<T> {
    const result = this.last.then(() => guard(work))
    this.last = result.catch(() => {})
    return result
  }

  listProjects(): Promise<ProjectSummary[]> {
    return this.alone(async () => {
      await this.scan()
      return [...this.places]
        .map(([id, { name, modified, damaged, people }]) => ({ id, name, modified, ...(damaged ? { damaged } : {}), ...(people && { people }) }))
        .sort((a, b) => b.modified - a.modified)
    })
  }

  saveProject(project: Project): Promise<void> {
    return this.alone(async () => {
      const place = await this.placeFor(project)
      await this.keepDeleted(place, project).catch(() => {}) // Never in the way of saving. The recordings stay in the folder.
      if (Date.now() - (this.backedUp.get(project.id) ?? 0) > BACKUP_EVERY_MS) await this.backUp(project.id, place)
      const before = place.file
      await this.writeProject(place, toStored(project))
      await this.writeSummary(place.folder, project, before).catch(() => {}) // The project is saved: that is what matters.
    })
  }

  /** Undefined when there is no settings file yet. */
  readSettings(): Promise<Settings | undefined> {
    return this.alone(async () => {
      const text = (await this.settingsFile())?.text
      return text === undefined ? undefined : readSettings(text)
    })
  }

  /** `all` are the settings the file must hold: those that are missing are added with their value. */
  saveSettings(change: Settings, all: Setting[]): Promise<void> {
    return this.alone(async () => {
      const file = await this.settingsFile()
      if (!file) return // Both names are taken by files of the artist.
      const next = writeSettings(file.text, change, all)
      if (next !== file.text) await write(this.root, file.name, new Blob([next]))
    })
  }

  private async settingsFile() {
    for (const name of SETTINGS_FILES) {
      const text = await readText(this.root, name)
      if (text === undefined || isSettingsFile(text)) return { name, text }
    }
    return undefined
  }

  /** Keeps a finished mix with its project, under a name that is still free. Returns its path. */
  saveExport(project: Project, file: File): Promise<string> {
    return this.alone(async () => {
      const { folder } = await this.placeFor(project)
      const exports = await folder.getDirectoryHandle(EXPORTS_FOLDER, { create: true })
      const taken = new Set((await names(exports)).map((n) => n.toLowerCase()))
      const [, base, extension] = /^(.*?)(\.[^.]*)?$/s.exec(file.name)!
      let name = fileSafe(base) + (extension ?? '')
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${fileSafe(base)} ${n}${extension ?? ''}`
      await write(exports, name, file)
      return [this.root.name, folder.name, EXPORTS_FOLDER, name].join('/')
    })
  }

  private async writeSummary(folder: FileSystemDirectoryHandle, project: Project, previousFile = '') {
    const text = summarize(project)
    const ours = await summaries(folder, previousFile)
    for (const ending of SUMMARIES) {
      const name = folder.name + ending
      const known = ours.get(name)
      if (known === undefined && (await optional(folder.getFileHandle(name)))) continue // Written, or changed, by the artist.
      if (known !== text) await write(folder, name, new Blob([text]))
      ours.delete(name)
      break
    }
    for (const old of ours.keys()) await optional(folder.removeEntry(old)) // Under the previous name of the project.
  }

  loadProject(id: string): Promise<unknown> {
    return this.alone(async () => {
      // Looked up afresh: the folder may have been renamed or replaced by hand.
      await this.scan()
      const place = this.places.get(id)
      if (!place) throw new Error('This project is no longer in the folder.')
      if (!place.damaged) {
        const data = await readProject(place.folder, place.file)
        if (data) {
          await this.backUp(id, place).catch(() => {}) // Reading must work even on a full disk.
          return data
        }
      }
      const previous = await readBackup(place.folder)
      if (!previous) {
        throw new Error(`The file "${place.folder.name}/${place.file}" is damaged. Its recordings are still in "${place.folder.name}/${AUDIO_FOLDER}".`)
      }
      // Set the damaged file aside, in case someone can still make use of it.
      const damaged = await optional(place.folder.getFileHandle(place.file).then((h) => h.getFile()))
      if (damaged) await write(await place.folder.getDirectoryHandle(BACKUP_FOLDER, { create: true }), `damaged ${Date.now()}.json`, damaged)
      return previous
    })
  }

  deleteProject(id: string): Promise<LeftBehind | null> {
    return this.alone(async () => {
      const place = await this.find(id)
      if (!place) return null
      const { folder } = place
      const data = (await readProject(folder, place.file)) ?? (await readBackup(folder))
      if (!data) throw new Error(`This project cannot be read. Delete the folder "${folder.name}" yourself if you no longer need its recordings.`)
      const ours = Object.keys((data.assets as object | undefined) ?? {})
      const audio = await optional(folder.getDirectoryHandle(AUDIO_FOLDER))
      if (audio) {
        // A copy of the project file, made by the artist in the same folder, keeps its recordings.
        const needed = [...(await soundsOfCopies(folder, place.file))]
        for (const name of await names(audio)) {
          // Those of takes that were undone are no longer in the project, but bear a name of ours too.
          if (!OUR_AUDIO.test(name) && !ours.some((asset) => belongsTo(name, asset))) continue
          if (!needed.some((asset) => belongsTo(name, asset))) await audio.removeEntry(name)
        }
        await removeIfEmpty(folder, audio)
      }
      const backup = await optional(folder.getDirectoryHandle(BACKUP_FOLDER))
      if (backup) {
        await optional(backup.removeEntry(BACKUP_FILE))
        for (const name of await names(backup)) if (DELETION.test(name) || DAMAGED_FILE.test(name)) await backup.removeEntry(name)
        await removeIfEmpty(folder, backup)
      }
      for (const name of (await summaries(folder, place.file)).keys()) await optional(folder.removeEntry(name))
      await optional(folder.removeEntry(place.file))
      const exports = await optional(folder.getDirectoryHandle(EXPORTS_FOLDER))
      if (exports) await removeIfEmpty(folder, exports)
      this.places.delete(id)
      if (await removeIfEmpty(this.root, folder)) return null
      const [file] = (await names(folder)).filter((name) => !HIDDEN.test(name)).sort()
      return { folder: folder.name, file: file ?? '' }
    })
  }

  saveAudio(project: Project, asset: Asset, file: Blob): Promise<void> {
    return this.alone(async () => {
      const audio = await (await this.placeFor(project)).folder.getDirectoryHandle(AUDIO_FOLDER, { create: true })
      const extension = EXTENSIONS[asset.type.split(';')[0]] ?? 'audio'
      await write(audio, `${fileSafe(asset.name)} ${asset.id}.${extension}`, file)
    })
  }

  loadAudio(projectId: string, assetId: string): Promise<Blob | undefined> {
    return this.alone(async () => {
      const audio = await optional((await this.find(projectId))?.folder.getDirectoryHandle(AUDIO_FOLDER))
      if (!audio) return undefined
      // Found by identifier: the rest of the name may have been changed by hand.
      const name = (await names(audio)).find((n) => belongsTo(n, assetId))
      return name === undefined ? undefined : (await audio.getFileHandle(name)).getFile()
    })
  }

  /** Unused recordings stay in the folder: disk space is cheaper than a lost take. */
  async pruneAudio() {}

  /**
   * Gives the folder the name of its project, unless the artist chose another name by hand.
   * Browsers cannot rename a folder, so this makes a copy, compares it with the original byte by
   * byte, and only then removes the original. Interrupted at any point, a complete one remains.
   */
  followName(project: Project): Promise<void> {
    return this.alone(async () => {
      const place = await this.find(project.id)
      if (!place || place.damaged) return
      const { folder: old } = place
      const wanted = fileSafe(project.name)
      const base = old.name.replace(/ \d+$/, '')
      const follows = [old.name, base].some((n) => n === fileSafe(place.followed ?? place.name) || n === 'Untitled')
      if (!follows || old.name.toLowerCase() === wanted.toLowerCase() || base.toLowerCase() === wanted.toLowerCase()) return

      const written = await summaries(old, place.file)
      const folder = await this.newFolder(wanted, project.id)
      try {
        await copyFolder(old, folder, (path) => path === place.file || written.has(path))
        const next: Place = { ...place, folder, file: '', followed: project.name }
        await this.writeProject(next, toStored(project))
        await folder.removeEntry(UNFINISHED)
        this.places.set(project.id, next)
      } catch (e) {
        // Everything in the new folder is a copy we have just made.
        await removeSoon(this.root, folder.name)
        this.places.set(project.id, place)
        throw e
      }
      // The project now lives in the new folder. From here on, a failure only leaves duplicates behind.
      await old.removeEntry(place.file)
      await this.writeSummary(folder, project).catch(() => {})
      for (const name of written.keys()) await optional(old.removeEntry(name))
      await removeCopied(old, folder)
      await removeIfEmpty(this.root, old)
    })
  }

  /** Looks at every subfolder again. */
  private async scan() {
    const found = new Map<string, Place>()
    const copies: { place: Place; data: Record<string, unknown> }[] = []
    for await (const [folderName, handle] of this.root.entries()) {
      if (handle.kind !== 'directory') continue
      const folder = handle as FileSystemDirectoryHandle
      const main = await findProjectFile(folder)
      if (!main) continue // Some other folder of theirs.
      const data = main.data ?? (await readBackup(folder))
      const place: Place = {
        folder, file: main.file, name: data ? title(data, folderName) : folderName, modified: main.modified, damaged: !main.data, people: contributorsOf(data),
      }
      const id = data ? (data.id as string) : DAMAGED + folderName
      const known = this.places.get(id)
      const elsewhere = known && known.folder.name !== folderName && (await optional(known.folder.getFileHandle(known.file)))
      if (data && (found.has(id) || elsewhere)) copies.push({ place, data })
      else found.set(id, { ...place, followed: known?.folder.name === folderName ? known.followed : undefined })
    }
    // Someone duplicated a project folder to try another version: it becomes a project of its own.
    for (const { place, data } of copies) {
      if (place.damaged) continue
      const id = newId()
      const name = place.folder.name
      await this.writeProject(place, { ...data, id, name })
      found.set(id, place)
    }
    this.places = found
  }

  private async find(id: string) {
    if (!this.places.has(id)) await this.scan()
    return this.places.get(id)
  }

  private async placeFor(project: Project): Promise<Place> {
    const known = await this.find(project.id)
    if (known) return known
    const folder = await this.newFolder(fileSafe(project.name), project.id)
    const place: Place = { folder, file: '', name: project.name, modified: 0, damaged: false }
    // Written first, so that the folder is recognised even if we are interrupted right after.
    await this.writeProject(place, toStored(project))
    await folder.removeEntry(UNFINISHED)
    this.places.set(project.id, place)
    return place
  }

  /** Creates a folder that did not exist, or takes over one that we left unfinished. */
  private async newFolder(base: string, id: string): Promise<FileSystemDirectoryHandle> {
    let name = base
    for (let n = 2; ; n++) {
      const existing = await optional(this.root.getDirectoryHandle(name))
      if (existing) {
        const mark = await optional(existing.getFileHandle(UNFINISHED).then((h) => h.getFile()).then((f) => f.text()))
        if (mark?.includes(id)) return existing
      } else if (!(await optional(this.root.getFileHandle(name)))) break
      name = `${base} ${n}`
    }
    const folder = await this.root.getDirectoryHandle(name, { create: true })
    await write(folder, UNFINISHED, new Blob([`Melo Studios is preparing this folder. You can delete it if this file is still here tomorrow. ${id}`]))
    return folder
  }

  /** The project file bears the name of its folder. */
  private async writeProject(place: Place, project: { id?: unknown; name?: unknown }) {
    const file = place.folder.name + EXTENSION
    await write(place.folder, file, new Blob([JSON.stringify(project, null, 2)]))
    if (place.file && place.file !== file) await optional(place.folder.removeEntry(place.file))
    // The folder still bears the name the project had: remember it until `followName`.
    place.followed ??= place.name
    Object.assign(place, { file, name: String(project.name), modified: Date.now(), damaged: false, people: contributorsOf(project) })
  }

  /**
   * Deleting a track takes its recordings out of the project, and undo ends with the page. So the
   * last version that held them stays, dated, however long nobody notices.
   */
  private async keepDeleted({ folder, file }: Place, next: Project) {
    const before = file && (await readProject(folder, file))
    if (!before) return
    const kept = withOriginals(mentionedAudio(next.tracks), next.assets)
    if ([...withOriginals(mentionedAudio(before.tracks), before.assets)].every((id) => kept.has(id))) return
    const backup = await folder.getDirectoryHandle(BACKUP_FOLDER, { create: true })
    let now = Date.now()
    const name = () => `${BEFORE_DELETION}${timestamp(new Date(now))}.json`
    while (await optional(backup.getFileHandle(name()))) now += 1000
    await write(backup, name(), new Blob([JSON.stringify(before)]))
    const old = (await names(backup)).filter((name) => DELETION.test(name)).sort()
    for (const name of old.slice(0, -MOST_DELETIONS)) await optional(backup.removeEntry(name))
  }

  private async backUp(id: string, { folder, file }: Place) {
    const data = file && (await readProject(folder, file))
    if (!data) return
    await write(await folder.getDirectoryHandle(BACKUP_FOLDER, { create: true }), BACKUP_FILE, new Blob([JSON.stringify(data)]))
    this.backedUp.set(id, Date.now())
  }
}

const DELETION = new RegExp(`^${BEFORE_DELETION}\\d{4}(-\\d\\d){2} \\d\\d(\\.\\d\\d){2}\\.json$`)

/** Local time, in an order that sorts, and that every system accepts in a file name. */
function timestamp(now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  const date = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-')
  return `${date} ${[now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join('.')}`
}

/** Removes a folder we have just written to. A file can stay locked for a moment after a failed writing. */
async function removeSoon(parent: FileSystemDirectoryHandle, name: string) {
  for (const wait of [0, 50, 200, 800]) {
    await new Promise((done) => setTimeout(done, wait))
    const removed = await parent.removeEntry(name, { recursive: true }).then(() => true, (e) => e?.name === 'NotFoundError')
    if (removed) return
  }
}

/** The project file of a folder. `data` is missing if the file is there but damaged. */
async function findProjectFile(folder: FileSystemDirectoryHandle) {
  if (await optional(folder.getFileHandle(UNFINISHED))) return null
  const found: { file: string; modified: number; data?: Record<string, unknown> }[] = []
  for (const file of await names(folder)) {
    if (!file.toLowerCase().endsWith(EXTENSION) && file !== OLD_FILE) continue
    if (file.startsWith('.')) continue // macOS leaves such files on some disks.
    const blob = await optional(folder.getFileHandle(file).then((h) => h.getFile()))
    // An exported project is a ZIP that also ends in .melo: it is not the project file.
    if (!blob || (await blob.slice(0, 2).text()) === 'PK') continue
    const data = await readJson(blob)
    // Any program may use a file called project.json.
    if (file === OLD_FILE && data && !isIdentifier(data.id)) continue
    found.push({ file, modified: blob.lastModified, data: isIdentifier(data?.id) ? data : undefined })
  }
  const rank = (f: (typeof found)[number]) => (f.data ? 2 : 0) + (f.file === folder.name + EXTENSION ? 1 : 0)
  return found.sort((a, b) => rank(b) - rank(a) || b.modified - a.modified)[0] ?? null
}

/** The recordings used by the other project files of a folder. */
async function soundsOfCopies(folder: FileSystemDirectoryHandle, except: string): Promise<Set<string>> {
  const used = new Set<string>()
  for (const file of await names(folder)) {
    if (file === except || !/\.(melo|json)$/i.test(file)) continue
    const copy = await readProject(folder, file)
    for (const id of withOriginals(mentionedAudio(copy?.tracks), copy?.assets)) used.add(id)
  }
  return used
}

async function readProject(folder: FileSystemDirectoryHandle, file: string) {
  const blob = await optional(folder.getFileHandle(file).then((h) => h.getFile()))
  const data = blob && (await readJson(blob))
  return isIdentifier(data?.id) ? data : undefined
}

/**
 * The summaries we wrote for a project and that nobody has changed, by name. A copy made by the
 * artist under another name is theirs.
 */
async function summaries(folder: FileSystemDirectoryHandle, projectFile: string): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  const bases = new Set([folder.name, projectFile.replace(/\.[^.]*$/, '') || folder.name])
  for (const name of [...bases].flatMap((base) => SUMMARIES.map((ending) => base + ending))) {
    const text = await readText(folder, name)
    if (text !== undefined && isOurSummary(text)) found.set(name, text)
  }
  return found
}

async function readText(folder: FileSystemDirectoryHandle, name: string) {
  return optional(folder.getFileHandle(name).then((h) => h.getFile()).then((f) => f.text()))
}

async function readBackup(folder: FileSystemDirectoryHandle) {
  const backup = await optional(folder.getDirectoryHandle(BACKUP_FOLDER))
  return backup && readProject(backup, BACKUP_FILE)
}

/** Copies everything, the artist's own files included, and compares each copy with its original. */
async function copyFolder(from: FileSystemDirectoryHandle, to: FileSystemDirectoryHandle, skip: (path: string) => boolean, path = '') {
  for (const name of await names(from)) {
    if (skip(path + name) || HIDDEN.test(name)) continue
    const folder = await optional(from.getDirectoryHandle(name))
    if (folder) {
      await copyFolder(folder, await to.getDirectoryHandle(name, { create: true }), skip, `${path}${name}/`)
      continue
    }
    const original = await (await from.getFileHandle(name)).getFile()
    await write(to, name, original)
    if (!(await same(original, await (await to.getFileHandle(name)).getFile()))) throw new Error(`"${name}" could not be copied.`)
  }
}

/** Removes from `old` every file whose exact copy is in `copy`, and the folders left empty. */
async function removeCopied(old: FileSystemDirectoryHandle, copy: FileSystemDirectoryHandle) {
  for (const name of await names(old)) {
    const [a, b] = await Promise.all([old, copy].map((f) => optional(f.getDirectoryHandle(name))))
    if (a && b) {
      await removeCopied(a, b)
      await removeIfEmpty(old, a)
      continue
    }
    const [x, y] = await Promise.all([old, copy].map((f) => optional(f.getFileHandle(name).then((h) => h.getFile()))))
    if (x && y && (await same(x, y))) await old.removeEntry(name)
  }
}

/** Left in folders by macOS and Windows, and hidden from the person: for them, such a folder is empty. */
const HIDDEN = /^(\.DS_Store|\._.*|\.localized|Thumbs\.db|desktop\.ini)$/i

/** Removes a folder that looks empty. Returns whether it is gone. */
async function removeIfEmpty(parent: FileSystemDirectoryHandle, folder: FileSystemDirectoryHandle): Promise<boolean> {
  // The Finder may write its file again at any moment, when the folder is open on the screen.
  for (let attempt = 0; attempt < 3; attempt++) {
    const left = await names(folder)
    if (!left.every((name) => HIDDEN.test(name))) return false
    for (const name of left) await folder.removeEntry(name).catch(() => {})
    if (await parent.removeEntry(folder.name).then(() => true, (e) => e?.name === 'NotFoundError')) return true
  }
  return false
}

async function same(a: Blob, b: Blob): Promise<boolean> {
  if (a.size !== b.size) return false
  const part = 8 * 1024 * 1024
  for (let at = 0; at < a.size; at += part) {
    const [x, y] = await Promise.all([a, b].map(async (f) => new Uint8Array(await f.slice(at, at + part).arrayBuffer())))
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
  }
  return true
}

const OUR_AUDIO = / [0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[a-z0-9]+$/
const DAMAGED_FILE = /^damaged \d+\.json$/
const belongsTo = (fileName: string, assetId: string) => fileName.replace(/\.[^.]*$/, '').endsWith(` ${assetId}`)
const title = (data: Record<string, unknown>, fallback: string) => (typeof data.name === 'string' && data.name.slice(0, 200)) || fallback

/** A name every system accepts, and short enough once the identifier is added. */
export function fileSafe(name: string): string {
  const safe = [...name.normalize('NFC')].slice(0, 60).join('').replace(/[\\/:*?"<>|~\u0000-\u001f\u007f]/g, '_').replace(/^[. ]+|[. ]+$/g, '')
  // Reserved by Windows whatever the extension.
  return !safe || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(safe) ? `${safe || 'Untitled'}_`.replace(/^Untitled_$/, 'Untitled') : safe
}

async function names(folder: FileSystemDirectoryHandle): Promise<string[]> {
  const all: string[] = []
  for await (const [name] of (folder as FolderHandle).entries()) all.push(name)
  return all
}

/** The browser writes to a temporary file and swaps it in on close: a crash cannot leave half a file. */
async function write(folder: FileSystemDirectoryHandle, name: string, data: Blob) {
  const stream = await (await folder.getFileHandle(name, { create: true })).createWritable()
  try {
    await stream.write(data)
  } catch (e) {
    await stream.abort().catch(() => {})
    throw e
  }
  await stream.close()
}

async function readJson(file: Blob): Promise<Record<string, unknown> | undefined> {
  try {
    const data: unknown = JSON.parse(await file.text())
    return typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/** Undefined when the file or folder does not exist, or is of the other kind. */
async function optional<T>(work: Promise<T> | undefined): Promise<T | undefined> {
  try {
    return await work
  } catch (e) {
    if (e instanceof DOMException && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError')) return undefined
    throw e
  }
}

/** Turns browser errors into something an artist can act on. */
async function guard<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (e) {
    if (!(e instanceof DOMException)) throw e
    if (e.name === 'NotFoundError') throw new Error('The project folder cannot be found. Has it been moved, or its disk unplugged?')
    if (e.name === 'NotAllowedError') throw new Error('The browser no longer has access to the project folder.')
    if (e.name === 'QuotaExceededError') throw new Error('There is no space left on this disk to save the project.')
    throw e
  }
}
