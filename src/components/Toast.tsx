import { useEffect } from 'react'
import { faChampagneGlasses, faComment, type IconDefinition } from '@fortawesome/free-solid-svg-icons'
import { FaIcon } from './FaIcon'

/** A toast is plain text, or text with an icon in front (a new message, a finished day). */
export type ToastMessage = string | { text: string; icon: 'message' | 'celebrate' }

const ICONS: Record<'message' | 'celebrate', IconDefinition> = { message: faComment, celebrate: faChampagneGlasses }

/** A short message that slides in at the top and fades after a few seconds. */
export function Toast({ message, onDone }: { message: ToastMessage | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return
    const t = window.setTimeout(onDone, 4500)
    return () => window.clearTimeout(t)
  }, [message, onDone])

  const text = typeof message === 'string' ? message : message?.text
  const icon = typeof message === 'object' && message ? ICONS[message.icon] : null
  return (
    <div className="toast-region" role="status" aria-live="polite">
      {message && (
        <div key={text} className={`toast ${icon ? 'toast--icon' : ''}`}>
          {icon && <FaIcon icon={icon} className="toast__icon" />}
          <span>{text}</span>
        </div>
      )}
    </div>
  )
}
