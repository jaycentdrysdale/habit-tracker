import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { User } from '../lib/auth'
import { ApiError } from '../lib/api'
import {
  MAX_MESSAGE, chatApi, cleanCode, prettyCode, timeLabel, usePolling,
  type ChatMessage, type Conversation, type Partner,
} from '../lib/chat'
import { Avatar } from './Avatar'
import { FaIcon } from './FaIcon'
import { faComments, faHand } from '@fortawesome/free-solid-svg-icons'

interface Props {
  user: User | null
  /** Open this conversation (from a notification or link). */
  openCode: string | null
  onOpened: () => void
  onSignIn: () => void
  onSignUp: () => void
  /** Show my chat code as a QR invite. */
  onInvite: () => void
  onToast: (m: string) => void
  /** Tells the app which conversation is on screen (so it doesn't toast about it) and to refresh the badge. */
  onThread: (code: string | null) => void
  onRead: () => void
}

export function ChatPage({ user, openCode, onOpened, onSignIn, onSignUp, onInvite, onToast, onThread, onRead }: Props) {
  const [thread, setThread] = useState<Partner | null>(null)

  useEffect(() => onThread(thread?.code ?? null), [thread, onThread])
  useEffect(() => () => onThread(null), [onThread])

  // Opened from a notification: go straight to that conversation.
  useEffect(() => {
    if (!openCode || !user) return
    chatApi
      .thread(openCode)
      .then((r) => setThread(r.partner))
      .catch((e: ApiError) => onToast(e.message))
      .finally(onOpened)
  }, [openCode, user, onOpened, onToast])

  // Opened an invite (QR code or link) without an account yet: it's remembered until they sign up.
  if (!user && openCode)
    return (
      <section className="chat-card chat-signin">
        <span className="chat-signin__icon"><FaIcon icon={faHand} className="wave" /></span>
        <h2>You’re invited to chat</h2>
        <p>
          A friend shared their Streakly code (<strong>{prettyCode(openCode)}</strong>). Create a free account and their
          chat opens straight away.
        </p>
        <button type="button" className="btn-cta" onClick={onSignUp}>Create a free account</button>
        <button type="button" className="link-btn" onClick={onSignIn}>I already have an account</button>
      </section>
    )

  if (!user)
    return (
      <section className="chat-card chat-signin">
        <span className="chat-signin__icon"><FaIcon icon={faComments} /></span>
        <h2>Message your friends</h2>
        <p>Sign in to get your own chat code. Share it with people you choose, and they can message you here.</p>
        <button type="button" className="btn-cta" onClick={onSignIn}>Sign in to chat</button>
      </section>
    )

  return thread ? (
    <Thread partner={thread} onBack={() => setThread(null)} onToast={onToast} onRead={onRead} />
  ) : (
    <Inbox onOpen={setThread} onToast={onToast} onInvite={onInvite} />
  )
}

/* ---------------- Inbox: your code, start a chat, conversations ---------------- */

function Inbox({ onOpen, onToast, onInvite }: { onOpen: (p: Partner) => void; onToast: (m: string) => void; onInvite: () => void }) {
  const [myCode, setMyCode] = useState<string | null>(null)
  const [conversations, setConversations] = useState<Conversation[] | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputId = useId()

  useEffect(() => {
    chatApi.myCode().then((r) => setMyCode(r.code)).catch((e: ApiError) => onToast(e.message))
  }, [onToast])
  const loadConversations = useCallback(() => {
    chatApi.conversations().then((r) => setConversations(r.conversations)).catch(() => setConversations((c) => c ?? []))
  }, [])
  usePolling(loadConversations, 15_000)

  const copy = async () => {
    if (!myCode) return
    try {
      await navigator.clipboard.writeText(myCode)
      onToast(`Copied ${prettyCode(myCode)}`)
    } catch {
      onToast(`Your code is ${prettyCode(myCode)}`)
    }
  }
  const share = async () => {
    if (!myCode) return
    try {
      await navigator.share({ title: 'Message me on Streakly', text: `Message me on Streakly — my chat code is ${myCode}` })
    } catch {
      /* cancelled */
    }
  }

  const start = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (code.length !== 6) return setError('Chat codes are 6 characters long.')
    setBusy(true)
    try {
      const r = await chatApi.thread(code)
      setCode('')
      onOpen(r.partner)
    } catch (err) {
      setError((err as ApiError).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="chat-inbox">
      <section className="chat-card code-card" aria-labelledby="my-code-label">
        <p id="my-code-label" className="code-card__label">Your chat code</p>
        <p className="code-card__code" aria-live="polite">
          {myCode ? (
            <>
              <span aria-hidden>{prettyCode(myCode)}</span>
              <span className="sr-only">{myCode.split('').join(' ')}</span>
            </>
          ) : (
            <span className="sk-line code-card__sk" aria-label="Loading your code" />
          )}
        </p>
        <p className="code-card__hint">Only people you give this code to can message you.</p>
        <div className="code-card__actions">
          <button type="button" className="btn-soft" onClick={copy} disabled={!myCode}>Copy</button>
          {'share' in navigator && (
            <button type="button" className="btn-soft" onClick={share} disabled={!myCode}>Share</button>
          )}
          <button type="button" className="btn-soft" onClick={onInvite} disabled={!myCode}>QR code</button>
        </div>
      </section>

      <form className="chat-card start-chat" onSubmit={start} noValidate>
        <label htmlFor={inputId} className="start-chat__label">Message someone</label>
        <p className="start-chat__hint" id={inputId + '-hint'}>Enter the chat code they shared with you.</p>
        <div className="start-chat__row">
          <input
            id={inputId}
            className="code-input"
            value={code}
            onChange={(e) => setCode(cleanCode(e.target.value))}
            placeholder="ABC234"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            inputMode="text"
            maxLength={8}
            aria-describedby={inputId + '-hint'}
            aria-invalid={!!error}
          />
          <button type="submit" className="btn-primary" disabled={busy || code.length !== 6} aria-busy={busy}>
            {busy ? <span className="spinner" aria-hidden /> : 'Open chat'}
          </button>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </form>

      <section className="chat-card convo-list" aria-labelledby="convos-label">
        <h2 id="convos-label">Conversations</h2>
        {conversations === null ? (
          <div className="convo convo--sk" aria-label="Loading conversations"><span className="sk-line" /></div>
        ) : conversations.length === 0 ? (
          <p className="convo-empty">No messages yet. Enter a friend’s code above, or share yours.</p>
        ) : (
          <ul>
            {conversations.map((c) => (
              <li key={c.code}>
                <button type="button" className={`convo ${c.unread ? 'convo--unread' : ''}`} onClick={() => onOpen(c)}>
                  <Avatar name={c.displayName} who={c.code} photoVersion={c.photoVersion} />
                  <span className="convo__main">
                    <span className="convo__top">
                      <span className="convo__name">{c.displayName}</span>
                      <span className="convo__time">{timeLabel(c.lastAt)}</span>
                    </span>
                    <span className="convo__preview">
                      {c.lastFromMe && <span className="convo__you">You: </span>}
                      {c.lastBody}
                    </span>
                  </span>
                  {c.unread > 0 && (
                    <span className="badge" aria-label={`${c.unread} unread`}>{c.unread}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

/* ---------------- Thread: one conversation ---------------- */

function Thread({ partner: initial, onBack, onToast, onRead }: { partner: Partner; onBack: () => void; onToast: (m: string) => void; onRead: () => void }) {
  const [partner, setPartner] = useState(initial) // refreshed by polling, e.g. when they change their photo
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const lastId = useRef(0)
  const textId = useId()

  const merge = (incoming: ChatMessage[]) => {
    if (!incoming.length) return
    lastId.current = Math.max(lastId.current, ...incoming.map((m) => m.id))
    setMessages((cur) => {
      const byId = new Map((cur ?? []).filter((m) => !m.pending).map((m) => [m.id, m]))
      for (const m of incoming) byId.set(m.id, m)
      const pending = (cur ?? []).filter((m) => m.pending)
      return [...[...byId.values()].sort((a, b) => a.id - b.id), ...pending]
    })
  }

  // Load, then keep checking for new messages while the conversation is open.
  const poll = useCallback(() => {
    chatApi
      .thread(partner.code, lastId.current)
      .then((r) => {
        setPartner((p) => (p.photoVersion === r.partner.photoVersion && p.displayName === r.partner.displayName ? p : r.partner))
        setMessages((cur) => cur ?? [])
        if (r.messages.some((m) => !m.fromMe)) onRead()
        merge(r.messages)
      })
      .catch((e: ApiError) => {
        setMessages((cur) => cur ?? [])
        if (e.status && e.status !== 0) onToast(e.message)
      })
  }, [partner.code, onToast, onRead])
  usePolling(poll, 4_000)

  // Refresh read receipts on my recent messages now and then.
  usePolling(() => {
    chatApi.thread(partner.code, 0).then((r) => merge(r.messages)).catch(() => undefined)
  }, 20_000)

  // Keep the newest message in view.
  useLayoutEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages?.length])

  const send = async () => {
    const body = text.trim()
    if (!body || body.length > MAX_MESSAGE || sending) return
    const temp: ChatMessage = { id: -Date.now(), fromMe: true, body, at: new Date().toISOString(), read: false, pending: true }
    setMessages((cur) => [...(cur ?? []), temp])
    setText('')
    setSending(true)
    try {
      const r = await chatApi.send(partner.code, body)
      setMessages((cur) => (cur ?? []).filter((m) => m.id !== temp.id))
      merge([r.message])
    } catch (e) {
      setMessages((cur) => (cur ?? []).filter((m) => m.id !== temp.id))
      setText(body) // give the words back so nothing is lost
      onToast(`Not sent. ${(e as ApiError).message}`)
    } finally {
      setSending(false)
      inputRef.current?.focus()
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends on a keyboard; Shift+Enter makes a new line. (Phones use the Send button.)
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(hover: hover)').matches) {
      e.preventDefault()
      void send()
    }
  }

  // Auto-grow the text box up to about 5 lines.
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 132) + 'px'
  }, [text])

  const remaining = MAX_MESSAGE - text.length
  const lastMine = [...(messages ?? [])].reverse().find((m) => m.fromMe && !m.pending)

  return (
    <section className="chat-card thread" aria-label={`Conversation with ${partner.displayName}`}>
      <header className="thread__head">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Back to conversations">
          <svg viewBox="0 0 24 24" aria-hidden><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <Avatar name={partner.displayName} who={partner.code} photoVersion={partner.photoVersion} />
        <div className="thread__who">
          <h2>{partner.displayName}</h2>
          <p>Code {prettyCode(partner.code)}</p>
        </div>
      </header>

      <div className="thread__messages" ref={listRef} role="log" aria-live="polite" aria-label="Messages" tabIndex={0}>
        {messages === null ? (
          <p className="thread__empty">Loading…</p>
        ) : messages.length === 0 ? (
          <p className="thread__empty">Say hi to {partner.displayName} <FaIcon icon={faHand} className="inline-icon wave" /></p>
        ) : (
          messages.map((m, i) => {
            // Their photo sits beside the last message in each run of theirs (like most messaging apps).
            const lastOfRun = !m.fromMe && (i === messages.length - 1 || messages[i + 1].fromMe)
            return (
              <div key={m.id} className={`bubble-row ${m.fromMe ? 'bubble-row--me' : 'bubble-row--them'}`}>
                {!m.fromMe && (
                  <span className="bubble__avatar">
                    {lastOfRun && <Avatar name={partner.displayName} who={partner.code} photoVersion={partner.photoVersion} />}
                  </span>
                )}
                <div className={`bubble ${m.fromMe ? 'bubble--me' : ''} ${m.pending ? 'bubble--pending' : ''}`}>
                  <span className="sr-only">{m.fromMe ? 'You' : partner.displayName}: </span>
                  {m.body}
                </div>
                <span className="bubble__meta">
                  {m.pending ? 'Sending…' : timeLabel(m.at)}
                  {m === lastMine && m.read && ' · Seen'}
                </span>
              </div>
            )
          })
        )}
      </div>

      <form className="composer" onSubmit={(e) => { e.preventDefault(); void send() }}>
        <label htmlFor={textId} className="sr-only">Message {partner.displayName}</label>
        <textarea
          id={textId}
          ref={inputRef}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, MAX_MESSAGE))}
          onKeyDown={onKeyDown}
          placeholder={`Message ${partner.displayName}`}
          maxLength={MAX_MESSAGE}
          aria-describedby={textId + '-count'}
          enterKeyHint="send"
        />
        <span id={textId + '-count'} className={`composer__count ${remaining <= 20 ? 'composer__count--low' : ''}`}>
          <span className="sr-only">Characters used: </span>
          {text.length}/{MAX_MESSAGE}
        </span>
        <button type="submit" className="send-btn" disabled={!text.trim() || sending} aria-label="Send">
          <svg viewBox="0 0 24 24" aria-hidden><path d="M4 12l16-8-6 16-2.5-6.5L4 12z" /></svg>
        </button>
      </form>
    </section>
  )
}
