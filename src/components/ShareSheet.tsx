import { useEffect, useId, useMemo, useState } from 'react'
import QRCode from 'qrcode'
import { useAuth } from '../lib/auth'
import { chatApi, prettyCode } from '../lib/chat'
import { useDialog } from '../lib/useDialog'
import { appUrl, inviteUrl } from '../lib/share'

export type ShareKind = 'app' | 'invite'

interface Props {
  initial: ShareKind
  onClose: () => void
  onToast: (message: string) => void
}

const INK = '#1c150f' // QR codes stay dark-on-white in dark mode too: scanners read them best that way
const QUIET = 4 // modules of white border the QR standard asks for

/** The QR code's dark squares as one SVG path (drawn here, no outside service). */
function qrPath(text: string) {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' })
  const n = modules.size
  let d = ''
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) if (modules.get(y, x)) d += `M${x + QUIET} ${y + QUIET}h1v1h-1z`
  return { d, size: n + QUIET * 2 }
}

/** A shareable picture: the code with a line of text under it, as a PNG. */
async function qrImage(text: string, caption: string): Promise<Blob> {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' })
  const n = modules.size
  const W = 1080, pad = 120, cell = Math.floor((W - pad * 2) / n), side = cell * n
  const H = pad + side + 220
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  g.fillStyle = '#ffffff'
  g.fillRect(0, 0, W, H)
  g.fillStyle = INK
  const x0 = Math.round((W - side) / 2)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (modules.get(y, x)) g.fillRect(x0 + x * cell, pad + y * cell, cell, cell)
  await document.fonts?.ready
  g.textAlign = 'center'
  g.font = "800 64px 'Plus Jakarta Sans Variable', system-ui, sans-serif"
  g.fillText('Streakly', W / 2, pad + side + 110)
  g.fillStyle = '#6d5f50'
  g.font = "500 36px 'Plus Jakarta Sans Variable', system-ui, sans-serif"
  g.fillText(caption, W / 2, pad + side + 170)
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('No image'))), 'image/png'))
}

/** "Share Streakly" (the app's address) or "Invite to chat" (the address + your chat code), as a QR code. */
export function ShareSheet({ initial, onClose, onToast }: Props) {
  const { user } = useAuth()
  const [kind, setKind] = useState<ShareKind>(user ? initial : 'app')
  const [myCode, setMyCode] = useState<string | null>(null)
  const { ref, onKeyDown } = useDialog<HTMLDivElement>(onClose)
  const titleId = useId()
  const pickId = useId()

  useEffect(() => {
    if (!user) return
    chatApi.myCode().then((r) => setMyCode(r.code)).catch(() => onToast('Your chat code couldn’t be loaded. Check your connection.'))
  }, [user, onToast])

  const inviting = kind === 'invite' && !!user
  const url = inviting ? (myCode ? inviteUrl(myCode) : null) : appUrl()
  const qr = useMemo(() => (url ? qrPath(url) : null), [url])
  const caption = inviting ? `Scan to chat with ${user!.displayName}` : 'Scan to open the app'

  const shareLink = async () => {
    if (!url) return
    try {
      await navigator.share({
        title: 'Streakly',
        text: inviting
          ? `Join me on Streakly, a simple habit tracker. This link opens a chat with me (my code is ${myCode}):`
          : 'Try Streakly, a simple habit tracker:',
        url,
      })
    } catch {
      /* cancelled */
    }
  }
  const copyLink = async () => {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      onToast('Link copied.')
    } catch {
      onToast(url)
    }
  }
  const saveImage = async () => {
    if (!url) return
    try {
      const file = new File([await qrImage(url, caption)], inviting ? 'streakly-invite.png' : 'streakly-qr.png', { type: 'image/png' })
      // On phones the share menu can save to Photos or send the picture; elsewhere, download it.
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Streakly' }).catch(() => undefined)
        return
      }
      const a = document.createElement('a')
      a.href = URL.createObjectURL(file)
      a.download = file.name
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
      onToast('QR code saved.')
    } catch {
      onToast('The picture couldn’t be made. Try again.')
    }
  }

  return (
    <div className="scrim" onClick={onClose}>
      <div
        ref={ref}
        className="sheet sheet--share"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId}>{inviting ? 'Invite a friend' : 'Share Streakly'}</h2>

        {user && (
          <div className="segmented segmented--two share-pick" role="radiogroup" aria-labelledby={pickId}>
            <span id={pickId} className="sr-only">What the QR code opens</span>
            {(
              [
                ['app', 'The app'],
                ['invite', 'Chat with me'],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="segmented__option">
                <input type="radio" name={pickId} value={value} checked={kind === value} onChange={() => setKind(value)} />
                <span className="segmented__face">{label}</span>
              </label>
            ))}
          </div>
        )}

        <div className="qr-card">
          {qr ? (
            <svg
              className="qr"
              viewBox={`0 0 ${qr.size} ${qr.size}`}
              shapeRendering="crispEdges"
              role="img"
              aria-label={`QR code that opens ${url}`}
            >
              <rect width={qr.size} height={qr.size} fill="#fff" />
              <path d={qr.d} fill={INK} />
            </svg>
          ) : (
            <span className="qr qr--loading" role="status" aria-label="Making your QR code">
              <span className="spinner" />
            </span>
          )}
        </div>

        <p className="share-caption" aria-live="polite">
          {inviting ? (
            <>
              Friends scan this with their phone camera to open Streakly and start a chat with you
              {myCode && <> (code <strong>{prettyCode(myCode)}</strong>)</>}. New friends create a free account first.
            </>
          ) : (
            <>Friends scan this with their phone camera to open Streakly. They can add it to their home screen like an app.</>
          )}
        </p>
        <p className="share-url">{url ?? ' '}</p>

        <div className="share-actions">
          {'share' in navigator && (
            <button type="button" className="btn-primary" onClick={shareLink} disabled={!url}>Share link</button>
          )}
          <button type="button" className="btn-soft" onClick={copyLink} disabled={!url}>Copy link</button>
          <button type="button" className="btn-soft" onClick={saveImage} disabled={!url}>Save image</button>
        </div>

        <div className="sheet__actions">
          <button type="button" className="btn-ghost" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  )
}

export default ShareSheet
