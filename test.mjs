import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openDB, save } from "./api.mjs";
import { BODY_LIMIT, createSignupServer, loadLocalEnv } from "./server.mjs";
import { signWebhook } from "./checkout.mjs";
import { qrMatrix } from "./qr.mjs";
import {
  createLiveSender,
  createMailProvider,
  resendPayload,
  deliverOutbox,
  queueApplicationConfirmation,
  queueConfirmation,
  queueTicketLaunch,
  queueVenueUpdate,
  readUnsubscribe,
  samples,
  signUnsubscribe,
  suppress,
} from "./mail.mjs";
import {
  calendarHref,
  dayCards,
  events,
  featuredEvent,
  fullAddress,
  hasCalendar,
  mapUrl,
  timeLabel,
  toIcs,
  venueAnswers,
} from "./src/events.ts";
test("local env file fills blanks and does not override the process", () => {
  const dir = mkdtempSync(join(tmpdir(), "artist-summit-env-"));
  writeFileSync(join(dir, ".env.local"), 'EMAIL_FROM="Artist Summit <from@example.org>"\nEMAIL_API_KEY=already\n');
  const env = { EMAIL_API_KEY: "process-key" };
  loadLocalEnv(env, dir);
  assert.equal(env.EMAIL_FROM, "Artist Summit <from@example.org>");
  assert.equal(env.EMAIL_API_KEY, "process-key");
  rmSync(dir, { recursive: true, force: true });
});

test("reject invalid data and preserve both preferences for a repeat signup", async () => {
  const db = openDB(":memory:");
  const person = { name: "Demo", email: "Test@example.org" };
  assert.equal(await save(db, person), false);
  assert.equal(await save(db, { ...person, email: "invalid", updates: true }), false);
  assert.equal(await save(db, { ...person, tickets: true }), true);
  assert.equal(
    await save(db, { ...person, email: "test@example.org", updates: true }),
    true,
  );
  assert.deepEqual(
    (await db.prepare("SELECT * FROM signups").all()).map((r) => [r.email, r.tickets, r.updates]),
    [["test@example.org", 1, 1]],
  );
  db.close();
});

test("confirmed venues, unknown times, and the Saturday calendar", () => {
  const addresses = events
    .filter((event) => event.address)
    .map((event) => fullAddress(event.address));
  assert.deepEqual(addresses, [
    "3277 Buford Highway NE, Brookhaven, GA 30329",
    "5311 Dividend Dr, Decatur, GA 30035",
    "1578 Piedmont Ave NE, Atlanta, GA 30324",
  ]);
  for (const event of events) {
    const url = mapUrl(event);
    if (!event.address) {
      assert.equal(url, null);
      continue;
    }
    const destination = new URL(url).searchParams.get("destination");
    assert.equal(destination, fullAddress(event.address));
  }
  const byId = Object.fromEntries(events.map((event) => [event.id, event]));
  assert.equal(byId.friday.title, "Welcome to Atlanta");
  assert.equal(byId.friday.venueName, "Josephine Lounge");
  assert.equal(byId.friday.contactName, "DJ3");
  assert.equal(byId.friday.contactPhone, "316-214-2436");
  assert.equal(timeLabel(byId.friday), "6 PM – 2 AM ET");
  assert.equal(timeLabel(byId.sunday), "Time and venue to be announced");
  assert.equal(timeLabel(byId.showcase), "Date and time to be announced");
  assert.equal(timeLabel(byId["saturday-panels"]), "1 PM – 6 PM ET");
  assert.deepEqual(
    events.filter(hasCalendar).map((event) => event.id),
    ["friday", "saturday-panels"],
  );
  assert.equal(dayCards().some((event) => event.id === "showcase"), false);
  assert.equal(featuredEvent()?.id, "showcase");
  const ics = toIcs(byId["saturday-panels"]);
  assert.match(ics, /DTSTART:20270116T180000Z/);
  assert.match(ics, /DTEND:20270116T230000Z/);
  assert.match(ics, /LOCATION:5311 Dividend Dr\\, Decatur\\, GA 30035/);
  const fridayIcs = toIcs(byId.friday);
  assert.match(fridayIcs, /DTSTART:20270115T230000Z/);
  assert.match(fridayIcs, /DTEND:20270116T070000Z/);
  assert.match(fridayIcs, /SUMMARY:Welcome to Atlanta/);
  assert.equal(toIcs(byId.sunday), null);
  assert.equal(toIcs(byId.showcase), null);
  const href = calendarHref(byId["saturday-panels"]);
  assert.match(decodeURIComponent(href), /DTSTART:20270116T180000Z/);
  const answers = Object.fromEntries(
    venueAnswers().map((item) => [item.q, item.a]),
  );
  assert.match(
    answers["When and where is it?"],
    /Friday’s Welcome to Atlanta runs from 6 PM to 2 AM ET at Josephine Lounge in Brookhaven/,
  );
  assert.match(
    answers["When and where is it?"],
    /Saturday’s panels run from 1 PM to 6 PM ET at Ours Studios in Decatur/,
  );
  assert.match(
    answers["When and where is it?"],
    /Sunday’s special event location will be announced/,
  );
  assert.equal(
    answers["Where is the Artist Showcase?"],
    "Smith’s Olde Bar, 1578 Piedmont Ave NE, Atlanta, GA 30324. The showcase is held in conjunction with Coalition DJs. Date and time to be announced.",
  );
});

function post(origin, body, headers = {}) {
  return fetch(`${origin}/api/signup`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function withServer(options, fn) {
  const db = openDB(":memory:");
  const server = createSignupServer({ db, ...options });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  try {
    await fn({ origin, db });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
}

test("merges simultaneous duplicate signups and records each consent time", async () => {
  await withServer({}, async ({ origin, db }) => {
    const email = "Race@example.org";
    const [tickets, updates] = await Promise.all([
      post(origin, { name: "Race", email, tickets: true }),
      post(origin, { name: "Race", email, updates: true }),
    ]);
    assert.equal(tickets.status, 200);
    assert.equal(updates.status, 200);
    const rows = await db.prepare("SELECT * FROM signups").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].email, "race@example.org");
    assert.equal(rows[0].tickets, 1);
    assert.equal(rows[0].updates, 1);
    assert.match(rows[0].tickets_consent_at, /^\d{4}-\d{2}-\d{2}T/);
    assert.match(rows[0].updates_consent_at, /^\d{4}-\d{2}-\d{2}T/);
    const listed = await fetch(`${origin}/api/signups`, { headers: { Origin: origin } });
    const body = await listed.json();
    assert.equal(listed.status, 404);
    assert.equal(JSON.stringify(body).includes("race@example.org"), false);
  });
});

test("rejects an oversized body and an invalid email without storing them", async () => {
  await withServer({}, async ({ origin, db }) => {
    const oversized = await post(origin, "x".repeat(BODY_LIMIT + 1), {
      "Content-Type": "application/json",
    });
    assert.equal(oversized.status, 413);
    const invalid = await post(origin, {
      name: "Demo",
      email: "not-an-email",
      updates: true,
    });
    assert.equal(invalid.status, 400);
    assert.deepEqual(await invalid.json(), { ok: false });
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM signups").get()).n, 0);
  });
});

test("rate limit responses stay free of subscriber data", async () => {
  await withServer({ rateLimitMax: 1, rateLimitWindowMs: 60_000 }, async ({ origin }) => {
    const first = await post(origin, {
      name: "Demo",
      email: "limit@example.org",
      updates: true,
    });
    const second = await post(origin, {
      name: "Demo",
      email: "limit@example.org",
      tickets: true,
    });
    assert.equal(first.status, 200);
    assert.equal(second.status, 429);
    assert.equal(Number(second.headers.get("retry-after")) > 0, true);
    assert.equal(JSON.stringify(await second.json()).includes("limit@example.org"), false);
  });
});

test("adds consent columns to a database created before them", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artist-summit-"));
  const path = join(dir, "signups.sqlite");
  const legacy = new DatabaseSync(path);
  legacy.exec(
    "CREATE TABLE signups(email TEXT PRIMARY KEY, name TEXT NOT NULL, tickets INTEGER NOT NULL, updates INTEGER NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)",
  );
  legacy.close();
  const db = openDB(path);
  const columns = (await db.prepare("PRAGMA table_info(signups)").all()).map((column) => column.name);
  assert.equal(columns.includes("tickets_consent_at"), true);
  assert.equal(columns.includes("updates_consent_at"), true);
  assert.equal(await save(db, { name: "Old", email: "old@example.org", tickets: true }), true);
  const row = await db.prepare("SELECT tickets_consent_at, updates_consent_at FROM signups").get();
  assert.match(row.tickets_consent_at, /^\d{4}/);
  assert.equal(row.updates_consent_at, null);
  db.close();
  rmSync(dir, { recursive: true });
});

const mail = { secret: "test-secret", baseUrl: "http://127.0.0.1:8787" };

async function seed(db, person) {
  assert.equal(await save(db, person), true);
}

test("ticket launch, venue updates, opt-out and replay stay on the dry-run outbox", async () => {
  const db = openDB(":memory:");
  const provider = createMailProvider({ mode: "dry_run" });
  await seed(db, { name: "Ticket Only", email: "tickets@example.org", tickets: true });
  await seed(db, { name: "News Only", email: "news@example.org", updates: true });
  await seed(db, { name: "Both", email: "both@example.org", tickets: true, updates: true });
  await queueConfirmation(db, { email: "tickets@example.org" }, mail);
  await queueConfirmation(db, { email: "news@example.org" }, mail);
  await queueConfirmation(db, { email: "both@example.org" }, mail);
  await deliverOutbox(db, provider, mail);
  const confirmations = await db.prepare("SELECT email, preference, status FROM outbox WHERE kind = 'confirmation'").all();
  assert.deepEqual(
    confirmations.map((row) => [row.email, row.preference, row.status]).sort(),
    [
      ["both@example.org", "tickets", "dry_run"],
      ["both@example.org", "updates", "dry_run"],
      ["news@example.org", "updates", "dry_run"],
      ["tickets@example.org", "tickets", "dry_run"],
    ],
  );
  assert.equal(JSON.stringify(samples.ticketLaunch).includes("$"), false);
  assert.match(samples.venueUpdate.text, /Welcome to Atlanta at Josephine Lounge/);
  assert.match(samples.venueUpdate.text, /Ours Studios/);
  assert.match(samples.venueUpdate.text, /separate from Sunday/);

  const launch = await queueTicketLaunch(db, "launch-1", mail);
  assert.equal(launch.queued, 2);
  await deliverOutbox(db, provider, mail);
  const launchRows = await db.prepare("SELECT email FROM outbox WHERE kind = 'ticket_launch' AND status = 'dry_run'").all();
  assert.deepEqual(launchRows.map((row) => row.email).sort(), ["both@example.org", "tickets@example.org"]);

  assert.equal(await suppress(db, "both@example.org", "updates"), true);
  const venue = await queueVenueUpdate(db, "venues-1", mail);
  assert.equal(venue.queued, 1);
  await deliverOutbox(db, provider, mail);
  const venueRows = await db.prepare("SELECT email, status FROM outbox WHERE kind = 'venue_update'").all();
  assert.equal(venueRows.length, 1);
  assert.equal(venueRows[0].email, "news@example.org");
  assert.equal(venueRows[0].status, "dry_run");

  const replay = await queueVenueUpdate(db, "venues-1", mail);
  assert.equal(replay.duplicates, 1);
  assert.equal(replay.queued, 0);
  await deliverOutbox(db, provider, mail);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE kind = 'venue_update'").get()).n, 1);

  const token = signUnsubscribe(mail.secret, "tickets@example.org", "tickets");
  assert.deepEqual(readUnsubscribe(mail.secret, token), {
    email: "tickets@example.org",
    preference: "tickets",
  });
  assert.equal(readUnsubscribe(mail.secret, `${token}x`), null);
  db.close();
});

test("a failing sender stops after the retry limit", async () => {
  const db = openDB(":memory:");
  await seed(db, { name: "Retry", email: "retry@example.org", updates: true });
  await queueVenueUpdate(db, "venues-retry", { ...mail });
  const provider = {
    mode: "live",
    async send() {
      throw new Error("mailbox unavailable");
    },
  };
  for (let attempt = 0; attempt < 4; attempt += 1) await deliverOutbox(db, provider, mail);
  const row = await db.prepare("SELECT status, attempts FROM outbox").get();
  assert.equal(row.status, "failed");
  assert.equal(row.attempts, 3);
  db.close();
});

test("signup queues a dry-run confirmation and unsubscribe turns off one preference", async () => {
  const provider = createMailProvider({ mode: "dry_run" });
  const calls = [];
  const live = createLiveSender({
    from: "Artist Summit <summit@example.org>",
    replyTo: "summit@example.org",
    apiUrl: "https://mail.example.org/send",
    apiKey: "test-key",
    fetchImpl: async (url, options) => {
      calls.push({ url, authorization: options.headers.Authorization, body: JSON.parse(options.body) });
      return { ok: true, status: 200 };
    },
  });
  const sent = await live({
    to: "sample@example.org",
    subject: "Sample",
    text: "Sample",
    preference: "tickets",
    listUnsubscribe: "https://example.org/api/unsubscribe?token=abc",
  });
  assert.equal(calls.length, 0);
  assert.equal(sent.dryRun, true);
  assert.equal(sent.sandbox, true);
  const payload = resendPayload(
    {
      to: "sample@example.org",
      subject: "Sample",
      text: "Sample",
      preference: "tickets",
      listUnsubscribe: "https://example.org/api/unsubscribe?token=abc",
    },
    { from: "Artist Summit <summit@example.org>", replyTo: "summit@example.org" },
  );
  assert.equal(payload.from, "Artist Summit <summit@example.org>");
  assert.deepEqual(payload.to, ["sample@example.org"]);
  assert.equal(payload.reply_to, "summit@example.org");
  assert.equal(payload.headers["List-Unsubscribe"], "<https://example.org/api/unsubscribe?token=abc>");
  assert.throws(
    () => resendPayload({ to: "not-an-email", subject: "S", text: "T" }, { from: "a@example.org", replyTo: "b@example.org" }),
    /sender address is invalid/,
  );
  const delivered = [];
  const real = createLiveSender({
    from: "summit@example.org",
    replyTo: "summit@example.org",
    apiUrl: "https://mail.example.org/send",
    apiKey: "test-key",
    sandbox: false,
    fetchImpl: async (url, options) => {
      delivered.push({
        url,
        authorization: options.headers.Authorization,
        userAgent: options.headers["User-Agent"],
        body: JSON.parse(options.body),
      });
      return { status: 400 };
    },
  });
  await assert.rejects(real({ to: "sample@example.org", subject: "Sample", text: "Sample" }), /sender status 400/);
  assert.equal(delivered[0].url, "https://mail.example.org/send");
  assert.equal(delivered[0].authorization, "Bearer test-key");
  assert.equal(delivered[0].userAgent, "artist-summit/1.0");
  assert.equal(delivered[0].body.from, "summit@example.org");
  assert.deepEqual(delivered[0].body.to, ["sample@example.org"]);
  assert.equal(delivered[0].body.reply_to, "summit@example.org");
  const accepted = createLiveSender({
    from: "summit@example.org",
    replyTo: "summit@example.org",
    apiUrl: "https://mail.example.org/send",
    apiKey: "test-key",
    sandbox: false,
    fetchImpl: async () => ({ status: 200 }),
  });
  const ok = await accepted({ to: "sample@example.org", subject: "Sample", text: "Sample" });
  assert.equal(ok.status, 200);
  assert.equal(ok.dryRun, false);
  await assert.rejects(
    createLiveSender({
      from: "summit@example.org",
      replyTo: "summit@example.org",
      apiUrl: "http://mail.example.org/send",
      apiKey: "test-key",
      fetchImpl: async () => ({ status: 200 }),
    })({ to: "sample@example.org", subject: "Sample", text: "Sample" }),
    /sender URL must be https/,
  );

  await withServer({ mail: { ...mail, provider } }, async ({ origin, db }) => {
    const saved = await post(origin, {
      name: "Phase Four",
      email: "phase4@example.org",
      tickets: true,
    });
    assert.equal(saved.status, 200);
    const note = await db.prepare("SELECT preference, status, body FROM outbox").get();
    assert.equal(note.preference, "tickets");
    assert.equal(note.status, "dry_run");
    assert.match(note.body, /does not reserve a ticket/);
    const link = note.body.split("\n").find((line) => line.startsWith("http"));
    const token = new URL(link).searchParams.get("token");
    const page = await fetch(`${origin}/api/unsubscribe?token=${encodeURIComponent(token)}`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Ticket alerts are turned off/);
    const row = await db.prepare("SELECT tickets, updates, tickets_suppressed_at FROM signups").get();
    assert.equal(row.tickets, 0);
    assert.equal(row.updates, 0);
    assert.ok(row.tickets_suppressed_at);
    const again = await queueTicketLaunch(db, "after-opt-out", mail);
    assert.equal(again.queued, 0);
  });
});

const fixturePass = {
  id: "fixture-pass",
  name: "Test admission",
  currency: "usd",
  unitAmount: 100,
  capacity: 2,
};
const payments = { secret: "pay-test-secret", baseUrl: "http://127.0.0.1:9" };

function webhook(origin, event, secret = payments.secret) {
  const raw = JSON.stringify(event);
  return fetch(`${origin}/api/webhooks/payments`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Artist-Summit-Signature": signWebhook(secret, raw),
    },
    body: raw,
  });
}

test("checkout stays in waitlist mode until a catalog is configured", async () => {
  await withServer({}, async ({ origin }) => {
    const offers = await fetch(`${origin}/api/offers`);
    assert.deepEqual(await offers.json(), { checkout: false, passes: [] });
    const closed = await fetch(`${origin}/api/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ passId: "fixture-pass", unitAmount: 1 }),
    });
    assert.equal(closed.status, 404);
  });
});

test("repeated callbacks, abandonment, cancellation, refunds, and the last ticket", async () => {
  const catalog = [{ ...fixturePass, capacity: 1 }];
  await withServer(
    { checkout: { catalog, secret: payments.secret, baseUrl: "http://127.0.0.1:9" } },
    async ({ origin, db }) => {
      const started = await fetch(`${origin}/api/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ passId: "fixture-pass", unitAmount: 1 }),
      });
      const created = await started.json();
      assert.equal(started.status, 200);
      const orderId = created.url.split("/").pop();
      const stored = await db.prepare("SELECT unit_amount, status FROM orders WHERE id = ?").get(orderId);
      assert.equal(stored.unit_amount, 100);
      assert.equal(stored.status, "pending");
      const before = await fetch(`${origin}/tickets/result?order=${orderId}`);
      assert.match(await before.text(), /does not complete an order/);
      assert.equal((await db.prepare("SELECT status FROM orders WHERE id = ?").get(orderId)).status, "pending");
      assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM admissions").get()).n, 0);

      const event = {
        id: "evt-pay-1",
        type: "payment.succeeded",
        orderId,
        passId: "fixture-pass",
        unitAmount: 100,
        currency: "usd",
      };
      const first = await webhook(origin, event);
      const second = await webhook(origin, event);
      assert.equal(first.status, 200);
      assert.equal((await second.json()).duplicate, true);
      const codes = await db.prepare("SELECT code FROM admissions WHERE status = 'active'").all();
      assert.equal(codes.length, 1);

      const other = await fetch(`${origin}/api/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ passId: "fixture-pass" }),
      });
      assert.equal(other.status, 409);

      const abandoned = await db.prepare("SELECT id FROM orders WHERE status = 'pending'").get();
      assert.equal(abandoned, undefined);

      await webhook(origin, {
        id: "evt-refund-1",
        type: "payment.refunded",
        orderId,
        passId: "fixture-pass",
        unitAmount: 100,
        currency: "usd",
      });
      assert.equal((await db.prepare("SELECT status FROM orders WHERE id = ?").get(orderId)).status, "refunded");
      assert.equal((await db.prepare("SELECT status FROM admissions WHERE order_id = ?").get(orderId)).status, "refunded");

      const again = await fetch(`${origin}/api/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ passId: "fixture-pass" }),
      });
      const next = (await again.json()).url.split("/").pop();
      const cancelled = await fetch(`${origin}/mock-checkout/${next}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: origin },
        body: "action=cancel",
        redirect: "manual",
      });
      assert.equal(cancelled.status, 303);
      assert.equal((await db.prepare("SELECT status FROM orders WHERE id = ?").get(next)).status, "cancelled");
      const late = await webhook(origin, {
        id: "evt-late-pay",
        type: "payment.succeeded",
        orderId: next,
        passId: "fixture-pass",
        unitAmount: 100,
        currency: "usd",
      });
      assert.equal((await late.json()).fulfilled, false);
      assert.equal((await db.prepare("SELECT status FROM orders WHERE id = ?").get(next)).status, "cancelled");

      const held = await fetch(`${origin}/api/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ passId: "missing-pass" }),
      });
      assert.equal(held.status, 400);

      const openA = await fetch(`${origin}/api/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ passId: "fixture-pass" }),
      });
      const openB = await fetch(`${origin}/api/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ passId: "fixture-pass" }),
      });
      const idA = (await openA.json()).url.split("/").pop();
      const idB = (await openB.json()).url.split("/").pop();
      await webhook(origin, {
        id: "evt-last-a",
        type: "payment.succeeded",
        orderId: idA,
        passId: "fixture-pass",
        unitAmount: 100,
        currency: "usd",
      });
      const lost = await webhook(origin, {
        id: "evt-last-b",
        type: "payment.succeeded",
        orderId: idB,
        passId: "fixture-pass",
        unitAmount: 100,
        currency: "usd",
      });
      assert.equal((await lost.json()).fulfilled, false);
      assert.equal((await db.prepare("SELECT status FROM orders WHERE id = ?").get(idB)).status, "unfulfilled");
      assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM admissions WHERE status = 'active'").get()).n, 1);
      const unsigned = await fetch(`${origin}/api/webhooks/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "evt-forged", type: "payment.succeeded", orderId: idB }),
      });
      assert.equal(unsigned.status, 401);
    },
  );
});

test("artist applications stay closed and never list emails", async () => {
  const application = {
    stageName: "Night Set",
    email: "Apply@example.org",
    role: "dj",
    city: "Atlanta",
    instagram: "@nightset",
    epkUrl: "",
    consent: true,
  };
  await withServer({}, async ({ origin, db }) => {
    const status = await fetch(`${origin}/api/applications`).then((r) => r.json());
    assert.deepEqual(status, { open: false });
    const closed = await fetch(`${origin}/api/applications`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify(application),
    });
    assert.equal(closed.status, 404);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM applications").get()).n, 0);
  });
  await withServer({ applicationsOpen: true, mail: { ...mail, provider: createMailProvider({ mode: "dry_run" }) } }, async ({ origin, db }) => {
    const saved = await fetch(`${origin}/api/applications`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify(application),
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { ok: true });
    const again = await fetch(`${origin}/api/applications`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ ...application, stageName: "Night Set Two" }),
    });
    assert.equal(again.status, 200);
    const row = await db.prepare("SELECT email, stage_name, role, status, instagram_url, streaming_url FROM applications").get();
    assert.equal(row.email, "apply@example.org");
    assert.equal(row.stage_name, "Night Set Two");
    assert.equal(row.role, "dj");
    assert.equal(row.status, "received");
    assert.equal(row.instagram_url, "https://www.instagram.com/nightset/");
    assert.equal(row.streaming_url, "");
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM applications").get()).n, 1);
    const notes = await db.prepare("SELECT kind, status, subject, body FROM outbox").all();
    assert.equal(notes.length, 1);
    assert.equal(notes[0].kind, "application_confirmation");
    assert.equal(notes[0].status, "dry_run");
    assert.equal(notes[0].subject, "Welcome to the Artist Summit 2027");
    assert.match(notes[0].body, /WELCOME TO THE ARTIST SUMMIT 2027/);
    assert.match(notes[0].body, /Your attendance registration has been successfully received/);
    assert.match(notes[0].body, /does not automatically guarantee a showcase performance slot/);
    assert.match(notes[0].body, /Smith’s Olde Bar/);
    assert.match(notes[0].body, /admin@artistsummitatl.com/);
    assert.equal(notes[0].body.includes("price"), false);
    const queued = await queueApplicationConfirmation(db, { email: "apply@example.org" });
    assert.equal(queued.duplicate, true);
    const bad = await fetch(`${origin}/api/applications`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ ...application, email: "not-an-email" }),
    });
    assert.equal(bad.status, 400);
    const badInstagram = await fetch(`${origin}/api/applications`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ ...application, email: "other@example.org", instagram: "https://example.org/not-instagram" }),
    });
    assert.equal(badInstagram.status, 400);
    const listed = await fetch(`${origin}/api/applications`).then((r) => r.text());
    assert.equal(listed.includes("apply@example.org"), false);
  });
});

test("organizer can save and publish a ticket without exposing drafts", async () => {
  const secret = "organizer-test-secret";
  await withServer({ ticketingSecret: secret, checkoutBaseUrl: "http://127.0.0.1:9" }, async ({ origin }) => {
    const denied = await fetch(`${origin}/api/organizer/tickets`);
    assert.equal(denied.status, 401);
    const login = await fetch(`${origin}/api/organizer/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ secret }),
    });
    assert.equal(login.status, 200);
    const headers = {
      "Content-Type": "application/json",
      Origin: origin,
      "X-Artist-Summit-Admin": secret,
    };
    const drafts = await fetch(`${origin}/api/organizer/tickets`, { headers }).then((r) => r.json());
    assert.equal(drafts.tickets.length, 4);
    assert.equal(drafts.tickets.every((ticket) => ticket.published === false), true);
    assert.equal(drafts.tickets.find((ticket) => ticket.id === "sunday").venueName, "");
    assert.equal(drafts.tickets.find((ticket) => ticket.id === "friday").title, "Welcome to Atlanta");
    assert.equal(drafts.tickets.find((ticket) => ticket.id === "friday").venueName, "Josephine Lounge");
    const saved = await fetch(`${origin}/api/organizer/tickets/friday`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        title: "Josephine Lounge",
        venueName: "Josephine Lounge",
        venueAddress: "3277 Buford Highway NE, Brookhaven, GA 30329",
        eventDate: "2027-01-15",
        eventTime: "",
        ticketName: "Friday admission",
        price: "25.00",
        capacity: 2,
        info: "Test listing for organizer publish.",
      }),
    });
    assert.equal(saved.status, 200);
    const before = await fetch(`${origin}/api/offers`).then((r) => r.json());
    assert.deepEqual(before, { checkout: false, passes: [] });
    const published = await fetch(`${origin}/api/organizer/tickets/friday/publish`, {
      method: "POST",
      headers,
    });
    assert.equal(published.status, 200);
    const offers = await fetch(`${origin}/api/offers`).then((r) => r.json());
    assert.equal(offers.checkout, true);
    assert.equal(offers.passes[0].id, "friday");
    assert.equal(offers.passes[0].unitAmount, 2500);
    assert.equal(offers.passes[0].venueName, "Josephine Lounge");
    const hidden = await fetch(`${origin}/api/organizer/tickets/sunday/publish`, {
      method: "POST",
      headers,
    });
    assert.equal(hidden.status, 400);
    const unpublished = await fetch(`${origin}/api/organizer/tickets/friday/unpublish`, {
      method: "POST",
      headers,
    });
    assert.equal(unpublished.status, 200);
    const after = await fetch(`${origin}/api/offers`).then((r) => r.json());
    assert.deepEqual(after, { checkout: false, passes: [] });
  });
});

test("admin dashboard uses stored records and stays closed without a session", async () => {
  const secret = "admin-dashboard-secret";
  await withServer({ ticketingSecret: secret }, async ({ origin, db }) => {
    assert.equal((await fetch(`${origin}/api/admin/overview`)).status, 401);
    assert.equal((await fetch(`${origin}/api/signups`)).status, 404);
    await fetch(`${origin}/api/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ name: "Dash", email: "dash@example.org", tickets: true, updates: true }),
    });
    const visit = await fetch(`${origin}/api/visit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ path: "/", device: "desktop", referrerHost: "" }),
    });
    assert.equal(visit.status, 200);
    const login = await fetch(`${origin}/api/admin/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ secret }),
    });
    assert.equal(login.status, 200);
    const session = await login.json();
    const headers = { "X-Artist-Summit-Session": session.token, Origin: origin };
    const overview = await fetch(`${origin}/api/admin/overview`, { headers }).then((r) => r.json());
    assert.equal(overview.registrations, 1);
    assert.equal(overview.visitors, 1);
    assert.equal(overview.uniqueVisitors, 1);
    assert.equal(overview.ticketSales, 0);
    assert.equal(overview.grossRevenueCents, 0);
    assert.equal(overview.expensesCents, 0);
    const created = await fetch(`${origin}/api/admin/users`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "staff@example.org",
        name: "Door",
        role: "staff",
        password: "twelve-chars!",
      }),
    });
    assert.equal(created.status, 200);
    const staffLogin = await fetch(`${origin}/api/admin/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ email: "staff@example.org", password: "twelve-chars!" }),
    });
    const staff = await staffLogin.json();
    const denied = await fetch(`${origin}/api/admin/finance`, {
      headers: { "X-Artist-Summit-Session": staff.token },
    });
    assert.equal(denied.status, 403);
    const expense = await fetch(`${origin}/api/admin/expenses`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ category: "Venue", amount: "10.00", incurredOn: "2026-12-22", note: "Recorded cost" }),
    });
    assert.equal(expense.status, 200);
    const finance = await fetch(`${origin}/api/admin/finance`, { headers }).then((r) => r.json());
    assert.equal(finance.summary.expensesCents, 1000);
    assert.equal(finance.summary.netProfitCents, -1000);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM page_views").get()).n, 1);
    const now = new Date().toISOString();
    await db.prepare(
      `INSERT INTO applications(email,stage_name,role,city,streaming_url,epk_url,instagram_url,status,consent_at,updated_at)
       VALUES(?,?,?,?,?,?,?,'received',?,?)`,
    ).run("approve@example.org", "Night Set", "dj", "Atlanta", "", null, null, now, now);
    const decision = await fetch(`${origin}/api/admin/artists/decision`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "approve@example.org", status: "approved" }),
    });
    assert.equal(decision.status, 200);
    const artists = await fetch(`${origin}/api/admin/artists`, { headers }).then((r) => r.json());
    assert.equal(artists.applications.find((row) => row.email === "approve@example.org")?.status, "approved");
    const tickets = await fetch(`${origin}/api/admin/tickets`, { headers }).then((r) => r.json());
    assert.equal(tickets.listings.length, 4);
    assert.equal(tickets.sales.paidCount, 0);
    const saved = await fetch(`${origin}/api/admin/tickets/saturday-panels`, {
      method: "PUT",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Panels at Ours Studios",
        venueName: "Ours Studios",
        venueAddress: "5311 Dividend Dr, Decatur, GA 30035",
        eventDate: "2027-01-16",
        eventTime: "1 PM–6 PM ET",
        ticketName: "Saturday admission",
        price: "15.00",
        capacity: 3,
        info: "Test listing for admin ticketing.",
      }),
    });
    assert.equal(saved.status, 200);
    const published = await fetch(`${origin}/api/admin/tickets/saturday-panels/publish`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(published.status, 200);
    await db.prepare(
      "INSERT INTO orders(id, pass_id, currency, unit_amount, status) VALUES(?, ?, ?, ?, 'paid')",
    ).run("ord_bbbbbbbbbbbbbbbbbbbbbbbb", "saturday-panels", "usd", 1500);
    const after = await fetch(`${origin}/api/admin/tickets`, { headers }).then((r) => r.json());
    assert.equal(after.sales.paidCount, 1);
    assert.equal(after.sales.revenueCents, 1500);
    assert.equal(after.sales.byListing.find((row) => row.id === "saturday-panels")?.sold, 1);
    const unpublished = await fetch(`${origin}/api/admin/tickets/saturday-panels/unpublish`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(unpublished.status, 200);
  });
});

test("admission QR keeps finder patterns and check-in records attendance", async () => {
  const matrix = qrMatrix("AS-0123456789ABCDEF");
  assert.ok(matrix.length >= 21);
  assert.equal(matrix[0][0], 1);
  assert.equal(matrix[0][6], 1);
  assert.equal(matrix[6][0], 1);
  assert.equal(matrix[2][2], 1);
  const secret = "admin-checkin-secret";
  await withServer({ ticketingSecret: secret }, async ({ origin, db }) => {
    await db.prepare(
      "INSERT INTO orders(id, pass_id, currency, unit_amount, status) VALUES(?, ?, ?, ?, 'paid')",
    ).run("ord_aaaaaaaaaaaaaaaaaaaaaaaa", "friday", "usd", 1000);
    await db.prepare(
      "INSERT INTO admissions(code, order_id, status, issued_at) VALUES(?, ?, 'active', ?)",
    ).run("AS-0123456789ABCDEF", "ord_aaaaaaaaaaaaaaaaaaaaaaaa", new Date().toISOString());
    const login = await fetch(`${origin}/api/admin/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ secret }),
    });
    const session = await login.json();
    const headers = {
      "Content-Type": "application/json",
      Origin: origin,
      "X-Artist-Summit-Session": session.token,
    };
    const tickets = await fetch(`${origin}/api/admin/tickets`, { headers }).then((r) => r.json());
    assert.equal(tickets.activePasses, 1);
    assert.equal(tickets.checkedIn, 0);
    assert.match(tickets.admissions[0].qr, /<svg/);
    const checked = await fetch(`${origin}/api/admin/checkin`, {
      method: "POST",
      headers,
      body: JSON.stringify({ code: "AS-0123456789ABCDEF" }),
    });
    assert.equal(checked.status, 200);
    const after = await fetch(`${origin}/api/admin/tickets`, { headers }).then((r) => r.json());
    assert.equal(after.checkedIn, 1);
  });
});

test("built pages fall back to the site shell for admin and organizer routes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artist-summit-static-"));
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>Artist Summit</title>");
  mkdirSync(join(dir, "assets"));
  await withServer({ staticDir: dir }, async ({ origin }) => {
    const admin = await fetch(`${origin}/admin`);
    const organizer = await fetch(`${origin}/organizer`);
    const missing = await fetch(`${origin}/assets/missing.js`);
    assert.equal(admin.status, 200);
    assert.match(await admin.text(), /Artist Summit/);
    assert.equal(organizer.status, 200);
    assert.equal(missing.status, 404);
  });
  rmSync(dir, { recursive: true, force: true });
});
