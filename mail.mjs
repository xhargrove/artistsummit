import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const RETRY_LIMIT = 3;
const PREFERENCES = new Set(["tickets", "updates"]);

export const samples = {
  confirmationTickets: {
    subject: "You’re on the Artist Summit ticket list",
    text: [
      "Artist Summit is January 15–17, 2027 in metro Atlanta.",
      "You’re signed up for ticket alerts. This does not reserve a ticket.",
      "No price or on-sale time is included because those details are not confirmed.",
      "",
      "Unsubscribe from ticket alerts:",
      "{{unsubscribe}}",
    ].join("\n"),
  },
  confirmationUpdates: {
    subject: "You’re signed up for Artist Summit updates",
    text: [
      "Artist Summit is January 15–17, 2027 in metro Atlanta.",
      "You’re signed up for event updates about the schedule, speakers and showcase.",
      "",
      "Unsubscribe from event updates:",
      "{{unsubscribe}}",
    ].join("\n"),
  },
  ticketLaunch: {
    subject: "Artist Summit ticket alert",
    text: [
      "You asked for an email when Artist Summit tickets go on sale.",
      "This message does not reserve a ticket.",
      "No price or on-sale time is included because those details are not confirmed.",
      "Artist Summit is January 15–17, 2027 in metro Atlanta.",
      "",
      "Unsubscribe from ticket alerts:",
      "{{unsubscribe}}",
    ].join("\n"),
  },
  venueUpdate: {
    subject: "Artist Summit schedule update",
    text: [
      "Friday, January 15, 2027: Welcome to Atlanta at Josephine Lounge, 3277 Buford Highway NE, Brookhaven, GA 30329, 6 PM–2 AM ET.",
      "Saturday, January 16, 2027: panels at Ours Studios, 5311 Dividend Dr, Decatur, GA 30035, 1 PM–6 PM ET.",
      "Sunday, January 17, 2027: special event. Venue and time to be announced.",
      "Artist Showcase with Coalition DJs: Smith’s Olde Bar, 1578 Piedmont Ave NE, Atlanta, GA 30324. Date and time to be announced. This showcase is separate from Sunday.",
      "",
      "Unsubscribe from event updates:",
      "{{unsubscribe}}",
    ].join("\n"),
  },
  confirmationApplication: {
    subject: "Your Artist Summit artist or DJ signup is saved",
    text: [
      "Artist Summit is January 15–17, 2027 in metro Atlanta.",
      "Your artist or DJ attendance signup is saved.",
      "This signup is for attendance at Artist Summit.",
      "Artist Showcase with Coalition DJs: Smith’s Olde Bar, 1578 Piedmont Ave NE, Atlanta, GA 30324. Date and time to be announced. This showcase is separate from Sunday.",
    ].join("\n"),
  },
};

export function createMailProvider({ mode = "dry_run", send } = {}) {
  if (mode === "dry_run") {
    return {
      mode,
      async send() {
        return { ok: true, dryRun: true };
      },
    };
  }
  if (mode !== "live" || typeof send !== "function") {
    throw new Error("Live email needs a sender function and complete sender settings.");
  }
  return { mode: "live", send };
}

export const RESEND_MAIL_URL = "https://api.resend.com/emails";

export function parseMailbox(value) {
  const raw = String(value || "").trim();
  const named = raw.match(/^(.*?)\s*<([^<>\s]+)>$/);
  const email = (named ? named[2] : raw).trim();
  const name = named ? named[1].trim().replace(/^"|"$/g, "") : "";
  if (!email.includes("@") || /\s/.test(email)) return null;
  return name ? { email, name } : { email };
}

export function formatMailbox(value) {
  const parsed = parseMailbox(value);
  if (!parsed) return null;
  return parsed.name ? `${parsed.name} <${parsed.email}>` : parsed.email;
}

export function resendPayload(message, { from, replyTo }) {
  const sender = formatMailbox(from);
  const reply = formatMailbox(replyTo);
  const recipient = parseMailbox(message.to);
  if (!sender || !reply || !recipient) throw new Error("sender address is invalid");
  const payload = {
    from: sender,
    to: [recipient.email],
    reply_to: reply,
    subject: message.subject,
    text: message.text,
    tags: [
      { name: "source", value: "artist-summit" },
      ...(message.preference ? [{ name: "preference", value: message.preference }] : []),
    ],
  };
  if (message.listUnsubscribe) {
    payload.headers = {
      "List-Unsubscribe": `<${message.listUnsubscribe}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    };
  }
  return payload;
}

export function createLiveSender({
  from,
  replyTo,
  apiUrl = RESEND_MAIL_URL,
  apiKey,
  sandbox = true,
  fetchImpl = fetch,
}) {
  return async function send(message) {
    if (!apiUrl.startsWith("https://")) throw new Error("sender URL must be https");
    const payload = resendPayload(message, { from, replyTo });
    if (sandbox) return { ok: true, dryRun: true, sandbox: true };
    const response = await fetchImpl(apiUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "User-Agent": "artist-summit/1.0",
      },
      body: JSON.stringify(payload),
    });
    if (response.status !== 200) {
      throw new Error(`sender status ${response.status}`);
    }
    return { ok: true, dryRun: false, sandbox: false, status: response.status };
  };
}

export function senderSettings(env = process.env) {
  return {
    provider: env.EMAIL_PROVIDER || "dry_run",
    from: env.EMAIL_FROM || "",
    replyTo: env.EMAIL_REPLY_TO || "",
    apiUrl: env.EMAIL_API_URL || RESEND_MAIL_URL,
    apiKey: env.EMAIL_API_KEY || "",
    secret: env.EMAIL_UNSUBSCRIBE_SECRET || "",
    baseUrl: (env.PUBLIC_BASE_URL || "http://127.0.0.1:8787").replace(/\/$/, ""),
    sandbox: env.EMAIL_SANDBOX !== "0",
  };
}

export function liveSettingsReady(settings) {
  return Boolean(
    settings.provider === "live" &&
      settings.from &&
      settings.replyTo &&
      settings.apiUrl &&
      settings.apiKey &&
      settings.secret &&
      settings.baseUrl,
  );
}

export function localUnsubscribeSecret(dir) {
  const file = join(dir, "unsubscribe.key");
  try {
    const existing = readFileSync(file, "utf8").trim();
    if (existing) return existing;
  } catch {
    // A local key is created below when the server has no configured secret.
  }
  const key = randomBytes(32).toString("base64url");
  writeFileSync(file, key, { mode: 0o600 });
  return key;
}

export function signUnsubscribe(secret, email, preference) {
  if (!PREFERENCES.has(preference)) return null;
  const payload = Buffer.from(JSON.stringify({ email, preference })).toString("base64url");
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function readUnsubscribe(secret, token) {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  const left = Buffer.from(sig);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!PREFERENCES.has(data.preference)) return null;
    if (typeof data.email !== "string" || !data.email.includes("@")) return null;
    return { email: data.email, preference: data.preference };
  } catch {
    return null;
  }
}

export function unsubscribeUrl(baseUrl, secret, email, preference) {
  const token = signUnsubscribe(secret, email, preference);
  return `${baseUrl}/api/unsubscribe?token=${encodeURIComponent(token)}`;
}

function fill(text, url) {
  return text.replaceAll("{{unsubscribe}}", url);
}

export async function enqueue(db, message) {
  const existing = await db.prepare("SELECT id FROM outbox WHERE dedupe_key = ?").get(message.dedupeKey);
  if (existing) return { id: existing.id, duplicate: true };
  await db
    .prepare(
      `INSERT INTO outbox(dedupe_key,email,preference,kind,subject,body,status)
       VALUES(?,?,?,?,?,?,'queued')`,
    )
    .run(
      message.dedupeKey,
      message.email,
      message.preference,
      message.kind,
      message.subject,
      message.body,
    );
  const inserted = await db.prepare("SELECT id FROM outbox WHERE dedupe_key = ?").get(message.dedupeKey);
  return { id: Number(inserted.id), duplicate: false };
}

async function queuePreference(db, row, preference, sample, secret, baseUrl, dedupeKey) {
  if (row[preference] !== 1 || row[`${preference}_suppressed_at`]) return null;
  const url = unsubscribeUrl(baseUrl, secret, row.email, preference);
  return enqueue(db, {
    dedupeKey,
    email: row.email,
    preference,
    kind: sample.kind,
    subject: sample.subject,
    body: fill(sample.text, url),
  });
}

export async function queueConfirmation(db, data, { secret, baseUrl }) {
  const email = typeof data?.email === "string" ? data.email.trim().toLowerCase() : "";
  const row = await db.prepare("SELECT * FROM signups WHERE email = ?").get(email);
  if (!row) return [];
  const queued = [];
  const tickets = await queuePreference(
    db,
    row,
    "tickets",
    { ...samples.confirmationTickets, kind: "confirmation" },
    secret,
    baseUrl,
    `confirmation:tickets:${email}:${row.tickets_consent_at}`,
  );
  const updates = await queuePreference(
    db,
    row,
    "updates",
    { ...samples.confirmationUpdates, kind: "confirmation" },
    secret,
    baseUrl,
    `confirmation:updates:${email}:${row.updates_consent_at}`,
  );
  if (tickets) queued.push(tickets);
  if (updates) queued.push(updates);
  return queued;
}

export async function queueApplicationConfirmation(db, data) {
  const email = typeof data?.email === "string" ? data.email.trim().toLowerCase() : "";
  const row = await db.prepare("SELECT email, role FROM applications WHERE email = ?").get(email);
  if (!row) return null;
  const roleLabel = row.role === "dj" ? "DJ" : "artist";
  return enqueue(db, {
    dedupeKey: `confirmation:application:${email}`,
    email,
    preference: "application",
    kind: "application_confirmation",
    subject: samples.confirmationApplication.subject,
    body: [
      "Artist Summit is January 15–17, 2027 in metro Atlanta.",
      `Your ${roleLabel} attendance signup is saved.`,
      "This signup is for attendance at Artist Summit.",
      "Artist Showcase with Coalition DJs: Smith’s Olde Bar, 1578 Piedmont Ave NE, Atlanta, GA 30324. Date and time to be announced. This showcase is separate from Sunday.",
    ].join("\n"),
  });
}

async function queueAudience(db, preference, sample, campaign, secret, baseUrl) {
  const rows = await db
    .prepare(
      `SELECT * FROM signups WHERE ${preference} = 1 AND ${preference}_suppressed_at IS NULL`,
    )
    .all();
  let queued = 0;
  let duplicates = 0;
  for (const row of rows) {
    const result = await queuePreference(
      db,
      row,
      preference,
      sample,
      secret,
      baseUrl,
      `${sample.kind}:${campaign}:${row.email}`,
    );
    if (!result) continue;
    if (result.duplicate) duplicates += 1;
    else queued += 1;
  }
  return { queued, duplicates };
}

export async function queueTicketLaunch(db, campaign, mail) {
  return queueAudience(
    db,
    "tickets",
    { ...samples.ticketLaunch, kind: "ticket_launch" },
    campaign,
    mail.secret,
    mail.baseUrl,
  );
}

export async function queueVenueUpdate(db, campaign, mail) {
  return queueAudience(
    db,
    "updates",
    { ...samples.venueUpdate, kind: "venue_update" },
    campaign,
    mail.secret,
    mail.baseUrl,
  );
}

export async function suppress(db, email, preference) {
  if (!PREFERENCES.has(preference)) return false;
  const column = preference === "tickets" ? "tickets" : "updates";
  const row = await db.prepare(`SELECT ${column} AS flag FROM signups WHERE email = ?`).get(email);
  if (!row) return false;
  if (row.flag !== 1) return true;
  const now = new Date().toISOString();
  await db.prepare(`UPDATE signups SET ${column} = 0, ${column}_suppressed_at = ? WHERE email = ?`).run(now, email);
  return true;
}

export async function deliverOutbox(db, provider, options = {}) {
  const retryLimit = options.retryLimit ?? RETRY_LIMIT;
  const rows = await db
    .prepare("SELECT * FROM outbox WHERE status = 'queued' AND attempts < ? ORDER BY id")
    .all(retryLimit);
  for (const row of rows) {
    const now = new Date().toISOString();
    let active = false;
    if (row.kind === "application_confirmation") {
      const application = await db.prepare("SELECT email FROM applications WHERE email = ?").get(row.email);
      active = Boolean(application);
    } else {
      const person = await db.prepare("SELECT * FROM signups WHERE email = ?").get(row.email);
      active = Boolean(person && person[row.preference] === 1 && !person[`${row.preference}_suppressed_at`]);
    }
    if (!active) {
      await db.prepare("UPDATE outbox SET status = 'suppressed', attempts = attempts + 1, updated_at = ? WHERE id = ?").run(now, row.id);
      continue;
    }
    try {
      const result = await provider.send({
        to: row.email,
        subject: row.subject,
        text: row.body,
        preference: row.preference,
        listUnsubscribe:
          PREFERENCES.has(row.preference) && options.secret && options.baseUrl
            ? unsubscribeUrl(options.baseUrl, options.secret, row.email, row.preference)
            : undefined,
      });
      await db.prepare("UPDATE outbox SET status = ?, attempts = attempts + 1, updated_at = ? WHERE id = ?").run(
        result?.dryRun ? "dry_run" : "sent",
        now,
        row.id,
      );
    } catch (error) {
      const attempts = row.attempts + 1;
      await db.prepare(
        "UPDATE outbox SET status = ?, attempts = ?, last_error = ?, updated_at = ? WHERE id = ?",
      ).run(
        attempts >= retryLimit ? "failed" : "queued",
        attempts,
        String(error?.message || "send failed").slice(0, 180),
        now,
        row.id,
      );
    }
  }
}

export function unsubscribePage(preference, ok) {
  const label = preference === "tickets" ? "ticket alerts" : "event updates";
  const message = ok
    ? `${label[0].toUpperCase()}${label.slice(1)} are turned off. Other message types you requested are unchanged.`
    : "This unsubscribe link is not valid.";
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${ok ? "Unsubscribed" : "Unsubscribe link"} · Artist Summit</title>
<body style="margin:0;background:#07070c;color:#f7f4ee;font:18px Arial,sans-serif">
<main style="max-width:36rem;margin:0 auto;padding:48px 24px">
<h1 style="font-size:40px;line-height:1">Artist Summit</h1>
<p role="status">${message}</p>
</main>
</body>
</html>`;
}
