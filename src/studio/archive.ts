import { unzip, zip, type Zippable } from 'fflate'
import { isPattern, newId, parseProject, type Project } from './model'

/** A `.melo` file is an ordinary ZIP: `project.json` plus the original audio files. */
export const PROJECT_EXTENSION = 'melo'
export const usedAssets = (p: Project) => new Set(p.tracks.flatMap((t) => [...t.clips, ...t.takes].map((c) => c.assetId)))

/** Those that have a file. Beats and notes are computed. */
export const recordedAssets = (p: Project) => new Set([...usedAssets(p)].filter((id) => !isPattern(p.assets[id])))

export async function zipFiles(files: { path: string; data: Blob }[]): Promise<Blob> {
  const entries: Zippable = {}
  // Audio barely compresses: storing it as is keeps saving fast.
  for (const { path, data } of files) entries[path] = [new Uint8Array(await data.arrayBuffer()), { level: 0 }]
  return new Promise((resolve, reject) =>
    zip(entries, (error, data) => (error ? reject(error) : resolve(new Blob([data as Uint8Array<ArrayBuffer>], { type: 'application/zip' })))),
  )
}

/** Packs what is there: a backup without one recording is better than no backup. `missing` names the others. */
export async function packProject(
  project: Project,
  load: (assetId: string) => Promise<Blob | undefined>,
): Promise<{ file: Blob; missing: string[] }> {
  const missing: string[] = []
  const used = usedAssets(project)
  const assets = Object.fromEntries(Object.entries(project.assets).filter(([id]) => used.has(id)))
  const files = [{ path: 'project.json', data: new Blob([JSON.stringify({ ...project, assets }, null, 2)]) }]
  for (const asset of Object.values(assets)) {
    if (isPattern(asset)) continue
    const data = await load(asset.id).catch(() => undefined)
    if (data) files.push({ path: `audio/${asset.id}`, data })
    else missing.push(asset.name)
  }
  return { file: await zipFiles(files), missing }
}

/** Opens a shared file as a new, separate project. */
export async function unpackProject(file: Blob): Promise<{ project: Project; audio: Map<string, Blob> }> {
  let entries: Record<string, Uint8Array>
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    entries = await new Promise((resolve, reject) => unzip(bytes, (error, data) => (error ? reject(error) : resolve(data))))
  } catch {
    throw new Error('This is not a Melo Studios project.')
  }
  if (!entries['project.json']) throw new Error('This is not a Melo Studios project.')
  let data: unknown
  try {
    data = JSON.parse(new TextDecoder().decode(entries['project.json']))
  } catch {
    throw new Error('The project file is damaged.')
  }
  const project = { ...parseProject(data), id: newId() }
  const audio = new Map<string, Blob>()
  for (const id of recordedAssets(project)) {
    const bytes = entries[`audio/${id}`]
    if (!bytes) continue // The project still opens, and says what is missing.
    audio.set(id, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: project.assets[id].type }))
  }
  return { project, audio }
}
