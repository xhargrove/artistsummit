# Artist Summit — engineering handoff

Atlanta, January 15–17, 2027. This is the local edition a new team can finish. The repository is [github.com/xhargrove/artistsummit](https://github.com/xhargrove/artistsummit), branch `main`, commit `bd5fc50`.

Do not publish. Checkout, live email, showcase applications, and check-in stay off. Do not invent Friday’s time, Sunday’s venue or time, the showcase date or time, a ticket price, or a capacity. Keep credentials on the server. Use synthetic addresses and sandbox payments only.

## Status

Phases 1 through 5 and the Phase 7 rehearsal are done. Phase 6 is not started. The site behaves as a waitlist. `npm test` last passed 11 tests and `npm run build` succeeded on Node 24.

| Area | State |
| --- | --- |
| Marketing page, schedule, maps, Saturday calendar | Shipped |
| Signup API, consent, rate limit, privacy copy | Shipped |
| Dry-run email, signed unsubscribe, outbox | Shipped, not connected to a sender |
| Ticket catalog, mock checkout, webhooks, refunds | Shipped, disabled until configured |
| Showcase applications | Not built. Copy says submissions are closed |
| Organizer auth, schedule edits, signup export, check-in | Not built. `GET /api/check-in` is 404 |
| Production host, live mail, real payments | Not chosen |

## Stack

- Node.js 24 or newer. The machine that built this uses fnm: `fnm exec --using=24 npm …`.
- React 19 and Vite 7. No other runtime dependencies.
- SQLite through `node:sqlite` (`DatabaseSync`). No Prisma client is generated. SQL migrations live in `drizzle/` and are applied by `api.mjs` on startup.
- One process. `npm run dev` runs `dev.mjs`, which starts `server.mjs` on `127.0.0.1:8787` and Vite on port 5173. Vite proxies `/api` to the API.
- `npm start` is the API alone. Set `STATIC_DIR=dist` after `npm run build` when that process should also serve the site.
- The project root is the `Artist-Summit` folder. The parent Desktop folder has no `package.json`.

```sh
npm ci
npm test
npm run dev
```

Open the URL Vite prints. Leave `VITE_TICKET_URL` blank. `npm start` and `npm run dev` read `.env` and `.env.local` from the project folder. Variables already set in the process environment win. Never put secrets in a `VITE_` variable.

## Page

`src/summit.tsx` is the page. `src/globals.css` is the layout. `src/events.ts` is the only schedule source. `src/main.jsx` passes an external ticket link only when `VITE_TICKET_URL` is HTTPS.

Preserve the working page, the black `#090909` and lime `#bdff39` palette, Anton, the photography, and the responsive layout. Local times use `America/New_York`.

The signup dialog posts `{ name, email, tickets, updates }`. The ticket waitlist sets `tickets` true and can also opt into news. The event-updates button sets `updates` only. Errors focus `#signup-error` and keep the fields. A physical Tab pass through the open dialog is still unverified. Opening the dialog focuses Close, and the Saturday calendar link is in tab order.

## Confirmed program

| Session | When | Where |
| --- | --- | --- |
| Friday | January 15, 2027. Time pending | Josephine Lounge, 3277 Buford Highway NE, Brookhaven, GA 30329 |
| Saturday panels | January 16, 1 PM–6 PM ET. Stored as `2027-01-16T18:00:00Z` to `2027-01-16T23:00:00Z` | Ours Studios, 5311 Dividend Dr, Decatur, GA 30035 |
| Sunday | January 17, 2027. Time pending | Venue pending. No map link |
| Artist Showcase | Date and time pending. Not part of Sunday | Smith’s Olde Bar, 1578 Piedmont Ave NE, Atlanta, GA 30324, with Coalition DJs |

The apostrophe in Smith’s is the curly character in source. Calendar download exists only for Saturday. Map links are Google Maps directions and open in a new tab.

## HTTP contract

| Route | Rule |
| --- | --- |
| `POST /api/signup` | JSON body, `Content-Type: application/json`, origin must match the host or `ALLOWED_ORIGINS`, body limit 4096 bytes. Response is only `{ "ok": true }` or `{ "ok": false }`. Email is lowercased. |
| `GET /api/signups` | 404. There is no public subscriber list. |
| `GET` or `POST /api/unsubscribe` | Token is `base64url(payload).hmac`. Preference is `tickets` or `updates` only. |
| `GET /api/offers` | `{ "checkout": false, "passes": [] }` until both checkout settings are valid. |
| `POST /api/checkout` | Body is `{ "passId" }` only. A client price is ignored. Success returns `{ ok, url }`. |
| `GET` or `POST /mock-checkout/:orderId` | Local test page. It says no card is charged. Replace it when a provider is chosen. |
| `POST /api/webhooks/payments` | Header `X-Artist-Summit-Signature` is hex HMAC-SHA256 of the raw body. Types: `payment.succeeded`, `payment.cancelled`, `payment.refunded`. |
| `GET /api/orders/ord_` plus 24 hex characters | Status read. Pass code is included only when the order is paid and the admission is active. |
| `GET /tickets/result?order=` | Reads status. It never marks an order paid. |
| `GET /api/check-in` | Not implemented. Leave it 404 until Phase 6. |

Signup rate limit defaults to 30 requests per 15 minutes per client address. Over the limit the API returns 429 and `Retry-After`, with no email in the body. `TRUST_PROXY=1` uses the first `X-Forwarded-For` hop and should be set only behind a trusted proxy.

## Data model

Default path: `~/.artist-summit-local/signups.sqlite`. The directory is created at mode `0700`. WAL is on, with a 5000 ms busy timeout. Migrations:

- `0000_signup.sql` creates `signups` if it does not exist. Email is the primary key.
- `0001_consent.sql` adds `tickets_consent_at` and `updates_consent_at`.
- `0002_outbox.sql` adds suppression timestamps and the `outbox` table.
- `0003_tickets.sql` adds `orders`, `admissions`, and `payment_events`.

Signup merge keeps the greater value of each preference. A name already stored is not overwritten. A consent time is UTC ISO, written the first time that preference is accepted, and not guessed for older rows. Turning a preference back on clears that preference’s suppression and records a new consent time.

Ticket mail goes to `tickets = 1` and `tickets_suppressed_at IS NULL`. Venue and general mail go to `updates = 1` and `updates_suppressed_at IS NULL`. A ticket-only signup does not get venue updates. `outbox.dedupe_key` is unique. A failed delivery retries 3 times, then stops. Replaying a finished campaign does not queue it again.

Order statuses: `pending`, `paid`, `cancelled`, `refunded`, `unfulfilled`. Capacity counts only `paid` orders. One admission code per paid order: `AS-` plus 16 hex characters. `payment_events.event_id` is the primary key, so a repeated callback does nothing. A second success when the pass is full sets the order `unfulfilled` and issues no pass. A success after cancel stays cancelled. A refund sets the order and the admission to refunded and frees the seat. A pending checkout does not hold a seat. There is no invented expiry.

If `EMAIL_UNSUBSCRIBE_SECRET` is unset, local development writes `~/.artist-summit-local/unsubscribe.key` at mode `0600`. Set a long random secret before any public use. Rotating it invalidates older links.

## Environment

| Variable | Default | Rule |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | `0.0.0.0` when a platform routes traffic to the process |
| `PORT` | `8787` | Platform port |
| `DATABASE_PATH` | `~/.artist-summit-local/signups.sqlite` | Persistent disk. An ephemeral disk drops signups on restart |
| `STATIC_DIR` | empty | `dist` after the build |
| `ALLOWED_ORIGINS` | empty | Comma-separated browser origins. Dev already allows the Vite origins |
| `PUBLIC_BASE_URL` | unset | Public origin used in unsubscribe links. Required before live mail |
| `EMAIL_PROVIDER` | `dry_run` | `live` only when from, reply-to, API key, secret, and base URL are all set |
| `EMAIL_FROM`, `EMAIL_REPLY_TO` | unset | SendGrid-authenticated mailbox. `Name <address>` is accepted |
| `EMAIL_API_URL` | SendGrid Mail Send v3 | Override only for another HTTPS SendGrid host |
| `EMAIL_API_KEY` | unset | Server-side SendGrid key. Never prefix it with `VITE_` |
| `EMAIL_SANDBOX` | on | Set `0` only when delivery should leave sandbox |
| `EMAIL_UNSUBSCRIBE_SECRET` | local key file | Server-only |
| `CHECKOUT_PASSES` | unset | JSON array of `{ id, name, currency, unitAmount, capacity }`. `id` matches `^[a-z0-9-]{1,40}$`. Currency is `usd`. `unitAmount` is integer cents and must be greater than 0. `capacity` is an integer greater than 0 |
| `PAYMENTS_WEBHOOK_SECRET` | unset | Required with the catalog or checkout stays off |
| `RATE_LIMIT_MAX` | `30` | POSTs per address per window |
| `RATE_LIMIT_WINDOW_MS` | `900000` | Window length |
| `TRUST_PROXY` | unset | `1` only behind a trusted proxy |
| `VITE_TICKET_URL` | blank | Leave blank. An HTTPS value shows an external buy link only when no catalog is configured |

Catalog entries with `unitAmount` or `capacity` of 0 are invalid. The sample in the README is a shape, not an approved price.

## Deploy

This was not run against a public host. Wait until a host is chosen and the missing program facts above are decided. Mail stays dry-run and checkout stays unset for a first deploy.

1. `npm ci`, `npm test`, `npm run build` on Node 24.
2. Stop the current process.
3. Copy `signups.sqlite`, `signups.sqlite-wal`, and `signups.sqlite-shm`. Copying only the main file is not a restorable backup while WAL mode is on.
4. Start one Node process with `HOST=0.0.0.0`, the platform `PORT`, `DATABASE_PATH` on persistent disk, `STATIC_DIR=dist`, `ALLOWED_ORIGINS` set to the site origin, and `PUBLIC_BASE_URL` set to that origin.
5. Check `/`, `/api/offers`, a synthetic signup, and an unsubscribe link. Offers must report checkout off. `/api/check-in` must stay 404.
6. Rollback: stop the process, put all three SQLite files back, and start the previous build.

The other layout is static hosting for `dist` with `/api` proxied to the same Node process. The database still needs a persistent disk. There is no serverless configuration in this repo.

The rehearsal proved a restart keeps the SQLite rows, a signed refund frees a seat, and restoring the three SQLite files brings a deleted signup back. Details and the pre-launch checklist are in `STAGING.md`.

## Phase 6, the remaining build

Build a separately configurable artist application for Smith’s Olde Bar. Keep submissions closed by default. Collect stage name, contact email, city, streaming link, optional EPK link, and consent. Distinguish application receipt from selection.

Build authenticated organizer views for application review, schedule edits, segmented signup exports, and ticket check-in. Enforce roles on the server. Test unauthorized access, spreadsheet formula escaping, and duplicate scans. Do not publish private contact details.

After that work, run `npm test` and `npm run build`, list the changed files, and stop for review before any production publication.

## Files a new engineer should read first

- `README.md` — how to run, signup contract, mail settings, checkout contract.
- `STAGING.md` — rehearsal results, environment table, deploy and rollback.
- `Cursor-Phases.md` — original phase prompts and the confirmed program.
- `server.mjs` — routes and startup gates.
- `api.mjs` — SQLite open, migrations, signup merge.
- `mail.mjs` — provider interface, outbox, unsubscribe.
- `checkout.mjs` — catalog parse, webhook HMAC, capacity, pass codes.
- `src/events.ts` and `src/summit.tsx` — schedule and page.
- `test.mjs` — the behavior the suite already locks in.
