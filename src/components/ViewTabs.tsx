import type { CSSProperties, KeyboardEvent } from 'react'

export type View = 'today' | 'week' | 'chat' | 'about'

export const TABS: { id: View; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'Week' },
  { id: 'chat', label: 'Chat' },
  { id: 'about', label: 'About' },
]

interface Props {
  value: View
  onChange: (v: View) => void
  /** Small count bubbles, e.g. unread messages on Chat. */
  badges?: Partial<Record<View, number>>
}

export function ViewTabs({ value, onChange, badges = {} }: Props) {
  const index = TABS.findIndex((t) => t.id === value)

  // Arrow keys move between tabs, as screen-reader users expect.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    const next = TABS[(index + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]
    onChange(next.id)
    document.getElementById(`tab-${next.id}`)?.focus()
  }

  return (
    <nav className="tabs-wrap">
      <div className="tabs" role="tablist" aria-label="View" onKeyDown={onKeyDown} style={{ '--tabs': TABS.length } as CSSProperties}>
        <span className="tabs__pill" style={{ transform: `translateX(${index * 100}%)` }} aria-hidden />
        {TABS.map((t) => {
          const count = badges[t.id] ?? 0
          return (
            <button
              key={t.id}
              id={`tab-${t.id}`}
              role="tab"
              aria-selected={t.id === value}
              aria-controls={t.id === value ? `view-${t.id}` : undefined}
              tabIndex={t.id === value ? 0 : -1}
              className={`tabs__btn ${t.id === value ? 'is-active' : ''}`}
              onClick={() => onChange(t.id)}
            >
              {t.label}
              {count > 0 && (
                <span className="tab-badge">
                  {count > 99 ? '99+' : count}
                  <span className="sr-only"> unread</span>
                </span>
              )}
            </button>
          )
        })}
      </div>
    </nav>
  )
}
