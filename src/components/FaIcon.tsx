import type { IconDefinition } from '@fortawesome/free-solid-svg-icons'

/**
 * A Font Awesome icon, drawn from the icon's own outline. Lighter than the
 * full Font Awesome renderer: only the icons used end up in the app.
 * Decorative: screen readers skip it (the text next to it says what it means).
 */
export function FaIcon({ icon, className = '' }: { icon: IconDefinition; className?: string }) {
  const [width, height, , , path] = icon.icon
  return (
    <svg className={`fa-icon ${className}`} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
      {Array.isArray(path) ? path.map((d, i) => <path key={i} d={d} fill="currentColor" />) : <path d={path} fill="currentColor" />}
    </svg>
  )
}
