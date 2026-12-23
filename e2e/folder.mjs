// Tests saving projects in a folder, in a real Chrome. The folder picker cannot be driven by a test,
// so it is replaced by a private folder of the browser, which offers the same functions.
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'

const server = await createServer({ server: { port: 4184 }, logLevel: 'error', optimizeDeps: { include: ['mediabunny', '@mediabunny/mp3-encoder', '@mediabunny/flac-encoder'] } })
await server.listen()
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
})

let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}

async function open() {
  const page = await browser.newPage()
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  await page.goto('http://localhost:4184/e2e/harness.html')
  await page.waitForFunction(() => window.Studio)
  await page.evaluate(() => {
    window.pick = (name) => {
      window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true })
    }
    window.tree = async (folder, path = '') => {
      const all = []
      for await (const [name, h] of folder.entries()) all.push(...(h.kind === 'directory' ? await tree(h, path + name + '/') : [path + name]))
      return all.sort()
    }
    window.root = async (name) => (await navigator.storage.getDirectory()).getDirectoryHandle(name)
    const SR = (window.SR = new AudioContext().sampleRate)
    window.sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    // Tone bursts at irregular times: unambiguous to align, and friendly to lossy codecs.
    window.pattern = (seconds, seed = 1) => {
      const out = new Float32Array(seconds * SR)
      for (let at = 0.1 + seed * 0.013; at < seconds - 0.2; at += 0.31 + 0.07 * Math.sin(at * 9 + seed)) {
        for (let i = 0; i < 2400; i++) {
          out[Math.round(at * SR) + i] = 0.4 * Math.sin(Math.PI * i / 2400) ** 2 * Math.sin((2 * Math.PI * (500 + 300 * seed) * i) / SR + (i * i) / 9000)
        }
      }
      return out
    }
    window.wav = (name, ...channels) => new File([encodeWav(channels, SR, 32)], name, { type: 'audio/wav' })
    window.maxDiff = (a, b) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - (b[i] ?? 0))), 0)
    window.lag = (reference, signal, range = 4800) => {
      let best = -Infinity
      let at = 0
      for (let l = -range; l <= range; l++) {
        let dot = 0
        for (let i = range; i < reference.length - range; i += 3) dot += reference[i] * (signal[i + l] ?? 0)
        if (dot > best) [best, at] = [dot, l]
      }
      return at
    }
  })
  return page
}

try {
  const page = await open()

  const moved = await page.evaluate(async () => {
    const s = (window.studio = await Studio.create({ database: 'e2e-folder' }))
    await s.importFiles([wav('Old: guitar?.wav', pattern(1, 2))])
    s.edit((p) => ({ ...p, name: 'Old song' }))
    await s.createProject('My song / demo')
    await s.importFiles([wav('Lead voice.wav', pattern(2, 1))])
    const before = await s.render()
    pick('music')
    const chosen = await s.chooseFolder()
    const files = await tree(await root('music'))
    const browserLeft = (await s.storage.listProjects()).length
    s.edit((p) => edit.updateTrack(p, p.tracks[0].id, { name: 'Changed' }))
    await s.flush()
    const id = s.project.id
    const list = await s.listProjects()
    await s.openProject(list.find((p) => p.id !== id).id)
    const old = s.project.tracks.length
    await s.openProject(id)
    const after = await s.render()
    return { chosen, files, browserLeft, folder: s.state.folder, list: list.map((p) => p.name), old, name: s.project.tracks[0].name, diff: maxDiff(before.getChannelData(0), after.getChannelData(0)), id, problem: s.state.problem }
  })
  console.log(JSON.stringify(moved, null, 1))
  check(moved.chosen && moved.folder === 'music' && moved.browserLeft === 0 && moved.list.length === 2, 'projects move from the browser to the folder')
  check(moved.files.length === 9 && moved.files.includes('Melo Studios.md') && moved.files.includes('My song _ demo/My song _ demo.md') && moved.files.some((f) => /^My song _ demo\/audio\/Lead voice [\w-]+\.wav$/.test(f)), 'the folder is readable by a person')
  check(moved.old === 1 && moved.name === 'Changed' && moved.diff === 0 && !moved.problem, 'projects reopen from the folder with their audio')

  const care = await page.evaluate(async () => {
    const s = window.studio
    const music = await root('music')
    // A copy of a project made by hand, a file of the artist, and an unrelated folder.
    const put = async (folder, name, data) => { const w = await (await folder.getFileHandle(name, { create: true })).createWritable(); await w.write(data); await w.close() }
    const original = await music.getDirectoryHandle('My song _ demo')
    const copy = await music.getDirectoryHandle('My song v2', { create: true })
    await put(copy, 'My song _ demo.melo', await (await original.getFileHandle('My song _ demo.melo')).getFile())
    await put(await music.getDirectoryHandle('Old song'), 'lyrics.txt', 'la la')
    await put(await music.getDirectoryHandle('Holidays', { create: true }), 'project.json', '{"something":"else"}')
    const list = await s.listProjects()
    const same = (await s.listProjects()).map((p) => p.id).sort().join() === list.map((p) => p.id).sort().join()
    await s.deleteProject(list.find((p) => p.name === 'Old song').id)
    await s.createProject('My song / demo')
    s.edit((p) => edit.addTrack(p))
    await s.flush()
    return { names: list.map((p) => p.name), unique: new Set(list.map((p) => p.id)).size, same, files: await tree(music) }
  })
  console.log(JSON.stringify(care, null, 1))
  check(care.names.length === 3 && care.unique === 3 && care.same && care.names.includes('My song v2'), 'a folder copied by hand becomes a project of its own')
  check(care.files.includes('Old song/lyrics.txt') && !care.files.some((f) => /Old song.*(melo|json|wav)$/.test(f)) && care.files.includes('Holidays/project.json'), 'deleting a project leaves the files of the artist alone')
  check(care.files.includes('My song _ demo 2/My song _ demo 2.melo') && care.files.includes('My song v2/My song v2.melo'), 'two projects with the same name do not mix')

  const renamed = await page.evaluate(async () => {
    const s = window.studio
    const music = await root('music')
    const put = async (folder, name, data) => { const w = await (await folder.getFileHandle(name, { create: true })).createWritable(); await w.write(data); await w.close() }
    const of = async (name) => (await tree(music)).filter((f) => f.startsWith(name + '/')).map((f) => f.replace(/[0-9a-f-]{36}/, 'ID'))
    await s.createProject()
    await s.importFiles([wav('Guitar.wav', pattern(1, 1))])
    await s.flush()
    const before = await of('Untitled')
    await put(await music.getDirectoryHandle('Untitled'), 'chords.txt', 'Am F C G')
    await put(await music.getDirectoryHandle('Untitled'), '.DS_Store', 'mac')
    await put(await (await music.getDirectoryHandle('Untitled')).getDirectoryHandle('audio'), '.DS_Store', 'mac')
    const { id } = s.project
    const sound = await s.render()
    for (const name of ['M', 'My', 'My hit']) s.edit((p) => ({ ...p, name }), 'name')
    s.endGesture()
    await sleep(2600)
    const after = await of('My hit')
    const old = await of('Untitled')
    const oldFolder = await music.getDirectoryHandle('Untitled').then(() => true, () => false)
    s.edit((p) => edit.addTrack(p)) // Still saved, in the new place.
    await s.flush()
    const small = await (await (await music.getDirectoryHandle('My hit')).getFileHandle('My hit.melo')).getFile()
    const complete = await s.exportProject()
    await s.createProject()
    const reopened = await s.importProject(small)
    const same = s.project.id === id && maxDiff(sound.getChannelData(0), (await s.render()).getChannelData(0)) === 0 && s.project.tracks.length === 2
    const added = await s.importProject(complete)
    const other = s.project.id !== id
    const stranger = await s.importProject(new File([JSON.stringify({ ...s.project, id: 'elsewhere' })], 'x.melo')).catch((e) => e.message)

    // The disk fills up in the middle of a renaming: nothing may be missing.
    await s.openProject(id)
    const write = FileSystemWritableFileStream.prototype.write
    let writes = 0
    FileSystemWritableFileStream.prototype.write = function (...args) { return ++writes > 3 ? Promise.reject(new DOMException('full', 'QuotaExceededError')) : write.apply(this, args) }
    s.edit((p) => ({ ...p, name: 'Too big' }))
    await sleep(2600)
    FileSystemWritableFileStream.prototype.write = write
    const failed = { kept: await of('My hit'), partial: await of('Too big'), problem: s.state.problem }
    s.dismissProblem()
    return { before, after, old, oldFolder, reopened, same, added, other, stranger, failed, id }
  })
  console.log(JSON.stringify(renamed, null, 1))
  check(renamed.after.length === 5 && renamed.after.includes('My hit/My hit.md') && renamed.after.includes('My hit/My hit.melo') && renamed.after.includes('My hit/chords.txt') && !renamed.old.length && !renamed.oldFolder, 'renaming a project renames its folder and file, and keeps everything in it')
  check(renamed.reopened === 'reopened' && renamed.same, 'the .melo file of a folder reopens the project')
  check(renamed.added === 'added' && renamed.other && renamed.stranger.includes('Choose the folder'), 'a complete .melo is added as a new project, and one without its audio explains itself')
  check(renamed.failed.kept.some((f) => f.endsWith('.wav')) && renamed.failed.kept.includes('My hit/My hit.melo') && !renamed.failed.partial.length && renamed.failed.problem.includes('previous name'), 'a renaming that fails loses nothing')

  // The Finder hides its own files in folders, which then look empty.
  const gone = await page.evaluate(async () => {
    const s = window.studio
    const music = await root('music')
    const put = async (folder, name, data) => { const w = await (await folder.getFileHandle(name, { create: true })).createWritable(); await w.write(data); await w.close() }
    const make = async (name) => {
      await s.createProject(name)
      await s.importFiles([wav('Kept.wav', pattern(1))])
      await s.flush()
      await s.importFiles([wav('Undone.wav', pattern(1, 2))])
      await s.flush()
      s.undo()
      s.edit((p) => edit.removeTrack(p, p.tracks[0].id))
      await s.flush()
      const folder = await music.getDirectoryHandle(name)
      await put(folder, '.DS_Store', 'mac')
      for (const part of ['audio', 'backup', 'exports']) await put(await folder.getDirectoryHandle(part, { create: true }), '.DS_Store', 'mac')
      return { folder, id: s.project.id }
    }
    const remove = async (id) => {
      await s.createProject()
      await s.deleteProject(id)
      const { problem } = s.state
      s.dismissProblem()
      return problem
    }
    const first = await make('Swept')
    const silent = await remove(first.id)
    const swept = await music.getDirectoryHandle('Swept').then(() => false, () => true)
    const second = await make('With a mix')
    await s.saveExport(new File(['x'], 'With a mix.mp3'))
    const said = await remove(second.id)
    const left = (await tree(second.folder)).filter((f) => !f.includes('.DS_Store'))
    // A copy of the project file made in the Finder, in the same folder.
    await s.createProject('Song')
    await s.importFiles([wav('Kept.wav', pattern(1))])
    await s.flush()
    const kept = s.project.tracks[0].clips[0].assetId
    const third = { id: s.project.id, folder: await music.getDirectoryHandle('Song') }
    await put(third.folder, 'Song v2.melo', await (await third.folder.getFileHandle('Song.melo')).getFile())
    await s.importFiles([wav('Later.wav', pattern(1, 2))])
    await s.flush()
    await remove(third.id)
    const copy = (await tree(third.folder)).map((f) => f.replace(kept, 'KEPT'))
    await s.openProject(third.id)
    const opened = { clips: s.project.tracks.length, problem: s.state.problem }
    return { silent, swept, said, left, copy, opened }
  })
  console.log(JSON.stringify(gone, null, 1))
  check(gone.swept && gone.silent === null, 'deleting a project removes its folder, even with the hidden files of the computer in it')
  check(gone.copy.join() === 'Song v2.melo,audio/Kept KEPT.wav' && gone.opened.clips === 1 && !gone.opened.problem, 'a copy of the project file in the same folder keeps its recordings')
  check(gone.left.join() === 'exports/With a mix.mp3' && gone.said.includes('"With a mix"') && gone.said.includes('"exports"'), 'a folder that holds a file of the artist stays, and the artist is told')

  const pages = await page.evaluate(async () => {
    const s = window.studio
    const music = await root('music')
    const put = async (folder, name, data) => { const w = await (await folder.getFileHandle(name, { create: true })).createWritable(); await w.write(data); await w.close() }
    const read = async (folder, name) => (await (await folder.getFileHandle(name)).getFile()).text()
    await s.createProject('Notes')
    s.edit((p) => edit.addTrack(p, model.newTrack('Voice')))
    await s.flush()
    const folder = await music.getDirectoryHandle('Notes')
    const first = await read(folder, 'Notes.md')
    await put(folder, 'Copy for a friend.md', first)
    await put(folder, 'Notes.md', first + 'Call the drummer!') // Now it belongs to the artist.
    s.edit((p) => ({ ...p, tempo: 93 }))
    await s.flush()
    const theirs = await read(folder, 'Notes.md')
    const ours = await read(folder, 'Notes - summary.md')
    const mix = () => new File(['x'], 'Notes.mp3')
    const exported = [await s.saveExport(mix()), await s.saveExport(mix())]
    const { id } = s.project

    // A track deleted by mistake, and noticed long after: the project has been saved and opened many times since.
    await s.importFiles([wav('Best take.wav', pattern(1))])
    await s.flush()
    const [sung] = s.project.tracks.filter((t) => t.clips.length)
    s.edit((p) => edit.removeTrack(p, sung.id))
    await s.flush()
    s.edit((p) => ({ ...p, tempo: 94 }))
    await s.flush()
    for (let n = 0; n < 2; n++) {
      await s.createProject()
      await s.openProject(id)
    }
    const inBackup = async () => (await tree(await folder.getDirectoryHandle('backup'))).filter((f) => f.startsWith('Before'))
    const kept = await inBackup()
    const before = await read(await folder.getDirectoryHandle('backup'), kept[0])
    await s.createProject()
    await put(folder, 'Notes.melo', before)
    await s.openProject(id)
    const restored = { files: kept.length, clips: s.project.tracks.flatMap((t) => t.clips).length, sound: (await s.render()).length > SR / 2, problem: s.state.problem }

    await s.createProject()
    await s.deleteProject(id)
    const left = (await tree(music)).filter((f) => f.startsWith('Notes/'))

    s.saveSettings({ Look: 'Wave' })
    await sleep(700)
    const settings = await read(music, 'Melo Studios.md')
    await put(music, 'Melo Studios.md', settings.replace('Wave', 'Reel') + '\nBuy strings!\n')
    return { first, theirs, ours, exported, left, settings, restored }
  })
  console.log(JSON.stringify(pages, null, 1))
  check(pages.first.includes('Voice') && pages.theirs.includes('Call the drummer!') && !pages.theirs.includes('93') && pages.ours.includes('93 BPM'), 'each project has a summary, which never replaces a page of the artist')
  check(pages.restored.files === 1 && pages.restored.clips === 1 && pages.restored.sound && !pages.restored.problem, 'the version before a track was deleted stays, and opens with its recordings')
  check(pages.exported.join() === 'music/Notes/exports/Notes.mp3,music/Notes/exports/Notes 2.mp3' && pages.left.join() === 'Notes/Copy for a friend.md,Notes/Notes.md,Notes/exports/Notes 2.mp3,Notes/exports/Notes.mp3', 'exports are kept with their project, and never overwritten')

  const damaged = await page.evaluate(async (id) => {
    const s = window.studio
    const music = await root('music')
    const put = async (folder, name, data) => { const w = await (await folder.getFileHandle(name, { create: true })).createWritable(); await w.write(data); await w.close() }
    await s.createProject()
    const hit = await music.getDirectoryHandle('My hit')
    await put(hit, 'My hit.melo', '{"version":1,')
    await put(await music.getDirectoryHandle('Lost', { create: true }), 'Lost.melo', '')
    const list = (await s.listProjects()).filter((p) => p.damaged).map((p) => [p.id === id, p.name])
    const lost = await s.openProject('damaged:Lost').catch((e) => e.message)
    await s.openProject(id)
    const tracks = s.project.tracks.length
    s.edit((p) => edit.addTrack(p))
    await s.flush()
    const files = (await tree(music)).filter((f) => f.startsWith('My hit/'))
    const healthy = !(await s.listProjects()).find((p) => p.id === id).damaged
    await s.createProject()
    await music.removeEntry('Lost', { recursive: true })
    return { list, lost, tracks, files, healthy, total: (await s.listProjects()).length }
  }, renamed.id)
  console.log(JSON.stringify(damaged, null, 1))
  check(damaged.list.length === 2 && damaged.lost.includes('damaged') && damaged.tracks >= 1 && damaged.healthy && damaged.files.some((f) => f.includes('backup/damaged')), 'a damaged project stays in the list, and its previous version opens')

  const second = await open()
  const back = await second.evaluate(async () => {
    const proto = FileSystemHandle.prototype
    const real = proto.queryPermission
    proto.queryPermission = async () => 'prompt'
    const s = await Studio.create({ database: 'e2e-folder' })
    const waiting = [s.state.folder, s.state.folderNeedsPermission]
    await s.importFiles([wav('Meanwhile.wav', pattern(1, 3))])
    proto.requestPermission = async () => 'denied'
    const refused = await s.reconnectFolder()
    proto.requestPermission = async () => 'granted'
    const accepted = await s.reconnectFolder()
    const names = (await s.listProjects()).length
    await s.dispose()
    proto.queryPermission = real
    const again = await Studio.create({ database: 'e2e-folder' })
    const automatic = again.state.folder
    const settings = { ...again.state.settings }
    again.saveSettings({ Theme: 'Night' })
    await sleep(700)
    const written = await (await (await (await root('music')).getFileHandle('Melo Studios.md')).getFile()).text()
    pick('other')
    await again.chooseFolder()
    const other = (await again.listProjects()).length
    await again.forgetFolder()
    const end = [again.state.folder, (await again.listProjects()).length]
    await again.dispose()
    const last = await Studio.create({ database: 'e2e-folder' })
    return { settings, written, waiting, refused, accepted, names, automatic, other, end, forgotten: last.state.folder }
  })
  console.log(JSON.stringify(back))
  check(back.waiting[0] === null && back.waiting[1] && !back.refused && back.accepted && back.names === damaged.total + 1, 'access can be given again, and work done meanwhile joins the folder')
  check(back.automatic === 'music' && back.other === 0 && back.end[0] === null && back.end[1] === 0 && back.forgotten === null, 'the folder is remembered, changed and forgotten')

  check(back.settings.Look === 'Reel' && back.written.includes('- Look: Reel\n- Theme: Night') && back.written.includes('Buy strings!'), 'settings changed by hand are read again, and the rest of the page is kept')

  // The disk is unplugged while working.
  const lost = await page.evaluate(async () => {
    const s = window.studio
    await (await navigator.storage.getDirectory()).removeEntry('music', { recursive: true })
    s.edit((p) => edit.addTrack(p))
    await s.flush()
    return { saving: s.state.saving, problem: s.state.problem, file: (await s.exportProject()).size > 0 }
  })
  console.log(JSON.stringify(lost))
  check(lost.saving === 'failed' && lost.problem.includes('cannot be found') && lost.file, 'a missing folder is reported, and the project can still be exported')
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)
