# Streakly — Technical Architecture

Dec 2, 2026 · Jaycent Drysdale

> A copy of the Claude Doc "Streakly — Technical Architecture". The same content, with the diagrams laid out for print, is in [Streakly-Technical-Architecture.pdf](Streakly-Technical-Architecture.pdf).

## Overview

Streakly is a three-tier web app: a React progressive web app (PWA) on the phone, one serverless API function on Vercel, and an Azure SQL database. The browser never talks to the database. Every read and write goes through the API at `/api/*`, which checks who is asking and then calls the database with parameterised queries.

- **Client:** React 19 + TypeScript, built with Vite. Installable, works offline, and runs without an account (habits stay on the device).
- **API:** one Node.js function (`api/index.ts`) that routes every `/api/*` request to a handler. Authentication is a session cookie.
- **Database:** Azure SQL (SQL Server), reached through the `mssql` driver with a connection pool. Locally, a JSON file stands in for it.
- **Outside services:** browser push services (Google, Apple, Mozilla, Microsoft) deliver notifications; Resend sends password-reset emails.

![System architecture: the phone only ever talks to the API; only the API talks to the database](images/system-architecture.png)

*System architecture · 3 tiers, 3 outside services*

The CDN serves the app's files once; after that the service worker keeps an offline copy. All data moves as JSON through the API function, which is the only part holding the database password. Push notifications travel back to the device through the browser's own push service, not through Vercel.

## Front end

The app runs in two modes, and only signed-in mode uses the API for habits.

| Mode | Where habits live | What uses the API |
| --- | --- | --- |
| Signed out | `localStorage` key `streakly:habits:v1` | Nothing (fully offline) |
| Signed in | Azure SQL, cached in `localStorage` (`streakly:habits:user:<id>`) | Habits, chat, photos, notifications |

- **API client (`src/lib/api.ts`):** a thin `fetch` wrapper. It sends JSON, includes the session cookie, and turns error replies into readable messages.
- **Signed-in user (`src/lib/auth.tsx`):** a React context that loads `auth/me` on start. It caches the user so the app opens instantly, even offline.
- **Habits (`src/lib/useHabits.ts`):** updates the screen first (optimistic), then confirms with the server and rolls back if the call fails.
- **Chat (`src/lib/chat.ts`):** polls instead of holding a live connection, which suits serverless. An open conversation checks every 4 seconds, the conversation list every 15, and the unread badge every 20.
- **Service worker (Workbox, via `vite-plugin-pwa`):** pre-caches the app shell, fonts and images so it opens offline. It never caches `/api/*`. It also receives push messages (`public/push-sw.js`) and opens the right screen when a notification is tapped.
- **Updates:** a new version installs in the background, takes over at once, and the page reloads itself once.

## The API

The whole API is one Vercel serverless function. `vercel.json` rewrites every `/api/:path*` request to `/api?path=:path*`. `api/index.ts` hands it to `handle()` in `server/router.ts`, which matches the path against a table of 23 routes.

Every request runs through the same pipeline, and each check can end it early with an error. Handlers never write SQL themselves; they call the data layer (next section).

![Request pipeline: a request can stop at four points; otherwise it reaches the database once](images/request-pipeline.png)

*Request pipeline · 6 steps, 4 early exits*

A request that passes all four checks reaches the database once, through one Store method, and gets one reply.

The same router also runs locally: Vite's dev server (`npm run dev`) and preview server (`npm run preview`) load it as middleware, so no Vercel tools are needed.

### Endpoint reference

| Area | Method and path | Sign-in | What it does |
| --- | --- | --- | --- |
| Accounts | `GET auth/me` | Optional | Current user, or null |
| Accounts | `POST auth/signup` | No | Create account; can import device habits |
| Accounts | `POST auth/login` | No | Check password, start session (locks after 10 failures) |
| Accounts | `POST auth/logout` | No | End this session |
| Accounts | `POST auth/forgot` | No | Email a one-hour reset link |
| Accounts | `POST auth/reset` | No | Set a new password with a reset token |
| Accounts | `POST auth/delete` | Yes | Delete the account and all its data (needs password) |
| Habits | `GET habits` | Yes | Habits with completion dates |
| Habits | `POST habits` | Yes | Add a habit |
| Habits | `DELETE habits/:id` | Yes | Remove a habit |
| Habits | `POST habits/:id/toggle` | Yes | Tick or untick a day; may trigger the day-complete broadcast |
| Chat | `GET chat/me` | Yes | Your chat code |
| Chat | `GET chat/conversations` | Yes | Conversation list with last message and unread count |
| Chat | `GET chat/messages?with=CODE` | Yes | A conversation; marks it read |
| Chat | `POST chat/messages` | Yes | Send a message (250 characters, 20 a minute) and notify |
| Chat | `GET chat/unread` | Yes | Unread total for the badge |
| Photos | `POST photos/me` | Yes | Upload a profile photo (JPEG or WebP, 100 KB max) |
| Photos | `DELETE photos/me` | Yes | Remove your photo |
| Photos | `GET photos/:who?v=…` | Yes | A photo by chat code, or `me` |
| Notifications | `GET push/key` | No | The server's public push key |
| Notifications | `POST push/subscribe` | Yes | Save this device's push subscription |
| Notifications | `POST push/unsubscribe` | Yes | Remove it |
| Notifications | `POST push/status` | Yes | Is this device subscribed? |

## Data access layer

Handlers never see SQL. They call a `Store` interface (`server/store/types.ts`) of 39 methods, such as `getSessionUser`, `toggleCompletion` and `addMessage`. Two classes implement it, and `getStore()` picks one at the first request:

| Store | Used when | How it saves |
| --- | --- | --- |
| `sqlserver.ts` | `SQL_CONNECTION_STRING` is set (always on Vercel) | Azure SQL through the `mssql` driver |
| `file.ts` | No connection string, and not in production | `.data/dev-db.json`, rewritten whole on each change (write to a temp file, then rename) |

In production with no connection string, the API answers 503 rather than silently falling back to a file.

**How the SQL store talks to the database:**

- **One connection pool per warm function instance.** The first request opens it; later requests on the same instance reuse it. A failed connect is forgotten, so the next request retries.
- **Parameterised queries only.** Every value is bound with a type, for example `.input('id', sql.UniqueIdentifier, userId)`. No user input is ever pasted into SQL text, which rules out SQL injection.
- **Transactions where several rows must change together:** toggling a completion, importing habits, deleting a user, and saving or removing a photo use `SET XACT_ABORT ON` + `BEGIN TRANSACTION`.
- **Upserts under a lock:** for example, saving a photo uses `UPDATE … WITH (UPDLOCK, SERIALIZABLE)` and inserts only if no row was updated, so two uploads at once can't create two rows.
- **Connection failures** (timeouts, login errors, closed sockets) surface as a 503 with a retry message, and are logged.

The connection string needs `Connection Timeout=60`, because a serverless Azure SQL database can take up to a minute to wake after auto-pausing.

## Database

The database has 10 tables, and every row belongs to a user. Deleting a user removes everything they own in one step. Most tables cascade automatically; messages are cleared first by `dbo.usp_DeleteUser`, because SQL Server won't cascade from two columns (sender and recipient) that point at the same table.

![Tables and foreign keys: every row belongs to a user; deleting the user removes it all](images/database-tables.png)

*Tables and foreign keys · 10 tables*

Arrows point from a table to the one its foreign key references. HabitCompletions reaches Users through Habits, so it cascades in two steps.

IDs are `UNIQUEIDENTIFIER`s from `NEWSEQUENTIALID()`, so new rows append to the end of the index. Session and reset tokens are stored only as SHA-256 hashes (`BINARY(32)`), never in plain form. Three functions, `fn_UserToday`, `fn_HabitStreaks` and `fn_WeekGrid`, are there for reporting and ad-hoc queries; the app works out streaks itself.

The schema is built by four scripts, run in order. Each is safe to re-run and refuses to run against `master`.

| Script | Adds |
| --- | --- |
| `schema.sql` | Users, Habits, HabitCompletions, the three functions |
| `002-accounts-and-push.sql` | Sessions, PasswordResets, PushSubscriptions, DailyCompletionNotices, login lockout columns |
| `003-chat.sql` | `Users.ChatCode`, Messages, `usp_DeleteUser` |
| `004-profile-photos.sql` | `Users.PhotoVersion`, UserPhotos |

`app-user.sql` then creates the `streakly_app` database user the API connects as (a contained user, with its own password). It belongs only to `db_datareader` and `db_datawriter`, so it can read and write data but not change the schema.

## Data flows

A typical request costs one to five small database calls, and the first is always the session lookup. The two flows below are the busiest; the highlighted arrows are the calls that reach Azure SQL.

### Finishing your day

![Finishing your day: five database calls, then one broadcast](images/flow-finishing-your-day.png)

*Ticking the last habit of the day · sequence*

The once-a-day claim stops a second broadcast if you untick and tick again. If nobody had notifications on, the claim is released so a later finish can still announce it.

### Sending a chat message

![Sending a message: four database calls, then the friend polls](images/flow-chat-message.png)

*Sending and receiving a chat message · sequence*

There is no live connection: the friend's app asks for new messages every 4 seconds while the conversation is open. The photo URL carries a version code, so the browser asks for a photo only when it changes.

### Signing in

1. `POST auth/login` with email and password.
2. The API reads the user by email and checks the scrypt hash (failures counted; 10 lock the account for 15 minutes).
3. It creates a random session token, stores its SHA-256 hash in `Sessions`, and sets the token as an `HttpOnly` cookie.
4. Every later request sends the cookie, and `requireUser()` finds the session by hashing it again.

## Security

| Concern | How it's handled |
| --- | --- |
| Passwords | Hashed with scrypt (memory-hard, random salt per user); compared in constant time |
| Sessions | Random token in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` over HTTPS); only its SHA-256 hash is stored; 60-day sliding expiry |
| Guessing passwords | 10 wrong attempts lock the account for 15 minutes |
| Password resets | Random one-time token, valid 1 hour, stored hashed |
| Cross-site requests | Every API call checks the `Origin` header; another site gets 403 |
| SQL injection | Every value is a typed query parameter |
| Database access | The app's database user can read and write data only, not change the schema |
| Push | Sends only to the known push services (Google, Apple, Mozilla, Microsoft), never to an arbitrary URL; dead subscriptions are deleted |
| Chat | 250-character limit (also enforced by the database); 20 messages a minute per sender |
| Profile photos | Type read from the file's first bytes (JPEG or WebP only, 100 KB max); served with `nosniff` and a sandbox policy; only signed-in people with the owner's chat code can load one |
| Privacy | Other users see only a name, chat code and photo, never an email address |

## Deployment and configuration

A push to the `main` branch on GitHub triggers a Vercel build. Vercel builds the static app with Vite and serves it from its CDN, and deploys `api/index.ts` as the serverless function (30-second limit). Azure SQL runs separately; because Vercel's servers have no fixed IP addresses, the Azure firewall allows all addresses (0.0.0.0 to 255.255.255.255). The database is protected by the `streakly_app` password and the encrypted connection; Vercel Static IPs would allow a narrower rule.

| Variable | Used for | If missing |
| --- | --- | --- |
| `SQL_CONNECTION_STRING` | The database | Production: API answers 503. Locally: the JSON file store is used |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Signing push notifications | Notifications are off; everything else works |
| `RESEND_API_KEY`, `EMAIL_FROM` | Password-reset emails | Locally, the reset link is shown on screen |
| `APP_URL` | Links in emails | The request's own address is used |

**Locally,** `npm run dev` serves the app and the same API on port 5173, reading `.env.local`. With no connection string it uses `.data/dev-db.json`, so the app works end to end with no database installed.

**Database changes** are applied by hand before the code that needs them goes live: run the next numbered script in `db/` on Azure, then push.
