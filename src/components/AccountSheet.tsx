import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import { useAuth } from '../lib/auth'
import { clearLocalHabits, readLocalHabits } from '../lib/useHabits'
import { disablePush, enablePush, isPushEnabled, pushSupport, rememberPush } from '../lib/push'
import { useDialog } from '../lib/useDialog'
import { useTheme, type Theme } from '../lib/theme'
import { preparePhoto } from '../lib/photo'
import { Avatar } from './Avatar'

export type AccountMode = 'signin' | 'signup' | 'forgot' | 'reset' | 'account' | 'delete'

interface Props {
  initialMode: AccountMode
  resetToken?: string | null
  onClose: () => void
  onToast: (message: string) => void
  /** Opens the QR invite (the account sheet closes first). */
  onInvite: () => void
}

export function AccountSheet({ initialMode, resetToken, onClose, onToast, onInvite }: Props) {
  const { user } = useAuth()
  const [mode, setMode] = useState<AccountMode>(user && initialMode !== 'reset' ? 'account' : initialMode)
  const { ref, onKeyDown } = useDialog<HTMLDivElement>(onClose)
  const titleId = useId()

  const titles: Record<AccountMode, string> = {
    signin: 'Welcome back',
    signup: 'Create your account',
    forgot: 'Reset your password',
    reset: 'Choose a new password',
    account: 'Your account',
    delete: 'Delete your account',
  }

  return (
    <div className="scrim" onClick={onClose}>
      <div
        ref={ref}
        className="sheet sheet--account"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId}>{titles[mode]}</h2>
        {mode === 'signin' && <SignIn onMode={setMode} onDone={() => { onToast('Signed in. Your habits are synced.'); onClose() }} />}
        {mode === 'signup' && <SignUp onMode={setMode} onDone={(n) => { onToast(n ? `Account created — ${n} habit${n === 1 ? '' : 's'} moved in.` : 'Account created. Welcome!'); onClose() }} />}
        {mode === 'forgot' && <Forgot onMode={setMode} />}
        {mode === 'reset' && <Reset token={resetToken ?? ''} onMode={setMode} onDone={() => { onToast('Password updated. You’re signed in.'); onClose() }} />}
        {mode === 'account' && <Account onClose={onClose} onToast={onToast} onDelete={() => setMode('delete')} onInvite={onInvite} />}
        {mode === 'delete' && (
          <DeleteAccount
            onCancel={() => setMode('account')}
            onDone={() => { onToast('Your account and all of its data have been deleted.'); onClose() }}
          />
        )}
      </div>
    </div>
  )
}

/* ---------------- Pieces ---------------- */

function Field(props: {
  label: string
  type: string
  value: string
  onChange: (v: string) => void
  autoComplete: string
  hint?: string
  minLength?: number
  maxLength?: number
}) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <input
        id={id}
        type={props.type}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        autoComplete={props.autoComplete}
        minLength={props.minLength}
        maxLength={props.maxLength}
        aria-describedby={props.hint ? id + '-hint' : undefined}
        required
        spellCheck={false}
        autoCapitalize={props.type === 'email' ? 'none' : undefined}
      />
      {props.hint && (
        <p id={id + '-hint'} className="field__hint">
          {props.hint}
        </p>
      )}
    </div>
  )
}

function useSubmit() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = (fn: () => Promise<void>) => async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

const FormError = ({ error }: { error: string | null }) =>
  error ? (
    <p className="form-error" role="alert">
      {error}
    </p>
  ) : null

function Submit({ busy, children, busyText }: { busy: boolean; children: ReactNode; busyText: string }) {
  return (
    <button type="submit" className="btn-primary btn-block" disabled={busy} aria-busy={busy}>
      {busy ? (
        <>
          <span className="spinner" aria-hidden /> {busyText}
        </>
      ) : (
        children
      )}
    </button>
  )
}

/* ---------------- Modes ---------------- */

function SignIn({ onMode, onDone }: { onMode: (m: AccountMode) => void; onDone: () => void }) {
  const { signIn } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const { busy, error, run } = useSubmit()

  return (
    <form onSubmit={run(async () => { await signIn(email, password); onDone() })} noValidate={false}>
      <p className="sheet__lead">Sign in to sync your habits and cheer on friends.</p>
      <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" maxLength={256} />
      <Field label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" maxLength={200} />
      <FormError error={error} />
      <Submit busy={busy} busyText="Signing in…">Sign in</Submit>
      <div className="sheet__links">
        <button type="button" className="link-btn" onClick={() => onMode('forgot')}>Forgot password?</button>
        <button type="button" className="link-btn" onClick={() => onMode('signup')}>Create an account</button>
      </div>
    </form>
  )
}

function SignUp({ onMode, onDone }: { onMode: (m: AccountMode) => void; onDone: (imported: number) => void }) {
  const { signUp } = useAuth()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const { busy, error, run } = useSubmit()
  const local = readLocalHabits()

  return (
    <form
      onSubmit={run(async () => {
        const { imported } = await signUp({ email, password, displayName: name, habits: local })
        if (imported) clearLocalHabits() // they live in the account now
        onDone(imported)
      })}
    >
      <p className="sheet__lead">
        {local.length
          ? `Your ${local.length} habit${local.length === 1 ? '' : 's'} on this device will move into your account.`
          : 'Sync across devices and get a nudge when friends finish their day.'}
      </p>
      <Field label="Your name" type="text" value={name} onChange={setName} autoComplete="name" maxLength={40}
        hint="Shown to others when you finish your day." />
      <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" maxLength={256} />
      <Field label="Password" type="password" value={password} onChange={setPassword} autoComplete="new-password"
        minLength={8} maxLength={200} hint="At least 8 characters." />
      <FormError error={error} />
      <Submit busy={busy} busyText="Creating account…">Create account</Submit>
      <div className="sheet__links">
        <span className="muted">Already have an account?</span>
        <button type="button" className="link-btn" onClick={() => onMode('signin')}>Sign in</button>
      </div>
    </form>
  )
}

function Forgot({ onMode }: { onMode: (m: AccountMode) => void }) {
  const { forgotPassword } = useAuth()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [devLink, setDevLink] = useState<string | undefined>()
  const { busy, error, run } = useSubmit()

  if (sent)
    return (
      <div>
        <p className="sheet__lead" role="status">
          If there’s an account for <strong>{email}</strong>, a reset link is on its way. It works once, for 1 hour.
          Not there in a few minutes? Check your spam or junk folder.
        </p>
        {devLink && (
          <p className="notice">
            Development mode (no email service set up): <a href={devLink}>open the reset link</a>.
          </p>
        )}
        <button type="button" className="btn-primary btn-block" onClick={() => onMode('signin')}>Back to sign in</button>
      </div>
    )

  return (
    <form onSubmit={run(async () => { const r = await forgotPassword(email); setDevLink(r.devResetLink); setSent(true) })}>
      <p className="sheet__lead">Enter your email and we’ll send you a link to choose a new password.</p>
      <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" maxLength={256} />
      <FormError error={error} />
      <Submit busy={busy} busyText="Sending…">Send reset link</Submit>
      <div className="sheet__links">
        <button type="button" className="link-btn" onClick={() => onMode('signin')}>Back to sign in</button>
      </div>
    </form>
  )
}

function Reset({ token, onMode, onDone }: { token: string; onMode: (m: AccountMode) => void; onDone: () => void }) {
  const { resetPassword } = useAuth()
  const [password, setPassword] = useState('')
  const { busy, error, run } = useSubmit()

  return (
    <form onSubmit={run(async () => { await resetPassword(token, password); onDone() })}>
      <p className="sheet__lead">Pick a new password. You’ll be signed out on your other devices.</p>
      <Field label="New password" type="password" value={password} onChange={setPassword} autoComplete="new-password"
        minLength={8} maxLength={200} hint="At least 8 characters." />
      <FormError error={error} />
      <Submit busy={busy} busyText="Saving…">Save password</Submit>
      {error && (
        <div className="sheet__links">
          <button type="button" className="link-btn" onClick={() => onMode('forgot')}>Request a new link</button>
        </div>
      )}
    </form>
  )
}

function DeleteAccount({ onCancel, onDone }: { onCancel: () => void; onDone: () => void }) {
  const { user, deleteAccount } = useAuth()
  const [password, setPassword] = useState('')
  const { busy, error, run } = useSubmit()
  if (!user) return null

  return (
    <form onSubmit={run(async () => { await deleteAccount(password); onDone() })}>
      <div className="danger-box" role="note">
        <p><strong>This can’t be undone.</strong> Deleting {user.email} permanently removes:</p>
        <ul>
          <li>your habits and their whole history</li>
          <li>all your chat messages, sent and received</li>
          <li>your profile photo, chat code and notifications on every device</li>
        </ul>
        <p>People you’ve chatted with will no longer see your conversations.</p>
      </div>
      <Field label="Enter your password to confirm" type="password" value={password} onChange={setPassword}
        autoComplete="current-password" maxLength={200} />
      <FormError error={error} />
      <div className="sheet__actions">
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn-danger btn-danger--solid" disabled={busy || !password} aria-busy={busy}>
          {busy ? <><span className="spinner" aria-hidden /> Deleting…</> : 'Delete my account'}
        </button>
      </div>
    </form>
  )
}

function Account({ onClose, onToast, onDelete, onInvite }: { onClose: () => void; onToast: (m: string) => void; onDelete: () => void; onInvite: () => void }) {
  const { user, signOut } = useAuth()
  const support = pushSupport()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const switchId = useId()

  useEffect(() => {
    let live = true
    isPushEnabled().then((v) => live && setEnabled(v)).catch(() => live && setEnabled(false))
    return () => { live = false }
  }, [])

  const togglePush = async () => {
    setBusy(true)
    setError(null)
    try {
      if (enabled) {
        await disablePush()
        if (user) rememberPush(user.id, false)
        setEnabled(false)
      } else {
        await enablePush()
        if (user) rememberPush(user.id, true) // so signing out and back in keeps them on
        setEnabled(true)
        onToast('Notifications on. You’ll hear about new messages and friends’ wins.')
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!user) return null
  return (
    <div>
      <ProfileHeader onToast={onToast} />

      <section className="settings-group" aria-labelledby={switchId + '-label'}>
        <div className="setting">
          <div>
            <p id={switchId + '-label'} className="setting__title">Notifications</p>
            <p className="setting__desc">New messages, and when someone finishes all their habits for the day.</p>
          </div>
          {support === 'supported' && (
            <button
              type="button"
              role="switch"
              aria-checked={!!enabled}
              aria-labelledby={switchId + '-label'}
              className="switch"
              disabled={busy || enabled === null}
              onClick={togglePush}
            >
              <span className="switch__knob" />
            </button>
          )}
        </div>
        {support === 'ios-needs-install' && (
          <p className="notice">
            On iPhone, notifications work once Streakly is on your Home Screen: tap <strong>Share</strong>, then{' '}
            <strong>Add to Home Screen</strong>, and open it from there.
          </p>
        )}
        {support === 'unsupported' && <p className="notice">This browser can’t receive notifications.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <p className="setting__fine">
          When <em>you</em> finish your day, everyone who turned this on sees “{user.displayName} finished all their habits today!”
        </p>
      </section>

      <button type="button" className="invite-btn" onClick={onInvite}>
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z" />
        </svg>
        <span>
          <strong>Invite a friend</strong>
          <span className="invite-btn__sub">Show a QR code that opens a chat with you</span>
        </span>
      </button>

      <ThemePicker />

      <div className="sheet__actions">
        <button type="button" className="btn-ghost" onClick={onClose}>Done</button>
        <button
          type="button"
          className="btn-danger"
          onClick={async () => {
            await signOut()
            onToast('Signed out.')
            onClose()
          }}
        >
          Sign out
        </button>
      </div>
      <div className="sheet__links">
        <button type="button" className="link-btn link-btn--danger" onClick={onDelete}>Delete account…</button>
      </div>
    </div>
  )
}

const THEMES: { value: Theme; label: string; icon: ReactNode }[] = [
  {
    value: 'system',
    label: 'System',
    icon: <path d="M4 5h16v11H4zM9 20h6M12 16v4" />,
  },
  {
    value: 'light',
    label: 'Light',
    icon: <path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />,
  },
  {
    value: 'dark',
    label: 'Dark',
    icon: <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" />,
  },
]

/** Light / dark / follow the device. Saved on this device (works signed in or out). */
function ThemePicker() {
  const [theme, setTheme] = useTheme()
  const id = useId()
  return (
    <section className="settings-group">
      <p id={id} className="setting__title">Appearance</p>
      <p id={id + '-desc'} className="setting__desc">“System” matches your phone’s light or dark mode.</p>
      <div className="segmented" role="radiogroup" aria-labelledby={id} aria-describedby={id + '-desc'}>
        {THEMES.map((t) => (
          <label key={t.value} className="segmented__option">
            <input
              type="radio"
              name={id + '-theme'}
              value={t.value}
              checked={theme === t.value}
              onChange={() => setTheme(t.value)}
            />
            <span className="segmented__face">
              <svg viewBox="0 0 24 24" aria-hidden>{t.icon}</svg>
              {t.label}
            </span>
          </label>
        ))}
      </div>
    </section>
  )
}

/** Name, email and profile photo, with buttons to add, change or remove the photo. */
function ProfileHeader({ onToast }: { onToast: (m: string) => void }) {
  const { user, setPhoto, removePhoto } = useAuth()
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<'upload' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inputId = useId()
  if (!user) return null
  const hasPhoto = !!user.photoVersion

  const choose = () => fileRef.current?.click()
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // choosing the same file again should still work
    if (!file) return
    setBusy('upload')
    setError(null)
    try {
      await setPhoto(await preparePhoto(file))
      onToast(hasPhoto ? 'Profile photo updated.' : 'Profile photo added.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }
  const remove = async () => {
    setBusy('remove')
    setError(null)
    try {
      await removePhoto()
      onToast('Profile photo removed.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="profile-wrap">
      <div className="profile">
        <button
          type="button"
          className="profile__photo"
          onClick={choose}
          disabled={!!busy}
          aria-label={hasPhoto ? 'Change profile photo' : 'Add a profile photo'}
        >
          <Avatar name={user.displayName} who="me" photoVersion={user.photoVersion} className="avatar--xl" />
          <span className="profile__camera" aria-hidden>
            <svg viewBox="0 0 24 24"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" /><circle cx="12" cy="12.5" r="3.2" /></svg>
          </span>
          {busy && <span className="profile__busy" aria-hidden><span className="spinner" /></span>}
        </button>
        <div className="profile__text">
          <p className="profile__name">{user.displayName}</p>
          <p className="profile__email">{user.email}</p>
          <div className="profile__photo-actions">
            <button type="button" className="link-btn" onClick={choose} disabled={!!busy} aria-busy={busy === 'upload'}>
              {busy === 'upload' ? 'Uploading…' : hasPhoto ? 'Change photo' : 'Add photo'}
            </button>
            {hasPhoto && (
              <button type="button" className="link-btn link-btn--muted" onClick={remove} disabled={!!busy} aria-busy={busy === 'remove'}>
                {busy === 'remove' ? 'Removing…' : 'Remove'}
              </button>
            )}
          </div>
        </div>
      </div>
      <input
        ref={fileRef}
        id={inputId}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={onFile}
      />
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="sr-only" role="status" aria-live="polite">{busy === 'upload' ? 'Uploading photo' : ''}</p>
    </div>
  )
}
