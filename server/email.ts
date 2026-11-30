import { config } from './config.js'

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/**
 * Sends the password-reset email through Resend (https://resend.com).
 * Returns false when email isn't configured, so the caller can fall back.
 */
export async function sendPasswordResetEmail(to: string, name: string, link: string): Promise<boolean> {
  if (!config.resendApiKey) return false
  const text = `Hi ${name},\n\nReset your Streakly password with this link (it works once, for 1 hour):\n${link}\n\nIf you didn't ask for this, you can ignore this email.`
  const html = `
    <div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;color:#24190f">
      <h2 style="margin:0 0 12px">Reset your password</h2>
      <p>Hi ${escape(name)},</p>
      <p>Tap the button to choose a new Streakly password. The link works once, for 1 hour.</p>
      <p style="margin:24px 0">
        <a href="${escape(link)}" style="background:#c93f1a;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:700">Choose a new password</a>
      </p>
      <p style="color:#6d5f50;font-size:14px">If you didn't ask for this, you can ignore this email.</p>
    </div>`
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.resendApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: config.emailFrom, to, subject: 'Reset your Streakly password', text, html }),
    })
    if (!res.ok) console.error('[streakly] Resend error', res.status, await res.text())
    return res.ok
  } catch (e) {
    console.error('[streakly] Could not send email', e)
    return false
  }
}
