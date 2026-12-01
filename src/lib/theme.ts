import { useEffect, useState } from 'react'

/** 'system' follows the device's light/dark setting; the others override it. */
export type Theme = 'system' | 'light' | 'dark'

const KEY = 'streakly:theme'
const BAR = { light: '#fbf2e6', dark: '#1c150f' } // browser/status bar colours (index.html)

export function readTheme(): Theme {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch {
    return 'system'
  }
}

/** Applies a theme to the page. index.html runs the same logic before the first paint. */
export function applyTheme(theme: Theme) {
  const root = document.documentElement
  if (theme === 'system') delete root.dataset.theme
  else root.dataset.theme = theme

  // The two theme-color tags are tied to the device setting; point both at the
  // chosen theme so the browser bar matches, or restore them for "system".
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
    const own = meta.media.includes('dark') ? BAR.dark : BAR.light
    meta.content = theme === 'system' ? own : BAR[theme]
  })
}

export function saveTheme(theme: Theme) {
  try {
    if (theme === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, theme)
  } catch {
    /* storage unavailable: still applies for this visit */
  }
  // Recolour in one go: pause transitions for a frame so cards don't fade at different speeds.
  const root = document.documentElement
  root.classList.add('theme-switching')
  applyTheme(theme)
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')))
}

/** Another open tab changed the theme: follow it (called once from main.tsx). */
export function followThemeAcrossTabs() {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY || e.key === null) applyTheme(readTheme())
  })
}

/** The chosen theme for the picker, kept in step with other open tabs. */
export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(readTheme)
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY || e.key === null) setTheme(readTheme())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  return [theme, (t) => { saveTheme(t); setTheme(t) }]
}
