import { quietNextStart } from './splash'

/**
 * Makes new versions take over without the user having to reload twice.
 *
 * The offline cache serves the app instantly, which means a newly deployed
 * version first installs in the background. When it has taken control, we
 * reload once so the screen shows it. (Skipped on the very first visit, when
 * there was no older version to replace.)
 */
export function keepAppUpToDate() {
  if (!('serviceWorker' in navigator)) return
  const hadOlderVersion = !!navigator.serviceWorker.controller
  let reloading = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadOlderVersion || reloading) return
    reloading = true
    quietNextStart() // the person already saw the splash when the app opened
    window.location.reload()
  })

  // Apps left open (or on the home screen) for days: look for a new version
  // whenever the app comes back to the foreground, at most every 10 minutes.
  let lastCheck = 0
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastCheck < 10 * 60_000) return
    lastCheck = Date.now()
    navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => undefined)
  })
}
