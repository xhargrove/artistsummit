# Artist Summit Atlanta • January 15–17, 2027

Open this folder in Cursor with Node.js 24 and npm installed. Open Agent and paste the following prompt.

> Read README.md and Cursor-Phases.md. Run Phase 1 only. Show the local URL, test results and any blockers. Stop before Phase 2.

To start manually, run these commands in the project root.

```sh
npm ci
npm test
npm run dev
```

Open the local URL printed by Vite. Use Ctrl+C to stop. Run npm run build followed by npm run preview to test the compiled UI with the local API.

## What runs here

This independent development edition uses the artwork, layout, schedule and form behavior from site version 4. The original hosted project remains separate. Local edits and signups never sync to it. No credentials or attendee records are bundled.

- src/summit.tsx contains the page, schedule, FAQs and signup dialog. src/globals.css contains the styles.
- public contains the hero image, icon and Anton font.
- `npm run dev` starts the Node signup API and Vite. Vite proxies `/api` to the API. api.mjs opens SQLite and merges preferences by email. The local file is ~/.artist-summit-local/signups.sqlite. Use synthetic test addresses only.
- Leave VITE_TICKET_URL blank for waitlist mode. Copy .env.example to .env.local for local mail settings. The API reads `.env` and `.env.local` on startup and does not override variables already set in the environment. Never put secrets in VITE variables. A file named `env.local`, without the leading dot, is not read.
- Checkout stays off until an approved catalog and webhook secret are set. Email stays in a local outbox until sender settings are completed. Artist and DJ applications stay closed until `APPLICATIONS_OPEN=1`. An artist or DJ signup stores the contact email and is for summit attendance. There is no public list of applicants. Ticket check-in is not built. The staging checklist, owner decisions, and deploy steps are in STAGING.md. Do not publish from this rehearsal.

## Signup API

`npm start` runs the portable API (`server.mjs`) without Vite. The browser contract is unchanged: `POST /api/signup` with JSON `{ name, email, tickets, updates }` and `Content-Type: application/json`. The response is only `{ "ok": true }` or `{ "ok": false }`. There is no route that lists subscribers.

The same process can serve the built site when `STATIC_DIR` points at `dist`. Public hosting uses Vercel: the Vite build is the site, and `api/index.mjs` runs the same Node handlers. Set `SUPABASE_DIRECT_URL` to the Supabase transaction pooler so the host can reach Postgres over IPv4. Keep `EMAIL_PROVIDER=dry_run` until Resend is ready. Leave checkout unpublished until an organizer enters real ticket terms.

- One Node process on a machine with a persistent disk. Set `HOST=0.0.0.0`, `PORT` from the platform, `DATABASE_PATH` on that disk, and `STATIC_DIR=dist` after `npm run build`.
- Static hosting for `dist`, with that host proxying `/api` to this process. Set `ALLOWED_ORIGINS` to the public site origin. Keep the SQLite file on persistent storage. An ephemeral serverless disk will drop signups on restart.

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` when a platform routes traffic to the process. |
| `PORT` | `8787` | API port. |
| `DATABASE_PATH` | `~/.artist-summit-local/signups.sqlite` | SQLite file. The directory is created at mode `0700`. |
| `ALLOWED_ORIGINS` | empty | Comma-separated browser origins in addition to the request host. `npm run dev` allows the Vite origins. |
| `RATE_LIMIT_MAX` | `30` | POSTs allowed per client address during each window. |
| `RATE_LIMIT_WINDOW_MS` | `900000` | Rate-limit window. Over the limit, the API returns `429` and `Retry-After`. |
| `TRUST_PROXY` | unset | Set to `1` only when a reverse proxy overwrites `X-Forwarded-For`. |
| `STATIC_DIR` | empty | Optional built-site directory. API routes stay JSON-only. |

Migrations in `drizzle/` run on startup and are recorded in `schema_migrations`. `0000_signup.sql` creates the signup table. `0001_consent.sql` adds `tickets_consent_at` and `updates_consent_at`. A timestamp is stored in UTC when that preference is first accepted and is kept if the same person signs up again. Rows created before this column existed are not given a guessed time. `0002_outbox.sql` adds preference suppression times and the local outbox. `npm run preview` uses the API already running on port 8787.

## Event email

Delivery defaults to dry run. Messages are written to the `outbox` table in the SQLite file and are not handed to a mail service. Ticket alerts go only to people who asked for tickets and have not unsubscribed. Schedule and venue updates go only to people who asked for event updates. A ticket-only signup does not receive those updates.

Signing up queues one confirmation for each preference that was accepted. The same confirmation, ticket alert, or venue update is not queued twice for the same address. A failed send stays queued for up to 3 attempts, then stops. Replaying a finished campaign does not send it again.

Unsubscribe links are signed with `EMAIL_UNSUBSCRIBE_SECRET`. Each link turns off only that preference. If the variable is unset, local development stores a key at `~/.artist-summit-local/unsubscribe.key`. Set a long random secret before any public use, and keep it off the client. Rotating the secret invalidates older links.

The live sender speaks the Resend Emails API. `EMAIL_PROVIDER` stays `dry_run` until every required setting below is present. If any are missing, the process stays on dry run and does not call Resend.

A live process still stays in sandbox unless `EMAIL_SANDBOX=0`. Sandbox validates the message and does not call Resend. Resend returns 200 when a message is accepted. Any other status stays in the outbox and retries up to 3 times. Each live message is one recipient, plain text, with a `List-Unsubscribe` header for that preference.

| Variable | Purpose |
| --- | --- |
| `EMAIL_PROVIDER` | `dry_run` (default) or `live`. |
| `EMAIL_FROM` | Sender mailbox, `address@domain` or `Name <address@domain>`. The address must be on a verified Resend domain. |
| `EMAIL_REPLY_TO` | Replies. Same mailbox shape as `EMAIL_FROM`. |
| `EMAIL_API_URL` | HTTPS send endpoint. Defaults to `https://api.resend.com/emails`. |
| `EMAIL_API_KEY` | Server-side Resend API key. Never prefix it with `VITE_`. |
| `EMAIL_SANDBOX` | Unset or any value other than `0` keeps sandbox mode on. Set `0` only when mail should actually be delivered. |
| `PUBLIC_BASE_URL` | Public site origin used in unsubscribe links. |
| `EMAIL_UNSUBSCRIBE_SECRET` | HMAC secret for unsubscribe links. |

Sample messages, with no prices or on-sale times:

- Ticket confirmation: “You’re signed up for ticket alerts. This does not reserve a ticket. No price or on-sale time is included because those details are not confirmed.”
- Event-update confirmation: “You’re signed up for event updates about the schedule, speakers and showcase.”
- Ticket alert: “You asked for an email when Artist Summit tickets go on sale. This message does not reserve a ticket.”
- Schedule update: Friday Welcome to Atlanta at Josephine Lounge, 6 PM–2 AM ET; Saturday panels at Ours Studios, 1 PM–6 PM ET; Sunday special event, venue and time to be announced; Artist Showcase at Smith’s Olde Bar, date and time to be announced and kept separate from Sunday.
- Artist or DJ confirmation: “Welcome to the Artist Summit 2027.” The message confirms attendance registration, lists the January 15–17 dates, and notes that showcase date, time, and participation details will be announced separately. The same confirmation is not sent twice for the same address.

## Admin dashboard

Open `/admin` and sign in with `TICKETING_ADMIN_SECRET`, or with a named account created by the super administrator. The dashboard reads stored signups, applications, orders, expenses, and first-party page views. It does not invent visitors, revenue, open rates, or demographics. Stripe, Google Analytics, and accounting stay marked disconnected until those services are actually connected. Checkout refunds recorded here update the local order. They do not charge or refund a card. `/organizer` still edits ticket drafts.

## Ticket checkout

Waitlist mode stays on until an organizer publishes a ticket, or until both `CHECKOUT_PASSES` and `PAYMENTS_WEBHOOK_SECRET` are set. Open `/organizer` and sign in with `TICKETING_ADMIN_SECRET`. Each event starts as a draft with any confirmed venue already filled in. Price, capacity, and ticket info stay blank until the organizer enters them. Publish requires a venue, ticket name, price, capacity, and info. The public tickets section then shows that event. Unpublish returns it to draft. The repository does not include an approved price or capacity. `CHECKOUT_PASSES` is a JSON array supplied by the organizer:

```json
[{ "id": "pass-id", "name": "Pass name", "currency": "usd", "unitAmount": 0, "capacity": 0 }]
```

`unitAmount` is cents. Both `unitAmount` and `capacity` must be positive integers or checkout stays off. Do not put the webhook secret in a `VITE_` variable. A hosted provider is not selected. The included gateway is a same-process test checkout. It does not charge a card.

`POST /api/checkout` accepts `{ "passId" }` only. The server sets the price from `CHECKOUT_PASSES` and refuses an unknown pass or a pass with nothing remaining. The response is `{ "ok": true, "url" }` for the hosted test page.

The test page can pay or cancel. Paying posts a signed webhook to `POST /api/webhooks/payments`. The signature header is `X-Artist-Summit-Signature`, the hex HMAC-SHA256 of the raw body using `PAYMENTS_WEBHOOK_SECRET`. The body is `{ "id", "type", "orderId", "passId", "unitAmount", "currency" }`. `type` is `payment.succeeded`, `payment.cancelled`, or `payment.refunded`. Event ids are stored and a repeat of the same id does not issue another pass. A paid order gets one pass code. A refund marks that pass refunded and frees the seat. The return page only reads the order. It never marks an order paid.

`0003_tickets.sql` creates `orders`, `admissions`, and `payment_events`.

For subsequent work, ask Agent to read Cursor-Phases.md and complete just the next numbered phase. Save a Git checkpoint after reviewing each phase.
