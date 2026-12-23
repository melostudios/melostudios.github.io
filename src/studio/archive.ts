import { isPattern, newId, parseProject, toStored, usedAssets, type Project } from './model'
import { openZip, zipFiles, type ZipEntry } from './zip'

/** Far more than any song needs: a hostile file could claim terabytes. */
const LARGEST_PROJECT = 100 * 1024 * 1024
const LARGEST_AUDIO = 4 * 1024 * 1024 * 1024

/** A `.melo` file is an ordinary ZIP: `project.json` plus the original audio files. */
export const PROJECT_EXTENSION = 'melo'

/** Those that have a file. Beats and notes are computed. */
export const recordedAssets = (p: Project) => new Set([...usedAssets(p)].filter((id) => !isPattern(p.assets[id])))

/** Packs what is there: a backup without one recording is better than no backup. `missing` names the others. */
export async function packProject(
  project: Project,
  load: (assetId: string) => Promise<Blob | undefined>,
): Promise<{ file: Blob; missing: string[] }> {
  const missing: string[] = []
  const used = usedAssets(project)
  const assets = Object.fromEntries(Object.entries(project.assets).filter(([id]) => used.has(id)))
  const files = [{ path: 'project.json', data: new Blob([JSON.stringify(toStored({ ...project, assets }), null, 2)]) }]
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
  let entries: Map<string, ZipEntry>
  try {
    entries = await openZip(file)
  } catch {
    throw new Error('This is not a Melo Studios project.')
  }
  const main = entries.get('project.json')
  if (!main) throw new Error('This is not a Melo Studios project.')
  let data: unknown
  try {
    if (main.size > LARGEST_PROJECT) throw new Error('Too large.')
    data = JSON.parse(await (await main.read()).text())
  } catch {
    throw new Error('The project file is damaged.')
  }
  const project = { ...parseProject(data), id: newId() }
  const audio = new Map<string, Blob>()
  let left = LARGEST_AUDIO
  for (const id of recordedAssets(project)) {
    const entry = entries.get(`audio/${id}`)
    if (!entry || (left -= entry.size) < 0) continue // The project still opens, and says what is missing.
    const bytes = await entry.read().catch(() => null)
    if (bytes) audio.set(id, bytes.slice(0, bytes.size, project.assets[id].type))
  }
  return { project, audio }
}
