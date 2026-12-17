# Artist Summit • Cursor build plan

Each numbered section is a separate Agent prompt. Start with the included site. Preserve working features, the black and lime palette, Anton typography, photography and responsive layout. Use America/New_York for local times. Never invent bookings, prices, capacities, deadlines or times. Keep credentials server-side. Use test data and sandbox services. Do not deploy, charge cards or send real messages. After each phase run npm test and npm run build, list changed files and report unverified steps. Stop for review.

## Confirmed program

- Friday, January 15, 2027 • Josephine Lounge • 3277 Buford Highway NE, Brookhaven, GA 30329. Time pending.
- Saturday, January 16 • Panels from 1 PM to 6 PM ET • Ours Studios • 5311 Dividend Dr, Decatur, GA 30035.
- Sunday, January 17 • Special Event. Venue and time pending.
- Artist Showcase in conjunction with Coalition DJs • Smith’s Olde Bar • 1578 Piedmont Ave NE, Atlanta, GA 30324. Date and time pending. Keep this separate from Sunday until confirmed.

## Phase 1 — Run and verify

Read README.md. Check Node 24, run npm ci, npm test and npm run build. Start npm run dev. Check homepage, schedule, directions, mobile navigation and modal keyboard behavior at 390 and 1440 pixels if a browser is available. Submit both signup choices with the same example.org email. Verify a single SQLite row has both flags. Fix only reproducible setup errors. Give me the local URL and leave the server running.

## Phase 2 — Schedule and venue details

Move the confirmed program into one typed event data file. Generate the cards, FAQ venue answers and map URLs from it. Keep the showcase prominently featured. Add a downloadable calendar entry for the timed Saturday panels. Use 18:00–23:00 UTC on January 16. Hide calendar actions for undated sessions. Test every address, unknown time fallback and keyboard focus. Check the smallest viewport for horizontal overflow.

## Phase 3 — Production registration

Separate the signup handler from Vite middleware and implement a deployable Node API with persistent storage on the selected host. Keep the SQLite local adapter and current POST contract. Document configuration and migrations. Add server-side validation, rate limiting, consent timestamps by preference, privacy disclosure and accessible retries. Test simultaneous duplicate signups, oversized requests and invalid email. Never expose the subscriber list publicly. If hosting is undecided, implement and test the portable server locally and document deployment choices.

## Phase 4 — Event emails

Add a provider interface and local outbox. Default to dry run. Implement confirmation, signed unsubscribe links and suppression by preference. Keep ticket-only subscribers out of general announcements. Queue messages with deduplication and retry limits. Test ticket launch, venue changes, opt-out and replay. Supply sample messages and document the sender settings needed before activation.

## Phase 5 — Ticket sales

Keep waitlist mode until an approved checkout is configured. Use a hosted checkout in test mode. If the provider is undecided, implement a mock gateway and document the contract. Validate pass identifiers, price and remaining capacity server-side. Verify payment webhooks, deduplicate event IDs, and issue one unique pass per paid admission. Handle cancellation and refund. Test a repeated callback, abandoned checkout and last available ticket. Never mark an order paid from the return URL alone.

## Phase 6 — Showcase applications and organizer tools

Build a separately configurable artist application for Smith’s Olde Bar. Keep submissions closed by default. Collect stage name, contact email, city, streaming link, optional EPK link and consent. Distinguish application receipt from selection. Build authenticated organizer views for application review, schedule edits, segmented signup exports and ticket check-in. Enforce roles on the server. Test unauthorized access, spreadsheet formula escaping and duplicate scans. Do not publish private contact details.

## Phase 7 — Launch rehearsal

Prepare a staging checklist and run the complete journey with synthetic data. Test mobile layout, keyboard navigation, map links, signup, opt-out, sandbox purchase, refund and check-in. Verify persistent storage after restart, backups and rollback. Document environment settings, remaining owner decisions and the exact deploy procedure. Flag missing venue information and unconfigured providers. Keep unavailable features disabled and stop before production publication.
