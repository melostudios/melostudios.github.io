// The studio asks for a folder before the first project, and the window of the browser cannot be driven
// by a test: a private folder of the browser, which offers the same functions, replaces it.
/** Call it before opening the page. */
export const withMusicFolder = (page, name = 'My music') => page.evaluateOnNewDocument((folder) => {
  window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true })
}, name)
