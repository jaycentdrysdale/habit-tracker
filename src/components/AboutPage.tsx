const TWITTER = 'https://twitter.com/jaycent'

/** The About tab: what Streakly is, privacy, the author and credits. */
export function AboutPage({ onShare }: { onShare: () => void }) {
  return (
    <div className="about">
      <section className="chat-card about-card" aria-labelledby="about-what">
        <h2 id="about-what">What Streakly is</h2>
        <p>
          Streakly is a calm, simple habit tracker. Add the habits you want to build, tick them off each day, and watch
          your streaks grow. It’s designed for your phone first, and you can add it to your home screen like an app.
        </p>
      </section>

      <section className="chat-card about-card about-share" aria-labelledby="about-share">
        <h2 id="about-share">Share Streakly</h2>
        <p>Know someone who’d like it? Show them a QR code to scan, or send them the link.</p>
        <button type="button" className="btn-cta" onClick={onShare}>Show QR code</button>
      </section>

      <section className="chat-card about-card" aria-labelledby="about-features">
        <h2 id="about-features">What you can do</h2>
        <ul className="about-list">
          <li><span aria-hidden>✅</span><span><strong>Track daily habits.</strong> Give each habit a name and an emoji, and tick it off with one tap.</span></li>
          <li><span aria-hidden>🔥</span><span><strong>Keep your streaks.</strong> See how many days in a row you’ve kept each habit going.</span></li>
          <li><span aria-hidden>📅</span><span><strong>See your week.</strong> The Week view shows your whole week at a glance, and you can fill in days you missed.</span></li>
          <li><span aria-hidden>🔄</span><span><strong>Sync across devices.</strong> Create a free account and your habits follow you to every device.</span></li>
          <li><span aria-hidden>🎉</span><span><strong>Celebrate together.</strong> Turn on notifications to hear when friends finish all their habits for the day.</span></li>
          <li><span aria-hidden>💬</span><span><strong>Chat with friends.</strong> Share your chat code with people you choose, and message each other in the app.</span></li>
          <li><span aria-hidden>📶</span><span><strong>Use it anywhere.</strong> Streakly works offline and adapts to light and dark mode.</span></li>
        </ul>
      </section>

      <section className="chat-card about-card" aria-labelledby="about-privacy">
        <h2 id="about-privacy">Your privacy</h2>
        <ul className="about-bullets">
          <li>You can use Streakly without an account. Your habits then stay on your device.</li>
          <li>
            With an account, Streakly stores your name, email address, habits, messages and (if you add one) profile
            photo so they sync across your devices. Your password is never stored, only a secure hash of it.
          </li>
          <li>
            Other people only ever see your name, profile photo and chat code, never your email address. Only people
            you share your code with can message you or see your photo.
          </li>
          <li>Notifications are off until you turn them on.</li>
          <li>
            You can delete your account and all of its data at any time: open your account (the circle at the top
            right) and choose <strong>Delete account</strong>.
          </li>
        </ul>
      </section>

      <section className="chat-card about-card about-author" aria-labelledby="about-author">
        <h2 id="about-author">About the author</h2>
        <div className="about-author__row">
          <picture>
            <source srcSet="/author.webp" type="image/webp" />
            <img className="about-photo" src="/author.jpg" alt="Jaycent Drysdale" width={80} height={80} loading="lazy" decoding="async" />
          </picture>
          <p>
            Streakly was created by <strong>Jaycent Drysdale</strong>, a software developer based in Cumming, GA.
          </p>
        </div>
        <a className="about-link" href={TWITTER} target="_blank" rel="noopener noreferrer">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
          </svg>
          twitter.com/jaycent
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </section>

      <section className="chat-card about-card" aria-labelledby="about-built">
        <h2 id="about-built">Built with</h2>
        <p>
          React, TypeScript and Vite, hosted on Vercel with Azure SQL. The fonts are Inter and Bricolage Grotesque, both
          open-source.
        </p>
        <p>Built with help from Claude, an AI assistant by Anthropic.</p>
      </section>

      <p className="about-footer">
        Version {__APP_VERSION__} · © {new Date().getFullYear() > 2026 ? `2026–${new Date().getFullYear()}` : '2026'} Jaycent Drysdale
      </p>
    </div>
  )
}
