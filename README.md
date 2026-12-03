# Streakly — habit tracker

A calm, mobile-first habit tracker: React 19 + TypeScript + Vite on the front,
Vercel serverless functions + SQL Server behind it.

- Works signed out (habits stay on the device) or signed in (synced to the server).
- Accounts: email + password, password reset by email, sessions in an HttpOnly cookie.
- **Push notifications:** when someone finishes all their habits for the day, everyone
  else who turned notifications on gets “🎉 Sam finished all their habits today!”
  (once per person per day; the person who finished isn't notified).
- **About** tab with app information, privacy notes and the author.
- **Profile photo:** tap your picture on the account screen to add one. The browser crops it to a
  square and shrinks it to 256×256 (no location or camera details are kept) before uploading. It's
  shown in the header, the account screen, and to friends in Chat — only signed-in people who know
  your chat code can load it.
- **Share with a QR code:** About → *Show QR code* shares the app's address; signed-in people can
  also show an invite (account screen → *Invite a friend*, or *QR code* on the Chat tab) that opens a
  chat with them. Someone without an account sees "You're invited to chat", and the invite is remembered
  for a week through sign-up. The code is drawn in the browser (the `qrcode` package) and always
  points at the public site (`VITE_PUBLIC_URL`, default https://habit-tracker-drab-six-27.vercel.app),
  even when the app runs on your computer.
- **Delete account** from the account screen removes the account and all its data.
- **Chat:** every account gets a 6-character chat code (letters A–Z except I, digits 2–9).
  Share it with people you choose; they enter it on the Chat tab to message you. Messages are
  up to 250 characters, stored in their own `Messages` table, and each one sends a push
  notification to the recipient (plus an in-app badge and toast).
- Installable, works offline, light/dark mode.

**How it fits together:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the architecture and the
API, with diagrams (also as a PDF in `docs/`).

## Run it locally

Needs **Node.js 22 or newer** (24 LTS recommended — https://nodejs.org). `npm install` stops with a clear message on older versions.

```bash
npm install
npm run vapid            # prints two push keys — paste them into .env.local (see below)
npm run dev              # app + API on http://localhost:5173
```

Copy `.env.example` to `.env.local` and fill in what you have:

| Variable | Needed for | Without it |
|---|---|---|
| `SQL_CONNECTION_STRING` | Accounts and synced habits | **Locally:** a throwaway file database in `.data/` is used. **On Vercel:** the API refuses to run. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Push notifications | Everything else works; the notification switch says the server isn't set up. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Password-reset emails | Locally the reset link is printed in the terminal (and shown on screen). |
| `APP_URL` | Links in emails | The site's own address is used. |

**Testing notifications locally:** browsers only receive push in the production build
(that's where the service worker lives), so run `npm run build && npm run preview`
and open http://localhost:4173. Use two different browsers (e.g. Chrome and Edge) or two browser profiles — **not** a private/incognito window, which can't get notifications —
sign in as two people, turn on notifications for one, and finish the other's day.

## Database (Azure SQL or SQL Server)

1. **Create the database** — Azure portal (any name), or on SQL Server `CREATE DATABASE Streakly;`.
2. **Connect to that database** (not `master`) in SSMS / Azure Data Studio / the portal's
   Query editor, and run these in order:
   1. `db/schema.sql` — users, habits, completions, streak/week functions
   2. `db/002-accounts-and-push.sql` — sessions, password resets, push subscriptions
   3. `db/003-chat.sql` — chat codes and the `Messages` table
   4. `db/004-profile-photos.sql` — the `UserPhotos` table
   5. `db/app-user.sql` — a `streakly_app` login that can only read/write data
      (edit the password in it first)

   The scripts never switch databases (Azure SQL doesn't support `USE`) and stop if
   you're connected to `master` by mistake. They're safe to re-run.

**Connection string** (`SQL_CONNECTION_STRING`):

```
Server=tcp:<your-server>.database.windows.net,1433;Database=<your-database>;User Id=streakly_app;Password={<password>};Encrypt=true;Connection Timeout=60
```

Keep the `{ }` around the password — without them a `;` in the password cuts it short.
`Connection Timeout=60` gives a *serverless* Azure SQL database time to wake up after
auto-pausing. The app needs a SQL login (as above); Microsoft Entra / Windows sign-in
isn't supported.

**Firewall:** Azure SQL only accepts connections from allowed IP addresses, and Vercel's
servers don't have fixed ones. Either:
- add a firewall rule for **0.0.0.0 – 255.255.255.255** (Azure portal → your SQL server →
  Networking) and rely on the strong password + encrypted connection, or
- turn on Vercel **Static IPs** (Pro plan, $100/month per project) and allow only those.

"Allow Azure services and resources to access this server" does **not** cover Vercel.
To run the app on your PC against Azure, also add your own IP ("Add your client IPv4 address").

**Deleting a user:** people can delete their own account in the app (account screen → *Delete account…*, confirmed with their password). As an admin: `EXEC dbo.usp_DeleteUser @Email = N'someone@example.com';`
It removes their messages and then the account, which cascades to everything else they own.
(A plain `DELETE FROM dbo.Users` fails for anyone with messages, because SQL Server won't
cascade from two columns — sender and recipient — that point at the same table.)

## Deploy (Vercel)

1. In Vercel → Project → **Settings → Environment Variables**, add (for Production and Preview):
   `SQL_CONNECTION_STRING`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`
   (same VAPID keys as in `.env.local`, or existing subscriptions stop working), and
   optionally `RESEND_API_KEY`, `EMAIL_FROM`, `APP_URL`.
2. Commit and push to GitHub; Vercel builds the app and deploys `api/index.ts` as the API.
   (Environment variables are read at build time — redeploy after changing them.)

## Structure

```
api/index.ts              Vercel function — every /api/* request lands here (vercel.json rewrite)
server/
  router.ts               routes → handlers, error handling
  auth.ts                 sign up/in/out, password reset, sessions
  habits.ts               habits + tick/untick; triggers the "finished the day" broadcast
  push.ts                 Web Push (VAPID) sending, subscribe/unsubscribe
  chat.ts                 chat codes, conversations, messages, unread count
  photos.ts               profile photo upload / remove / serve (JPEG or WebP, ≤100 KB)
  store/sqlserver.ts      SQL Server queries (all parameterised)
  store/file.ts           local-development database (JSON file)
db/                       SQL Server scripts
docs/                     architecture write-up (Markdown + PDF) and its diagrams
public/push-sw.js         service-worker push + notification-click handlers
src/
  App.tsx                 page layout
  lib/auth.tsx            signed-in user (React context)
  lib/useHabits.ts        habits: local when signed out, server-synced when signed in
  lib/push.ts             notification permission + subscription
  lib/chat.ts             chat API calls, polling, unread badge
  components/             ChatPage, AccountSheet, HabitCard, WeekGrid, ProgressRing, …
```

## Notes on notifications

- **iPhone/iPad:** push only works for apps added to the Home Screen (iOS 16.4+).
  The account screen explains this when opened in Safari.
- The one **Notifications** switch covers both new messages and friends' finished days.
- New messages show up within a few seconds while a conversation is open (it checks every 4
  seconds), and the Chat badge updates every 20 seconds otherwise.
- Signing out removes that device's subscription.
- Subscriptions the push service reports as gone (404/410) are deleted automatically.
- The server only sends to the real browser push services (Google, Apple, Mozilla,
  Microsoft) — it won't post to arbitrary URLs someone registers.
