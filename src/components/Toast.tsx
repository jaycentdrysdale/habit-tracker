import { useEffect } from 'react'

/** A short message that slides in at the top and fades after a few seconds. */
export function Toast({ message, onDone }: { message: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return
    const t = window.setTimeout(onDone, 4500)
    return () => window.clearTimeout(t)
  }, [message, onDone])

  return (
    <div className="toast-region" role="status" aria-live="polite">
      {message && (
        <div key={message} className="toast">
          {message}
        </div>
      )}
    </div>
  )
}
