/**
 * The splash / loading screen drawn by index.html.
 *
 * Phones and tablets: the branded splash shows each time the app opens, for
 * about a second (longer only if the app is still loading), then fades away.
 * Computers: the small loading mark disappears as soon as the app is ready.
 * After the app reloads itself for an update, the splash is skipped.
 */
const MIN_SHOW_MS = 1100 // phones: at least this long from the moment the page started
const NAME_SHOW_MS = 450 // phones: keep the name on screen at least this long once it appears

const el = () => document.getElementById('splash')
const branded = () =>
  window.matchMedia('(pointer: coarse)').matches && !document.documentElement.classList.contains('quick-start')
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The app's fonts are ready: show the name and tagline (they wait so they don't change font mid-animation). */
export function splashFontsReady() {
  document.documentElement.classList.add('fonts-ready')
}

/** The app has drawn its first screen underneath: take the splash away. */
export function hideSplash() {
  const splash = el()
  if (!splash) return
  const remove = () => splash.remove()
  if (!branded()) return remove()

  const wait = Math.max(MIN_SHOW_MS - performance.now(), NAME_SHOW_MS)
  setTimeout(() => {
    splash.classList.add('splash--out')
    setTimeout(remove, reducedMotion() ? 0 : 340)
  }, wait)
}

/** The next page load is the app reloading itself for an update: don't show the splash again. */
export function quietNextStart() {
  try {
    sessionStorage.setItem('streakly:quiet-start', '1')
  } catch {
    /* storage unavailable: the splash just shows once more */
  }
}
