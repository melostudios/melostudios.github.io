/** What an iPad or an iPhone needs and a computer does not. An iPad calls itself a Mac: the fingers tell it apart. */
export const appleTouch = () => navigator.maxTouchPoints > 1 && /Mac|iPad|iPhone|iPod/.test(navigator.userAgent)

/** Opened from the Home Screen, where a site keeps its data for as long as its icon is there. */
export const installed = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
