import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { useHabits } from './lib/useHabits'
import { toKey, todayKey, weekDays } from './lib/dates'
import { ProgressRing } from './components/ProgressRing'
import { HabitCard } from './components/HabitCard'
import { WeekGrid } from './components/WeekGrid'
import { AddHabitSheet } from './components/AddHabitSheet'
import { TABS, ViewTabs, type View } from './components/ViewTabs'
import { EmptyState } from './components/EmptyState'
import { AppHeader } from './components/AppHeader'
import { TopProgress } from './components/TopProgress'
import { greeting } from './lib/messages'
import { useAuth } from './lib/auth'
import { AccountSheet, type AccountMode } from './components/AccountSheet'
import { Toast, type ToastMessage } from './components/Toast'
import { FaIcon } from './components/FaIcon'
import { faHand } from '@fortawesome/free-solid-svg-icons'
import { ChatPage } from './components/ChatPage'
import { AboutPage } from './components/AboutPage'
import { cleanCode, useUnread } from './lib/chat'
import { clearInvite, pendingInvite, rememberInvite } from './lib/share'
import { resumePush } from './lib/push'
import type { ShareKind } from './components/ShareSheet'

// The QR library is only needed once someone opens the share sheet.
const ShareSheet = lazy(() => import('./components/ShareSheet'))

const VIEW_KEY = 'streakly:view'

function loadView(): View {
  try {
    const v = localStorage.getItem(VIEW_KEY)
    return v === 'week' || v === 'chat' || v === 'about' ? v : 'today'
  } catch {
    return 'today'
  }
}

export default function App() {
  const { user } = useAuth()
  const { habits, loading, error, clearError, addHabit, toggle, removeHabit } = useHabits(user)

  // Signing out turns this device's notifications off; signing back in turns them on
  // again if they were on before (remembered per account, see lib/push.ts).
  const userId = user?.id
  useEffect(() => {
    if (userId) void resumePush(userId)
  }, [userId])
  const [adding, setAdding] = useState(false)
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const dismissToast = useCallback(() => setToast(null), [])

  // Password-reset links arrive as /?reset=<token>; open the reset form and tidy the URL.
  const [resetToken] = useState(() => new URLSearchParams(location.search).get('reset'))
  const [account, setAccount] = useState<AccountMode | null>(resetToken ? 'reset' : null)
  useEffect(() => {
    if (resetToken) history.replaceState(null, '', location.pathname)
  }, [resetToken])

  // Chat: unread badge + a toast when a new message arrives (unless that conversation is open).
  const unread = useUnread(user)
  const [openThread, setOpenThread] = useState<string | null>(null)
  // /?chat=<code> comes from notifications and from invite QR codes. An invite opened
  // before signing up is remembered, so the chat still opens after creating an account.
  const [chatLink, setChatLink] = useState<string | null>(() => {
    const c = new URLSearchParams(location.search).get('chat')
    if (c) {
      rememberInvite(c)
      return cleanCode(c)
    }
    return pendingInvite()
  })
  const [share, setShare] = useState<ShareKind | null>(null)
  // The newest unread message when the app (or account) loaded is the baseline:
  // only messages that arrive after it get a toast.
  const baseline = useRef<number | null>(null)
  useEffect(() => {
    baseline.current = null
  }, [user?.id])
  useEffect(() => {
    if (!unread.loaded) return
    const latestId = unread.latest?.id ?? 0
    if (baseline.current === null) {
      baseline.current = latestId
      return
    }
    if (unread.latest && latestId > baseline.current) {
      baseline.current = latestId
      if (openThread !== unread.latest.code) setToast({ icon: 'message', text: `${unread.latest.displayName}: ${unread.latest.body}` })
    }
  }, [unread.loaded, unread.latest, openThread])

  // Save failures surface as a toast.
  useEffect(() => {
    if (error) {
      setToast(error)
      clearError()
    }
  }, [error, clearError])

  const onToggle = async (id: string, day?: string) => {
    const r = await toggle(id, day)
    if (r?.notified) setToast({ icon: 'celebrate', text: `Day complete! ${r.notified} friend${r.notified === 1 ? '' : 's'} got the news.` })
    else if (r?.notified === 0) setToast({ icon: 'celebrate', text: 'Day complete! No friends have notifications on yet.' })
  }
  const [progressRun, setProgressRun] = useState(0)
  const showProgress = () => setProgressRun((n) => n + 1)
  const [view, setView] = useState<View>(() => (chatLink ? 'chat' : loadView()))
  // Which way the content slides: forward (Today → Week) or back.
  const [direction, setDirection] = useState<'forward' | 'back' | 'none'>('none')

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, view)
    } catch {
      /* ignore */
    }
  }, [view])

  const changeView = useCallback(
    (next: View) => {
      if (next === view) return
      const order = (v: View) => TABS.findIndex((t) => t.id === v)
      setDirection(order(next) > order(view) ? 'forward' : 'back')
      setView(next)
      showProgress()
    },
    [view],
  )

  // Signing out (or deleting the account) goes back to the Today view.
  const wasSignedIn = useRef(!!userId)
  useEffect(() => {
    if (wasSignedIn.current && !userId) changeView('today')
    wasSignedIn.current = !!userId
  }, [userId, changeView])

  useEffect(() => {
    if (new URLSearchParams(location.search).has('chat')) history.replaceState(null, '', location.pathname)
  }, [chatLink])
  // Tapping a message notification while the app is already open.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type !== 'open-url' || typeof e.data.url !== 'string') return
      const code = new URL(e.data.url, location.origin).searchParams.get('chat')
      if (code) {
        setChatLink(cleanCode(code))
        changeView('chat')
      }
    }
    navigator.serviceWorker?.addEventListener('message', onMessage)
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage)
  }, [changeView])
  const onChatOpened = useCallback(() => {
    setChatLink(null)
    clearInvite()
  }, [])
  const onThread = useCallback((code: string | null) => setOpenThread(code), [])

  // ---- Today stats
  const today = todayKey()
  const doneToday = habits.filter((h) => h.completions.includes(today)).length
  const allDone = habits.length > 0 && doneToday === habits.length

  // ---- Week stats (only days up to and including today count)
  const days = weekDays()
  const elapsed = days.map(toKey).filter((k) => k <= today)
  const weekDone = habits.reduce((n, h) => n + elapsed.filter((k) => h.completions.includes(k)).length, 0)
  const weekPossible = habits.length * elapsed.length

  const fmt = (d: Date, opts: Intl.DateTimeFormatOptions) => d.toLocaleDateString(undefined, opts)
  const empty = habits.length === 0 && !loading

  const header =
    view === 'about'
      ? { eyebrow: 'About', title: 'Streakly', subtitle: 'Small daily wins, kept.', value: 0, celebrate: false }
      : view === 'chat'
      ? {
          eyebrow: 'Messages',
          title: 'Chat',
          subtitle: !user
            ? 'Message friends who share their code with you.'
            : unread.count
              ? `${unread.count} unread message${unread.count === 1 ? '' : 's'}`
              : 'Message friends with their chat code.',
          value: 0,
          celebrate: false,
        }
      : view === 'today'
      ? {
          eyebrow: greeting(),
          title: empty ? (
            <>
              Welcome <FaIcon icon={faHand} className="wave" />
            </>
          ) : allDone ? 'All done. Nice work.' : 'Today',
          subtitle: empty ? 'Small daily wins add up. Let’s set up your first one.' : `${doneToday} of ${habits.length} ${habits.length === 1 ? 'habit' : 'habits'} complete`,
          value: habits.length ? doneToday / habits.length : 0,
          celebrate: allDone,
        }
      : {
          eyebrow: `${fmt(days[0], { month: 'short', day: 'numeric' })} – ${fmt(days[6], { month: 'short', day: 'numeric' })}`,
          title: 'This week',
          subtitle: empty ? 'Nothing tracked yet.' : `${weekDone} of ${weekPossible} check-ins so far`,
          value: weekPossible ? weekDone / weekPossible : 0,
          celebrate: weekPossible > 0 && weekDone === weekPossible,
        }

  return (
    <main className="app">
      <div className="glow" aria-hidden />
      <TopProgress run={progressRun} />

      <Toast message={toast} onDone={dismissToast} />

      <AppHeader user={user} onAccount={() => setAccount(user ? 'account' : 'signin')} />

      <ViewTabs value={view} onChange={changeView} badges={{ chat: unread.count }} />

      <section className={`hero ${view === 'chat' && openThread ? 'hero--hidden' : ''}`}>
        <div key={view} className={`hero__text slide-${direction}`}>
          <p className="eyebrow">{header.eyebrow}</p>
          <h1>{header.title}</h1>
          <p className="subtle" aria-live="polite">{header.subtitle}</p>
        </div>
        {!empty && view !== 'chat' && view !== 'about' && <ProgressRing value={header.value} celebrate={header.celebrate} />}
      </section>

      <div className="view-stage">
        <div key={view} className={`view slide-${direction}`} id={`view-${view}`} role="tabpanel" aria-labelledby={`tab-${view}`}>
          {view === 'about' ? (
            <AboutPage onShare={() => setShare('app')} />
          ) : view === 'chat' ? (
            <ChatPage
              user={user}
              openCode={chatLink}
              onOpened={onChatOpened}
              onSignIn={() => setAccount('signin')}
              onSignUp={() => setAccount('signup')}
              onInvite={() => setShare('invite')}
              onToast={setToast}
              onThread={onThread}
              onRead={unread.refresh}
            />
          ) : loading ? (
            <section className="habit-list" aria-label="Loading your habits" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="habit habit--skeleton" aria-hidden>
                  <span className="habit__emoji" />
                  <div className="habit__body">
                    <span className="sk-line" />
                    <span className="sk-line sk-line--short" />
                  </div>
                </div>
              ))}
            </section>
          ) : empty ? (
            <EmptyState
              variant={view}
              onAdd={() => setAdding(true)}
              onQuickAdd={(name, emoji, color) => {
                addHabit(name, emoji, color)
                showProgress()
              }}
            />
          ) : view === 'today' ? (
            <section className="habit-list" aria-label="Today's habits">
              {habits.map((h, i) => (
                <HabitCard key={h.id} index={i} habit={h} onToggle={() => void onToggle(h.id)} onRemove={() => removeHabit(h.id)} />
              ))}
            </section>
          ) : (
            <section className="panel">
              <WeekGrid habits={habits} onToggle={(id, day) => void onToggle(id, day)} />
            </section>
          )}
        </div>
      </div>

      {!empty && !loading && view !== 'chat' && view !== 'about' && (
      <div className="fab-bar">
        <button className="add-btn" onClick={() => setAdding(true)}>
          <span className="add-btn__icon" aria-hidden>
            <svg viewBox="0 0 24 24">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </span>
          New habit
        </button>
      </div>
      )}

      {adding && (
        <AddHabitSheet
          onClose={() => setAdding(false)}
          onAdd={(name, emoji) => {
            addHabit(name, emoji)
            setAdding(false)
            showProgress()
          }}
        />
      )}

      {account && (
        <AccountSheet
          initialMode={account}
          resetToken={resetToken}
          onClose={() => setAccount(null)}
          onToast={setToast}
          onInvite={() => {
            setAccount(null)
            setShare('invite')
          }}
        />
      )}

      {share && (
        <Suspense fallback={null}>
          <ShareSheet initial={share} onClose={() => setShare(null)} onToast={setToast} />
        </Suspense>
      )}
    </main>
  )
}
