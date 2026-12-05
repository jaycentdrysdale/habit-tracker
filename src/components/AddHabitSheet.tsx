import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { DEFAULT_HABIT_ICON, HABIT_ICONS, habitIcon } from '../lib/habitIcons'
import { FaIcon } from './FaIcon'

interface Props {
  /** `icon` is the icon's name, e.g. "droplet" (see lib/habitIcons.ts). */
  onAdd: (name: string, icon: string) => void
  onClose: () => void
}

export function AddHabitSheet({ onAdd, onClose }: Props) {
  const [name, setName] = useState('')
  const [icon, setIcon] = useState(DEFAULT_HABIT_ICON)
  const inputRef = useRef<HTMLInputElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // Remember what had focus so we can return to it when the sheet closes.
    const previouslyFocused = document.activeElement as HTMLElement | null
    inputRef.current?.focus()
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      previouslyFocused?.focus?.()
    }
  }, [onClose])

  // Keep Tab / Shift+Tab inside the sheet while it's open.
  const trapFocus = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !sheetRef.current) return
    const focusable = [...sheetRef.current.querySelectorAll<HTMLElement>('input, button:not(:disabled)')]
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <div className="scrim" onClick={onClose}>
      <div
        ref={sheetRef}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-habit-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={trapFocus}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim()) onAdd(name, icon)
          }}
        >
          <h2 id="new-habit-title">New habit</h2>
          <div className="sheet__preview">
            <span className="sheet__icon"><FaIcon icon={habitIcon(icon)} /></span>
            <label htmlFor="habit-name" className="sr-only">
              Habit name
            </label>
            <input
              id="habit-name"
              ref={inputRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Stretch 5 min"
              maxLength={40}
              autoComplete="off"
              enterKeyHint="done"
            />
          </div>
          <div className="emoji-grid icon-grid" role="radiogroup" aria-label="Pick an icon">
            {HABIT_ICONS.map((i) => (
              <button
                type="button"
                key={i.key}
                role="radio"
                aria-checked={i.key === icon}
                aria-label={i.label}
                title={i.label}
                className={i.key === icon ? 'is-picked' : ''}
                onClick={() => setIcon(i.key)}
              >
                <FaIcon icon={i.icon} />
              </button>
            ))}
          </div>
          <div className="sheet__actions">
            <button type="button" className="btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={!name.trim()}>
              Add habit
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
