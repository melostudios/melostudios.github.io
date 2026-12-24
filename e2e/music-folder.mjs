// The studio asks for a folder before the first project, and the window of the browser cannot be driven
// by a test: a private folder of the browser, which offers the same functions, replaces it.
/** Call it before opening the page. */
export const withMusicFolder = async (page, name = 'My music') => {
  await withoutDelayWindow(page)
  return page.evaluateOnNewDocument((folder) => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true })
  }, name)
}

/** The first visit offers to measure the recording delay: as if this had already been refused. */
export const withoutDelayWindow = (page) => page.evaluateOnNewDocument(() => {
  try {
    const settings = JSON.parse(localStorage.getItem('melo:settings') ?? '{}')
    localStorage.setItem('melo:settings', JSON.stringify({ 'Recording delay': 'Browser estimate', ...settings }))
  } catch { /* A blank page has no storage. */ }
})
