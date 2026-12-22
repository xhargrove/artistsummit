# Staging checklist

Rehearsed locally on December 17, 2026. Nothing was published. No card was charged and no mail provider was contacted. The public site stays in waitlist mode.

Synthetic addresses used: `rehearsal-ui@example.org` on the local dev database, and `rehearsal@example.org` plus `rollback@example.org` on temporary databases under `/tmp`. The rehearsal price of USD 1.00 and capacity of 1 existed only in that temporary process. They are not approved ticket terms.

## Before a staging deploy

- [ ] Node.js 24 or newer. `npm test` and `npm run build` pass.
- [ ] `DATABASE_PATH` is on a persistent disk, not an ephemeral serverless disk.
- [ ] `EMAIL_PROVIDER` remains `dry_run` until every live mail setting below is present.
- [ ] `CHECKOUT_PASSES` and `PAYMENTS_WEBHOOK_SECRET` stay unset until a price, capacity, and payment provider are approved. The catalog values in this file are not those terms.
- [ ] `EMAIL_UNSUBSCRIBE_SECRET` is a new long random value, stored only on the server. Rotating it invalidates older links.
- [ ] `ALLOWED_ORIGINS` is the public site origin. `TRUST_PROXY=1` only if a reverse proxy sets `X-Forwarded-For`.
- [ ] `VITE_TICKET_URL` stays blank. Do not put secrets in any `VITE_` variable.
- [ ] A copy of the SQLite file, its `-wal` file, and its `-shm` file is taken while the process is stopped.
- [ ] Friday time, Sunday venue and time, and the showcase date and time are still pending. Do not invent them in copy or email.
- [ ] Artist applications and ticket check-in stay disabled. Those tools are not in this build.

## Journey result

| Step | Result |
| --- | --- |
| Mobile layout at 390px | No page overflow. Navigation links fit on one row. The tickets heading stayed “Ticket waitlist”. |
| Keyboard | Opening Sign up focused Close. The Saturday “Add to calendar” link is in tab order. A synthetic Tab key did not move focus inside the dialog, so a physical keyboard pass is still needed. |
| Map links | Friday, Saturday, and Smith’s Olde Bar open Google Maps directions in a new tab. Sunday has no map because the venue is not confirmed. |
| Signup | `rehearsal-ui@example.org` saved event updates. The dialog said the signup was saved. |
| Opt-out | The dry-run confirmation link returned “Event updates are turned off.” Updates are suppressed. Ticket alerts were never requested for that address. |
| Sandbox purchase | A temporary server showed “Test mode. No card is charged.” Paying issued pass `AS-C051413FEA1877DB`. A client-supplied price was ignored. |
| Refund | A signed `payment.refunded` webhook changed that order to refunded. The return page said the pass is no longer valid. |
| Check-in | `GET /api/check-in` is 404. There is no organizer check-in screen. Left disabled. |
| Storage after restart | After the temporary process was stopped, `rehearsal@example.org` and the refunded order were still in SQLite. A new process on the same file served the refunded result. |
| Backup and rollback | Copying only `signups.sqlite` dropped the tables because SQLite was in WAL mode. Copying `signups.sqlite`, `signups.sqlite-wal`, and `signups.sqlite-shm` together, deleting the signup, then putting all three files back restored `rollback@example.org`. |

The local dev site at http://localhost:5173/ is still the waitlist. Checkout was enabled only on a temporary process that has been stopped. The API already running on port 8787 answered `/api/offers` with `{ "ok": false }`, which is the response for an unknown route. Restart `npm run dev` from `Artist-Summit` with Node 24 so that process matches the current server. Restarting does not turn checkout on.

## Environment

Server settings are process environment variables. `npm start` and `npm run dev` also read `.env` and `.env.local`. A variable already set in the environment is kept.

| Variable | This rehearsal | Production rule |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | `0.0.0.0` when a platform routes traffic to the process |
| `PORT` | `8787` dev, `8793` temporary checkout | Platform port |
| `DATABASE_PATH` | `~/.artist-summit-local/signups.sqlite` for dev | Persistent disk path |
| `STATIC_DIR` | `dist` on the temporary server | `dist` after `npm run build` |
| `ALLOWED_ORIGINS` | Vite origins during `npm run dev` | Public site origin |
| `PUBLIC_BASE_URL` | `http://127.0.0.1:8793` on the temporary server | Public origin, required before live mail |
| `EMAIL_PROVIDER` | unset, so dry run | Stay `dry_run` until SendGrid is authenticated |
| `EMAIL_FROM`, `EMAIL_REPLY_TO`, `EMAIL_API_KEY` | unset | Required before `live`. The API URL defaults to SendGrid Mail Send |
| `EMAIL_SANDBOX` | on whenever live is enabled | Set `0` only to deliver real mail |
| `EMAIL_UNSUBSCRIBE_SECRET` | local key file for dev | Server-only secret before public use |
| `CHECKOUT_PASSES` | unset on dev; synthetic JSON only on the temporary server | Unset until approved |
| `PAYMENTS_WEBHOOK_SECRET` | unset on dev | Unset until a provider is chosen |
| `VITE_TICKET_URL` | blank | Leave blank |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS` | 30 / 900000 | Keep unless the host needs a different window |
| `TRUST_PROXY` | unset | `1` only behind a trusted proxy |

If any live-mail value is missing, the process stays on dry run. If either checkout value is missing or the catalog is invalid, `GET /api/offers` stays `{ "checkout": false, "passes": [] }`.

## Missing information

- Friday, January 15 at Josephine Lounge, 3277 Buford Highway NE, Brookhaven, GA 30329. Time is pending.
- Saturday, January 16, panels 1 PM–6 PM ET at Ours Studios, 5311 Dividend Dr, Decatur, GA 30035. This is the only confirmed time.
- Sunday, January 17, special event. Venue and time are pending.
- Artist Showcase with Coalition DJs at Smith’s Olde Bar, 1578 Piedmont Ave NE, Atlanta, GA 30324. Date and time are pending. It stays separate from Sunday.
- No approved ticket name, price, currency, capacity, or on-sale time.
- No hosting provider.
- No live email provider.
- No payment provider. The mock page is a local stand-in, not a gateway.
- Showcase applications, organizer review, and ticket check-in are not built. Submissions stay closed.

## Deploy procedure

Stop before this procedure until the owner decisions above are made. This rehearsal did not run it against a public host.

1. From `Artist-Summit`, with Node 24: `npm ci`, `npm test`, `npm run build`.
2. Stop the current process.
3. Copy `signups.sqlite`, `signups.sqlite-wal`, and `signups.sqlite-shm` to a backup directory. A copy of the main file alone is not a restorable backup while WAL mode is on.
4. Start one Node process: `HOST=0.0.0.0`, `PORT` from the platform, `DATABASE_PATH` on persistent disk, `STATIC_DIR=dist`, `ALLOWED_ORIGINS` set to the site origin, and `PUBLIC_BASE_URL` set to that origin. Leave mail on dry run and leave checkout unset.
5. Open `/`, `/api/offers`, a signup with a synthetic address, and an unsubscribe link. `/api/offers` must report checkout off. `/api/check-in` must stay 404.
6. To roll back, stop the process, replace all three SQLite files from the backup, and start the previous build. Do not delete the live file first and then copy only the main database.

An alternate layout is static hosting for `dist` with `/api` proxied to the same Node process. The SQLite file still has to live on a persistent disk. There is no serverless configuration in this repository.

## Left disabled

- Live email.
- Approved ticket sales and any real payment provider.
- Showcase applications.
- Organizer login, schedule editing, signup export, and check-in.
- Production publication.
