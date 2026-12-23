import {
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

export const DEFAULT_SUMMIT = "atlanta-2027";
export const ROLES = ["super", "finance", "marketing", "operations", "staff"];

const PERMS = {
  super: ["*"],
  finance: ["overview", "finance", "export", "refund", "tickets"],
  marketing: ["overview", "contacts", "email", "export", "content"],
  operations: ["overview", "tickets", "artists", "events", "checkin", "sponsors", "content", "export"],
  staff: ["checkin", "tickets"],
};

const TABLES = [
  `CREATE TABLE IF NOT EXISTS summits (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL, year INTEGER NOT NULL,
    starts_on TEXT, ends_on TEXT, status TEXT NOT NULL, budget_cents INTEGER,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS admin_users (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL,
    password_hash TEXT NOT NULL, totp_secret TEXT, totp_enabled INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, role TEXT NOT NULL, actor TEXT NOT NULL,
    expires_at TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS admin_challenges (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY, actor TEXT NOT NULL, role TEXT NOT NULL, action TEXT NOT NULL,
    target TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS page_views (
    id TEXT PRIMARY KEY, visitor_id TEXT NOT NULL, path TEXT NOT NULL, referrer_host TEXT NOT NULL,
    device TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS expenses (
    id TEXT PRIMARY KEY, summit_id TEXT NOT NULL, category TEXT NOT NULL, amount_cents INTEGER NOT NULL,
    note TEXT NOT NULL, incurred_on TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sponsors (
    id TEXT PRIMARY KEY, summit_id TEXT NOT NULL, name TEXT NOT NULL, package_name TEXT NOT NULL,
    amount_cents INTEGER NOT NULL, status TEXT NOT NULL, contract_status TEXT NOT NULL,
    payment_status TEXT NOT NULL, deliverables TEXT NOT NULL, notes TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS vendors (
    id TEXT PRIMARY KEY, summit_id TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL,
    amount_cents INTEGER NOT NULL, status TEXT NOT NULL, notes TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS promo_codes (
    code TEXT PRIMARY KEY, summit_id TEXT NOT NULL, percent_off INTEGER NOT NULL,
    active INTEGER NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS speakers (
    id TEXT PRIMARY KEY, summit_id TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL,
    session_title TEXT NOT NULL, notes TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS staff_assignments (
    id TEXT PRIMARY KEY, summit_id TEXT NOT NULL, name TEXT NOT NULL, duty TEXT NOT NULL,
    notes TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS checklist_items (
    id TEXT PRIMARY KEY, summit_id TEXT NOT NULL, title TEXT NOT NULL, due_on TEXT,
    done INTEGER NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS content_blocks (
    id TEXT PRIMARY KEY, summit_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
    body TEXT NOT NULL, published INTEGER NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS application_notes (
    id TEXT PRIMARY KEY, email TEXT NOT NULL, note TEXT NOT NULL, actor TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS contact_tags (
    email TEXT NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (email, tag)
  )`,
  `CREATE TABLE IF NOT EXISTS performance_slots (
    id TEXT PRIMARY KEY, summit_id TEXT NOT NULL, email TEXT NOT NULL, slot_label TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
];

export function can(role, perm) {
  const allowed = PERMS[role] || [];
  return allowed.includes("*") || allowed.includes(perm);
}

export function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const hash = scryptSync(password, salt, 32).toString("hex");
  return `${salt}:${hash}`;
}

export function passwordOk(password, stored) {
  if (typeof password !== "string" || typeof stored !== "string" || !stored.includes(":")) return false;
  const [salt, hash] = stored.split(":");
  const next = scryptSync(password, salt, 32);
  const prev = Buffer.from(hash, "hex");
  return prev.length === next.length && timingSafeEqual(prev, next);
}

function base32Decode(input) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = String(input || "").toUpperCase().replace(/=+$/g, "");
  let bits = "";
  for (const char of clean) {
    const value = alphabet.indexOf(char);
    if (value < 0) return null;
    bits += value.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function newTotpSecret() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes = randomBytes(20);
  let out = "";
  for (const byte of bytes) out += alphabet[byte % 32];
  return out;
}

export function totpCode(secret, at = Date.now()) {
  const key = base32Decode(secret);
  if (!key) return "";
  const counter = Math.floor(at / 30000);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(code % 1000000).padStart(6, "0");
}

export function totpOk(secret, code) {
  if (!/^\d{6}$/.test(String(code || ""))) return false;
  const now = Date.now();
  return [-30000, 0, 30000].some((skew) => {
    const expected = totpCode(secret, now + skew);
    const left = Buffer.from(expected);
    const right = Buffer.from(String(code));
    return left.length === right.length && timingSafeEqual(left, right);
  });
}

function id(prefix) {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

function text(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function day(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

function inRange(stamp, from, to) {
  const value = String(stamp || "").slice(0, 10);
  if (from && value && value < from) return false;
  if (to && value && value > to) return false;
  return true;
}

async function columns(db, table) {
  if (db.kind === "postgres") {
    const rows = await db.prepare(
      "SELECT column_name AS name FROM information_schema.columns WHERE table_name = ?",
    ).all(table);
    return new Set(rows.map((row) => row.name));
  }
  const rows = await db.prepare(`PRAGMA table_info(${table})`).all();
  return new Set(rows.map((row) => row.name));
}

async function addColumn(db, table, name, definition) {
  const have = await columns(db, table);
  if (have.has(name)) return;
  await db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
}

export async function ensureOffice(db) {
  if (db.officeReady) return;
  if (!db.officeWait) {
    db.officeWait = prepareOffice(db).catch((error) => {
      db.officeWait = null;
      throw error;
    });
  }
  await db.officeWait;
}

async function prepareOffice(db) {
  for (const sql of TABLES) await db.exec(sql);
  await addColumn(db, "ticket_listings", "summit_id", "TEXT NOT NULL DEFAULT 'atlanta-2027'");
  await addColumn(db, "orders", "discount_cents", "INTEGER NOT NULL DEFAULT 0");
  await addColumn(db, "orders", "promo_code", "TEXT");
  await addColumn(db, "admissions", "checked_in_at", "TEXT");
  await addColumn(db, "admissions", "checked_in_by", "TEXT");
  const existing = await db.prepare("SELECT id FROM summits WHERE id = ?").get(DEFAULT_SUMMIT);
  if (!existing) {
    const now = new Date().toISOString();
    await db.prepare(
      `INSERT INTO summits(id, name, city, year, starts_on, ends_on, status, budget_cents, created_at, updated_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    ).run(DEFAULT_SUMMIT, "Artist Summit", "Atlanta", 2027, "2027-01-15", "2027-01-17", "planned", now, now);
  }
  db.officeReady = true;
}

export async function audit(db, actor, role, action, target) {
  await db.prepare(
    "INSERT INTO audit_log(id, actor, role, action, target, created_at) VALUES(?, ?, ?, ?, ?, ?)",
  ).run(id("aud"), actor, role, action, String(target || "").slice(0, 180), new Date().toISOString());
}

export async function createSession(db, userId, role, actor) {
  const token = randomBytes(24).toString("base64url");
  const now = new Date();
  const expires = new Date(now.getTime() + 12 * 60 * 60 * 1000).toISOString();
  await db.prepare(
    "INSERT INTO admin_sessions(token_hash, user_id, role, actor, expires_at, created_at) VALUES(?, ?, ?, ?, ?, ?)",
  ).run(hashToken(token), userId, role, actor, expires, now.toISOString());
  return { token, role, actor, expiresAt: expires };
}

export async function readSession(db, token) {
  if (typeof token !== "string" || token.length < 16) return null;
  const row = await db.prepare("SELECT * FROM admin_sessions WHERE token_hash = ?").get(hashToken(token));
  if (!row || row.expires_at < new Date().toISOString()) return null;
  return { userId: row.user_id, role: row.role, actor: row.actor };
}

export async function recordVisit(db, { visitorId, path, referrerHost, device }) {
  const cleanPath = text(path, 120) || "/";
  if (!cleanPath.startsWith("/") || cleanPath.startsWith("/api") || cleanPath.startsWith("/admin")) return null;
  const visitor = /^[a-zA-Z0-9_-]{8,64}$/.test(visitorId || "") ? visitorId : randomBytes(12).toString("hex");
  await db.prepare(
    "INSERT INTO page_views(id, visitor_id, path, referrer_host, device, created_at) VALUES(?, ?, ?, ?, ?, ?)",
  ).run(id("pv"), visitor, cleanPath, text(referrerHost, 120), text(device, 40) || "unknown", new Date().toISOString());
  return visitor;
}

function money(cents) {
  return Number(cents || 0);
}

export async function overview(db, { summitId = DEFAULT_SUMMIT, from = "", to = "" } = {}) {
  await ensureOffice(db);
  const signups = (await db.prepare("SELECT * FROM signups").all()).filter((row) => inRange(row.created_at, from, to));
  const applications = (await db.prepare("SELECT * FROM applications").all()).filter((row) => inRange(row.created_at, from, to));
  const orders = (await db.prepare("SELECT * FROM orders").all()).filter((row) => inRange(row.created_at, from, to));
  const views = (await db.prepare("SELECT * FROM page_views").all()).filter((row) => inRange(row.created_at, from, to));
  const expenses = (await db.prepare("SELECT * FROM expenses WHERE summit_id = ?").all(summitId)).filter((row) =>
    inRange(row.incurred_on, from, to),
  );
  const sponsors = await db.prepare("SELECT * FROM sponsors WHERE summit_id = ?").all(summitId);
  const vendors = await db.prepare("SELECT * FROM vendors WHERE summit_id = ?").all(summitId);
  const paid = orders.filter((row) => row.status === "paid");
  const refunded = orders.filter((row) => row.status === "refunded");
  const pending = orders.filter((row) => row.status === "pending");
  const ticketRevenue = paid.reduce((sum, row) => sum + money(row.unit_amount) - money(row.discount_cents), 0);
  const sponsorRevenue = sponsors
    .filter((row) => row.payment_status === "paid")
    .reduce((sum, row) => sum + money(row.amount_cents), 0);
  const vendorRevenue = vendors
    .filter((row) => row.status === "paid")
    .reduce((sum, row) => sum + money(row.amount_cents), 0);
  const expenseTotal = expenses.reduce((sum, row) => sum + money(row.amount_cents), 0);
  const refundTotal = refunded.reduce((sum, row) => sum + money(row.unit_amount) - money(row.discount_cents), 0);
  const gross = ticketRevenue + sponsorRevenue + vendorRevenue;
  const visitors = new Set(views.map((row) => row.visitor_id)).size;
  const summit = await db.prepare("SELECT * FROM summits WHERE id = ?").get(summitId);
  const byDay = {};
  for (const row of signups) {
    const key = String(row.created_at || "").slice(0, 10);
    if (!key) continue;
    byDay[key] = (byDay[key] || 0) + 1;
  }
  return {
    summit,
    range: { from: from || null, to: to || null },
    visitors: views.length,
    uniqueVisitors: visitors,
    registrations: signups.length,
    applications: applications.length,
    ticketSales: paid.length,
    waitlist: signups.filter((row) => row.tickets === 1 && !row.tickets_suppressed_at).length,
    subscribers: signups.filter((row) => row.updates === 1 && !row.updates_suppressed_at).length,
    conversionRate: visitors ? Number((signups.length / visitors).toFixed(4)) : null,
    conversionNote: visitors ? null : "No visitor records in this range.",
    grossRevenueCents: gross,
    ticketRevenueCents: ticketRevenue,
    sponsorRevenueCents: sponsorRevenue,
    vendorRevenueCents: vendorRevenue,
    merchandiseRevenueCents: 0,
    merchandiseNote: "No merchandise records are stored.",
    refundsCents: refundTotal,
    expensesCents: expenseTotal,
    netProfitCents: gross - refundTotal - expenseTotal,
    outstandingCents: pending.reduce((sum, row) => sum + money(row.unit_amount) - money(row.discount_cents), 0),
    budgetCents: summit?.budget_cents ?? null,
    recentOrders: orders.slice(-8).reverse(),
    recentActivity: [
      ...signups.slice(-5).map((row) => ({ kind: "signup", at: row.created_at, label: "Signup saved" })),
      ...applications.slice(-5).map((row) => ({ kind: "application", at: row.created_at, label: "Artist or DJ signup saved" })),
      ...orders.slice(-5).map((row) => ({ kind: "order", at: row.created_at, label: `Order ${row.status}` })),
    ]
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .slice(0, 8),
    signupsByDay: Object.entries(byDay)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, count]) => ({ date, count })),
  };
}

export async function listContacts(db, query = "") {
  const needle = query.trim().toLowerCase();
  const signups = await db.prepare("SELECT * FROM signups").all();
  const applications = await db.prepare("SELECT * FROM applications").all();
  const tags = await db.prepare("SELECT * FROM contact_tags").all();
  const tagMap = new Map();
  for (const row of tags) {
    const list = tagMap.get(row.email) || [];
    list.push(row.tag);
    tagMap.set(row.email, list);
  }
  const contacts = [];
  for (const row of signups) {
    contacts.push({
      email: row.email,
      name: row.name,
      kinds: [row.tickets ? "waitlist" : null, row.updates ? "subscriber" : null].filter(Boolean),
      tickets: row.tickets === 1,
      updates: row.updates === 1,
      ticketsConsentAt: row.tickets_consent_at,
      updatesConsentAt: row.updates_consent_at,
      ticketsSuppressedAt: row.tickets_suppressed_at,
      updatesSuppressedAt: row.updates_suppressed_at,
      tags: tagMap.get(row.email) || [],
    });
  }
  for (const row of applications) {
    const existing = contacts.find((item) => item.email === row.email);
    if (existing) {
      existing.kinds.push(row.role);
      existing.stageName = row.stage_name;
      existing.city = row.city;
    } else {
      contacts.push({
        email: row.email,
        name: row.stage_name,
        kinds: [row.role],
        stageName: row.stage_name,
        city: row.city,
        tags: tagMap.get(row.email) || [],
      });
    }
  }
  return contacts.filter((item) => {
    if (!needle) return true;
    return [item.email, item.name, item.stageName, item.city, ...(item.kinds || []), ...(item.tags || [])]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(needle));
  });
}

export async function emailReport(db) {
  const rows = await db.prepare("SELECT kind, status, preference FROM outbox").all();
  const byKind = {};
  for (const row of rows) {
    const bucket = byKind[row.kind] || { queued: 0, dry_run: 0, sent: 0, failed: 0, suppressed: 0 };
    bucket[row.status] = (bucket[row.status] || 0) + 1;
    byKind[row.kind] = bucket;
  }
  const signups = await db.prepare("SELECT * FROM signups").all();
  const unsubscribed = signups.filter((row) => row.tickets_suppressed_at || row.updates_suppressed_at).length;
  return {
    messages: rows.length,
    byKind,
    unsubscribed,
    unsubscribeRate: signups.length ? Number((unsubscribed / signups.length).toFixed(4)) : null,
    openRate: null,
    clickRate: null,
    engagementNote: "Open and click rates are not measured. No email provider webhook is connected.",
  };
}

export async function analyticsReport(db, { from = "", to = "" } = {}) {
  const views = (await db.prepare("SELECT * FROM page_views").all()).filter((row) => inRange(row.created_at, from, to));
  const countBy = (key) => {
    const map = {};
    for (const row of views) {
      const value = row[key] || "unknown";
      map[value] = (map[value] || 0) + 1;
    }
    return Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  };
  return {
    views: views.length,
    uniqueVisitors: new Set(views.map((row) => row.visitor_id)).size,
    pages: countBy("path"),
    referrers: countBy("referrer_host"),
    devices: countBy("device"),
    demographics: null,
    geography: null,
    campaigns: null,
    unavailableNote: "Demographics, geography, and campaign attribution are not collected.",
  };
}

export function csv(rows, columns) {
  const escape = (value) => {
    const textValue = value == null ? "" : String(value);
    return /[",\n]/.test(textValue) ? `"${textValue.replaceAll('"', '""')}"` : textValue;
  };
  return [columns.join(","), ...rows.map((row) => columns.map((column) => escape(row[column])).join(","))].join("\n");
}

export function pdfReport(title, lines) {
  const content = [`BT /F1 16 Tf 50 760 Td (${escapePdf(title)}) Tj`, "0 -24 Td /F1 11 Tf"];
  for (const line of lines.slice(0, 40)) content.push(`0 -16 Td (${escapePdf(line)}) Tj`);
  content.push("ET");
  const stream = content.join("\n");
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj",
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
  ];
  let offset = 9;
  const offsets = [0];
  let body = "%PDF-1.4\n";
  for (const object of objects) {
    offsets.push(offset);
    body += `${object}\n`;
    offset += object.length + 1;
  }
  const xref = offsets.map((value, index) => (index === 0 ? "0000000000 65535 f " : `${String(value).padStart(10, "0")} 00000 n `)).join("\n");
  return `${body}xref\n0 ${objects.length + 1}\n${xref}\ntrailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF`;
}

function escapePdf(value) {
  return String(value).replace(/[\\()]/g, "\\$&").slice(0, 110);
}

export async function createNamedUser(db, { email, name, role, password }) {
  const cleanEmail = text(email, 254).toLowerCase();
  const cleanName = text(name, 80);
  const cleanRole = ROLES.includes(role) ? role : "";
  if (!cleanEmail.includes("@") || !cleanName || !cleanRole || typeof password !== "string" || password.length < 12) {
    return null;
  }
  const row = {
    id: id("usr"),
    email: cleanEmail,
    name: cleanName,
    role: cleanRole,
    password_hash: hashPassword(password),
    created_at: new Date().toISOString(),
  };
  await db.prepare(
    "INSERT INTO admin_users(id, email, name, role, password_hash, totp_enabled, active, created_at) VALUES(?, ?, ?, ?, ?, 0, 1, ?)",
  ).run(row.id, row.email, row.name, row.role, row.password_hash, row.created_at);
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

export async function findUser(db, email) {
  return db.prepare("SELECT * FROM admin_users WHERE email = ? AND active = 1").get(text(email, 254).toLowerCase());
}

export { id as officeId, text as officeText, day as officeDay };
