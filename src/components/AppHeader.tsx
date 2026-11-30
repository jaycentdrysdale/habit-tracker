import { messageFor } from '../lib/messages'
import type { User } from '../lib/auth'

export const APP_NAME = 'Streakly'

interface Props {
  user: User | null
  onAccount: () => void
}

export function AppHeader({ user, onAccount }: Props) {
  const now = new Date()
  const longDate = now.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
  const shortDate = now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })

  return (
    <header className="topbar">
      <div className="topbar__row">
        <div className="brand">
          <span className="brand__mark" aria-hidden>
            <svg viewBox="0 0 24 24">
              <path d="M6.5 12.5l3.5 3.5 7.5-8" />
            </svg>
          </span>
          <span className="brand__name">{APP_NAME}</span>
        </div>
        <div className="topbar__end">
          <time className="topbar__date" dateTime={now.toISOString().slice(0, 10)}>
            <span className="date-long">{longDate}</span>
            <span className="date-short" aria-hidden>
              {shortDate}
            </span>
          </time>
          <button
            type="button"
            className={`account-btn ${user ? 'account-btn--in' : ''}`}
            onClick={onAccount}
            aria-label={user ? `Account: ${user.displayName}` : 'Sign in'}
            title={user ? user.displayName : 'Sign in'}
          >
            {user ? (
              <span className="avatar" aria-hidden>
                {user.displayName.slice(0, 1).toUpperCase()}
              </span>
            ) : (
              <svg viewBox="0 0 24 24" aria-hidden>
                <circle cx="12" cy="8.5" r="3.6" />
                <path d="M5 19.5c1.3-3.4 4-5 7-5s5.7 1.6 7 5" />
              </svg>
            )}
          </button>
        </div>
      </div>
      <p className="topbar__quote">{messageFor(now)}</p>
    </header>
  )
}
